import { join } from 'node:path'
import { app } from 'electron'
import koffi from 'koffi'

export interface ApiRequest {
  method: string
  path: string
  query?: Record<string, string | number | undefined>
  body?: unknown
  token?: string
  skipAuth?: number
}

export interface Session {
  token: string
  user: Record<string, unknown> | null
}

export interface CoreApi {
  version: () => string
  init: () => number
  shutdown: () => void
  setStorageDir: (dir: string) => number
  loadSession: () => Session | null
  saveSession: (session: Session | null) => number
  loadSettings: () => Record<string, unknown>
  saveSettings: (settings: Record<string, unknown>) => number
  wsStart: (url: string, token: string) => number
  wsStop: () => number
  wsPoll: () => string
  wsSend: (frame: string) => number
  wsStatus: () => Record<string, unknown>
  apiRequest: (req: ApiRequest) => string
}

const OUT_CAPACITY = 1024 * 1024
const SESSION_FILE = 'session.json'
const SETTINGS_FILE = 'settings.json'

function outCall(fn: (...args: unknown[]) => number, ...args: unknown[]): string {
  const buf = Buffer.alloc(OUT_CAPACITY)
  const size = fn(...args, buf, buf.length)
  return size < 0 ? '' : buf.subarray(0, size).toString('utf8')
}

/**
 * 加载拆分后的 4 个 Rust DLL：
 * - core.dll          核心数据处理（URL 构建、响应归一、会话规范）
 * - network.dll       纯网络请求
 * - file_storage.dll  纯文件存储
 * - setting.dll       用户设置与客户端配置
 * 主进程只做编排，不直接发网络请求、不直接读写数据文件。
 */
export function loadCore(): CoreApi | null {
  const base = app.isPackaged
    ? join(process.resourcesPath, 'native')
    : join(app.getAppPath(), 'native', 'target', 'release')

  try {
    const coreLib = koffi.load(join(base, 'core.dll'))
    const netLib = koffi.load(join(base, 'network.dll'))
    const fsLib = koffi.load(join(base, 'file_storage.dll'))
    const stLib = koffi.load(join(base, 'setting.dll'))

    const core_version = coreLib.func('core_version', 'const char *', [])
    const core_init = coreLib.func('core_init', 'int', [])
    const core_shutdown = coreLib.func('core_shutdown', 'void', [])
    const core_build_url = coreLib.func('core_build_url', 'int', [
      'const char *', 'const char *', 'const char *', 'char *', 'int'
    ])
    const core_normalize_response = coreLib.func('core_normalize_response', 'int', [
      'int', 'uint16_t', 'const char *', 'char *', 'int'
    ])
    const core_normalize_session = coreLib.func('core_normalize_session', 'int', [
      'const char *', 'char *', 'int'
    ])

    const network_request = netLib.func('network_request', 'int', [
      'const char *', 'const char *', 'const char *', 'const char *', 'int', 'char *', 'int'
    ])
    const network_ws_start = netLib.func('network_ws_start', 'int', ['const char *', 'const char *'])
    const network_ws_stop = netLib.func('network_ws_stop', 'int', [])
    const network_ws_poll = netLib.func('network_ws_poll', 'int', ['char *', 'int'])
    const network_ws_send = netLib.func('network_ws_send', 'int', ['const char *'])
    const network_ws_status = netLib.func('network_ws_status', 'int', ['char *', 'int'])

    const fs_set_dir = fsLib.func('file_storage_set_dir', 'int', ['const char *'])
    const fs_read = fsLib.func('file_storage_read', 'int', ['const char *', 'char *', 'int'])
    const fs_write = fsLib.func('file_storage_write', 'int', ['const char *', 'const char *'])
    const fs_remove = fsLib.func('file_storage_remove', 'int', ['const char *'])

    const st_api_base = stLib.func('setting_api_base', 'int', ['char *', 'int'])
    const st_timeout = stLib.func('setting_timeout', 'int', [])
    const st_client_headers = stLib.func('setting_client_headers', 'int', ['char *', 'int'])
    const st_import = stLib.func('setting_import', 'int', ['const char *'])
    const st_export = stLib.func('setting_export', 'int', ['char *', 'int'])

    return {
      version: () => core_version(),
      init: () => core_init(),
      shutdown: () => core_shutdown(),
      setStorageDir: (dir) => fs_set_dir(dir),
      loadSession: () => {
        const raw = outCall(fs_read, SESSION_FILE)
        const normalized = outCall(core_normalize_session, raw)
        if (!normalized || normalized === 'null') return null
        try {
          return JSON.parse(normalized) as Session
        } catch {
          return null
        }
      },
      saveSession: (session) =>
        session ? fs_write(SESSION_FILE, JSON.stringify(session)) : fs_remove(SESSION_FILE),
      loadSettings: () => {
        const raw = outCall(fs_read, SETTINGS_FILE)
        if (!raw) return {}
        st_import(raw)
        try {
          return JSON.parse(outCall(st_export)) as Record<string, unknown>
        } catch {
          return {}
        }
      },
      saveSettings: (settings) => {
        st_import(JSON.stringify(settings))
        return fs_write(SETTINGS_FILE, outCall(st_export))
      },
      wsStart: (url, token) => network_ws_start(url, token),
      wsStop: () => network_ws_stop(),
      wsPoll: () => outCall(network_ws_poll),
      wsSend: (frame) => network_ws_send(frame),
      wsStatus: () => {
        const raw = outCall(network_ws_status)
        try {
          return JSON.parse(raw) as Record<string, unknown>
        } catch {
          return { connected: false }
        }
      },
      apiRequest: (req) => {
        const base = outCall(st_api_base)
        const url = outCall(core_build_url, base, req.path, req.query ? JSON.stringify(req.query) : '')
        if (!url) return ''

        const headers: Record<string, string> = JSON.parse(outCall(st_client_headers))
        if (!req.skipAuth && req.token) {
          headers.Authorization = `Bearer ${req.token}`
        }
        const rawResponse = outCall(
          network_request,
          req.method,
          url,
          JSON.stringify(headers),
          req.body !== undefined ? JSON.stringify(req.body) : '',
          st_timeout()
        )
        if (!rawResponse) return ''
        try {
          const parsed = JSON.parse(rawResponse) as { ok: boolean; status: number; body: string }
          return outCall(
            core_normalize_response,
            parsed.ok ? 1 : 0,
            parsed.status,
            parsed.body
          )
        } catch {
          return rawResponse
        }
      }
    }
  } catch (err) {
    console.warn('[Modern Chat] Rust DLL 加载失败:', err)
    return null
  }
}
