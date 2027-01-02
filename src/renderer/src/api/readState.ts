/**
 * 已读回执状态（与网页端 stores/conversations.ts 的 readByConv 一致）。
 *
 * - read 帧：{ type:'read', convId, userId, upToId }
 *   userId 是自己时同步清除本端未读；任意成员时记录其已读游标，
 *   单聊里据此在自己发出的消息下显示「已读 / 已发送」。
 * - 进入会话 / 当前会话收到新消息时，按消息最大 id 上报已读（300ms 去抖）。
 * - 游标持久化到 Rust 文件缓存，客户端重启不丢失；登录后尝试从服务端补拉历史游标。
 */
import { reactive } from 'vue'

/** convId -> userId -> upToId */
export const readByConv = reactive<Record<number, Record<number, number>>>({})

const lastReported = new Map<number, number>()
const timers = new Map<number, number>()
let saveTimer: number | undefined
let hydrated = false
const READ_DEBOUNCE_MS = 300
const SAVE_DEBOUNCE_MS = 500

function scheduleSave(): void {
  if (saveTimer) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    saveTimer = undefined
    const plain: Record<string, Record<string, number>> = {}
    for (const [convId, users] of Object.entries(readByConv)) {
      plain[convId] = { ...users }
    }
    void window.modernChat.msgCacheSet('read', plain).catch(() => {})
  }, SAVE_DEBOUNCE_MS)
}

export async function hydrateReadState(): Promise<void> {
  if (hydrated) return
  hydrated = true
  try {
    const raw = (await window.modernChat.msgCacheGet('read')) as Record<string, Record<string, number>> | null
    if (!raw || typeof raw !== 'object') return
    for (const [convId, users] of Object.entries(raw)) {
      if (!users || typeof users !== 'object') continue
      const cid = Number(convId)
      if (!cid) continue
      for (const [uid, upTo] of Object.entries(users)) {
        recordRead(cid, Number(uid), Number(upTo), false)
      }
    }
  } catch {
    /* 忽略缓存读取失败 */
  }
}

export function mergeReadCursors(convId: number, cursors: Record<string, number> | null | undefined): void {
  if (!convId || !cursors || typeof cursors !== 'object') return
  for (const [uid, upTo] of Object.entries(cursors)) {
    recordRead(convId, Number(uid), Number(upTo))
  }
}

export function recordRead(convId: number, userId: number, upToId: number, persist = true): void {
  if (!convId || !userId || upToId <= 0) return
  const prev = readByConv[convId]?.[userId] ?? 0
  if (upToId <= prev) return
  readByConv[convId] = { ...(readByConv[convId] ?? {}), [userId]: upToId }
  if (persist) scheduleSave()
}

export function peerReadUpTo(convId: number, peerId: number | undefined): number {
  if (!convId || !peerId) return 0
  return readByConv[convId]?.[peerId] ?? 0
}

/**
 * 上报当前会话已读位置；与网页端一样用 WS read 帧（服务端会广播给双方及本人其他端）。
 * 只有真正发出去才记水位，WS 未连接时不记，重连后可补发。
 */
export function markRead(convId: number, upToId: number): void {
  if (!convId || upToId <= 0) return
  if (upToId <= (lastReported.get(convId) ?? 0)) return
  const prev = timers.get(convId)
  if (prev) window.clearTimeout(prev)
  timers.set(
    convId,
    window.setTimeout(() => {
      timers.delete(convId)
      const latest = lastReported.get(convId) ?? 0
      if (upToId <= latest) return
      const ok = window.modernChat.wsSend(JSON.stringify({ type: 'read', convId, upToId }))
      void ok.then((n) => {
        if (n < 0) return
        lastReported.set(convId, Math.max(latest, upToId))
      })
    }, READ_DEBOUNCE_MS)
  )
}

export function resetReadState(): void {
  for (const timer of timers.values()) window.clearTimeout(timer)
  timers.clear()
  if (saveTimer) window.clearTimeout(saveTimer)
  saveTimer = undefined
  lastReported.clear()
  hydrated = false
  for (const key of Object.keys(readByConv)) delete readByConv[Number(key)]
  void window.modernChat.msgCacheSet('read', {}).catch(() => {})
}
