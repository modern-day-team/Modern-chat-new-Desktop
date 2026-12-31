import { app, BrowserWindow, ipcMain, Menu } from 'electron'
import { join } from 'node:path'
import { loadCore, type CoreApi } from './core'
import { registerApiHandlers } from './api'
import { registerWsHandlers, startWs, stopWs } from './ws'
import { registerPluginHandlers } from './plugin'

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

  mainWindow.once('ready-to-show', () => mainWindow?.show())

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

  core = loadCore()
  registerApiHandlers()
  registerPluginHandlers()
  const session = registerWsHandlers()

  ipcMain.handle('core:version', () => core?.version() ?? null)
  ipcMain.handle('core:init', () => core?.init() ?? -1)

  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize()
      return false
    }
    mainWindow.maximize()
    return true
  })
  ipcMain.handle('window:close', () => mainWindow?.close())
  ipcMain.handle('window:is-maximized', () => mainWindow?.isMaximized() ?? false)

  createWindow()

  // 已有会话时随窗口启动 Rust WebSocket 连接
  if (session?.token) startWs(session.token)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  stopWs()
  core?.shutdown()
  if (process.platform !== 'darwin') app.quit()
})
