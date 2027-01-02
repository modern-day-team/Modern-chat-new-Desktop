export interface VideoAutoLoadPref {
  enabled: boolean
  maxMB: number
}

export type Lang = 'zh-CN' | 'en-US'
export type ThemeMode = 'auto' | 'light' | 'dark'
export type ConvDrawerMode = 'docked' | 'drawer'
export type AppBgPattern = 'none' | 'grid' | 'dots' | 'diagonal'

export interface AppPrefs {
  language: Lang | null
  theme: ThemeMode
  appBgPattern: AppBgPattern
  convWidth: number
  convDrawer: ConvDrawerMode
  notifyOn: boolean
  pushOn: boolean
  /** 默认下载目录，空串表示每次下载时手动选择 */
  downloadDir: string
}

export const VIDEO_AUTOLOAD_DEFAULT: VideoAutoLoadPref = { enabled: false, maxMB: 50 }

export const APP_PREFS_DEFAULT: AppPrefs = {
  language: null,
  theme: 'dark',
  appBgPattern: 'none',
  convWidth: 300,
  convDrawer: 'docked',
  notifyOn: true,
  pushOn: false,
  downloadDir: ''
}

export function normalizeVideoAutoLoad(raw: unknown): VideoAutoLoadPref {
  if (!raw || typeof raw !== 'object') return { ...VIDEO_AUTOLOAD_DEFAULT }
  const obj = raw as Record<string, unknown>
  const enabled = obj.enabled === true
  const n = Number(obj.maxMB)
  const maxMB = Number.isFinite(n) && n >= 1 && n <= 1024 ? Math.round(n * 10) / 10 : VIDEO_AUTOLOAD_DEFAULT.maxMB
  return { enabled, maxMB }
}

export function normalizeAppPrefs(raw: unknown): AppPrefs {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const language = obj.language === 'zh-CN' || obj.language === 'en-US' ? obj.language : null
  const theme = obj.theme === 'auto' || obj.theme === 'light' || obj.theme === 'dark' ? obj.theme : APP_PREFS_DEFAULT.theme
  const appBgPattern =
    obj.appBgPattern === 'grid' || obj.appBgPattern === 'dots' || obj.appBgPattern === 'diagonal'
      ? obj.appBgPattern
      : 'none'
  const width = Number(obj.convWidth)
  const convWidth = Number.isFinite(width) ? Math.min(460, Math.max(220, Math.round(width))) : APP_PREFS_DEFAULT.convWidth
  const convDrawer = obj.convDrawer === 'drawer' ? 'drawer' : 'docked'
  return {
    language,
    theme,
    appBgPattern,
    convWidth,
    convDrawer,
    notifyOn: obj.notifyOn !== false,
    pushOn: obj.pushOn === true,
    downloadDir: typeof obj.downloadDir === 'string' ? obj.downloadDir.trim().slice(0, 500) : ''
  }
}

export async function getAppPrefs(): Promise<AppPrefs> {
  try {
    const settings = await window.modernChat.getSettings()
    return normalizeAppPrefs(settings.appPrefs)
  } catch {
    return { ...APP_PREFS_DEFAULT }
  }
}

export async function saveAppPrefs(patch: Partial<AppPrefs>): Promise<AppPrefs> {
  const current = await getAppPrefs()
  const next = normalizeAppPrefs({ ...current, ...patch })
  const settings = await window.modernChat.setSettings({ appPrefs: next })
  return normalizeAppPrefs(settings.appPrefs)
}

export function resolveTheme(theme: ThemeMode): 'light' | 'dark' {
  if (theme === 'light' || theme === 'dark') return theme
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function applyTheme(theme: ThemeMode): 'light' | 'dark' {
  const resolved = resolveTheme(theme)
  document.documentElement.setAttribute('theme-mode', resolved)
  document.documentElement.setAttribute('data-theme', resolved)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#17191c' : '#f5f7fa')
  return resolved
}

export async function getVideoAutoLoad(): Promise<VideoAutoLoadPref> {
  try {
    const settings = await window.modernChat.getSettings()
    return normalizeVideoAutoLoad(settings.videoAutoLoad)
  } catch {
    return { ...VIDEO_AUTOLOAD_DEFAULT }
  }
}

export async function setVideoAutoLoad(
  patch: Partial<VideoAutoLoadPref>
): Promise<VideoAutoLoadPref> {
  const current = await getVideoAutoLoad()
  const next = normalizeVideoAutoLoad({ ...current, ...patch })
  const settings = await window.modernChat.setSettings({ videoAutoLoad: next })
  return normalizeVideoAutoLoad(settings.videoAutoLoad)
}
