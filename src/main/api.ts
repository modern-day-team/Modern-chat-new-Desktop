import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { statSync } from 'node:fs'
import { basename } from 'node:path'
import { loadCore, type CoreApi } from './core'
import { startWs, stopWs } from './ws'

export interface Session {
  token: string
  user: Record<string, unknown> | null
}

export interface ApiRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  body?: unknown
  query?: Record<string, string | number | undefined>
  skipAuth?: boolean
  headers?: Record<string, string>
}

export interface ApiResult {
  ok: boolean
  status: number
  data: unknown
  error?: string
}

function coreOrThrow(): CoreApi {
  const core = loadCore()
  if (!core) throw new Error('Rust 内核 DLL 未加载')
  return core
}

export function registerApiHandlers(): void {
  const core = coreOrThrow()
  core.setStorageDir(app.getPath('userData'))
  const cacheFiles = new Set<string>()

  ipcMain.handle('api:request', async (_event, req: ApiRequest): Promise<ApiResult> => {
    const session = core.loadSession()
    const raw = await core.apiRequest({
      method: req.method,
      path: req.path,
      query: req.query,
      body: req.body,
      token: req.skipAuth ? '' : session?.token ?? '',
      skipAuth: req.skipAuth ? 1 : 0
    })
    try {
      return JSON.parse(raw) as ApiResult
    } catch {
      return { ok: false, status: 0, data: null, error: '内核返回了无法解析的结果' }
    }
  })

  function cacheName(key: string | number): string | null {
    const session = core.loadSession()
    const uid = (session?.user as Record<string, unknown> | null)?.id
    if (typeof uid !== 'number' || uid <= 0) return null
    if (key === 'convs') return `msg-cache/${uid}-convs.json`
    if (key === 'read') return `msg-cache/${uid}-read.json`
    if (!Number.isInteger(key) || Number(key) <= 0) return null
    return `msg-cache/${uid}-${key}.json`
  }

  ipcMain.handle('msgcache:get', (_event, key: number | 'convs' | 'read') => {
    const name = cacheName(key)
    if (!name) return null
    const raw = core.readFile(name)
    if (!raw) return null
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  })

  ipcMain.handle('msgcache:set', (_event, key: number | 'convs' | 'read', payload: unknown) => {
    const name = cacheName(key)
    if (!name) return false
    try {
      const ok = core.writeFile(name, JSON.stringify(payload)) === 0
      if (ok) cacheFiles.add(name)
      return ok
    } catch {
      return false
    }
  })

  ipcMain.handle('session:get', () => core.loadSession())
  ipcMain.handle('session:set', (_event, session: Session | null) => {
    core.saveSession(session)
    if (session?.token) {
      startWs(session.token)
    } else {
      // 退出登录时清除本地消息缓存，防止跨账号残留
      for (const name of cacheFiles) core.removeFile(name)
      cacheFiles.clear()
      stopWs()
    }
  })

  const uploadFilters: Record<string, Electron.FileFilter[]> = {
    video: [{ name: '视频', extensions: ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi'] }],
    image: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
    audio: [{ name: '音频', extensions: ['webm', 'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'] }],
    file: [{ name: '所有文件', extensions: ['*'] }]
  }

  interface RawResponse {
    ok: boolean
    status: number
    data: unknown
    error: string
  }

  function parseRawResponse(raw: string): RawResponse {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      if ('data' in parsed) {
        return {
          ok: Boolean(parsed.ok),
          status: Number(parsed.status),
          data: parsed.data,
          error: typeof parsed.error === 'string' ? parsed.error : ''
        }
      }
      const status = Number(parsed.status)
      const body = String(parsed.body ?? '')
      let data: unknown = null
      let error = ''
      try {
        data = JSON.parse(body)
        const errObj = data as { error?: unknown } | null
        if (errObj && typeof errObj.error === 'string') error = errObj.error
      } catch {
        error = body
      }
      return { ok: Boolean(parsed.ok), status, data, error }
    } catch {
      return { ok: false, status: 0, data: null, error: '上传返回无法解析' }
    }
  }

  function parseUpload(raw: string, name: string, kind: string) {
    const parsed = parseRawResponse(raw)
    if (!parsed.ok) return { ok: false, error: parsed.error || `上传失败（${parsed.status}）` }
    const d = parsed.data as { url?: string; size?: number } | null
    if (!d?.url) return { ok: false, error: '服务端未返回文件地址' }
    return { ok: true, url: d.url, size: d.size, name, kind }
  }

  // 单文件大小上限与中转回退开关来自服务端系统设置 GET /api/site，主进程只缓存一次
  interface SiteLimits {
    image: number
    video: number
    audio: number
    file: number
    relayFallback: boolean
  }
  let siteLimits: SiteLimits | null = null
  let siteLimitsFlight: Promise<SiteLimits> | null = null
  function getSiteLimits(): Promise<SiteLimits> {
    if (siteLimits) return Promise.resolve(siteLimits)
    if (siteLimitsFlight) return siteLimitsFlight
    siteLimitsFlight = (async () => {
      try {
        const raw = await core.apiRequest({ method: 'GET', path: '/site', skipAuth: 1 })
        const parsed = JSON.parse(raw) as ApiResult
        const d = parsed.data as Record<string, unknown> | null
        const num = (v: unknown, fallback: number) =>
          typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback
        siteLimits = {
          image: num(d?.maxImageMB, 8),
          video: num(d?.maxVideoMB, 80),
          audio: num(d?.maxAudioMB, 5),
          file: num(d?.maxFileMB, 20),
          relayFallback: d?.uploadRelayFallback === true
        }
      } catch {
        siteLimits = { image: 8, video: 80, audio: 5, file: 20, relayFallback: false }
      }
      return siteLimits!
    })()
    return siteLimitsFlight
  }

  async function checkSizeLimit(size: number, kind: string): Promise<string | null> {
    const limits = await getSiteLimits()
    const limitMB = (limits as unknown as Record<string, number>)[kind] ?? limits.file
    if (size > limitMB * 1024 * 1024) {
      return `文件超过服务器限制（${limitMB} MB），已拒绝上传`
    }
    return null
  }

  let currentUploadToken = ''
  let uploadPoller: ReturnType<typeof setInterval> | null = null
  const pendingUploads = new Map<string, { resolve: (v: string) => void; name: string; kind: string }>()

  function runUploadRaw(
    token: string,
    name: string,
    kind: string,
    start: () => number
  ): Promise<string> {
    return new Promise((resolve) => {
      pendingUploads.set(token, { resolve, name, kind })
      currentUploadToken = token
      const code = start()
      if (code !== 0) {
        const state = core.uploadProgress()
        pendingUploads.delete(token)
        resolve(state.result || '{}')
        return
      }
      if (uploadPoller) return
      uploadPoller = setInterval(() => {
        const state = core.uploadProgress()
        const tokenNow = currentUploadToken
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('upload:progress', {
              token: tokenNow,
              sent: state.sent,
              total: state.total,
              percent: state.total > 0 ? Math.min(100, Math.round((state.sent / state.total) * 100)) : 0
            })
          }
        }
        if (!state.active) {
          if (uploadPoller) clearInterval(uploadPoller)
          uploadPoller = null
          const pending = pendingUploads.get(tokenNow)
          if (pending) {
            pendingUploads.delete(tokenNow)
            pending.resolve(state.result || '{}')
          }
        }
      }, 100)
    })
  }

  function runUpload(
    token: string,
    name: string,
    kind: string,
    start: () => number
  ): Promise<unknown> {
    return runUploadRaw(token, name, kind, start).then((raw) => parseUpload(raw, name, kind))
  }

  // 与服务端 PresignKey 的类型白名单保持一致
  const DIRECT_MIME: Record<string, string> = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/opus', '.wav': 'audio/wav',
    '.webm': 'video/webm', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v',
    '.pdf': 'application/pdf', '.zip': 'application/zip', '.txt': 'text/plain', '.json': 'application/json'
  }
  const DIRECT_KINDS = new Set(['image', 'audio', 'sticker', 'file', 'video'])

  interface PresignResponse {
    supported: boolean
    kind?: string
    key?: string
    publicUrl?: string
    contentType?: string
    method?: 'POST' | 'PUT'
    postUrl?: string
    postFields?: Record<string, string>
    uploadUrl?: string
    reason?: 'local_storage' | 'presign_failed'
  }

  function contentTypeOf(name: string, kind: string, mime?: string): string {
    const ext = name.includes('.') ? `.${name.split('.').pop()!.toLowerCase()}` : ''
    const declared = (mime ?? '').split(';')[0].trim().toLowerCase()
    if (ext === '.webm') {
      return kind === 'audio' ? 'audio/webm' : declared === 'audio/webm' ? 'audio/webm' : 'video/webm'
    }
    if (declared === 'audio/webm' || declared === 'video/webm') return declared
    return DIRECT_MIME[ext] ?? declared ?? 'application/octet-stream'
  }

  type UploadSource = { filePath: string; base64?: string } | { filePath?: string; base64: string }

  /** 优先走对象存储直传；仅在本地存储或后台允许回退时才走服务器中转。 */
  async function performUpload(
    token: string,
    name: string,
    kind: string,
    size: number,
    source: UploadSource,
    mime?: string
  ): Promise<unknown> {
    const runRelay = () => runUpload(token, name, kind, () => source.filePath
      ? core.startUploadFile(source.filePath, kind, name)
      : core.startUploadBytes(source.base64 ?? '', kind, name))

    const auth = core.loadSession()?.token ?? ''
    const contentType = contentTypeOf(name, kind, mime)
    const relayAllowed = (await getSiteLimits()).relayFallback

    let presign: PresignResponse | null = null
    let presignError = ''
    let presignStatus = 0
    if (auth && DIRECT_KINDS.has(kind)) {
      const raw = await core.apiRequest({
        method: 'POST',
        path: '/upload/presign',
        token: auth,
        body: { kind, name, size, contentType }
      })
      const parsed = parseRawResponse(raw)
      presignStatus = parsed.status
      if (parsed.ok) {
        const payload = parsed.data as (PresignResponse & { data?: PresignResponse }) | null
        presign = payload?.data && typeof payload.data === 'object' ? payload.data : payload
      } else if (parsed.status !== 401) {
        presignError = parsed.error || `获取直传凭据失败（${parsed.status}）`
      }
    }

    if (presignStatus === 401) {
      return { ok: false, error: '登录已失效，请重新登录后再上传' }
    }

    if (presign?.supported) {
      const method = presign.method ?? (presign.postUrl && presign.postFields ? 'POST' : undefined)
      const startDirect = (opts: { mode: 'POST' | 'PUT'; url: string; fieldsJson?: string }) =>
        runUploadRaw(token, name, kind, () => core.startDirectUpload({
          mode: opts.mode,
          url: opts.url,
          fieldsJson: opts.fieldsJson,
          filePath: source.filePath,
          base64: source.base64,
          filename: name,
          contentType: presign?.contentType || contentType
        }))

      let directError = ''
      if (method === 'POST' && presign.postUrl && presign.postFields && presign.publicUrl) {
        // POST policy 已签 content-length-range，直传 2xx 即完成，无需再 confirm
        const res = parseRawResponse(await startDirect({
          mode: 'POST',
          url: presign.postUrl,
          fieldsJson: JSON.stringify(presign.postFields)
        }))
        if (res.ok) return { ok: true, url: presign.publicUrl, size, name, kind }
        directError = res.error || `对象存储直传失败（${res.status}）`
      } else if ((method === 'PUT' || presign.uploadUrl) && presign.uploadUrl && presign.key) {
        const res = parseRawResponse(await startDirect({ mode: 'PUT', url: presign.uploadUrl }))
        if (res.ok) {
          // PUT 预签名不绑定大小，必须由服务端 confirm 做 HEAD 核验并返回最终 URL
          const raw = await core.apiRequest({
            method: 'POST',
            path: '/upload/confirm',
            token: auth,
            body: { kind, key: presign.key, size }
          })
          const c = parseRawResponse(raw)
          if (!c.ok) return { ok: false, error: c.error || '直传确认失败' }
          const payload = c.data as { url?: string; size?: number; data?: { url?: string; size?: number } } | null
          const d = payload?.data && typeof payload.data === 'object' ? payload.data : payload
          if (!d?.url) return { ok: false, error: '服务端未返回文件地址' }
          return { ok: true, url: d.url, size: d.size ?? size, name, kind }
        }
        directError = res.error || `对象存储直传失败（${res.status}）`
      } else {
        directError = '对象存储直传凭据不完整'
      }
      if (!relayAllowed) {
        return { ok: false, error: `对象存储直传失败：${directError}` }
      }
      return runRelay()
    }

    // 仅本地磁盘存储允许静默中转；已配对象存储但签名失败时不静默回退
    if (presign?.reason !== 'local_storage' && !relayAllowed) {
      const reason = presignError || (presign?.reason === 'presign_failed'
        ? '对象存储签名失败'
        : '获取直传凭据失败')
      return { ok: false, error: `${reason}；如需服务器中转请在后台开启「上传失败时允许服务器中转」` }
    }
    return runRelay()
  }

  ipcMain.handle('upload:choose', async (event, kind: string) => {
    const k = uploadFilters[kind] ? kind : 'file'
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      title: '选择要发送的文件',
      properties: ['openFile'],
      filters: uploadFilters[k]
    }
    const chosen = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (chosen.canceled || !chosen.filePaths.length) return { ok: false, canceled: true }
    const path = chosen.filePaths[0]
    const name = basename(path)
    let size = 0
    try { size = statSync(path).size } catch { /* 交给后续读取 */ }
    return { ok: true, path, name, size, kind: k, limitError: await checkSizeLimit(size, k) }
  })

  ipcMain.handle('upload:path', async (_event, payload: { path: string; kind: string; token?: string; mime?: string }) => {
    const k = uploadFilters[payload?.kind] ? payload.kind : 'file'
    const path = payload?.path ?? ''
    if (!path) return { ok: false, error: '文件路径为空' }
    const name = basename(path)
    let size = 0
    try { size = statSync(path).size } catch { return { ok: false, error: '无法读取文件' } }
    const limitErr = await checkSizeLimit(size, k)
    if (limitErr) return { ok: false, error: `${name}：${limitErr}` }
    return performUpload(payload.token || name, name, k, size, { filePath: path }, payload.mime)
  })

  ipcMain.handle('upload:blob', async (_event, payload: { base64: string; kind: string; filename: string; token?: string; mime?: string }) => {
    const k = uploadFilters[payload?.kind] ? payload.kind : 'audio'
    const name = (payload?.filename || 'voice.webm').slice(0, 180)
    const base64 = payload?.base64 ?? ''
    const size = Math.floor(base64.length * 3 / 4)
    const limitErr = await checkSizeLimit(size, k)
    if (limitErr) return { ok: false, error: `${name}：${limitErr}` }
    return performUpload(payload.token || name, name, k, size, { base64 }, payload.mime)
  })

  ipcMain.handle('settings:get', () => core.loadSettings())
  ipcMain.handle('settings:set', (_event, patch: Record<string, unknown>) => {
    const current = core.loadSettings()
    core.saveSettings({ ...current, ...patch })
    return core.loadSettings()
  })
}
