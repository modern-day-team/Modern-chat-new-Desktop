import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { attachWebContentsLogger } from './error-dialog'

export interface CallIntent {
  type: 'start' | 'incoming' | 'group-start' | 'group-incoming'
  peerId?: number
  convId?: number
  peerName?: string
  peerAvatar?: string
  frame?: string
}

interface CallWindowState {
  win: BrowserWindow | null
  pendingIntent: CallIntent | null
  pendingFrame: string
}

const singles: CallWindowState = { win: null, pendingIntent: null, pendingFrame: '' }
const groups: CallWindowState = { win: null, pendingIntent: null, pendingFrame: '' }

function stateOf(group: boolean): CallWindowState {
  return group ? groups : singles
}

/** 通话独立窗口：frameless，与媒体窗口同样只使用自定义 UI。 */
function createCallWindow(group: boolean): BrowserWindow {
  const state = stateOf(group)
  if (state.win && !state.win.isDestroyed()) return state.win
  const win = new BrowserWindow({
    width: 420,
    height: 640,
    minWidth: 340,
    minHeight: 500,
    title: group ? 'Modern Chat · 群语音通话' : 'Modern Chat · 语音通话',
    icon: join(app.getAppPath(), 'assets', 'icon.ico'),
    frame: false,
    show: false,
    resizable: true,
    backgroundColor: '#121216',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  state.win = win
  attachWebContentsLogger(win)
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show()
  })
  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return
    if (state.pendingFrame) win.webContents.send('call:frame', state.pendingFrame)
    if (state.pendingIntent) win.webContents.send('call:intent', state.pendingIntent)
    state.pendingFrame = ''
    state.pendingIntent = null
  })
  win.on('closed', () => {
    if (state.win === win) state.win = null
  })

  const params = new URLSearchParams(group ? { call: '1', group: '1' } : { call: '1' })
  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    void win.loadURL(`${devUrl}?${params.toString()}`)
  } else {
    void win.loadFile(join(app.getAppPath(), 'dist', 'index.html'), {
      query: Object.fromEntries(params.entries())
    })
  }
  return win
}

export function openCallWindow(intent: CallIntent, incomingFrame = ''): void {
  const group = intent.type.startsWith('group-')
  const state = stateOf(group)
  const existed = Boolean(state.win && !state.win.isDestroyed())
  const win = createCallWindow(group)
  state.pendingIntent = intent
  state.pendingFrame = incomingFrame
  if (existed && !win.isDestroyed() && !win.webContents.isLoadingMainFrame() &&
      win.webContents.getURL().includes('call=1')) {
    if (incomingFrame) win.webContents.send('call:frame', incomingFrame)
    win.webContents.send('call:intent', intent)
    state.pendingIntent = null
    state.pendingFrame = ''
  }
  if (win.isMinimized()) win.restore()
  win.focus()
}

export function getCallWindow(group = false): BrowserWindow | null {
  const win = stateOf(group).win
  return win && !win.isDestroyed() ? win : null
}

/** 把 call.* / call.group.* 信令帧转发到对应的独立通话窗口，来电/邀请时自动弹出。 */
export function forwardCallFrame(frame: string): void {
  let type = ''
  try {
    type = String((JSON.parse(frame) as { type?: unknown }).type ?? '')
  } catch {
    return
  }
  if (type.startsWith('call.group.')) {
    if (type === 'call.group.invite') {
      openCallWindow({ type: 'group-incoming', frame }, frame)
      return
    }
    getCallWindow(true)?.webContents.send('call:frame', frame)
    return
  }
  if (!type.startsWith('call.')) return
  if (type === 'call.incoming') {
    openCallWindow({ type: 'incoming', frame }, frame)
    return
  }
  getCallWindow(false)?.webContents.send('call:frame', frame)
}

export function closeCallWindow(): void {
  for (const state of [singles, groups]) {
    if (state.win && !state.win.isDestroyed()) state.win.close()
    state.win = null
    state.pendingIntent = null
    state.pendingFrame = ''
  }
}

export function registerCallHandlers(): void {
  ipcMain.handle('call:open', (_event, intent: CallIntent) => {
    if (!intent) return false
    openCallWindow(intent)
    return true
  })
  ipcMain.handle('call:close', () => {
    closeCallWindow()
  })
  ipcMain.handle('call:minimize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win?.minimize()
  })
  ipcMain.handle('call:pin', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return false
    const next = !win.isAlwaysOnTop()
    win.setAlwaysOnTop(next, 'floating')
    win.webContents.send('call:pinned', next)
    return next
  })
}
