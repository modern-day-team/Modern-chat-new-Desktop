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

/** 规范化白名单条目：去协议/尾斜杠/默认端口，拒绝通配符与非法条目。 */
function normalizeDomainPattern(raw: string): { host: string; port: string } | null {
  let p = raw.trim().toLowerCase()
  if (!p || p === '*' || p === '0.0.0.0') return null
  p = p.replace(/^https:\/\//, '').replace(/\/+$/, '')
  if (!p || /[\s@?#]/.test(p)) return null
  let port = ''
  const colon = p.lastIndexOf(':')
  if (colon > 0 && /^\d+$/.test(p.slice(colon + 1))) {
    port = p.slice(colon + 1)
    p = p.slice(0, colon)
    if (port === '443') port = ''
  }
  if (p.startsWith('*.')) p = '*.' + p.slice(2)
  return { host: p, port }
}

/** 判断消息中的 URL 是否允许解析为图片/视频/语音/音频。纯文本渲染不解析 HTML。 */
export function isAllowedMediaUrl(raw: string, domains: string[] | undefined): boolean {
  if (!raw) return false
  const trimmed = raw.trim()
  // 站内同源相对路径（/uploads/...、/avatars/...）：不允许 //、反斜杠或控制字符
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return /^\/(uploads|avatars)\/[A-Za-z0-9._~%/-]+$/.test(trimmed)
  }
  if (!domains || !domains.length) return false
  const patterns = domains.map(normalizeDomainPattern).filter((p): p is { host: string; port: string } => !!p)
  if (!patterns.length) return false

  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  if (url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  const port = url.port === '443' ? '' : url.port
  return patterns.some((p) => {
    if (p.port !== port) return false
    if (p.host.startsWith('*.')) {
      const base = p.host.slice(2)
      return base.includes('.') && host.endsWith('.' + base)
    }
    return host === p.host
  })
}

/** 从纯文本消息中提取可用于媒体解析的 URL（仅当整条消息是独立 URL 或站内相对路径）。 */
export function extractMediaUrl(text: string): string | null {
  const value = text.trim()
  if (/^https?:\/\/[^\s<>"'`]+$/i.test(value)) return value
  if (/^\/(uploads|avatars)\/[A-Za-z0-9._~%/-]+$/.test(value)) return value
  return null
}

export function mediaKind(
  url: string,
  msgType?: string | null
): 'image' | 'video' | 'audio' | null {
  // 服务端 msgType 是权威来源：webm 既可能是视频也可能是语音，优先按消息类型区分
  if (msgType === 'audio' || msgType === 'voice') return 'audio'
  if (msgType === 'video') return 'video'
  if (msgType === 'image') return 'image'
  const path = url.split(/[?#]/)[0].toLowerCase()
  if (/\.(png|jpe?g|gif|webp|bmp|svg)$/.test(path)) return 'image'
  if (/\.(mp3|wav|ogg|m4a|aac|flac|amr|silk)$/.test(path)) return 'audio'
  if (/\.(mp4|webm|mov|m4v)$/.test(path)) return 'video'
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
  avatar?: string
  avatarThumb?: string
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

export interface MessageSender {
  id: number
  username?: string
  nickname?: string
  avatar?: string
  avatarThumb?: string
  avatarColor?: string
}

export interface MemberView {
  userId: number
  role: string
  user: {
    id: number
    username: string
    nickname: string
    avatarColor: string
    avatar: string
    avatarThumb: string
  }
}

/** 引用消息摘要快照（服务端装配，E2EE 会话中的 content 可能是密文截断） */
export interface ReplyBrief {
  id: number
  senderId: number
  senderNickname: string
  msgType: string
  content: string
  isRecalled: boolean
}

export interface Message {
  id: number
  conversationId: number
  senderId: number
  sender?: MessageSender
  clientMsgId: string
  msgType: string
  content: string
  isRecalled: boolean
  recalledAt: string | null
  editedAt: string | null
  replyToId: number | null
  replyTo: ReplyBrief | null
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

export interface TwofaStatus {
  enabled: boolean
  method: '' | 'app' | 'email'
  email: boolean
}

export interface UserBrief {
  id: number
  username: string
  nickname: string
  avatarColor: string
  avatarThumb?: string
  avatar?: string
}

export interface FriendItem {
  id: number
  friend: UserBrief
  status: number
  createdAt: string
}

export interface FriendRequestItem {
  id: number
  from: UserBrief
  createdAt: string
}

export interface FriendOutgoingItem {
  id: number
  to: UserBrief
  createdAt: string
}

export interface FavoriteItem {
  messageId: number
  conversationId: number
  convType: number
  convName: string
  senderId: number
  senderNickname: string
  msgType: string
  content: string
  isRecalled: boolean
  createdAt: string
  favoritedAt: string
}

export interface UserSession {
  id: number
  platform: 'web' | 'desktop' | 'mobile' | 'tablet' | 'other'
  clientType: string
  appVersion: string
  ip: string
  createdAt: string
  lastSeenAt: string
  current: boolean
}

export const api = {
  getSite: () => request<SiteConfig>('/site', { skipAuth: true }),
  getVersion: () => request<{ version: string; commit?: string; buildTime?: string }>('/version', { skipAuth: true }),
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
  members: (conversationId: number) => request<MemberView[]>(`/conversations/${conversationId}/members`),
  messages: (conversationId: number, query: { beforeId?: number; limit?: number } = {}) =>
    request<MessagesPage>(`/conversations/${conversationId}/messages`, { query }),
  readCursors: (conversationId: number) =>
    request<{ cursors?: Record<string, number> }>(`/conversations/${conversationId}/read-cursors`),
  readConversation: (conversationId: number, upToId?: number) =>
    request<unknown>(`/conversations/${conversationId}/read`, {
      method: 'POST',
      body: upToId ? { upToId } : {}
    }),

  // ===== 设置页：账号 / 安全 / 设备 =====
  updateMe: (body: { nickname?: string; email?: string; emailCode?: string; avatar?: string; avatarThumb?: string }) =>
    request<User>('/me', { method: 'PATCH', body }),
  sendEmailChangeCode: (email: string) =>
    request<{ ok: true; cooldownSeconds: number }>('/me/email-code', { method: 'POST', body: { email } }),
  twofaStatus: () => request<TwofaStatus>('/me/2fa'),
  twofaTotpSetup: () => request<{ secret: string; otpauthUrl: string }>('/me/2fa/totp/setup', { method: 'POST' }),
  twofaTotpEnable: (code: string, password: string) =>
    request<{ ok: true; recoveryCodes: string[] }>('/me/2fa/totp/enable', {
      method: 'POST',
      body: { code, password }
    }),
  twofaEmailCode: () =>
    request<{ ok: true; cooldownSeconds: number }>('/me/2fa/email/code', { method: 'POST' }),
  twofaEmailEnable: (code: string, password: string) =>
    request<{ ok: true; recoveryCodes: string[] }>('/me/2fa/email/enable', {
      method: 'POST',
      body: { code, password }
    }),
  twofaDisable: (password: string) =>
    request<{ ok: true }>('/me/2fa/disable', { method: 'POST', body: { password } }),
  sessions: () => request<{ sessions: UserSession[] }>('/me/sessions'),
  revokeSession: (id: number) => request<{ ok: true }>(`/me/sessions/${id}`, { method: 'DELETE' }),
  logoutOthers: () => request<{ ok: true }>('/me/logout-others', { method: 'POST' }),

  // ===== 好友 / 用户搜索 =====
  searchUsers: (kw: string) => request<UserBrief[]>('/users/search', { query: { kw } }),
  friends: () => request<FriendItem[]>('/friends'),
  friendRequests: () => request<FriendRequestItem[]>('/friends/requests'),
  friendOutgoing: () => request<FriendOutgoingItem[]>('/friends/outgoing'),
  friendApply: (toUsername: string) =>
    request<{ ok: true }>('/friends/apply', { method: 'POST', body: { toUsername } }),
  friendHandle: (requestId: number, accept: boolean) =>
    request<{ ok: true }>('/friends/handle', { method: 'POST', body: { requestId, accept } }),
  friendWithdraw: (requestId: number) =>
    request<{ ok: true }>('/friends/withdraw', { method: 'POST', body: { requestId } }),
  friendRemove: (friendId: number) => request<{ ok: true }>(`/friends/${friendId}`, { method: 'DELETE' }),
  createSingle: (toUserId: number) =>
    request<Conversation>('/conversations/single', { method: 'POST', body: { toUserId } }),

  // ===== 消息收藏 =====
  favorites: (limit = 200) => request<FavoriteItem[]>('/favorites', { query: { limit } }),
  favoriteMessage: (messageId: number) =>
    request<{ ok: true }>(`/messages/${messageId}/favorite`, { method: 'PUT' }),
  unfavoriteMessage: (messageId: number) =>
    request<{ ok: true }>(`/messages/${messageId}/favorite`, { method: 'DELETE' }),

  // ===== 语音通话 =====
  callConfig: () =>
    request<{
      enabled?: boolean
      iceServers?: Array<{ urls: string | string[]; username?: string; credential?: string }>
      forceRelay?: boolean
      forceRelayUnavailable?: boolean
      forceRelayReason?: string
      sfuUrl?: string
    }>('/call/config'),
  callQuota: () =>
    request<{
      exempt?: boolean
      voice?: { limitMinutes: number; usedSeconds: number; remainingSeconds: number; unlimited: boolean }
    }>('/call/quota'),
  reportCallUsage: (seconds: number, mediaType: 'audio' | 'video' = 'audio') =>
    request<{ ok: true }>('/call/usage', { method: 'POST', body: { seconds, mediaType } })
}

export function isAuthFailure(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 401 || err.status === 404)
}
