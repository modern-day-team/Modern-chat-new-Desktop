import { contextBridge, ipcRenderer, webUtils } from 'electron'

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

export interface CallIntent {
  type: 'start' | 'incoming' | 'group-start' | 'group-incoming'
  peerId?: number
  convId?: number
  peerName?: string
  peerAvatar?: string
  frame?: string
}

export interface DownloadTask {
  id: string
  name: string
  url: string
  localFile?: string
  targetDir: string
  targetPath: string
  size: number
  copied: number
  status: 'waiting' | 'running' | 'done' | 'error'
  error?: string
}

contextBridge.exposeInMainWorld('modernChat', {
  appNameZh: 'Modern Chat 桌面版',
  appNameEn: 'Modern Chat Desktop',
  version: '0.2.0',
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
  uploadChoose: (kind: string) =>
    ipcRenderer.invoke('upload:choose', kind) as Promise<{
      ok: boolean
      canceled?: boolean
      path?: string
      name?: string
      size?: number
      kind?: string
      limitError?: string | null
    }>,
  uploadPath: (payload: { path: string; kind: string; token?: string; mime?: string }) =>
    ipcRenderer.invoke('upload:path', payload) as Promise<{
      ok: boolean
      url?: string
      size?: number
      name?: string
      kind?: string
      error?: string
    }>,
  uploadBlob: (payload: { base64: string; kind: string; filename: string; token?: string; mime?: string }) =>
    ipcRenderer.invoke('upload:blob', payload) as Promise<{
      ok: boolean
      url?: string
      size?: number
      name?: string
      kind?: string
      error?: string
    }>,
  onUploadProgress: (
    callback: (payload: { token: string; sent: number; total: number; percent: number }) => void
  ) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { token: string; sent: number; total: number; percent: number }
    ) => callback(payload)
    ipcRenderer.on('upload:progress', handler)
    return () => ipcRenderer.removeListener('upload:progress', handler)
  },
  filePathForDropped: (file: File) => webUtils.getPathForFile(file),
  msgCacheGet: (key: number | 'convs' | 'read') => ipcRenderer.invoke('msgcache:get', key) as Promise<unknown>,
  msgCacheSet: (key: number | 'convs' | 'read', payload: unknown) =>
    ipcRenderer.invoke('msgcache:set', key, payload) as Promise<boolean>,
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
  onWsStatus: (callback: (status: { connected: boolean }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: { connected: boolean }) => callback(status)
    ipcRenderer.on('ws:status', handler)
    return () => ipcRenderer.removeListener('ws:status', handler)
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
  pluginRelaunch: () => ipcRenderer.invoke('plugin:relaunch') as Promise<void>,
  getSettings: () => ipcRenderer.invoke('settings:get') as Promise<Record<string, unknown>>,
  setSettings: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('settings:set', patch) as Promise<Record<string, unknown>>,
  mediaOpen: (payload: {
    kind: 'video' | 'image'
    url: string
    name: string
    title: string
  }) => ipcRenderer.invoke('media:open', payload) as Promise<boolean>,
  mediaMiniToggle: () => ipcRenderer.invoke('media:mini-toggle') as Promise<boolean>,
  onMediaMiniState: (callback: (mini: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, mini: boolean) => callback(mini)
    ipcRenderer.on('media:mini-state', handler)
    return () => ipcRenderer.removeListener('media:mini-state', handler)
  },
  mediaFetchImage: (url: string) => ipcRenderer.invoke('media:fetch-image', url) as Promise<string>,
  mediaSaveImage: (dataUrl: string, name: string) =>
    ipcRenderer.invoke('media:save-image', dataUrl, name) as Promise<string>,
  mediaResolve: (url: string) =>
    ipcRenderer.invoke('media:resolve', url) as Promise<{ localUrl: string; cached: boolean }>,
  mediaCache: (url: string) => ipcRenderer.invoke('media:cache', url) as Promise<string>,
  mediaCoverGet: (url: string) =>
    ipcRenderer.invoke('media:cover-get', url) as Promise<{ dataUrl: string; time: number | null }>,
  mediaCoverSave: (url: string, patch: { dataUrl?: string; time?: number | null }) =>
    ipcRenderer.invoke('media:cover-save', url, patch) as Promise<boolean>,
  mediaDownload: (url: string, name: string) =>
    ipcRenderer.invoke('media:download', url, name) as Promise<string>,
  onMediaCached: (callback: (payload: { url: string; localUrl: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { url: string; localUrl: string }) =>
      callback(payload)
    ipcRenderer.on('media:cached', handler)
    return () => ipcRenderer.removeListener('media:cached', handler)
  },
  downloadOpen: (payload: { url?: string; name?: string; dataUrl?: string }) =>
    ipcRenderer.invoke('download:open', payload) as Promise<string>,
  downloadList: () => ipcRenderer.invoke('download:list'),
  downloadChooseDir: (id: string) => ipcRenderer.invoke('download:choose-dir', id) as Promise<string>,
  downloadPickDefaultDir: () => ipcRenderer.invoke('download:pick-default-dir') as Promise<string>,
  downloadOpenDir: (id: string) => ipcRenderer.invoke('download:open-dir', id) as Promise<void>,
  downloadRemove: (id: string) => ipcRenderer.invoke('download:remove', id) as Promise<void>,
  downloadDeleteLocal: (id: string) => ipcRenderer.invoke('download:delete-local', id) as Promise<void>,
  onDownloadUpdate: (callback: (tasks: DownloadTask[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, tasks: DownloadTask[]) => callback(tasks)
    ipcRenderer.on('download:update', handler)
    return () => ipcRenderer.removeListener('download:update', handler)
  },
  onDownloadProgress: (callback: (payload: { id: string; copied: number; size: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { id: string; copied: number; size: number }) =>
      callback(payload)
    ipcRenderer.on('download:progress', handler)
    return () => ipcRenderer.removeListener('download:progress', handler)
  },
  onDownloadClipboard: (callback: (ok: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, ok: boolean) => callback(ok)
    ipcRenderer.on('download:clipboard', handler)
    return () => ipcRenderer.removeListener('download:clipboard', handler)
  },
  callOpen: (intent: CallIntent) => ipcRenderer.invoke('call:open', intent) as Promise<boolean>,
  callClose: () => ipcRenderer.invoke('call:close') as Promise<void>,
  callMinimize: () => ipcRenderer.invoke('call:minimize') as Promise<void>,
  callPin: () => ipcRenderer.invoke('call:pin') as Promise<boolean>,
  onCallFrame: (callback: (frame: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, frame: string) => callback(frame)
    ipcRenderer.on('call:frame', handler)
    return () => ipcRenderer.removeListener('call:frame', handler)
  },
  onCallIntent: (callback: (intent: CallIntent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, intent: CallIntent) => callback(intent)
    ipcRenderer.on('call:intent', handler)
    return () => ipcRenderer.removeListener('call:intent', handler)
  },
  onCallPinned: (callback: (pinned: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, pinned: boolean) => callback(pinned)
    ipcRenderer.on('call:pinned', handler)
    return () => ipcRenderer.removeListener('call:pinned', handler)
  },
  notifyShow: (payload: { title: string; body: string; convId?: number; force?: boolean }) =>
    ipcRenderer.invoke('notify:show', payload) as Promise<boolean>,
  onNotifyClick: (callback: (convId: number) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, convId: number) => callback(convId)
    ipcRenderer.on('notify:click', handler)
    return () => ipcRenderer.removeListener('notify:click', handler)
  },
  errorInfo: () => ipcRenderer.invoke('error:info') as Promise<{
    message: string
    logPath: string
    logDir: string
  }>,
  errorOpenFolder: () => ipcRenderer.invoke('error:open-folder') as Promise<void>,
  errorQuit: () => ipcRenderer.invoke('error:quit') as Promise<void>
})
