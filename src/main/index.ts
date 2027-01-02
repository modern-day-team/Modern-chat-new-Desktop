import { app, BrowserWindow, ipcMain, Menu, session as electronSession } from 'electron'
import { join } from 'node:path'
import { loadCore, type CoreApi } from './core'
import { registerApiHandlers } from './api'
import { registerWsHandlers, startWs, stopWs } from './ws'
import { registerPluginHandlers } from './plugin'
import { closeAllMediaWindows, registerMediaHandlers } from './media'
import { closeCallWindow, registerCallHandlers } from './call-window'
import { registerNotificationHandlers } from './notify'
import { registerMediaCacheHandlers } from './media-cache'
import { registerDownloadHandlers } from './downloads'
import { attachWebContentsLogger, initCrashLogger } from './error-dialog'

initCrashLogger()
// Windows 任务栏图标分组使用应用自身 AppUserModelID，避免开发模式下显示默认 Electron 图标
if (process.platform === 'win32') app.setAppUserModelId('com.modernchat.desktop')

let mainWindow: BrowserWindow | null = null
let core: CoreApi | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 800,
    minHeight: 560,
    title: 'Modern Chat 桌面版 · Modern Chat Desktop',
    icon: join(app.getAppPath(), 'assets', 'icon.ico'),
    frame: false,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  attachWebContentsLogger(mainWindow)
  mainWindow.once('ready-to-show', () => mainWindow?.show())

  mainWindow.on('closed', () => {
    closeAllMediaWindows()
    closeCallWindow()
  })

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized', true)
  })
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized', false)
  })

  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    mainWindow.loadURL(devUrl)
  } else {
    mainWindow.loadFile(join(app.getAppPath(), 'dist', 'index.html'))
  }
}

app.whenReady().then(() => {
  // 移除原生菜单栏（File / Edit / View / Window / Help）
  Menu.setApplicationMenu(null)

  // 语音通话麦克风权限：仅放行应用自身页面，插件沙箱 iframe 一律拒绝
  const isAppOrigin = (url: string): boolean =>
    url.startsWith('file://') || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?([/?#]|$)/.test(url)
  const isMediaPermission = (p: string): boolean =>
    p === 'media' || p === 'audioCapture' || p === 'display-capture'
  electronSession.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (!isMediaPermission(permission)) return callback(false)
    const requesting = details?.requestingUrl || webContents.getURL()
    callback(isAppOrigin(requesting) && isAppOrigin(webContents.getURL()))
  })
  electronSession.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    if (!isMediaPermission(permission) || !webContents) return false
    return isAppOrigin(requestingOrigin) && isAppOrigin(webContents.getURL())
  })

  core = loadCore()
  registerApiHandlers()
  registerPluginHandlers()
  registerMediaCacheHandlers()
  registerMediaHandlers()
  registerCallHandlers()
  registerNotificationHandlers(() => mainWindow)
  registerDownloadHandlers()
  const session = registerWsHandlers()

  ipcMain.handle('core:version', () => core?.version() ?? null)
  ipcMain.handle('core:init', () => core?.init() ?? -1)

  const winOf = (event: Electron.IpcMainInvokeEvent) =>
    BrowserWindow.fromWebContents(event.sender) ?? mainWindow

  ipcMain.handle('window:minimize', (event) => winOf(event)?.minimize())
  ipcMain.handle('window:toggle-maximize', (event) => {
    const win = winOf(event)
    if (!win) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    }
    win.maximize()
    return true
  })
  ipcMain.handle('window:close', (event) => winOf(event)?.close())
  ipcMain.handle('window:is-maximized', (event) => winOf(event)?.isMaximized() ?? false)

  createWindow()

  // 已有会话时随窗口启动 Rust WebSocket 连接
  if (session?.token) startWs(session.token)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  closeAllMediaWindows()
  closeCallWindow()
  stopWs()
  core?.shutdown()
  if (process.platform !== 'darwin') app.quit()
})
