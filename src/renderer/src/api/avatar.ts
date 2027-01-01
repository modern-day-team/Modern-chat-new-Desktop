/** 服务端头像字段常为 /uploads/... 相对路径，Electron 渲染层是 file:// 或 localhost，必须补全站点 origin。 */
const API_ORIGIN = 'https://newchat.modern-chat.top'

export function resolveAvatarUrl(raw?: string | null): string {
  if (!raw) return ''
  const value = raw.trim()
  if (!value) return ''
  if (/^data:image\//i.test(value)) return value
  if (/^https:\/\//i.test(value)) return value
  if (value.startsWith('/')) return API_ORIGIN + value
  if (!/^[a-z][a-z\d+.-]*:/i.test(value)) return API_ORIGIN + '/' + value
  return ''
}
