/**
 * 语音通话核心引擎（WebRTC + 服务端 call.* 信令）。
 *
 * 媒体链路优先级（与网页端一致，且严格按用户要求）：
 *   1. 内网直连：双方 ICE host candidate 直连（route = lan）
 *   2. P2P 直连：STUN 反射 srflx / 对等反射 prflx（route = p2p）
 *   3. TURN 中转：/api/call/config 下发的 TURN 凭据（route = relay）
 *   4. SFU 中转：P2P/TURN 失败或强制中继无 TURN 时，凭服务端 call.sfu 令牌连 SFU（route = sfu）
 *
 * 网络信令全部经现有 Rust WebSocket 通道（ws:send / ws:frame），媒体由本机 WebRTC 处理。
 */
import { api } from './index'

export type CallState = 'idle' | 'incoming' | 'connecting' | 'active' | 'ended'
export type CallRoute = 'lan' | 'p2p' | 'relay' | 'sfu'
export type CallMediaType = 'audio' | 'video'
export type RelayFailReason = 'ws' | 'ice' | 'sdp' | 'timeout' | 'unknown'

export interface IceServer {
  urls: string | string[]
  username?: string
  credential?: string
}

export interface CallInfo {
  state: CallState
  callId: string
  peerId: number
  peerName: string
  peerAvatar: string
  isCaller: boolean
  micOn: boolean
  mediaType: CallMediaType
  camOn: boolean
  screenSharing: boolean
  route: CallRoute | null
  elapsed: number
  error: string
  sfuRetrying: boolean
  /** 视频/屏幕共享等媒体操作进行中，用于按钮即时反馈并防重复点击 */
  mediaPending: boolean
}

export interface CallConfig {
  iceServers: IceServer[]
  /** P2P/TURN 阶段是否强制 relay 候选（iceTransportPolicy=relay）。 */
  forceRelay: boolean
  sfuUrl: string
  /**
   * 站点开启强制中继且配置了 SFU：语音通话一开始就走 SFU 服务器中转，
   * 与网页端 isSfuMode() 判定完全一致，避免一端 SFU、一端 P2P 错配。
   */
  sfuMode: boolean
  relayReason: string
}

interface SfuFrame {
  event: string
  data: string
}

const MAX_CONFIG_ATTEMPTS = 4
const CONFIG_RETRY_BUDGET_MS = 5000
const INCOMING_TIMEOUT_MS = 60_000
const CONNECTING_TIMEOUT_MS = 30_000
/** 站点配置了 SFU 时，P2P/TURN 等不到 answer 或连不上的快速兜底时间。 */
const SFU_FALLBACK_TIMEOUT_MS = 8_000
const NO_ANSWER_TIMEOUT_MS = 6_000
const SFU_ATTEMPT_TIMEOUT_MS = 12_000
const SFU_MAX_RETRIES = 3
const USAGE_REPORT_MS = 30_000
const DISCONNECT_GRACE_MS = 10_000
let cachedCallConfig: { at: number; data: CallConfig } | null = null

function toUrls(urls: string | string[] | undefined): string[] {
  if (!urls) return []
  return Array.isArray(urls) ? urls : [urls]
}

function safeParse<T>(raw: unknown): T | null {
  if (typeof raw !== 'string' || !raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function measureStun(url: string, timeoutMs = 800): Promise<number> {
  return new Promise((resolve) => {
    let done = false
    const finish = (ms: number) => {
      if (done) return
      done = true
      window.clearTimeout(timer)
      try { pc.close() } catch { /* 忽略 */ }
      resolve(ms)
    }
    let pc: RTCPeerConnection
    try {
      pc = new RTCPeerConnection({ iceServers: [{ urls: url }] })
    } catch {
      resolve(timeoutMs)
      return
    }
    const timer = window.setTimeout(() => finish(timeoutMs), timeoutMs)
    const started = Date.now()
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') finish(Date.now() - started)
    })
    pc.addEventListener('icecandidate', (e) => {
      if (!e.candidate) finish(Date.now() - started)
    })
    try {
      pc.createDataChannel('probe')
      void pc.createOffer().then((offer) => pc.setLocalDescription(offer)).catch(() => finish(timeoutMs))
    } catch {
      finish(timeoutMs)
    }
  })
}

/** 多 STUN 时测速选最快的一台；只有一台直接返回。 */
async function pickFastestStun(urls: string[]): Promise<string[]> {
  if (urls.length <= 1) return urls
  const results = await Promise.all(urls.map(async (url) => ({ url, ms: await measureStun(url) })))
  results.sort((a, b) => a.ms - b.ms)
  return results[0] ? [results[0].url] : urls
}

export function classifyMediaError(err: unknown): string {
  const name = (err as { name?: string } | null | undefined)?.name ?? ''
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'mediaErrDenied'
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
    case 'TypeError':
      return 'mediaErrNotFound'
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'mediaErrBusy'
    case 'NotSupportedError':
      return 'mediaErrUnsupported'
    default:
      return 'mediaErrUnknown'
  }
}

/** 群语音通话使用的 ICE/TURN 配置（含静默重试与强制中继校验）。 */
export async function fetchGroupCallConfig(): Promise<{ iceServers: IceServer[]; forceRelay: boolean } | null> {
  for (let attempt = 1; attempt <= MAX_CONFIG_ATTEMPTS; attempt++) {
    try {
      const data = await api.callConfig()
      const iceServers = data.iceServers ?? []
      if (data.forceRelayUnavailable) {
        // 群通话没有 SFU 兜底，强制中继但拿不到 TURN 时不能放行直连
        if (attempt < MAX_CONFIG_ATTEMPTS && Date.now() < 60_000) {
          await new Promise((r) => window.setTimeout(r, 300 * attempt))
          continue
        }
        return null
      }
      return { iceServers, forceRelay: data.forceRelay === true }
    } catch {
      if (attempt < MAX_CONFIG_ATTEMPTS) {
        await new Promise((r) => window.setTimeout(r, 300 * attempt))
        continue
      }
    }
  }
  return null
}

