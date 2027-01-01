import { app, BrowserWindow, dialog, ipcMain, screen } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readMediaDataUrl } from './media-cache'

export interface MediaOpenPayload {
  kind: 'video' | 'image'
  url: string
  name: string
  title: string
}

const mediaWindows = new Set<BrowserWindow>()

function windowOf(event: Electron.IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

function safeText(value: unknown, fallback = ''): string {
  if (typeof value !== 'string') return fallback
  return value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 220) || fallback
}

function isSafeMediaUrl(raw: string): boolean {
  if (!raw || raw.length > 2048 || /[\x00-\x1f\x7f\\]/.test(raw)) return false
  if (raw.startsWith('/uploads/')) return !raw.startsWith('//')
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && !u.username && !u.password
  } catch {
    return false
  }
}

function openMediaWindow(payload: MediaOpenPayload): void {
  const { kind, url, name, title } = payload
  if ((kind !== 'video' && kind !== 'image') || !isSafeMediaUrl(url)) return

  const isVideo = kind === 'video'
  const win = new BrowserWindow({
    width: isVideo ? 960 : 1100,
    height: isVideo ? 640 : 760,
    minWidth: 420,
    minHeight: 320,
    title: safeText(title, safeText(name, '媒体预览')),
    icon: join(app.getAppPath(), 'assets', 'icon.ico'),
    frame: false,
    show: false,
    backgroundColor: '#141518',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mediaWindows.add(win)
  win.on('closed', () => mediaWindows.delete(win))
  win.on('maximize', () => win.webContents.send('window:maximized', true))
  win.on('unmaximize', () => win.webContents.send('window:maximized', false))
  win.once('ready-to-show', () => win.show())

  const params = new URLSearchParams({
    media: kind,
    url,
    name: safeText(name, 'media'),
    title: safeText(title, safeText(name, '媒体预览'))
  })
  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    void win.loadURL(`${devUrl}?${params.toString()}`)
  } else {
    void win.loadFile(join(app.getAppPath(), 'dist', 'index.html'), {
      query: Object.fromEntries(params.entries())
    })
  }
}

export function registerMediaHandlers(): void {
  ipcMain.handle('media:open', (_event, payload: MediaOpenPayload) => {
    if (!payload) return false
    openMediaWindow(payload)
    return true
  })

  ipcMain.handle('media:mini-toggle', (event) => {
    const win = windowOf(event)
    if (!win || win.isDestroyed()) return false
    const mini = !win.isAlwaysOnTop()
    if (mini) {
      const display = screen.getDisplayMatching(win.getBounds())
      const { width, height } = display.workArea
      const w = 360
      const h = 220
      win.setAlwaysOnTop(true, 'floating')
      win.setBounds({
        x: display.workArea.x + width - w - 24,
        y: display.workArea.y + height - h - 24,
        width: w,
        height: h
      })
    } else {
      win.setAlwaysOnTop(false)
      win.setSize(960, 640)
      win.center()
    }
    win.webContents.send('media:mini-state', mini)
    return mini
  })

  ipcMain.handle('media:fetch-image', async (_event, rawUrl: string) => {
    return readMediaDataUrl(rawUrl)
  })

  ipcMain.handle('media:save-image', async (event, dataUrl: string, defaultName: string) => {
    const win = windowOf(event)
    if (!dataUrl.startsWith('data:image/png;base64,')) return ''
    const options = {
      title: '保存编辑后的图片',
      defaultPath: safeText(defaultName, 'image.png').replace(/\.[^.]+$/, '') + '-edited.png',
      filters: [{ name: 'PNG 图片', extensions: ['png'] }]
    }
    const save = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (save.canceled || !save.filePath) return ''
    try {
      writeFileSync(save.filePath, Buffer.from(dataUrl.split(',')[1] ?? '', 'base64'))
      return save.filePath
    } catch {
      return ''
    }
  })
}

export function closeAllMediaWindows(): void {
  for (const win of mediaWindows) {
    if (!win.isDestroyed()) win.close()
  }
  mediaWindows.clear()
}
