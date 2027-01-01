import type { Message, ReplyBrief } from './index'

export interface ServerMessageFrame {
  type: 'message'
  id: number
  convId: number
  from: {
    id: number
    nickname?: string
    username?: string
    avatar?: string
    avatarThumb?: string
    avatarColor?: string
    kind?: string
  }
  content: string
  msgType: string
  clientMsgId: string
  replyToId?: number | null
  replyTo?: ReplyBrief | null
  mentions?: number[]
  forwarded?: boolean
  createdAt: string
}

export interface ServerFrame {
  type: string
  convId?: number
  messageId?: number
  userId?: number
  reason?: string
  [key: string]: unknown
}

/** 把服务端 message 帧归一成与 REST 一致的消息结构。 */
export function frameToMessage(frame: ServerMessageFrame): Message {
  return {
    id: frame.id,
    conversationId: frame.convId,
    senderId: frame.from?.id ?? 0,
    sender: frame.from,
    clientMsgId: frame.clientMsgId ?? '',
    msgType: frame.msgType ?? 'text',
    content: frame.content ?? '',
    isRecalled: false,
    recalledAt: null,
    editedAt: null,
    replyToId: frame.replyToId ?? frame.replyTo?.id ?? null,
    replyTo: frame.replyTo ?? null,
    mentions: [],
    createdAt: frame.createdAt ?? new Date().toISOString()
  }
}

export function parseFrame(raw: string): ServerFrame | null {
  try {
    const value = JSON.parse(raw) as ServerFrame
    return value && typeof value.type === 'string' ? value : null
  } catch {
    return null
  }
}
