import { app, BrowserWindow, ipcMain, Notification } from 'electron'
import { join } from 'node:path'
import { loadCore } from './core'

export interface NotifyPayload {
  title: string
  body: string
  convId?: number
  force?: boolean
}

/**
 * 系统原生通知：Electron Notification 在 Windows（通知中心）、
 * macOS（通知中心）、Linux（libnotify / D-Bus）均由各系统自带通知服务呈现，
 * 不依赖任何 Windows 专属 API。
 */
export function registerNotificationHandlers(getMainWindow: () => BrowserWindow | null): void {
  ipcMain.handle('notify:show', (_event, payload: NotifyPayload) => {
    if (!payload || !Notification.isSupported()) return false
    const prefs = loadCore()?.loadSettings()?.appPrefs as { notifyOn?: boolean } | undefined
    if (prefs?.notifyOn === false) return false
    const main = getMainWindow()
    // 主窗口已聚焦时不打扰；切到其它应用或最小化时才弹系统通知
    if (!payload.force && main?.isFocused()) return false
    const notification = new Notification({
      title: String(payload.title ?? '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 120) || 'Modern Chat',
      body: String(payload.body ?? '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 240),
      icon: join(app.getAppPath(), 'assets', 'icon.png'),
      silent: false
    })
    notification.on('click', () => {
      const win = getMainWindow()
      if (!win || win.isDestroyed()) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      if (typeof payload.convId === 'number' && payload.convId > 0) {
        win.webContents.send('notify:click', payload.convId)
      }
    })
    notification.show()
    return true
  })
}
