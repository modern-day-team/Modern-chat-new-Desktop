import { contextBridge, ipcRenderer } from 'electron'

export interface ApiRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  body?: unknown
  query?: Record<string, string | number | undefined>
  skipAuth?: boolean
  headers?: Record<string, string>
}

export interface ApiResult<T = unknown> {
  ok: boolean
  status: number
  data: T
  error?: string
}

export interface Session {
  token: string
  user: Record<string, unknown> | null
}

contextBridge.exposeInMainWorld('modernChat', {
  appNameZh: 'Modern Chat 桌面版',
  appNameEn: 'Modern Chat Desktop',
  version: '0.0.1',
  coreVersion: () => ipcRenderer.invoke('core:version'),
  coreInit: () => ipcRenderer.invoke('core:init'),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onMaximized: (callback: (value: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, value: boolean) => callback(value)
    ipcRenderer.on('window:maximized', handler)
    return () => ipcRenderer.removeListener('window:maximized', handler)
  },
  apiRequest: <T = unknown>(req: ApiRequest) => ipcRenderer.invoke('api:request', req) as Promise<ApiResult<T>>,
  getSession: () => ipcRenderer.invoke('session:get') as Promise<Session | null>,
  setSession: (session: Session | null) => ipcRenderer.invoke('session:set', session) as Promise<void>,
  wsStart: () => ipcRenderer.invoke('ws:start'),
  wsStop: () => ipcRenderer.invoke('ws:stop'),
  wsSend: (frame: string) => ipcRenderer.invoke('ws:send', frame) as Promise<number>,
  wsStatus: () => ipcRenderer.invoke('ws:status'),
  onWsFrame: (callback: (frame: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, frame: string) => callback(frame)
    ipcRenderer.on('ws:frame', handler)
    return () => ipcRenderer.removeListener('ws:frame', handler)
  },
  pluginList: () => ipcRenderer.invoke('plugin:list'),
  pluginImport: () => ipcRenderer.invoke('plugin:import'),
  pluginRemove: (id: string) => ipcRenderer.invoke('plugin:remove', id),
  pluginNativeLoad: (id: string) => ipcRenderer.invoke('plugin:native-load', id),
  pluginNativeCall: (id: string, method: string, args: string) =>
    ipcRenderer.invoke('plugin:native-call', id, method, args),
  pluginConfirmSensitive: (id: string, capability: string) =>
    ipcRenderer.invoke('plugin:confirm-sensitive', id, capability) as Promise<boolean>,
  pluginFrontendSource: (id: string) =>
    ipcRenderer.invoke('plugin:frontend-source', id) as Promise<string>,
  pluginDataGet: (targetId: string, requesterId: string, requesterDll?: string) =>
    ipcRenderer.invoke('plugin:data-get', targetId, requesterId, requesterDll) as Promise<{
      status: number
      data?: string
      error?: string
    }>,
  pluginDataSet: (targetId: string, requesterId: string, value: string, requesterDll?: string) =>
    ipcRenderer.invoke('plugin:data-set', targetId, requesterId, value, requesterDll) as Promise<{
      status: number
      ok?: boolean
      error?: string
    }>,
  pluginConfirmExternalUrls: (id: string, urls: string[]) =>
    ipcRenderer.invoke('plugin:confirm-external-urls', id, urls) as Promise<boolean>,
  pluginRenderVars: (id: string, requested: string[]) =>
    ipcRenderer.invoke('plugin:render-vars', id, requested) as Promise<Record<string, unknown>>,
  pluginAssetSource: (
    id: string,
    kind: 'style' | 'replaceCss' | 'replaceJs'
  ) => ipcRenderer.invoke('plugin:asset-source', id, kind) as Promise<string>,
  pluginRelaunch: () => ipcRenderer.invoke('plugin:relaunch') as Promise<void>
})
