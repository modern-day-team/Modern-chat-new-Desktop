/**
 * 群语音通话引擎（与网页端 GroupCallOverlay.vue 的 call.group.* 信令一致）。
 *
 * 媒体为全员 mesh 音频：约定 userId 较小的一方发起 offer，避免协商冲突；
 * 任意成员直连失败时广播 call.group.relay，全员重建连接并强制 relay 候选（TURN 中转）。
 * 群聊仅支持语音，不支持视频。
 */
import { classifyMediaError, fetchGroupCallConfig, type IceServer } from './call'

export type GroupCallState = 'idle' | 'incoming' | 'active' | 'ended'

export interface GroupCallMember {
  userId: number
  nickname?: string
  avatar?: string
}

export interface GroupCallInfo {
  state: GroupCallState
  callId: string
  convId: number
  convName: string
  inviterName: string
  members: GroupCallMember[]
  micOn: boolean
  relayOnly: boolean
  elapsed: number
  error: string
}

export interface GroupCallEngineOptions {
  sendFrame: (frame: Record<string, unknown>) => boolean
  selfId: () => number
  onChange: (info: GroupCallInfo) => void
}

const EMPTY: GroupCallInfo = {
  state: 'idle',
  callId: '',
  convId: 0,
  convName: '',
  inviterName: '',
  members: [],
  micOn: true,
  relayOnly: false,
  elapsed: 0,
  error: ''
}

function safeParse<T>(raw: unknown): T | null {
  if (typeof raw !== 'string' || !raw) return null
  try { return JSON.parse(raw) as T } catch { return null }
}

export class GroupCallEngine {
  private sendFrame: (frame: Record<string, unknown>) => boolean
  private selfId: () => number
  private onChange: (info: GroupCallInfo) => void
  private info: GroupCallInfo = { ...EMPTY }
  private localStream: MediaStream | null = null
  private iceServers: IceServer[] = []
  private forceRelay = false
  private relayOnly = false
  private peers = new Map<number, RTCPeerConnection>()
  private offered = new Set<number>()
  private pendingIce = new Map<number, RTCIceCandidateInit[]>()
  private audioEls = new Map<number, HTMLAudioElement>()
  private elapsedTimer: number | undefined
  private endedTimer: number | undefined
  private starting = false

  constructor(options: GroupCallEngineOptions) {
    this.sendFrame = options.sendFrame
    this.selfId = options.selfId
    this.onChange = options.onChange
  }

  get state(): GroupCallInfo {
    return this.info
  }

  private emit(patch: Partial<GroupCallInfo> = {}): void {
    this.info = { ...this.info, ...patch }
    this.onChange({ ...this.info })
  }

  private post(frame: Record<string, unknown>): boolean {
    return this.sendFrame(frame)
  }

  private postCall(frame: Record<string, unknown>): boolean {
    return this.post({ ...frame, callId: this.info.callId })
  }

  private isOfferer(userId: number): boolean {
    return this.selfId() < userId
  }

