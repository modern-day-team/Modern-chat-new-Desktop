import type { SiteConfig } from './index'

export type UploadKind = 'image' | 'video' | 'audio' | 'file'

/** 单文件大小上限（MB）完全以服务端系统设置为准 */
export function limitOf(kind: UploadKind, site: SiteConfig | null): number | null {
  if (!site) return null
  const value = {
    image: site.maxImageMB,
    video: site.maxVideoMB,
    audio: site.maxAudioMB,
    file: site.maxFileMB
  }[kind]
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

const VIDEO_EXT = ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi']
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']
const AUDIO_EXT = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'amr', 'silk']

export function kindOfFile(file: { name: string; type?: string }): UploadKind {
  const type = (file.type ?? '').toLowerCase()
  const ext = (file.name.split('.').pop() ?? '').toLowerCase()
  // MIME 优先：同样是 .webm，audio/webm 必须按音频发送
  if (type.startsWith('audio/')) return 'audio'
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('image/')) return 'image'
  if (AUDIO_EXT.includes(ext)) return 'audio'
  if (VIDEO_EXT.includes(ext)) return 'video'
  if (IMAGE_EXT.includes(ext)) return 'image'
  return 'file'
}

export function fileToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? '').split(',')[1] ?? '')
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(blob)
  })
}

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '-'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
