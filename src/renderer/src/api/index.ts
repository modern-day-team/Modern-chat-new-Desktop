export interface ApiErrorInfo {
  status: number
  message: string
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface SiteConfig {
  name: string
  allowRegister: boolean
  maintenanceMode: boolean
  maintenanceMessage: string
  requireInviteCode: boolean
  requireEmail: boolean
  requireEmailVerify: boolean
  maxMessageLength: number
  recallMinutes: number
  maxGroupMembers: number
  maxImageMB: number
  maxAudioMB: number
  maxFileMB: number
  maxVideoMB: number
  call: { enabled: boolean; configured?: boolean }
  uploadRelayFallback?: boolean
  e2eeEnabled?: boolean
  /** 服务端下发的媒体域名白名单；未下发时所有外部媒体 URL 一律显示原文本 */
  mediaDomains?: string[]
}

/** 判断消息中的 URL 是否允许解析为图片/视频/语音/音频。纯文本渲染不解析 HTML。 */
export function isAllowedMediaUrl(raw: string, domains: string[] | undefined): boolean {
  if (!raw || !domains || !domains.length) return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  if (url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  return domains.some((pattern) => {
    const p = pattern.trim().toLowerCase()
    if (!p || p === '*' || p === '0.0.0.0') return false
    if (p.startsWith('*.')) {
      const base = p.slice(2)
      return base.includes('.') && host.endsWith('.' + base)
    }
    return host === p
  })
}

/** 从纯文本消息中提取可用于媒体解析的 URL（仅取第一个独立 URL）。 */
export function extractMediaUrl(text: string): string | null {
  const match = text.trim().match(/^https?:\/\/[^\s<>"'`]+$/i)
  return match ? match[0] : null
}

export function mediaKind(url: string): 'image' | 'video' | 'audio' | null {
  const path = url.split(/[?#]/)[0].toLowerCase()
  if (/\.(png|jpe?g|gif|webp|bmp|svg)$/.test(path)) return 'image'
  if (/\.(mp4|webm|mov|m4v)$/.test(path)) return 'video'
  if (/\.(mp3|wav|ogg|m4a|aac|flac|amr|silk)$/.test(path)) return 'audio'
  return null
}

export interface User {
  id: number
  username: string
  nickname: string
  avatarColor: string
  avatar: string
  avatarThumb: string
  email: string
  role: string
  createdAt: string
}

export interface Peer {
  id: number
  username: string
  nickname: string
  avatarColor: string
  avatar: string
  avatarThumb: string
}

export interface Conversation {
  id: number
  type: number
  name: string | null
  peer: Peer | null
  ownerId: number | null
  memberCount: number
  lastMessageId: number | null
  lastMessageAt: string | null
  lastMessagePreview: string
  lastMessageType: string | null
  lastReadMessageId: number | null
  unreadCount: number
  pinned: boolean
  muted: boolean
  mentionUnread: boolean
}

export interface Message {
  id: number
  conversationId: number
  senderId: number
  clientMsgId: string
  msgType: string
  content: string
  isRecalled: boolean
  recalledAt: string | null
  editedAt: string | null
  replyToId: number | null
  replyTo: Message | null
  mentions: Array<{ id: number; username: string; nickname: string }>
  createdAt: string
}

export interface MessagesPage {
  messages: Message[]
  hasMore: boolean
  nextCursor?: number
}

export interface LoginResult {
  token: string
  user: User
}

export interface TwofaResult {
  twofa: true
  ticket: string
  method: string
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  query?: Record<string, string | number | undefined>
  skipAuth?: boolean
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const result = await window.modernChat.apiRequest<T>({
    method: options.method ?? 'GET',
    path,
    body: options.body,
    query: options.query,
    skipAuth: options.skipAuth
  })
  if (!result.ok) {
    throw new ApiError(result.status, result.error ?? `请求失败（${result.status}）`)
  }
  return result.data
}

export const api = {
  getSite: () => request<SiteConfig>('/site', { skipAuth: true }),
  login: (username: string, password: string) =>
    request<LoginResult | TwofaResult>('/auth/login', {
      method: 'POST',
      body: { username, password },
      skipAuth: true
    }),
  register: (payload: {
    username: string
    password: string
    nickname: string
    email?: string
    emailCode?: string
    inviteCode?: string
  }) =>
    request<LoginResult>('/auth/register', {
      method: 'POST',
      body: payload,
      skipAuth: true
    }),
  sendEmailCode: (email: string) =>
    request<{ cooldownSeconds?: number }>('/auth/email-code', {
      method: 'POST',
      body: { email },
      skipAuth: true
    }),
  me: () => request<User>('/me'),
  logout: () => request<unknown>('/auth/logout', { method: 'POST', skipAuth: true }),
  conversations: () => request<Conversation[]>('/conversations'),
  messages: (conversationId: number, query: { beforeId?: number; limit?: number } = {}) =>
    request<MessagesPage>(`/conversations/${conversationId}/messages`, { query }),
  readConversation: (conversationId: number, messageId?: number) =>
    request<unknown>(`/conversations/${conversationId}/read`, {
      method: 'POST',
      body: messageId ? { messageId } : {}
    })
}

export function isAuthFailure(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 401 || err.status === 404)
}
