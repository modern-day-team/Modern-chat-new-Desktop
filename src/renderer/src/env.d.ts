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
  getSession: () => Promise<Session | null>
  setSession: (session: Session | null) => Promise<void>
  wsStart: () => Promise<unknown>
  wsStop: () => Promise<void>
  wsSend: (frame: string) => Promise<number>
  wsStatus: () => Promise<{ connected: boolean; running?: boolean; reconnects?: number; lastError?: string }>
  onWsFrame: (callback: (frame: string) => void) => () => void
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
