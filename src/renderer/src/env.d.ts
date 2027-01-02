/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}

interface ApiRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  body?: unknown
  query?: Record<string, string | number | undefined>
  skipAuth?: boolean
  headers?: Record<string, string>
}

interface ApiResult<T = unknown> {
  ok: boolean
  status: number
  data: T
  error?: string
}

interface Session {
  token: string
  user: Record<string, unknown> | null
}

interface CallIntent {
  type: 'start' | 'incoming' | 'group-start' | 'group-incoming'
  peerId?: number
  convId?: number
  peerName?: string
  peerAvatar?: string
  frame?: string
}

interface DownloadTask {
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

interface ModernChatBridge {
  appNameZh: string
  appNameEn: string
  version: string
  coreVersion: () => Promise<string | null>
  coreInit: () => Promise<number>
  minimize: () => Promise<void>
  toggleMaximize: () => Promise<boolean>
  close: () => Promise<void>
  isMaximized: () => Promise<boolean>
  onMaximized: (callback: (value: boolean) => void) => () => void
  apiRequest: <T = unknown>(req: ApiRequest) => Promise<ApiResult<T>>
  uploadChoose: (kind: string) => Promise<{
    ok: boolean
    canceled?: boolean
    path?: string
    name?: string
    size?: number
    kind?: string
    limitError?: string | null
  }>
  uploadPath: (payload: { path: string; kind: string; token?: string; mime?: string }) => Promise<{
    ok: boolean
    url?: string
    size?: number
    name?: string
    kind?: string
    error?: string
  }>
  uploadBlob: (payload: { base64: string; kind: string; filename: string; token?: string; mime?: string }) => Promise<{
    ok: boolean
    url?: string
    size?: number
    name?: string
    kind?: string
    error?: string
  }>
  onUploadProgress: (
    callback: (payload: { token: string; sent: number; total: number; percent: number }) => void
  ) => () => void
  filePathForDropped: (file: File) => string
  msgCacheGet: (key: number | 'convs' | 'read') => Promise<unknown>
  msgCacheSet: (key: number | 'convs' | 'read', payload: unknown) => Promise<boolean>
  getSession: () => Promise<Session | null>
  setSession: (session: Session | null) => Promise<void>
  wsStart: () => Promise<unknown>
  wsStop: () => Promise<void>
  wsSend: (frame: string) => Promise<number>
  wsStatus: () => Promise<{ connected: boolean; running?: boolean; reconnects?: number; lastError?: string }>
  onWsFrame: (callback: (frame: string) => void) => () => void
  onWsStatus: (callback: (status: { connected: boolean }) => void) => () => void
  pluginList: () => Promise<PluginManifest[]>
  pluginImport: () => Promise<{ ok: boolean; message?: string; manifest?: PluginManifest; plugins?: PluginManifest[] }>
  pluginRemove: (id: string) => Promise<{ ok: boolean; plugins: PluginManifest[] }>
  pluginNativeLoad: (id: string) => Promise<string>
  pluginNativeCall: (id: string, method: string, args: string) => Promise<string>
  pluginConfirmSensitive: (id: string, capability: string) => Promise<boolean>
  pluginFrontendSource: (id: string) => Promise<string>
  pluginDataGet: (targetId: string, requesterId: string, requesterDll?: string) => Promise<{
    status: number
    data?: string
    error?: string
  }>
  pluginDataSet: (targetId: string, requesterId: string, value: string, requesterDll?: string) => Promise<{
    status: number
    ok?: boolean
    error?: string
  }>
  pluginConfirmExternalUrls: (id: string, urls: string[]) => Promise<boolean>
  pluginRenderVars: (id: string, requested: string[]) => Promise<Record<string, unknown>>
  pluginAssetSource: (id: string, kind: 'style' | 'replaceCss' | 'replaceJs') => Promise<string>
  pluginRelaunch: () => Promise<void>
  getSettings: () => Promise<Record<string, unknown>>
  setSettings: (patch: Record<string, unknown>) => Promise<Record<string, unknown>>
  mediaOpen: (payload: {
    kind: 'video' | 'image'
    url: string
    name: string
    title: string
  }) => Promise<boolean>
  mediaMiniToggle: () => Promise<boolean>
  onMediaMiniState: (callback: (mini: boolean) => void) => () => void
  mediaFetchImage: (url: string) => Promise<string>
  mediaSaveImage: (dataUrl: string, name: string) => Promise<string>
  mediaResolve: (url: string) => Promise<{ localUrl: string; cached: boolean }>
  mediaCache: (url: string) => Promise<string>
  mediaCoverGet: (url: string) => Promise<{ dataUrl: string; time: number | null }>
  mediaCoverSave: (url: string, patch: { dataUrl?: string; time?: number | null }) => Promise<boolean>
  mediaDownload: (url: string, name: string) => Promise<string>
  onMediaCached: (callback: (payload: { url: string; localUrl: string }) => void) => () => void
  downloadOpen: (payload: { url?: string; name?: string; dataUrl?: string }) => Promise<string>
  downloadList: () => Promise<DownloadTask[]>
  downloadChooseDir: (id: string) => Promise<string>
  downloadPickDefaultDir: () => Promise<string>
  downloadOpenDir: (id: string) => Promise<void>
  downloadRemove: (id: string) => Promise<void>
  downloadDeleteLocal: (id: string) => Promise<void>
  onDownloadUpdate: (callback: (tasks: DownloadTask[]) => void) => () => void
  onDownloadProgress: (callback: (payload: { id: string; copied: number; size: number }) => void) => () => void
  onDownloadClipboard: (callback: (ok: boolean) => void) => () => void
  callOpen: (intent: CallIntent) => Promise<boolean>
  callClose: () => Promise<void>
  callMinimize: () => Promise<void>
  callPin: () => Promise<boolean>
  onCallFrame: (callback: (frame: string) => void) => () => void
  onCallIntent: (callback: (intent: CallIntent) => void) => () => void
  onCallPinned: (callback: (pinned: boolean) => void) => () => void
  notifyShow: (payload: { title: string; body: string; convId?: number; force?: boolean }) => Promise<boolean>
  onNotifyClick: (callback: (convId: number) => void) => () => void
  errorInfo: () => Promise<{ message: string; logPath: string; logDir: string }>
  errorOpenFolder: () => Promise<void>
  errorQuit: () => Promise<void>
}

export interface PluginManifest {
  id: string
  name: string
  version: string
  description: string
  permissions: string[]
  entry: {
    frontend?: string
    native?: string
    style?: string
    replace_css?: string
    replace_js?: string
  }
  render?: {
    vars: string[]
    allow_css_replace?: boolean
    allow_js_replace?: boolean
    allow_external_url_parse?: boolean
  }
  allow_data_access?: string[]
  dir?: string
  granted?: boolean
}

declare global {
  interface Window {
    modernChat: ModernChatBridge
  }
}

export {}
