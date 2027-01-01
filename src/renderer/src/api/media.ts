import { mediaKind } from './index'

/** 会话列表预览：媒体消息不再显示链接，统一显示 [图片] / [视频] / [语音]；其它链接显示 [链接]。 */
export function mediaPlaceholder(preview: string | null, msgType?: string | null): string {
  const text = (preview ?? '').trim()
  const kind = mediaKind(text, msgType)
  if (kind === 'image') return '[图片]'
  if (kind === 'video') return '[视频]'
  if (kind === 'audio') return '[语音]'
  if (/^https?:\/\//i.test(text) || text.startsWith('/uploads/') || text.startsWith('/avatars/')) return '[链接]'
  return text || '暂无消息'
}

/** 从服务器记录的媒体 URL 中提取文件名（优先 ?name=，再取路径末段），保证带后缀。 */
export function fileNameFromUrl(url: string, msgType?: string): string {
  const raw = (url ?? '').trim()
  if (!raw) return 'media'
  let parsed: URL | null = null
  try {
    parsed = new URL(raw, 'https://newchat.modern-chat.top')
  } catch {
    parsed = null
  }
  let name = ''
  if (parsed) {
    name = parsed.searchParams.get('name')?.trim() ?? ''
    if (!name) {
      const base = parsed.pathname.split('/').pop() ?? ''
      try { name = decodeURIComponent(base) } catch { name = base }
    }
  } else {
    const base = raw.split('#')[0]?.split('?')[0]?.split('/').pop() ?? ''
    try { name = decodeURIComponent(base) } catch { name = base }
  }
  name = name.replace(/[\x00-\x1f\x7f\\/:*?"<>|]/g, '').trim()
  if (!name || name === '.' || name === '..') name = 'media'
  if (!/\.[A-Za-z0-9]{1,8}$/.test(name)) {
    const ext =
      msgType === 'video' ? '.mp4' :
      msgType === 'image' ? '.png' :
      msgType === 'audio' || msgType === 'voice' ? '.mp3' : ''
    name += ext
  }
  return name.slice(0, 180)
}

/** 通过服务端 /upload/meta 查询本站对象存储媒体大小（字节）；失败返回 null。 */
export async function getMediaSize(url: string): Promise<number | null> {
  if (!url || url.startsWith('/uploads/')) return null
  try {
    const res = await window.modernChat.apiRequest<{ size?: number }>({
      method: 'GET',
      path: '/upload/meta',
      query: { url }
    })
    if (!res.ok || typeof res.data?.size !== 'number') return null
    return res.data.size > 0 ? res.data.size : null
  } catch {
    return null
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
