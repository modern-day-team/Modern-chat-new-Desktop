import { app, BrowserWindow, ipcMain } from 'electron'
import { loadCore, type CoreApi, type Session } from './core'

const WS_URL = 'wss://newchat.modern-chat.top/ws'
const POLL_INTERVAL = 100

let core: CoreApi | null = null
let timer: ReturnType<typeof setInterval> | null = null
let currentToken = ''
let lastConnected: boolean | null = null

/** 只向主窗口推送 WS 帧；媒体/下载子窗口打开时不影响主界面消息收发。 */
function getWindow(): BrowserWindow | null {
  return (
    BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && !w.webContents.getURL().includes('media=')
    ) ?? null
  )
}

function publishStatus(): void {
  if (!core) return
  const status = core.wsStatus()
  const connected = Boolean(status.connected)
  if (lastConnected === connected) return
  lastConnected = connected
  getWindow()?.webContents.send('ws:status', status)
}

export function startWs(token: string): void {
  if (!core) core = loadCore()
  if (!core || !token) return
  if (currentToken === token && timer) return

  stopWs()
  currentToken = token
  core.wsStart(WS_URL, token)

  timer = setInterval(() => {
    if (!core) return
    const frame = core.wsPoll()
    if (frame) getWindow()?.webContents.send('ws:frame', frame)
    publishStatus()
  }, POLL_INTERVAL)
}

export function stopWs(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  currentToken = ''
  core?.wsStop()
  lastConnected = null
}

export function registerWsHandlers(): Session | null {
  core = loadCore()
  if (!core) return null

  ipcMain.handle('ws:start', () => {
    const session = core?.loadSession()
    if (session?.token) startWs(session.token)
    return core?.wsStatus() ?? { connected: false }
  })
  ipcMain.handle('ws:stop', () => {
    stopWs()
  })
  ipcMain.handle('ws:send', (_event, frame: string) => core?.wsSend(frame) ?? -1)
  ipcMain.handle('ws:status', () => core?.wsStatus() ?? { connected: false })

  app.on('before-quit', stopWs)
  return core.loadSession()
}
