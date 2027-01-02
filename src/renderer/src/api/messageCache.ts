// 会话消息本地缓存：先渲染已缓存内容（内存 → Rust file_storage 磁盘），再后台静默刷新。
// 缓存按「用户 + 会话」隔离，退出登录由主进程清除。
import { api, type Message } from './index'
import { e2ee, isEncrypted } from './e2ee'

export interface MessagePage {
  messages: Message[]
  hasMore: boolean
  ts?: number
}

interface CachedPage extends MessagePage {
  /** 服务端密文签名：内容未变时直接复用已解密消息，跳过重复解密与重绘 */
  signature: string
}

const memory = new Map<number, CachedPage>()
const flights = new Map<number, Promise<CachedPage>>()

export interface PreviewUpdate {
  convId: number
  messageId: number
  content: string
  msgType: string
}

type PreviewListener = (update: PreviewUpdate) => void
const previewListeners = new Set<PreviewListener>()

export function onDecryptedPreview(fn: PreviewListener): () => void {
  previewListeners.add(fn)
  return () => { previewListeners.delete(fn) }
}

/** 发布已解密的会话最后一条消息，供会话列表回填预览 */
export function publishPreview(convId: number, msg: Pick<Message, 'id' | 'content' | 'msgType'>): void {
  if (!msg || isEncrypted(msg.content) || !msg.content) return
  const update: PreviewUpdate = {
    convId,
    messageId: msg.id,
    content: msg.content,
    msgType: msg.msgType
  }
  for (const fn of previewListeners) fn(update)
}

function emitPagePreview(convId: number, rows: Message[]): void {
  if (rows.length) publishPreview(convId, rows[rows.length - 1])
}

function signatureOf(rows: Message[]): string {
  return rows
    .map((m) => {
      const c = typeof m.content === 'string' ? m.content : ''
      const q = m.replyTo?.content ?? ''
      return `${m.id}:${c.length}:${c.slice(0, 12)}:${c.slice(-8)}:${q.length}:${q.slice(0, 8)}`
    })
    .join('|')
}

function briefOf(content: string): string {
  const chars = [...content]
  return chars.length > 60 ? `${chars.slice(0, 60).join('')}…` : content
}

/** 旧缓存里引用快照仍是密文时，用本页已解密消息就地回填 */
function backfillQuotes(rows: Message[]): void {
  const byId = new Map(rows.map((m) => [m.id, m]))
  for (const m of rows) {
    if (!m.replyTo || !isEncrypted(m.replyTo.content)) continue
    const target = byId.get(m.replyTo.id)
    if (target && !isEncrypted(target.content)) {
      m.replyTo = { ...m.replyTo, content: briefOf(target.content) }
    }
  }
}

async function decryptAll(convId: number, rows: Message[]): Promise<Message[]> {
  const out = rows.map((m) => ({ ...m, replyTo: m.replyTo ? { ...m.replyTo } : null }))
  const targets = out.filter((m) => isEncrypted(m.content))
  if (targets.length) {
    await Promise.all(
      targets.map(async (m) => {
        m.content = await e2ee.decrypt(convId, m.content, 'msg')
      })
    )
  }
  // 服务端引用快照直接取数据库密文并截断 60 字；用本页已解密的原文回填引用块
  const byId = new Map(out.map((m) => [m.id, m]))
  const quoteCiphers = out.filter((m) => m.replyTo && isEncrypted(m.replyTo.content))
  if (quoteCiphers.length) {
    await Promise.all(
      quoteCiphers.map(async (m) => {
        const replyTo = m.replyTo!
        const target = byId.get(replyTo.id)
        if (target && !isEncrypted(target.content)) {
          replyTo.content = briefOf(target.content)
        } else {
          const plain = await e2ee.decrypt(convId, replyTo.content, 'msg')
          if (plain && !isEncrypted(plain)) replyTo.content = briefOf(plain)
          else replyTo.content = ''
        }
      })
    )
  }
  return out
}

export async function loadCachedMessages(convId: number): Promise<CachedPage | null> {
  const mem = memory.get(convId)
  if (mem) return mem
  try {
    const raw = (await window.modernChat.msgCacheGet(convId)) as Partial<CachedPage> | null
    if (!raw || !Array.isArray(raw.messages) || !raw.messages.length) return null
    const page = raw as CachedPage
    backfillQuotes(page.messages)
    if (!page.signature) page.signature = signatureOf(page.messages)
    memory.set(convId, page)
    emitPagePreview(convId, page.messages)
    return page
  } catch {
    return null
  }
}

export async function fetchAndCacheMessages(convId: number): Promise<CachedPage> {
  const page = await api.messages(convId, { limit: 30 })
  // 服务端 PageBefore 按消息 id 倒序返回（最新在前），聊天界面需翻转为旧→新
  const rows = [...(page.messages ?? [])].reverse()
  const sig = signatureOf(rows)
  const prev = memory.get(convId)
  const messages = prev && prev.signature === sig ? prev.messages : await decryptAll(convId, rows)
  const result: CachedPage = {
    messages,
    hasMore: Boolean(page.hasMore),
    ts: Date.now(),
    signature: sig
  }
  memory.set(convId, result)
  emitPagePreview(convId, messages)
  void window.modernChat.msgCacheSet(convId, result).catch(() => {})
  return result
}

/** 上翻加载更早一页（beforeId 之前），解密后合并进缓存并返回新增部分。 */
export async function fetchOlderMessages(
  convId: number,
  beforeId: number
): Promise<{ messages: Message[]; hasMore: boolean }> {
  const page = await api.messages(convId, { beforeId, limit: 30 })
  const rows = [...(page.messages ?? [])].reverse()
  const older = rows.length ? await decryptAll(convId, rows) : []
  const prev = memory.get(convId)
  if (prev && older.length) {
    const seen = new Set(prev.messages.map((m) => m.id))
    const merged = [...older.filter((m) => !seen.has(m.id)), ...prev.messages]
    backfillQuotes(merged)
    const result: CachedPage = {
      messages: merged,
      hasMore: Boolean(page.hasMore),
      ts: Date.now(),
      signature: signatureOf(merged)
    }
    memory.set(convId, result)
    void window.modernChat.msgCacheSet(convId, result).catch(() => {})
  }
  return { messages: older, hasMore: Boolean(page.hasMore) }
}

export function getMessageFlight(convId: number): Promise<CachedPage> | null {
  return flights.get(convId) ?? null
}

/** 预热会话消息，避免切换时等待网络；重复调用自动去重。 */
export function prefetchMessages(convId: number, force = false): Promise<CachedPage> {
  const cached = memory.get(convId)
  if (cached && !force) {
    emitPagePreview(convId, cached.messages)
    return Promise.resolve(cached)
  }
  const existing = flights.get(convId)
  if (existing) return existing
  const flight = fetchAndCacheMessages(convId)
    .catch((err) => {
      flights.delete(convId)
      throw err
    })
    .finally(() => flights.delete(convId))
  flights.set(convId, flight)
  return flight
}

export function clearMessageCache(): void {
  memory.clear()
}
