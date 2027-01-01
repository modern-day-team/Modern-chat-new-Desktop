/** HEVC / H.265 解码能力探测与降级判断。 */

const HEVC_CONTAINER_EXT = new Set(['hevc', 'h265', 'mp4', 'm4v', 'mov', 'mkv', 'ts', 'm2ts'])
const HEVC_MARK = /(\.hevc|\.h265|hvc1|hev1|h265|hevc)/i
const HEVC_URL_CONTAINER = /\.(mp4|m4v|mov|mkv|ts|m2ts)(?:[?#]|$)/i

/** 文件名、URL 或 MIME 中显式带有 HEVC/H.265 标识 */
export function isExplicitHevc(name: string, url = '', mime = ''): boolean {
  return HEVC_MARK.test(`${name} ${url} ${mime}`)
}

/** 可能是 HEVC 的容器（含 MP4/MOV/M4V/MKV/TS），无法从扩展名排除 */
export function isHevcCandidate(name: string, url = '', mime = ''): boolean {
  if (isExplicitHevc(name, url, mime)) return true
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return HEVC_CONTAINER_EXT.has(ext) || HEVC_URL_CONTAINER.test(url)
}

/** 浏览器是否声明支持 HEVC 解码；Windows Chromium 通常返回空字符串 */
export function canPlayHevc(): boolean {
  try {
    const v = document.createElement('video')
    return Boolean(
      v.canPlayType('video/mp4; codecs="hvc1"') ||
      v.canPlayType('video/mp4; codecs="hev1"') ||
      v.canPlayType('video/hevc')
    )
  } catch {
    return false
  }
}

/** 视频解码失败时，是否应按 HEVC 不支持降级为仅音频播放 */
export function shouldFallbackHevc(name: string, url = '', mime = ''): boolean {
  if (!isHevcCandidate(name, url, mime)) return false
  return isExplicitHevc(name, url, mime) || !canPlayHevc()
}
