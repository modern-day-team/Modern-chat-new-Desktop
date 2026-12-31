import { app, ipcMain } from 'electron'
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

  ipcMain.handle('api:request', async (_event, req: ApiRequest): Promise<ApiResult> => {
    const session = core.loadSession()
    const raw = core.apiRequest({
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

  ipcMain.handle('session:get', () => core.loadSession())
  ipcMain.handle('session:set', (_event, session: Session | null) => {
    core.saveSession(session)
    if (session?.token) {
      startWs(session.token)
    } else {
      stopWs()
    }
  })
}