export function sfuRoomUrl(baseUrl: string, token: string): string {
  const base = baseUrl.trim()
  if (!base || !token) return base
  return `${base}${base.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
}

export interface CallEngineOptions {
  sendFrame: (frame: Record<string, unknown>) => boolean
  selfId: () => number
  onChange: (info: CallInfo) => void
}

export class AudioCallEngine {
  private sendFrame: (frame: Record<string, unknown>) => boolean
  private selfId: () => number
  private onChange: (info: CallInfo) => void

  private info: CallInfo = {
    state: 'idle',
    callId: '',
    peerId: 0,
    peerName: '',
    peerAvatar: '',
    isCaller: false,
    micOn: true,
    mediaType: 'audio',
    camOn: false,
    screenSharing: false,
    route: null,
    elapsed: 0,
    error: '',
    sfuRetrying: false,
    mediaPending: false
  }

  private localStream: MediaStream | null = null
  private remoteStream: MediaStream | null = null
  private screenStream: MediaStream | null = null
  private switching = false
  private switchingMedia = false
  private pc: RTCPeerConnection | null = null
  private pendingIce: RTCIceCandidateInit[] = []
  private config: CallConfig | null = null

  private sfuWs: WebSocket | null = null
  private sfuPc: RTCPeerConnection | null = null
  private sfuToken = ''
  private sfuStarted = false
  private sfuAttempt = 0
  private sfuAttemptTimer: number | undefined
  private sfuRetryTimer: number | undefined
  private sfuAbort: AbortController | null = null

  private incomingTimer: number | undefined
  private connectingTimer: number | undefined
  private noAnswerTimer: number | undefined
  private disconnectTimer: number | undefined
  private elapsedTimer: number | undefined
  private usageTimer: number | undefined
  private routeTimer: number | undefined
  private endedTimer: number | undefined
  private reportedSeconds = 0
  private starting = false
  private accepting = false

  constructor(options: CallEngineOptions) {
    this.sendFrame = options.sendFrame
    this.selfId = options.selfId
    this.onChange = options.onChange
  }

  get state(): CallInfo {
    return this.info
  }

  /** MediaStream 不能放进响应式 state，使用 shallowRef 的界面从这两个 getter 读取。 */
  get localMedia(): MediaStream | null {
    return this.localStream
  }

  get remoteMedia(): MediaStream | null {
    return this.remoteStream
  }

  private emit(patch: Partial<CallInfo> = {}): void {
    this.info = { ...this.info, ...patch }
    this.onChange({ ...this.info })
  }

  private post(frame: Record<string, unknown>): boolean {
    return this.sendFrame(frame)
  }

  private postCall(frame: Record<string, unknown>): boolean {
    return this.post({ ...frame, callId: this.info.callId })
  }

  /** 与网页端 isSfuMode() 对齐：站点开启强制中继且配置了 SFU 时直接走服务器中转。 */
  private isSfuMode(): boolean {
    return Boolean(this.config?.sfuMode && this.config.sfuUrl)
  }

  /** 采集麦克风（可选摄像头）；开始通话/接听前必须在用户手势中调用。 */
  private async getMedia(withVideo = false): Promise<boolean> {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new DOMException('unsupported', 'NotSupportedError')
      }
      if (!this.localStream) {
        this.localStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false
        })
      }
      if (withVideo && !this.localStream.getVideoTracks().length) {
        const cam = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } }
        })
        for (const track of cam.getVideoTracks()) this.localStream.addTrack(track)
      }
      return true
    } catch (err) {
      this.emit({ error: classifyMediaError(err) })
      this.cleanup()
      this.emit({ state: 'idle' })
      return false
    }
  }

  /** 拉取 /api/call/config，静默重试，失败时按服务端原因码中止（不静默回退 P2P）。 */
  private async loadIceConfig(): Promise<CallConfig | null> {
    // 短时缓存避免连续通话重复请求与 STUN 探测造成点击延迟
    if (cachedCallConfig && Date.now() - cachedCallConfig.at < 20_000) {
      return cachedCallConfig.data
    }
    const started = Date.now()
    let lastKind: 'net' | 'relay' = 'net'
    let relayReason = ''
    let sfuUrl = ''
    let lastStun: IceServer[] = []
    for (let attempt = 1; attempt <= MAX_CONFIG_ATTEMPTS; attempt++) {
      try {
        const data = await api.callConfig()
        lastStun = data.iceServers ?? []
        sfuUrl = typeof data.sfuUrl === 'string' ? data.sfuUrl.trim() : ''
        if (data.forceRelayUnavailable) {
          lastKind = 'relay'
          relayReason = data.forceRelayReason || 'turn_not_configured'
          if (attempt < MAX_CONFIG_ATTEMPTS && Date.now() - started < CONFIG_RETRY_BUDGET_MS) {
            await new Promise((r) => window.setTimeout(r, 300 * attempt))
            continue
          }
          // 有 SFU 时改走服务器中转（仍是中转，不是 P2P）
          if (sfuUrl) {
            const data = { iceServers: lastStun, forceRelay: false, sfuUrl, sfuMode: true, relayReason }
            cachedCallConfig = { at: Date.now(), data }
            return data
          }
          this.emit({ error: `relayBlockReason_${relayReason}` })
          return null
        }
        const siteForceRelay = data.forceRelay === true
        let servers = lastStun
        // SFU 模式直接用服务器中转，无需 STUN 测速（省去数百毫秒~2.5 秒等待）
        if (!siteForceRelay || !sfuUrl) {
          const stunUrls = lastStun.flatMap((s) => toUrls(s.urls)).filter((u) => u.startsWith('stun:'))
          const fastest = await pickFastestStun(stunUrls)
          if (fastest.length) {
            servers = lastStun.map((s) => ({
              ...s,
              urls: [...toUrls(s.urls).filter((u) => !u.startsWith('stun:')), ...fastest]
            }))
          }
        }
        const result: CallConfig = {
          iceServers: servers,
          forceRelay: siteForceRelay,
          sfuUrl,
          // 与网页端 isSfuMode() 对齐：站点开启强制中继且配置了 SFU，
          // 语音通话直接使用 SFU 服务器中转（不再发 P2P offer 等不到 answer）。
          sfuMode: Boolean(sfuUrl) && siteForceRelay,
          relayReason: ''
        }
        cachedCallConfig = { at: Date.now(), data: result }
        return result
      } catch {
        lastKind = 'net'
        if (attempt < MAX_CONFIG_ATTEMPTS && Date.now() - started < CONFIG_RETRY_BUDGET_MS) {
          await new Promise((r) => window.setTimeout(r, 300 * attempt))
          continue
        }
      }
    }
    this.emit({
      error: lastKind === 'relay' ? `relayBlockReason_${relayReason}` : 'relayBlockReason_config_unreachable'
    })
    return null
  }

  /** 建立 P2P/TURN 连接：默认 iceTransportPolicy=all，ICE 按 host → srflx → relay 优先级选路。 */
  private createPC(): boolean {
    if (this.pc) return true
    if (typeof RTCPeerConnection === 'undefined') {
      this.emit({ error: 'unsupported' })
      return false
    }
    const cfg: RTCConfiguration = {
      iceServers: this.config?.iceServers ?? [],
      iceCandidatePoolSize: 0,
      ...(this.config?.forceRelay ? { iceTransportPolicy: 'relay' as RTCIceTransportPolicy } : {})
    }
    const pc = new RTCPeerConnection(cfg)
    this.pc = pc
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) pc.addTrack(track, this.localStream)
    }
    pc.onicecandidate = (e) => {
      if (e.candidate && this.info.state !== 'idle' && this.info.state !== 'ended') {
        this.postCall({ type: 'call.ice', candidate: JSON.stringify(e.candidate) })
      }
    }
    pc.ontrack = (e) => {
      if (!this.remoteStream) this.remoteStream = new MediaStream()
      const track = e.track
      if (track && !this.remoteStream.getTracks().some((t) => t.id === track.id)) {
        this.remoteStream.addTrack(track)
        track.addEventListener('ended', () => {
          try { this.remoteStream?.removeTrack(track) } catch { /* 已移除 */ }
        })
      }
      if (this.info.state === 'active') this.attachRemoteMedia()
    }
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState
      if (st === 'failed') {
        // 直连 / P2P / TURN 都不通：尝试 SFU 服务器中转
        void this.fallbackToSfu()
        return
      }
      if (st === 'disconnected') {
        if (!this.disconnectTimer) {
          this.disconnectTimer = window.setTimeout(() => {
            this.disconnectTimer = undefined
            if (pc.connectionState === 'disconnected') void this.fallbackToSfu()
          }, DISCONNECT_GRACE_MS)
        }
        return
      }
      if (st === 'connected') {
        if (this.disconnectTimer) { window.clearTimeout(this.disconnectTimer); this.disconnectTimer = undefined }
        if (this.info.state === 'connecting') this.enterActive()
      }
    }
    return true
  }

  private attachRemoteMedia(): void {
    if (!this.remoteStream) return
    // 视频通话用 <video> 播放（含音轨），语音通话用隐藏 <audio>，避免同一音轨播放两次
    const el = this.info.mediaType === 'video'
      ? document.getElementById('mc-voice-call-video') as HTMLVideoElement | null
      : document.getElementById('mc-voice-call-audio') as HTMLAudioElement | null
    if (el && el.srcObject !== this.remoteStream) {
      el.srcObject = this.remoteStream
      void el.play().catch(() => { /* 自动播放受限，等用户操作 */ })
    }
  }

  private enterActive(): void {
    if (this.info.state !== 'connecting') return
    if (this.connectingTimer) { window.clearTimeout(this.connectingTimer); this.connectingTimer = undefined }
    if (this.noAnswerTimer) { window.clearTimeout(this.noAnswerTimer); this.noAnswerTimer = undefined }
    this.emit({ state: 'active', sfuRetrying: false, mediaPending: false })
    this.attachRemoteMedia()
    this.startActiveTimers()
  }

  private startActiveTimers(): void {
    if (!this.elapsedTimer) {
      this.elapsedTimer = window.setInterval(() => {
        this.emit({ elapsed: this.info.elapsed + 1 })
      }, 1000)
    }
    if (!this.usageTimer) {
      this.usageTimer = window.setInterval(() => this.reportUsage(), USAGE_REPORT_MS)
    }
    if (!this.routeTimer) {
      this.routeTimer = window.setInterval(() => void this.refreshRoute(), 2000)
      void this.refreshRoute()
    }
  }

  private reportUsage(): void {
    const delta = this.info.elapsed - this.reportedSeconds
    if (delta <= 0) return
    this.reportedSeconds = this.info.elapsed
    void api.reportCallUsage(delta, this.info.mediaType).catch(() => { /* 挂断时服务端会按差额结算 */ })
  }

  /** 从 getStats 的选中候选对识别内网直连 / P2P / TURN 中转并上报服务端。 */
  private async refreshRoute(): Promise<void> {
    const pc = this.pc ?? this.sfuPc
    if (!pc) return
    if (pc === this.sfuPc) {
      this.emit({ route: 'sfu' })
      let port = 443
      try {
        const u = new URL((this.config?.sfuUrl ?? '').replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'))
        port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80)
      } catch { /* 解析失败用 443 */ }
      this.postCall({ type: 'call.transport', protocol: 'tcp', port, candidateType: 'relay', relayKind: 'sfu' })
      return
    }
    try {
      const report = await pc.getStats()
      let pairId = ''
      const pairs: Record<string, Record<string, unknown>> = {}
      const cands: Record<string, Record<string, unknown>> = {}
      report.forEach((raw) => {
        const r = raw as Record<string, unknown>
        if (typeof r.type !== 'string') return
        const id = typeof r.id === 'string' ? r.id : ''
        if (r.type === 'transport' && typeof r.selectedCandidatePairId === 'string') {
          pairId = r.selectedCandidatePairId
        } else if (r.type === 'candidate-pair' && id) {
          pairs[id] = r
          if (!pairId && (r.nominated === true || r.state === 'succeeded')) pairId = id
        } else if ((r.type === 'local-candidate' || r.type === 'remote-candidate') && id) {
          cands[id] = r
        }
      })
      const pair = pairs[pairId]
      if (!pair) return
      const local = cands[String(pair.localId ?? '')]
      const remote = cands[String(pair.remoteId ?? '')]
      if (!local) return
      const localType = String(local.candidateType ?? '').toLowerCase()
      const remoteType = String(remote.candidateType ?? '').toLowerCase()
      const route: CallRoute =
        localType === 'relay' || remoteType === 'relay' ? 'relay'
          : localType === 'host' && remoteType === 'host' ? 'lan'
            : 'p2p'
      this.emit({ route })
      const proto = String(local.protocol ?? '').toLowerCase()
      this.postCall({
        type: 'call.transport',
        protocol: proto === 'tcp' ? 'tcp' : proto === 'udp' ? 'udp' : '',
        port: typeof local.port === 'number' ? local.port : 0,
        candidateType: ['host', 'srflx', 'prflx', 'relay'].includes(localType) ? localType : '',
        relayKind: route === 'relay' ? 'turn' : 'none'
      })
    } catch {
      /* 统计读取失败不打断通话 */
    }
  }

  private armConnectingTimer(): void {
    if (this.connectingTimer) window.clearTimeout(this.connectingTimer)
    // 站点配置了 SFU：P2P/TURN 不用等满 30 秒，8 秒内连不上直接切服务器中转
    const budget = this.config?.sfuUrl ? SFU_FALLBACK_TIMEOUT_MS : CONNECTING_TIMEOUT_MS
    this.connectingTimer = window.setTimeout(() => {
      this.connectingTimer = undefined
      if (this.info.state !== 'connecting') return
      void this.fallbackToSfu()
    }, budget)
  }

  /** 主叫发出 offer 后等不到 answer（对端已在 SFU 模式时会忽略 offer），快速切 SFU。 */
  private armNoAnswerTimer(): void {
    if (this.noAnswerTimer) window.clearTimeout(this.noAnswerTimer)
    if (!this.config?.sfuUrl) return
    this.noAnswerTimer = window.setTimeout(() => {
      this.noAnswerTimer = undefined
      if (this.info.state !== 'connecting') return
      if (this.pc?.remoteDescription) return
      void this.fallbackToSfu()
    }, NO_ANSWER_TIMEOUT_MS)
  }

  private armIncomingTimer(): void {
    if (this.incomingTimer) window.clearTimeout(this.incomingTimer)
    this.incomingTimer = window.setTimeout(() => {
      this.incomingTimer = undefined
      if (this.info.state === 'incoming') this.finish('timeout')
    }, INCOMING_TIMEOUT_MS)
  }

  private async flushPendingIce(): Promise<void> {
    if (!this.pc?.remoteDescription) return
    while (this.pendingIce.length) {
      try { await this.pc.addIceCandidate(this.pendingIce.shift()!) } catch { /* 过期候选 */ }
    }
  }

  /** 主叫发起语音通话。 */
  async startCall(toUserId: number, convId: number, peerName = ''): Promise<void> {
    if ((this.info.state !== 'idle' && this.info.state !== 'ended') || this.starting) return
    if (this.endedTimer) { window.clearTimeout(this.endedTimer); this.endedTimer = undefined }
    this.starting = true
    // 立即给出「正在呼叫」反馈，避免等待麦克风与 ICE 配置期间按钮无响应
    const callId = crypto.randomUUID()
    this.emit({
      state: 'connecting',
      callId,
      peerId: toUserId,
      peerName,
      peerAvatar: '',
      isCaller: true,
      micOn: true,
      mediaType: 'audio',
      camOn: false,
      screenSharing: false,
      route: null,
      elapsed: 0,
      error: '',
      sfuRetrying: false,
      mediaPending: false
    })
    try {
      if (!(await this.getMedia())) return
      const cfg = await this.loadIceConfig()
      if (!cfg) { this.cleanup(); this.emit({ state: 'idle', error: this.info.error }); return }
      if (this.state.callId !== callId || this.state.state !== 'connecting') return
      this.config = cfg
      this.emit({ sfuRetrying: cfg.sfuMode })
      if (!cfg.sfuMode) this.createPC()
      this.armConnectingTimer()
      const frame: Record<string, unknown> = {
        type: 'call.invite',
        callId,
        toUserId,
        mediaType: 'audio'
      }
      if (convId > 0) frame.convId = convId
      if (!this.post(frame)) {
        this.cleanup()
        this.emit({ state: 'idle', callId: '' })
      }
    } finally {
      this.starting = false
    }
  }

  /** 被叫接听。 */
  async accept(): Promise<void> {
    if (this.info.state !== 'incoming' || this.accepting) return
    const target = this.info.callId
    this.accepting = true
    if (this.incomingTimer) { window.clearTimeout(this.incomingTimer); this.incomingTimer = undefined }
    // 点击接听立即切换界面，不等麦克风/ICE 配置
    this.emit({ state: 'connecting', sfuRetrying: false })
    try {
      if (!(await this.getMedia())) return
      const cfg = await this.loadIceConfig()
      if (this.state.state !== 'connecting' || this.state.callId !== target) { this.cleanup(); return }
      if (!cfg) {
        this.post({ type: 'call.reject', callId: target })
        this.cleanup()
        this.emit({ state: 'idle', callId: '' })
        return
      }
      this.config = cfg
      if (!cfg.sfuMode && !this.createPC()) {
        this.cleanup()
        this.emit({ state: 'idle', callId: '' })
        return
      }
      this.emit({ sfuRetrying: cfg.sfuMode })
      this.armConnectingTimer()
      if (!this.postCall({ type: 'call.accept' })) {
        this.cleanup()
        this.emit({ state: 'idle', callId: '' })
      }
    } finally {
      this.accepting = false
    }
  }

  reject(): void {
    if (this.info.state !== 'incoming') return
    this.postCall({ type: 'call.reject' })
    this.cleanup()
    this.emit({ state: 'idle', callId: '' })
  }

  hangup(reason = 'hangup'): void {
    if (this.info.callId && ['incoming', 'connecting', 'active'].includes(this.info.state)) {
      this.postCall({ type: 'call.hangup' })
    }
    this.cleanup()
    this.finish(reason)
  }

  toggleMic(): void {
    const next = !this.info.micOn
    this.localStream?.getAudioTracks().forEach((track) => { track.enabled = next })
    this.emit({ micOn: next })
  }

  /** 开启/关闭视频：通过服务端 call.switch 协商，与网页端双向兼容。 */
  toggleCamera(): void {
    if (this.info.state !== 'active' || this.info.mediaPending || this.switching) return
    this.emit({ mediaPending: true })
    void this.switchTo(this.info.mediaType === 'audio' ? 'video' : 'audio')
  }

  /** 屏幕共享：getDisplayMedia 取屏幕流并替换当前视频轨（P2P / SFU 通用）。 */
  async toggleScreenShare(): Promise<void> {
    if (this.info.state !== 'active' || this.info.mediaPending || this.switching) return
    if (this.info.screenSharing) {
      this.stopScreenShare()
      return
    }
    this.emit({ mediaPending: true })
    try {
      if (this.info.mediaType !== 'video') {
        await this.switchTo('video')
        // 等待 call.switched 完成媒体通道重建
        const started = Date.now()
        while (this.state.mediaType !== 'video' && Date.now() - started < 3000) {
          await new Promise((r) => window.setTimeout(r, 80))
        }
      }
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new DOMException('unsupported', 'NotSupportedError')
      }
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
      const track = display.getVideoTracks()[0]
      if (!track) {
        display.getTracks().forEach((t) => t.stop())
        return
      }
      this.screenStream = display
      track.addEventListener('ended', () => this.stopScreenShare())
      await this.replaceVideoTrack(track)
      this.emit({ screenSharing: true, camOn: false })
      this.notifyVideoState()
    } catch (err) {
      if (this.info.state === 'active' || this.info.state === 'connecting') {
        this.emit({ error: classifyMediaError(err) })
      }
    } finally {
      this.emit({ mediaPending: false })
    }
  }

  private stopScreenShare(): void {
    const screen = this.screenStream
    this.screenStream = null
    screen?.getTracks().forEach((t) => t.stop())
    const cam = this.localStream?.getVideoTracks()[0] ?? null
    void this.replaceVideoTrack(cam && cam.readyState === 'live' ? cam : null)
    this.emit({ screenSharing: false, camOn: Boolean(cam && cam.readyState === 'live' && this.info.mediaType === 'video') })
    this.notifyVideoState()
  }

  private activePeerConnection(): RTCPeerConnection | null {
    return this.pc ?? this.sfuPc
  }

  private async replaceVideoTrack(next: MediaStreamTrack | null): Promise<void> {
    const conn = this.activePeerConnection()
    if (!conn) return
    const sender = conn.getSenders().find((s) => s.track?.kind === 'video' || (s.track === null && next !== null))
    if (sender && 'replaceTrack' in sender) {
      try { await sender.replaceTrack(next) } catch { /* 忽略替换失败 */ }
      return
    }
    if (next && this.localStream) {
      try { conn.addTrack(next, this.localStream) } catch { /* 忽略 */ }
    }
  }

  private notifyVideoState(): void {
    if (this.info.state !== 'active') return
    this.postCall({
      type: 'call.video-state',
      video: this.info.screenSharing || (this.info.mediaType === 'video' && this.info.camOn)
    })
  }

  /** 发起语音 <-> 视频切换；服务端广播 call.switched 后双方各自重建媒体通道。 */
  private async switchTo(target: CallMediaType): Promise<void> {
    if (this.info.state !== 'active' || this.switching || target === this.info.mediaType) return
    this.switching = true
    this.postCall({ type: 'call.switch', mediaType: target })
    window.setTimeout(() => {
      this.switching = false
      if (this.info.mediaPending) this.emit({ mediaPending: false })
    }, 3000)
  }

  /** 收到 call.switched 后重建本地媒体与 WebRTC/SFU 通道。 */
  private async applySwitch(target: CallMediaType): Promise<void> {
    if (this.info.state !== 'active' && this.info.state !== 'connecting') return
    this.switchingMedia = true
    try {
      this.teardownMediaChannel()
      this.emit({ mediaType: target, camOn: target === 'video', screenSharing: false, route: null })
      if (target === 'video') {
        if (!(await this.getMedia(true))) return
      } else {
        this.localStream?.getVideoTracks().forEach((t) => {
          t.stop()
          this.localStream?.removeTrack(t)
        })
      }
      this.notifyVideoState()
    } finally {
      this.switchingMedia = false
    }
    // SFU 模式：等服务端随后下发新的 call.sfu 令牌再连（令牌若已先到，现在再启动）
    if (this.isSfuMode()) {
      this.maybeStartSfu()
      return
    }
    if (this.info.isCaller && this.info.state === 'active') {
      if (!this.createPC()) return
      try {
        const offer = await this.pc!.createOffer()
        await this.pc!.setLocalDescription(offer)
        this.postCall({ type: 'call.offer', sdp: JSON.stringify(offer) })
        this.armNoAnswerTimer()
      } catch {
        void this.fallbackToSfu()
      }
    } else {
      this.armConnectingTimer()
    }
  }

  /** 关闭当前媒体通道，保留通话状态与计时，用于切换媒体类型前重建。 */
  private teardownMediaChannel(): void {
    this.closeSfuSession()
    this.sfuToken = ''
    this.sfuStarted = false
    this.sfuAttempt = 0
    try { this.pc?.close() } catch { /* 忽略 */ }
    this.pc = null
    this.pendingIce.length = 0
    this.remoteStream = null
    const audioEl = document.getElementById('mc-voice-call-audio') as HTMLAudioElement | null
    const videoEl = document.getElementById('mc-voice-call-video') as HTMLVideoElement | null
    if (audioEl) audioEl.srcObject = null
    if (videoEl) videoEl.srcObject = null
  }

  onWsDisconnect(): void {
    if (this.info.state === 'idle') return
    this.cleanup()
    this.emit({ state: 'idle', callId: '' })
  }

  /** 收到 call.sfu 令牌且站点处于 SFU 模式时立即连 SFU（与网页端 maybeStartSfu 一致）。 */
  private maybeStartSfu(): void {
    if (this.switchingMedia) return
    if (this.info.state !== 'connecting' && this.info.state !== 'active') return
    if (!this.sfuToken || !this.config?.sfuUrl) return
    if (this.isSfuMode()) void this.fallbackToSfu(false)
  }

  /** 切换/兜底到 SFU 服务器中转：站点 SFU 模式直接连，P2P/TURN 不通时兜底。 */
  private fallbackToSfu(notifyPeer = true): void {
    if (this.sfuStarted) return
    if (this.info.state !== 'connecting' && this.info.state !== 'active') return
    const cfg = this.config
    if (!cfg?.sfuUrl || !this.sfuToken) {
      // 没有 SFU 可用，结束通话
      this.finish('error')
      return
    }
    if (this.connectingTimer) { window.clearTimeout(this.connectingTimer); this.connectingTimer = undefined }
    if (this.noAnswerTimer) { window.clearTimeout(this.noAnswerTimer); this.noAnswerTimer = undefined }
    if (this.disconnectTimer) { window.clearTimeout(this.disconnectTimer); this.disconnectTimer = undefined }
    this.sfuStarted = true
    this.emit({ sfuRetrying: true, route: null })
    // 对端可能仍在等 P2P，通知它一起切 SFU；双方都是 SFU 模式时无需通知
    if (notifyPeer) this.postCall({ type: 'call.diag', phase: 'retry', attempt: 1, reason: 'sfu' })
    void this.connectSfu()
  }

  /** SFU 连接（协议与网页端 sfu.ts 一致：{event,data}，SFU 主动下发 offer）。 */
  private async connectSfu(): Promise<void> {
    const cfg = this.config
    if (!cfg?.sfuUrl || !this.sfuToken || !this.localStream) return
    this.closeSfuSession()
    const abort = new AbortController()
    this.sfuAbort = abort
    const attemptNo = ++this.sfuAttempt
    let ws: WebSocket
    let pc: RTCPeerConnection
    try {
      ws = new WebSocket(sfuRoomUrl(cfg.sfuUrl, this.sfuToken))
      pc = new RTCPeerConnection({
        iceServers: cfg.iceServers,
        // SFU 有公网 host 候选，直连优先，TURN 仅兜底
        iceTransportPolicy: 'all'
      })
    } catch {
      this.onSfuFailure('ws')
      return
    }
    this.sfuWs = ws
    this.sfuPc = pc
    for (const track of this.localStream.getTracks()) pc.addTrack(track, this.localStream)
    const remote = new MediaStream()
    this.remoteStream = remote
    pc.ontrack = (e) => {
      const t = e.track
      if (t && !remote.getTracks().some((x) => x.id === t.id)) {
        remote.addTrack(t)
        t.addEventListener('ended', () => {
          try { remote.removeTrack(t) } catch { /* 已移除 */ }
        })
      }
      this.attachRemoteMedia()
    }
    pc.onicecandidate = (e) => {
      if (e.candidate && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ event: 'candidate', data: JSON.stringify(e.candidate) }))
      }
    }
    pc.onconnectionstatechange = () => {
      if (abort.signal.aborted) return
      if (pc.connectionState === 'connected') {
        if (this.sfuAttemptTimer) { window.clearTimeout(this.sfuAttemptTimer); this.sfuAttemptTimer = undefined }
        this.sfuAttempt = 0
        this.emit({ sfuRetrying: false, route: 'sfu', mediaPending: false })
        this.enterActive()
      } else if (pc.connectionState === 'failed') {
        this.onSfuFailure('ice')
      }
    }
    // SFU 信令通道断开后必须触发重连，否则已接通的通话会静默挂死
    ws.onerror = () => {
      if (!abort.signal.aborted && this.sfuAbort === abort) this.onSfuFailure('ws')
    }
    ws.onclose = () => {
      if (!abort.signal.aborted && this.sfuAbort === abort) this.onSfuFailure('ws')
    }
    ws.onmessage = (evt) => {
      let msg: SfuFrame
      try { msg = JSON.parse(String(evt.data)) as SfuFrame } catch { return }
      if (!msg?.event) return
      if (msg.event === 'offer') {
        const offer = safeParse<RTCSessionDescriptionInit>(msg.data)
        if (!offer) { this.onSfuFailure('sdp'); return }
        void pc.setRemoteDescription(offer).then(() => pc.createAnswer()).then((answer) =>
          pc.setLocalDescription(answer).then(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ event: 'answer', data: JSON.stringify(answer) }))
            }
          })
        ).catch(() => this.onSfuFailure('sdp'))
      } else if (msg.event === 'candidate') {
        const cand = safeParse<RTCIceCandidateInit>(msg.data)
        if (cand) void pc.addIceCandidate(cand).catch(() => { /* 过期候选 */ })
      }
    }
    // WebSocket 握手超时（防火墙丢包时 open/error 都不触发）
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => { cleanup(); reject(new Error('timeout')) }, 10_000)
      const onOpen = () => { cleanup(); resolve() }
      const onError = () => { cleanup(); reject(new Error('ws')) }
      const onAbort = () => { cleanup(); reject(new Error('abort')) }
      const cleanup = () => {
        window.clearTimeout(timer)
        ws.removeEventListener('open', onOpen)
        ws.removeEventListener('error', onError)
        abort.signal.removeEventListener('abort', onAbort)
      }
      ws.addEventListener('open', onOpen)
      ws.addEventListener('error', onError)
      abort.signal.addEventListener('abort', onAbort, { once: true })
    }).catch((err: Error) => {
      if (!abort.signal.aborted) this.onSfuFailure(err.message === 'timeout' ? 'timeout' : 'ws')
    })
    if (abort.signal.aborted) return
    this.sfuAttemptTimer = window.setTimeout(() => {
      this.sfuAttemptTimer = undefined
      if (pc.connectionState !== 'connected') this.onSfuFailure('timeout')
    }, SFU_ATTEMPT_TIMEOUT_MS)
    void attemptNo
  }

  private onSfuFailure(reason: RelayFailReason): void {
    if (this.sfuAbort?.signal.aborted) return
    if (this.info.state !== 'connecting' && this.info.state !== 'active') return
    // 同一次失败可能同时触发 ws.onerror / ws.onclose / 打开超时，只处理一次
    if (this.sfuRetryTimer) return
    if (this.sfuAttempt >= SFU_MAX_RETRIES) {
      this.emit({ error: `relayReason_${reason}` })
      this.finish('error')
      return
    }
    this.closeSfuSession()
    this.emit({ sfuRetrying: true })
    this.sfuRetryTimer = window.setTimeout(() => {
      this.sfuRetryTimer = undefined
      if (this.info.state === 'connecting' || this.info.state === 'active') void this.connectSfu()
    }, Math.min(300 * this.sfuAttempt, 1500))
  }

  private closeSfuSession(): void {
    if (this.sfuAbort) { this.sfuAbort.abort(); this.sfuAbort = null }
    if (this.sfuAttemptTimer) { window.clearTimeout(this.sfuAttemptTimer); this.sfuAttemptTimer = undefined }
    try { this.sfuWs?.close() } catch { /* 忽略 */ }
    try { this.sfuPc?.close() } catch { /* 忽略 */ }
    this.sfuWs = null
    this.sfuPc = null
  }

  /** 处理服务端下发的 call.* 帧。 */
  handleFrame(frame: Record<string, unknown>): void {
    const type = String(frame.type ?? '')
    if (!type.startsWith('call.') || type.startsWith('call.group.')) return
    // 来电不需要 callId；其余帧必须属于当前通话
    if (type !== 'call.incoming' && (!this.info.callId || frame.callId !== this.info.callId)) return

    switch (type) {
      case 'call.incoming': {
        if (Number(frame.fromUserId) === this.selfId()) return
        if (this.info.state !== 'idle' && this.info.state !== 'ended') {
          this.post({ type: 'call.reject', callId: frame.callId })
          return
        }
        if (this.endedTimer) { window.clearTimeout(this.endedTimer); this.endedTimer = undefined }
        this.emit({
          state: 'incoming',
          callId: String(frame.callId ?? ''),
          peerId: Number(frame.fromUserId ?? 0),
          peerName: String(frame.nickname ?? ''),
          peerAvatar: String(frame.avatar ?? ''),
          isCaller: false,
          micOn: true,
          mediaType: 'audio',
          camOn: false,
          screenSharing: false,
          route: null,
          elapsed: 0,
          error: '',
          sfuRetrying: false,
          mediaPending: false
        })
        this.armIncomingTimer()
        break
      }
      case 'busy':
        this.cleanup()
        this.emit({ state: 'idle', callId: '', error: 'busy' })
        break
      case 'rejected':
        this.cleanup()
        this.emit({ state: 'idle', callId: '', error: 'rejected' })
        break
      case 'call.sfu':
        if (typeof frame.token === 'string' && frame.token) {
          this.sfuToken = frame.token
          this.maybeStartSfu()
        }
        break
      case 'call.switched': {
        const target: CallMediaType = frame.mediaType === 'video' ? 'video' : 'audio'
        this.switching = false
        if (target !== this.info.mediaType) void this.applySwitch(target)
        else this.emit({ mediaPending: false })
        break
      }
      case 'call.diag':
        // 对端已切 SFU 或 SFU 重试中，本端同步切换，避免一端 SFU、一端等待 P2P
        if (frame.fromUserId !== this.selfId() && frame.phase === 'retry' &&
            (frame.reason === 'sfu' || this.info.state === 'connecting')) {
          void this.fallbackToSfu(false)
        }
        break
      case 'call.accepted':
        if (this.incomingTimer) { window.clearTimeout(this.incomingTimer); this.incomingTimer = undefined }
        if (this.info.state !== 'connecting') break
        // 站点开启强制中继且配置了 SFU：与网页端一致，不发 P2P offer，等 call.sfu 令牌直接连 SFU
        if (this.isSfuMode()) break
        if (!this.createPC()) break
        void (async () => {
          try {
            const offer = await this.pc!.createOffer()
            await this.pc!.setLocalDescription(offer)
            if (!this.postCall({ type: 'call.offer', sdp: JSON.stringify(offer) })) this.finish('error')
            else this.armNoAnswerTimer()
          } catch {
            void this.fallbackToSfu()
          }
        })()
        break
      case 'call.offer': {
        if (!this.pc) break
        const remote = safeParse<RTCSessionDescriptionInit>(frame.sdp)
        if (!remote) { this.finish('error'); break }
        void (async () => {
          try {
            await this.pc!.setRemoteDescription(remote)
            await this.flushPendingIce()
            const answer = await this.pc!.createAnswer()
            await this.pc!.setLocalDescription(answer)
            if (!this.postCall({ type: 'call.answer', sdp: JSON.stringify(answer) })) this.finish('error')
          } catch {
            void this.fallbackToSfu()
          }
        })()
        break
      }
      case 'call.answer': {
        if (!this.pc) break
        if (this.noAnswerTimer) { window.clearTimeout(this.noAnswerTimer); this.noAnswerTimer = undefined }
        const remote = safeParse<RTCSessionDescriptionInit>(frame.sdp)
        if (!remote) { this.finish('error'); break }
        void this.pc.setRemoteDescription(remote).then(() => this.flushPendingIce()).catch(() => void this.fallbackToSfu())
        break
      }
      case 'call.ice': {
        const candidate = safeParse<RTCIceCandidateInit>(frame.candidate)
        if (!candidate) break
        if (this.pc?.remoteDescription) void this.pc.addIceCandidate(candidate).catch(() => {})
        else this.pendingIce.push(candidate)
        break
      }
      case 'call.ended': {
        const reason = String(frame.reason ?? '')
        if (reason === 'accepted-elsewhere') {
          this.cleanup()
          this.emit({ state: 'idle', callId: '' })
          break
        }
        this.cleanup()
        this.finish(reason)
        break
      }
    }
  }

  private finish(reason: string): void {
    this.cleanup()
    this.emit({ state: 'ended', callId: '', elapsed: this.info.elapsed, mediaPending: false })
    if (this.endedTimer) window.clearTimeout(this.endedTimer)
    const label = reason && reason !== 'hangup' ? `${reason}` : ''
    // 与客户端其它提示一致：错误提示保留 15 秒，正常挂断短暂展示后回到 idle
    const holdMs = label ? 15_000 : 1800
    this.endedTimer = window.setTimeout(() => {
      this.endedTimer = undefined
      if (this.info.state === 'ended') this.emit({ state: 'idle', error: '' })
    }, holdMs)
    if (label) this.emit({ error: label })
  }

  private cleanup(): void {
    if (this.incomingTimer) { window.clearTimeout(this.incomingTimer); this.incomingTimer = undefined }
    if (this.connectingTimer) { window.clearTimeout(this.connectingTimer); this.connectingTimer = undefined }
    if (this.noAnswerTimer) { window.clearTimeout(this.noAnswerTimer); this.noAnswerTimer = undefined }
    if (this.disconnectTimer) { window.clearTimeout(this.disconnectTimer); this.disconnectTimer = undefined }
    if (this.elapsedTimer) { window.clearInterval(this.elapsedTimer); this.elapsedTimer = undefined }
    if (this.usageTimer) { window.clearInterval(this.usageTimer); this.usageTimer = undefined }
    if (this.routeTimer) { window.clearInterval(this.routeTimer); this.routeTimer = undefined }
    if (this.sfuRetryTimer) { window.clearTimeout(this.sfuRetryTimer); this.sfuRetryTimer = undefined }
    this.reportUsage()
    this.reportedSeconds = this.info.elapsed
    this.closeSfuSession()
    this.sfuToken = ''
    this.sfuStarted = false
    this.sfuAttempt = 0
    this.screenStream?.getTracks().forEach((t) => t.stop())
    this.screenStream = null
    this.localStream?.getTracks().forEach((t) => t.stop())
    this.localStream = null
    this.remoteStream = null
    this.switching = false
    try { this.pc?.close() } catch { /* 忽略 */ }
    this.pc = null
    this.pendingIce.length = 0
    this.config = null
    const audioEl = document.getElementById('mc-voice-call-audio') as HTMLAudioElement | null
    const videoEl = document.getElementById('mc-voice-call-video') as HTMLVideoElement | null
    if (audioEl) audioEl.srcObject = null
    if (videoEl) videoEl.srcObject = null
    this.emit({ route: null, sfuRetrying: false, mediaPending: false, mediaType: 'audio', camOn: false, screenSharing: false })
  }

  destroy(): void {
    if (this.info.callId) this.postCall({ type: 'call.hangup' })
    this.cleanup()
    this.emit({ state: 'idle', callId: '' })
  }
}
