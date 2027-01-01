import { app, BrowserWindow, dialog, ipcMain, net, protocol } from 'electron'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'

const SITE_ORIGIN = 'https://newchat.modern-chat.top'
const MAX_CACHE_BYTES = 200 * 1024 * 1024
const inFlight = new Map<string, Promise<string>>()

function cacheDir(): string {
  const dir = join(app.getPath('userData'), 'media-cache')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export function normalizeMediaUrl(raw: string): string {
  const value = (raw ?? '').trim()
  if (value.startsWith('/uploads/') || value.startsWith('/avatars/')) return SITE_ORIGIN + value
  return value
}

function isSafeUrl(raw: string): boolean {
  if (!raw || raw.length > 2048 || /[\x00-\x1f\x7f\\]/.test(raw)) return false
  try {
    const u = new URL(normalizeMediaUrl(raw))
    return u.protocol === 'https:' && !u.username && !u.password
  } catch {
    return false
  }
}

function keyOf(url: string): string {
  return createHash('sha256').update(url).digest('hex')
}

function extOf(url: string): string {
  const ext = extname(url.split(/[?#]/)[0]).toLowerCase()
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '.bin'
}

function filePath(url: string): string {
  return join(cacheDir(), keyOf(url) + extOf(url))
}

function localUrlOf(url: string): string {
  return `mc-cache://media/${keyOf(url)}${extOf(url)}`
}

function coverDir(): string {
  const dir = join(cacheDir(), 'covers')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

function coverJpg(url: string): string {
  return join(coverDir(), keyOf(url) + '.jpg')
}

function coverMeta(url: string): string {
  return join(coverDir(), keyOf(url) + '.json')
}

interface CoverRecord {
  dataUrl?: string
  time?: number | null
}

function readCoverRecord(url: string): CoverRecord {
  try {
    const meta = JSON.parse(readFileSync(coverMeta(url), 'utf-8')) as CoverRecord
    const jpg = coverJpg(url)
    const dataUrl = existsSync(jpg) && statSync(jpg).size > 0
      ? `data:image/jpeg;base64,${readFileSync(jpg).toString('base64')}`
      : ''
    return { dataUrl, time: typeof meta.time === 'number' && Number.isFinite(meta.time) ? meta.time : null }
  } catch {
    return {}
  }
}

function writeCoverRecord(url: string, patch: CoverRecord): void {
  const prev = readCoverRecord(url)
  // 已有封面时不再修改记录（只随机一次）
  if (prev.dataUrl) return
  const next: CoverRecord = { time: patch.time ?? prev.time ?? null }
  if (patch.dataUrl) {
    const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(patch.dataUrl)
    if (match) {
      const buf = Buffer.from(match[1], 'base64')
      if (buf.length > 0 && buf.length <= 2 * 1024 * 1024) {
        writeFileSync(coverJpg(url), buf)
        next.dataUrl = patch.dataUrl
      }
    }
  }
  writeFileSync(coverMeta(url), JSON.stringify(next), 'utf-8')
}

export function cachedFile(url: string): string | null {
  const normalized = normalizeMediaUrl(url)
  if (!isSafeUrl(normalized)) return null
  const file = filePath(normalized)
  try {
    if (existsSync(file) && statSync(file).size > 0) return file
  } catch {
    // 忽略读取异常
  }
  return null
}

function broadcastCached(url: string, localUrl: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('media:cached', { url, localUrl })
  }
}

/** 后台下载并缓存白名单媒体；已缓存直接返回 mc-cache:// 地址。 */
export async function cacheMedia(rawUrl: string): Promise<string> {
  if (!isSafeUrl(rawUrl)) return ''
  const url = normalizeMediaUrl(rawUrl)
  const existing = cachedFile(url)
  if (existing) return localUrlOf(url)

  const inflight = inFlight.get(url)
  if (inflight) return inflight

  const task = (async () => {
    const dest = filePath(url)
    const tmp = dest + '.part'
    try {
      const res = await net.fetch(url)
      if (!res.ok || !res.body) return ''
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length === 0 || buf.length > MAX_CACHE_BYTES) return ''
      writeFileSync(tmp, buf)
      renameSync(tmp, dest)
      const localUrl = localUrlOf(url)
      broadcastCached(url, localUrl)
      return localUrl
    } catch {
      return ''
    }
  })()
  inFlight.set(url, task)
  try {
    return await task
  } finally {
    inFlight.delete(url)
  }
}

/** 读取媒体字节（优先本地缓存），供图片编辑器生成无跨域限制的 dataURL。 */
export async function readMediaDataUrl(rawUrl: string): Promise<string> {
  if (!isSafeUrl(rawUrl)) return ''
  const url = normalizeMediaUrl(rawUrl)
  const cached = cachedFile(url)
  const buf = cached ? readFileSync(cached) : null
  let mime = ''
  if (!buf) {
    try {
      const res = await net.fetch(url)
      if (!res.ok) return ''
      const ab = await res.arrayBuffer()
      if (ab.byteLength > MAX_CACHE_BYTES) return ''
      mime = res.headers.get('content-type')?.split(';')[0] || ''
      const data = Buffer.from(ab)
      // 顺手写入缓存
      const dest = filePath(url)
      writeFileSync(dest + '.part', data)
      renameSync(dest + '.part', dest)
      broadcastCached(url, localUrlOf(url))
      return `data:${mime || mimeFromUrl(url)};base64,${data.toString('base64')}`
    } catch {
      return ''
    }
  }
  return `data:${mimeFromUrl(url)};base64,${buf.toString('base64')}`
}

function mimeFromUrl(url: string): string {
  const ext = extname(url.split(/[?#]/)[0]).toLowerCase()
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml'
  }
  return map[ext] ?? 'application/octet-stream'
}

export function registerMediaCacheHandlers(): void {
  protocol.registerFileProtocol('mc-cache', (request, callback) => {
    try {
      const name = decodeURIComponent(new URL(request.url).pathname.replace(/^\//, ''))
      const file = join(cacheDir(), name)
      if (/^[a-f0-9]{64}\.[a-z0-9]{1,8}$/.test(name) && existsSync(file)) {
        callback({ path: file })
      } else {
        callback({ error: -6 })
      }
    } catch {
      callback({ error: -6 })
    }
  })

  ipcMain.handle('media:resolve', (_event, rawUrl: string) => {
    if (!isSafeUrl(rawUrl)) return { localUrl: '', cached: false }
    const url = normalizeMediaUrl(rawUrl)
    const file = cachedFile(url)
    return { localUrl: file ? localUrlOf(url) : '', cached: Boolean(file) }
  })

  ipcMain.handle('media:cache', (_event, rawUrl: string) => cacheMedia(rawUrl))

  /** 读取已记录的随机视频封面（含选帧时间）；命中后渲染层无需再加载视频。 */
  ipcMain.handle('media:cover-get', (_event, rawUrl: string) => {
    if (!isSafeUrl(rawUrl)) return { dataUrl: '', time: null }
    return readCoverRecord(normalizeMediaUrl(rawUrl))
  })

  /** 记录随机封面：只写入一次，后续直接复用，不再重新随机。 */
  ipcMain.handle('media:cover-save', (_event, rawUrl: string, patch: CoverRecord) => {
    if (!isSafeUrl(rawUrl) || !patch || typeof patch !== 'object') return false
    try {
      writeCoverRecord(normalizeMediaUrl(rawUrl), patch)
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('media:download', async (event, rawUrl: string, defaultName: string) => {
    if (!isSafeUrl(rawUrl)) return ''
    const url = normalizeMediaUrl(rawUrl)
    const local = await cacheMedia(url)
    const file = cachedFile(url)
    if (!file) return ''
    const win = BrowserWindow.fromWebContents(event.sender)
    const cleanName = (defaultName || basename(url.split(/[?#]/)[0]) || 'media').replace(/[\x00-\x1f\x7f\\/:*?"<>|]/g, '').slice(0, 180)
    const options = {
      title: '下载媒体文件',
      defaultPath: cleanName,
      filters: [{ name: '媒体文件', extensions: ['*'] }]
    }
    const save = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (save.canceled || !save.filePath) return ''
    try {
      copyFileSync(file, save.filePath)
      return save.filePath
    } catch {
      return ''
    }
  })
}