  private async getMedia(): Promise<boolean> {
    if (this.localStream) return true
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new DOMException('unsupported', 'NotSupportedError')
      }
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      })
      return true
    } catch (err) {
      this.emit({ error: classifyMediaError(err), state: 'idle' })
      return false
    }
  }

  private bindRemoteAudio(userId: number, stream: MediaStream): void {
    let el = this.audioEls.get(userId)
    if (!el) {
      el = document.createElement('audio')
      el.autoplay = true
      el.setAttribute('playsinline', '')
      el.style.display = 'none'
      el.dataset.groupCallUser = String(userId)
      document.body.appendChild(el)
      this.audioEls.set(userId, el)
    }
    if (el.srcObject !== stream) {
      el.srcObject = stream
      void el.play().catch(() => { /* 自动播放受限 */ })
    }
  }

  private createPeer(userId: number): RTCPeerConnection | null {
    const existing = this.peers.get(userId)
    if (existing) return existing
    if (typeof RTCPeerConnection === 'undefined') {
      this.emit({ error: 'unsupported', state: 'idle' })
      return null
    }
    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      ...(this.forceRelay || this.relayOnly ? { iceTransportPolicy: 'relay' as RTCIceTransportPolicy } : {})
    })
    this.peers.set(userId, pc)
    for (const track of this.localStream?.getTracks() ?? []) {
      if (!pc.getSenders().some((s) => s.track === track)) pc.addTrack(track, this.localStream!)
    }
    pc.onicecandidate = (e) => {
      if (e.candidate && this.info.state === 'active') {
        this.postCall({
          type: 'call.group.cand',
          toUserId: userId,
          candidate: JSON.stringify(e.candidate)
        })
      }
    }
    pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track])
      this.bindRemoteAudio(userId, stream)
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') this.pendingIce.delete(userId)
      else if (pc.connectionState === 'failed' && !this.relayOnly) {
        this.relayOnly = true
        this.postCall({ type: 'call.group.relay' })
        this.applyForceRelayToAll()
      }
    }
    return pc
  }

  private async flushPendingIce(userId: number, pc: RTCPeerConnection): Promise<void> {
    const list = this.pendingIce.get(userId)
    if (!list?.length) return
    this.pendingIce.delete(userId)
    for (const cand of list) {
      try { await pc.addIceCandidate(cand) } catch { /* 过期候选 */ }
    }
  }

  private async offerToMember(userId: number): Promise<void> {
    if (this.offered.has(userId)) return
    this.offered.add(userId)
    const pc = this.createPeer(userId)
    if (!pc) return
    try {
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      this.postCall({ type: 'call.group.offer', toUserId: userId, sdp: JSON.stringify(offer) })
    } catch {
      this.offered.delete(userId)
    }
  }

  private applyForceRelayToAll(): void {
    this.relayOnly = true
    this.offered.clear()
    for (const pc of this.peers.values()) {
      try { pc.close() } catch { /* 忽略 */ }
    }
    this.peers.clear()
    this.pendingIce.clear()
    this.emit({ relayOnly: true })
    for (const m of this.info.members) {
      if (m.userId !== this.selfId() && this.isOfferer(m.userId)) void this.offerToMember(m.userId)
    }
  }

  /** 发起或接受群语音通话；接受邀请时传服务端的 callId。 */
  async startGroupCall(convId: number, convName: string, callId = ''): Promise<void> {
    if ((this.info.state !== 'idle' && this.info.state !== 'ended' && this.info.state !== 'incoming') || this.starting) return
    this.starting = true
    const id = callId || (globalThis.crypto?.randomUUID?.() ?? `gc-${Date.now()}`)
    // 立即展示通话界面，麦克风与 ICE 配置在后台准备
    this.emit({
      state: 'active',
      callId: id,
      convId,
      convName,
      inviterName: '',
      members: [{ userId: this.selfId() }],
      micOn: true,
      relayOnly: false,
      elapsed: 0,
      error: ''
    })
    try {
      if (!(await this.getMedia())) return
      const cfg = await fetchGroupCallConfig()
      if (!cfg) {
        this.emit({ error: 'relayBlockReason_config_unreachable', state: 'idle' })
        this.cleanup()
        return
      }
      if (this.state.callId !== id || this.state.state !== 'active') return
      this.iceServers = cfg.iceServers
      this.forceRelay = cfg.forceRelay
      this.relayOnly = false
      if (!this.postCall({ type: 'call.group.join', convId, mediaType: 'audio' })) {
        this.finish('error')
        return
      }
      this.startTimers()
    } finally {
      this.starting = false
    }
  }

  private startTimers(): void {
    if (this.elapsedTimer) window.clearInterval(this.elapsedTimer)
    this.elapsedTimer = window.setInterval(() => {
      this.emit({ elapsed: this.info.elapsed + 1 })
    }, 1000)
  }

  toggleMic(): void {
    const next = !this.info.micOn
    this.localStream?.getAudioTracks().forEach((t) => { t.enabled = next })
    this.emit({ micOn: next })
  }

  leave(): void {
    if (this.info.callId && this.info.state === 'active') this.postCall({ type: 'call.group.leave' })
    this.finish('')
  }

  onWsDisconnect(): void {
    if (this.info.state === 'idle') return
    this.cleanup()
    this.emit({ state: 'idle', callId: '' })
  }

  /** 处理 call.group.* 帧。 */
  handleFrame(frame: Record<string, unknown>): void {
    const type = String(frame.type ?? '')
    if (!type.startsWith('call.group.')) return
    if (type === 'call.group.invite') {
      if (Number(frame.inviterId) === this.selfId()) return
      if (this.info.state === 'active') return
      if (this.endedTimer) { window.clearTimeout(this.endedTimer); this.endedTimer = undefined }
      this.emit({
        state: 'incoming',
        callId: String(frame.callId ?? ''),
        convId: Number(frame.convId ?? 0),
        convName: String(frame.convName ?? '群聊'),
        inviterName: String(frame.inviterName ?? ''),
        members: [],
        elapsed: 0,
        error: ''
      })
      return
    }
    if (!this.info.callId || frame.callId !== this.info.callId) return

    switch (type) {
      case 'call.group.state': {
        const members = Array.isArray(frame.members) ? (frame.members as GroupCallMember[]) : []
        this.emit({ members })
        if (!members.some((m) => m.userId === this.selfId())) return
        for (const uid of Array.from(this.peers.keys())) {
          if (!members.some((m) => m.userId === uid)) {
            try { this.peers.get(uid)?.close() } catch { /* 忽略 */ }
            this.peers.delete(uid)
            this.pendingIce.delete(uid)
            this.offered.delete(uid)
            this.audioEls.get(uid)?.remove()
            this.audioEls.delete(uid)
          }
        }
        for (const m of members) {
          if (m.userId !== this.selfId() && this.isOfferer(m.userId)) void this.offerToMember(m.userId)
        }
        break
      }
      case 'call.group.peer': {
        const from = Number(frame.fromUserId ?? 0)
        if (!from || from === this.selfId()) return
        const pc = this.createPeer(from)
        if (!pc) return
        const kind = String(frame.peerType ?? '')
        void (async () => {
          try {
            if (kind === 'offer') {
              const sdp = safeParse<RTCSessionDescriptionInit>(frame.sdp)
              if (!sdp) return
              for (const track of this.localStream?.getTracks() ?? []) {
                if (!pc.getSenders().some((s) => s.track === track)) pc.addTrack(track, this.localStream!)
              }
              await pc.setRemoteDescription(sdp)
              await this.flushPendingIce(from, pc)
              const answer = await pc.createAnswer()
              await pc.setLocalDescription(answer)
              this.postCall({ type: 'call.group.answer', toUserId: from, sdp: JSON.stringify(answer) })
            } else if (kind === 'answer') {
              const sdp = safeParse<RTCSessionDescriptionInit>(frame.sdp)
              if (!sdp) return
              await pc.setRemoteDescription(sdp)
              await this.flushPendingIce(from, pc)
            } else if (kind === 'cand') {
              const cand = safeParse<RTCIceCandidateInit>(frame.candidate)
              if (!cand) return
              if (pc.remoteDescription) await pc.addIceCandidate(cand)
              else {
                const list = this.pendingIce.get(from) ?? []
                list.push(cand)
                this.pendingIce.set(from, list)
              }
            }
          } catch { /* 过期 SDP/候选忽略 */ }
        })()
        break
      }
      case 'call.group.relay': {
        if (this.relayOnly) return
        this.applyForceRelayToAll()
        break
      }
      case 'call.group.ended': {
        this.finish('')
        break
      }
      case 'call.busy': {
        this.emit({ error: 'busy' })
        this.finish('busy')
        break
      }
    }
  }

  private finish(reason: string): void {
    this.cleanup()
    this.emit({ state: 'ended', callId: '', elapsed: this.info.elapsed })
    if (this.endedTimer) window.clearTimeout(this.endedTimer)
    const holdMs = reason ? 15_000 : 1200
    this.endedTimer = window.setTimeout(() => {
      this.endedTimer = undefined
      if (this.info.state === 'ended') this.emit({ state: 'idle', error: '' })
    }, holdMs)
    if (reason) this.emit({ error: reason })
  }

  private cleanup(): void {
    if (this.elapsedTimer) { window.clearInterval(this.elapsedTimer); this.elapsedTimer = undefined }
    this.localStream?.getTracks().forEach((t) => t.stop())
    this.localStream = null
    for (const pc of this.peers.values()) {
      try { pc.close() } catch { /* 忽略 */ }
    }
    this.peers.clear()
    this.offered.clear()
    this.pendingIce.clear()
    for (const el of this.audioEls.values()) {
      el.srcObject = null
      el.remove()
    }
    this.audioEls.clear()
    this.relayOnly = false
  }

  destroy(): void {
    if (this.info.callId && this.info.state === 'active') this.postCall({ type: 'call.group.leave' })
    this.cleanup()
    this.emit({ state: 'idle', callId: '' })
  }
}
