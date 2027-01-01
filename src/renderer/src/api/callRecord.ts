/** 通话记录消息解析：{"peerId":3,"mediaType":"video","seconds":54,"callerId":2,"callername":"..."} */

export interface CallRecord {
  mediaType: 'video' | 'audio'
  seconds: number
  callerId: number | null
  peerId: number | null
  /** 服务端字段正在改造，可能为主叫名或已拼好的 "A→B" */
  callerName: string
}

export function parseCallRecord(content: unknown): CallRecord | null {
  if (typeof content !== 'string') return null
  const text = content.trim()
  if (!text.startsWith('{') || !text.endsWith('}')) return null
  let obj: Record<string, unknown>
  try {
    obj = JSON.parse(text) as Record<string, unknown>
  } catch {
    return null
  }
  if (!obj || typeof obj !== 'object') return null
  const mediaType = obj.mediaType
  if (mediaType !== 'video' && mediaType !== 'audio') return null
  const rawSeconds = Number(obj.seconds)
  if (!Number.isFinite(rawSeconds) || rawSeconds < 0) return null
  if (obj.callerId === undefined && obj.peerId === undefined && obj.callername === undefined && obj.callerName === undefined) {
    return null
  }
  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v :
    typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null
  const name = [obj.callername, obj.callerName, obj.caller_name, obj.callerNickname]
    .find((v) => typeof v === 'string' && v.trim())
  return {
    mediaType,
    seconds: Math.floor(rawSeconds),
    callerId: num(obj.callerId),
    peerId: num(obj.peerId),
    callerName: typeof name === 'string' ? name.trim() : ''
  }
}

/** 从完整 JSON 或被截断的摘要中识别通话记录类型 */
export function callTypeOf(content: string): 'video' | 'audio' | null {
  if (typeof content !== 'string') return null
  const text = content.trim()
  if (!text.startsWith('{')) return null
  const rec = parseCallRecord(text)
  if (rec) return rec.mediaType
  if (/^\{[^{}]*"mediaType"\s*:\s*"(video|audio)"/.test(text)) {
    return /"mediaType"\s*:\s*"video"/.test(text) ? 'video' : 'audio'
  }
  return null
}

/** 自动换算：HH小时MM分钟SS秒 / MM分钟SS秒 / SS秒 */
export function formatCallDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}小时${m}分钟${s}秒`
  if (m > 0) return `${m}分钟${s}秒`
  return `${s}秒`
}

/** callername 若已由服务端拼成 "A→B"，直接使用；否则按主叫→被叫拼装 */
export function callRoute(record: CallRecord, resolveName: (id: number | null) => string): string {
  if (/[→➜⇒]/.test(record.callerName) || record.callerName.includes('->')) {
    return record.callerName.replace(/\s*->\s*/, '→')
  }
  const from = record.callerName || resolveName(record.callerId)
  const to = resolveName(record.peerId)
  return `${from || '?'}→${to || '?'}`
}
