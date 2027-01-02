import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, shell } from 'electron'
import { closeSync, existsSync, mkdirSync, openSync, readSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { cacheMedia, cachedFile, normalizeMediaUrl } from './media-cache'
import { loadCore } from './core'

export interface DownloadTask {
  id: string
  name: string
  url: string
  dataUrl?: string
  localFile?: string
  targetDir: string
  targetPath: string
  size: number
  copied: number
  status: 'waiting' | 'running' | 'done' | 'error'
  error?: string
}

const tasks = new Map<string, DownloadTask>()
const downloadWindows = new Set<BrowserWindow>()
let seq = 0

/** 设置页配置的默认下载目录；空串表示每次手动选择。 */
function getDefaultDownloadDir(): string {
  try {
    const prefs = loadCore()?.loadSettings()?.appPrefs as { downloadDir?: unknown } | undefined
    return typeof prefs?.downloadDir === 'string' ? prefs.downloadDir.trim() : ''
  } catch {
    return ''
  }
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

function safeName(raw: string, fallback = 'media'): string {
  return (raw || fallback).replace(/[\x00-\x1f\x7f\\/:*?"<>|]/g, '').trim().slice(0, 180) || fallback
}

function uniquePath(dir: string, name: string): string {
  let target = join(dir, name)
  if (!existsSync(target)) return target
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let i = 1
  while (existsSync(target)) {
    target = join(dir, `${stem} (${i})${ext}`)
    i += 1
  }
  return target
}

async function copyWithProgress(src: string, dest: string, id: string): Promise<void> {
  const size = statSync(src).size
  const fdIn = openSync(src, 'r')
  const fdOut = openSync(dest, 'w')
  const CHUNK = 256 * 1024
  const buf = Buffer.allocUnsafe(CHUNK)
  let copied = 0
  try {
    for (;;) {
      const n = readSync(fdIn, buf, 0, CHUNK, null)
      if (n <= 0) break
      writeSync(fdOut, buf, 0, n)
      copied += n
      broadcast('download:progress', { id, copied, size })
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  } finally {
    closeSync(fdIn)
    closeSync(fdOut)
  }
}

async function writeDataUrlWithProgress(dataUrl: string, dest: string, id: string): Promise<void> {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) throw new Error('图片数据无效')
  const buf = Buffer.from(dataUrl.slice(comma + 1), 'base64')
  const size = buf.length
  const fd = openSync(dest, 'w')
  const CHUNK = 256 * 1024
  let copied = 0
  try {
    while (copied < size) {
      const end = Math.min(size, copied + CHUNK)
      writeSync(fd, buf, copied, end - copied)
      copied = end
      broadcast('download:progress', { id, copied, size })
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  } finally {
    closeSync(fd)
  }
}

function openDownloadWindow(id: string): void {
  const win = new BrowserWindow({
    width: 560,
    height: 460,
    minWidth: 460,
    minHeight: 360,
    title: '下载管理器',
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
  downloadWindows.add(win)
  win.on('closed', () => downloadWindows.delete(win))
  win.once('ready-to-show', () => win.show())
  const params = new URLSearchParams({ media: 'download', id })
  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) void win.loadURL(`${devUrl}?${params.toString()}`)
  else void win.loadFile(join(app.getAppPath(), 'dist', 'index.html'), { query: Object.fromEntries(params.entries()) })
}

function createTask(payload: { url?: string; name?: string; dataUrl?: string }): DownloadTask {
  const id = `dl-${Date.now()}-${++seq}`
  const url = payload.url ? normalizeMediaUrl(payload.url) : ''
  const localFile = url ? (cachedFile(url) ?? undefined) : undefined
  let name = safeName(payload.name || (url ? basename(url.split(/[?#]/)[0]) : 'image.png'))
  // 编辑后导出的是 PNG，保证扩展名与内容一致
  if (payload.dataUrl) name = name.replace(/\.[^.]+$/, '') + '.png'
  let size = 0
  if (localFile) {
    try { size = statSync(localFile).size } catch { /* ignore */ }
  } else if (payload.dataUrl) {
    const comma = payload.dataUrl.indexOf(',')
    size = comma > 0 ? Math.floor((payload.dataUrl.length - comma - 1) * 3 / 4) : 0
  }
  const task: DownloadTask = {
    id,
    name,
    url,
    dataUrl: payload.dataUrl,
    localFile,
    targetDir: '',
    targetPath: '',
    size,
    copied: 0,
    status: 'waiting'
  }
  tasks.set(id, task)
  broadcast('download:update', [...tasks.values()])
  openDownloadWindow(id)
  // 已设置默认下载目录时直接开始下载，不再要求每次选目录
  const defaultDir = getDefaultDownloadDir()
  if (defaultDir) void startTask(id, defaultDir)
  return task
}

async function startTask(id: string, targetDir: string): Promise<void> {
  const task = tasks.get(id)
  if (!task || task.status === 'running' || task.status === 'done') return
  task.targetDir = targetDir
  task.status = 'running'
  task.error = ''
  task.copied = 0
  broadcast('download:update', [...tasks.values()])

  try {
    if (!existsSync(targetDir)) mkdirSync(targetDir, { recursive: true })
    if (!task.localFile && task.url) {
      const local = await cacheMedia(task.url)
      if (local) {
        task.localFile = cachedFile(task.url) ?? undefined
        if (task.localFile) task.size = statSync(task.localFile).size
      }
    }
    const target = uniquePath(targetDir, task.name)
    task.targetPath = target
    if (task.dataUrl) {
      await writeDataUrlWithProgress(task.dataUrl, target, id)
    } else if (task.localFile && existsSync(task.localFile)) {
      await copyWithProgress(task.localFile, target, id)
    } else {
      throw new Error('本地缓存不可用，且无法从服务器下载')
    }
    task.status = 'done'
    task.copied = task.size
  } catch (err) {
    task.status = 'error'
    task.error = err instanceof Error ? err.message : '下载失败'
  }
  broadcast('download:update', [...tasks.values()])
}

export function registerDownloadHandlers(): void {
  ipcMain.handle('download:open', (_event, payload: { url?: string; name?: string; dataUrl?: string }) => {
    const task = createTask(payload ?? {})
    if (payload?.dataUrl) {
      try {
        clipboard.writeImage(nativeImage.createFromDataURL(payload.dataUrl))
        broadcast('download:clipboard', true)
      } catch {
        // 剪贴板写入失败不影响下载
      }
    }
    return task.id
  })

  ipcMain.handle('download:list', () => [...tasks.values()])

  ipcMain.handle('download:pick-default-dir', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opt = {
      title: '选择默认下载目录',
      defaultPath: getDefaultDownloadDir() || undefined,
      properties: ['openDirectory' as const]
    }
    const picked = win ? await dialog.showOpenDialog(win, opt) : await dialog.showOpenDialog(opt)
    if (picked.canceled || !picked.filePaths.length) return ''
    return picked.filePaths[0]
  })

  ipcMain.handle('download:choose-dir', async (event, id: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opt = {
      title: '选择下载目录',
      defaultPath: getDefaultDownloadDir() || undefined,
      properties: ['openDirectory' as const]
    }
    const picked = win ? await dialog.showOpenDialog(win, opt) : await dialog.showOpenDialog(opt)
    if (picked.canceled || !picked.filePaths.length) return ''
    const dir = picked.filePaths[0]
    await startTask(id, dir)
    return dir
  })

  ipcMain.handle('download:open-dir', (_event, id: string) => {
    const task = tasks.get(id)
    if (!task) return
    if (task.targetPath && existsSync(task.targetPath)) void shell.showItemInFolder(task.targetPath)
    else if (task.targetDir) void shell.openPath(task.targetDir)
  })

  ipcMain.handle('download:remove', (_event, id: string) => {
    tasks.delete(id)
    broadcast('download:update', [...tasks.values()])
  })

  ipcMain.handle('download:delete-local', (_event, id: string) => {
    const task = tasks.get(id)
    if (task?.localFile) {
      try {
        if (existsSync(task.localFile)) unlinkSync(task.localFile)
      } catch {
        // 忽略删除失败
      }
      task.localFile = undefined
    }
    broadcast('download:update', [...tasks.values()])
  })
}
