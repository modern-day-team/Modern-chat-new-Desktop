// E2EE 与网页端完全兼容：服务端托管会话密钥（多端同步）+ AES-256-GCM 信封。
// 信封格式：
//   enc1. + base64url([ver=1][nonce12][ciphertext+tag])
//   enc2. + base64url([ver=2][keyId u32be][nonce12][ciphertext+tag])
// AAD = "mc-e2ee|<convId>|<purpose>"，purpose = 'msg' | 'edit'。
import { ApiError } from './index'

const ENC_PREFIX = 'enc1.'
const ENC2_PREFIX = 'enc2.'
export const UNDECRYPTABLE = '[无法解密的加密消息]'
export const ENCRYPTED_PREVIEW = '[加密消息]'

export type E2eePurpose = 'msg' | 'edit'

export function isEncrypted(content: unknown): content is string {
  return (
    typeof content === 'string' &&
    (content.startsWith(ENC_PREFIX) || content.startsWith(ENC2_PREFIX))
  )
}

interface ParsedEnvelope {
  version: 1 | 2
  keyId: number | null
  nonce: Uint8Array
  ciphertext: Uint8Array
}

interface ConvKeyInfo {
  enabled: boolean
  found: boolean
  key?: string
  keyId?: number
  keys?: Array<{ keyId: number; key: string }>
  fromPublicKey?: string
  wrappedKey?: string
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0
    const b = i + 1 < bytes.length ? (bytes[i + 1] ?? 0) : 0
    const c = i + 2 < bytes.length ? (bytes[i + 2] ?? 0) : 0
    out += B64URL[a >> 2]
    out += B64URL[((a & 3) << 4) | (b >> 4)]
    out += i + 1 < bytes.length ? B64URL[((b & 15) << 2) | (c >> 6)] : ''
    out += i + 2 < bytes.length ? B64URL[c & 63] : ''
  }
  return out
}

function base64UrlToBytes(s: string): Uint8Array {
  if (s.length % 4 === 1) throw new Error('invalid base64url')
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
  return out
}

function buf(v: Uint8Array): ArrayBuffer {
  if (v.byteOffset === 0 && v.byteLength === v.buffer.byteLength && v.buffer instanceof ArrayBuffer) {
    return v.buffer
  }
  return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle
  if (!s) throw new Error('当前环境不支持 Web Crypto')
  return s
}

function aadFor(convId: number, purpose: E2eePurpose): Uint8Array {
  return new TextEncoder().encode(`mc-e2ee|${convId}|${purpose}`)
}

function parseEnvelope(content: string): ParsedEnvelope {
  if (!isEncrypted(content)) throw new Error('消息不是加密信封')
  const isV2 = content.startsWith(ENC2_PREFIX)
  const raw = base64UrlToBytes(content.slice(isV2 ? ENC2_PREFIX.length : ENC_PREFIX.length))
  if (isV2) {
    if (raw.length < 5 + 12 + 16 || raw[0] !== 2) throw new Error('加密信封格式无效')
    return {
      version: 2,
      keyId: new DataView(raw.buffer, raw.byteOffset + 1, 4).getUint32(0, false),
      nonce: raw.subarray(5, 17),
      ciphertext: raw.subarray(17)
    }
  }
  if (raw.length < 1 + 12 + 16 || raw[0] !== 1) throw new Error('加密信封格式无效')
  return {
    version: 1,
    keyId: null,
    nonce: raw.subarray(1, 13),
    ciphertext: raw.subarray(13)
  }
}

async function importCk(ck: Uint8Array): Promise<CryptoKey> {
  return subtle().importKey('raw', buf(ck), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

async function encryptContent(
  plain: string,
  ck: Uint8Array,
  convId: number,
  purpose: E2eePurpose,
  keyId?: number
): Promise<string> {
  const c = globalThis.crypto
  const s = subtle()
  const key = await importCk(ck)
  const nonce = c.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(
    await s.encrypt(
      { name: 'AES-GCM', iv: buf(nonce), additionalData: buf(aadFor(convId, purpose)) },
      key,
      buf(new TextEncoder().encode(plain))
    )
  )
  if (keyId !== undefined && keyId > 0) {
    const id = new Uint8Array(4)
    new DataView(id.buffer).setUint32(0, keyId >>> 0, false)
    return ENC2_PREFIX + bytesToBase64Url(concat(new Uint8Array([2]), id, nonce, ct))
  }
  return ENC_PREFIX + bytesToBase64Url(concat(new Uint8Array([1]), nonce, ct))
}

async function decryptParsed(
  parsed: ParsedEnvelope,
  ck: Uint8Array,
  convId: number,
  purpose: E2eePurpose
): Promise<string> {
  const key = await importCk(ck)
  const plain = await subtle().decrypt(
    {
      name: 'AES-GCM',
      iv: buf(parsed.nonce),
      additionalData: buf(aadFor(convId, purpose))
    },
    key,
    buf(parsed.ciphertext)
  )
  return new TextDecoder().decode(plain)
}

async function getConvKey(convId: number): Promise<ConvKeyInfo> {
  const res = await window.modernChat.apiRequest<ConvKeyInfo>({
    method: 'GET',
    path: `/e2ee/conversations/${convId}/key`
  })
  if (!res.ok) throw new ApiError(res.status, res.error ?? `获取加密密钥失败（${res.status}）`)
  return res.data
}

export async function addProtectedURLs(convId: number, urls: string[]): Promise<void> {
  if (!urls.length) return
  try {
    await window.modernChat.apiRequest({
      method: 'PUT',
      path: `/e2ee/conversations/${convId}/protected-urls`,
      body: { urls }
    })
  } catch {
    // 上报失败不影响消息发送
  }
}

/** 会话密钥环：服务端托管 CK，任意已登录设备都能取回同一把密钥与历史版本，实现多端解密。 */
class E2eeManager {
  private enabled = new Map<number, boolean>()
  private currentKey = new Map<number, Uint8Array>()
  private currentKeyId = new Map<number, number>()
  private keyRing = new Map<number, Map<number, Uint8Array>>()
  private flights = new Map<number, Promise<ConvKeyInfo>>()

  reset(): void {
    this.enabled.clear()
    this.currentKey.clear()
    this.currentKeyId.clear()
    this.keyRing.clear()
    this.flights.clear()
  }

  isEnabled(convId: number): boolean {
    return this.enabled.get(convId) === true
  }

  /** WS e2ee_state 帧：开关变化后清掉本地密钥，下次发送/解密重新取。 */
  applyRemoteState(convId: number, next: boolean): void {
    this.enabled.set(convId, next)
    this.currentKey.delete(convId)
    this.currentKeyId.delete(convId)
    this.keyRing.delete(convId)
    this.flights.delete(convId)
  }

  private fetchInfo(convId: number): Promise<ConvKeyInfo> {
    const existing = this.flights.get(convId)
    if (existing) return existing
    const flight = getConvKey(convId)
    this.flights.set(convId, flight)
    const cleanup = () => {
      if (this.flights.get(convId) === flight) this.flights.delete(convId)
    }
    void flight.then(cleanup, cleanup)
    return flight
  }

  private ingest(convId: number, info: ConvKeyInfo): void {
    let ring = this.keyRing.get(convId)
    if (!ring) {
      ring = new Map()
      this.keyRing.set(convId, ring)
    }
    for (const item of info.keys ?? []) {
      if (item && item.keyId > 0 && item.key) {
        try {
          ring.set(item.keyId, base64UrlToBytes(item.key))
        } catch {
          // 忽略损坏的历史版本
        }
      }
    }
    if (info.key) {
      try {
        const bytes = base64UrlToBytes(info.key)
        const id = info.keyId && info.keyId > 0 ? info.keyId : 1
        ring.set(id, bytes)
        this.currentKey.set(convId, bytes)
        this.currentKeyId.set(convId, id)
      } catch {
        // 忽略损坏的当前密钥
      }
    }
  }

  /** 发送前确认开关已同步；未同步时先取一次，避免加密会话误发明文。 */
  async isEnabledAsync(convId: number): Promise<boolean> {
    if (!this.enabled.has(convId)) await this.refreshEnabled(convId)
    return this.isEnabled(convId)
  }

  async refreshEnabled(convId: number): Promise<boolean> {
    try {
      const info = await this.fetchInfo(convId)
      this.enabled.set(convId, info.enabled)
      this.ingest(convId, info)
      return info.enabled
    } catch {
      return false
    }
  }

  private async ensureKey(convId: number, force = false): Promise<boolean> {
    if (!force && this.currentKey.has(convId)) return true
    try {
      const info = await this.fetchInfo(convId)
      this.enabled.set(convId, info.enabled)
      this.ingest(convId, info)
      return this.currentKey.has(convId)
    } catch {
      return false
    }
  }

  /** 加密待发送的消息；会话启用 E2EE 但密钥不可用时返回 null，调用方应中止发送而非明文兜底。 */
  async encrypt(
    convId: number,
    plain: string,
    purpose: E2eePurpose = 'msg'
  ): Promise<string | null> {
    if (!this.isEnabled(convId)) return plain
    if (!(await this.ensureKey(convId))) return null
    const ck = this.currentKey.get(convId)
    if (!ck) return null
    return encryptContent(plain, ck, convId, purpose, this.currentKeyId.get(convId) ?? 1)
  }

  /** 解密消息；非密文原样返回，密文无法解开返回占位文案。 */
  async decrypt(
    convId: number,
    content: string,
    purpose: E2eePurpose = 'msg'
  ): Promise<string> {
    if (!isEncrypted(content)) return content
    let parsed: ParsedEnvelope
    try {
      parsed = parseEnvelope(content)
    } catch {
      return UNDECRYPTABLE
    }
    // enc2 指定了 keyId 但本地密钥环没有该版本（可能刚被其它端轮换）：强制重取密钥列表
    const missingVersion =
      parsed.keyId !== null && !this.keyRing.get(convId)?.has(parsed.keyId)
    if (!(await this.ensureKey(convId, missingVersion))) return UNDECRYPTABLE

    const candidates: Uint8Array[] = []
    const ring = this.keyRing.get(convId)
    if (parsed.keyId !== null) {
      const specific = ring?.get(parsed.keyId)
      if (specific) candidates.push(specific)
    }
    const current = this.currentKey.get(convId)
    if (current && !candidates.includes(current)) candidates.push(current)
    if (ring) {
      for (const id of [...ring.keys()].sort((a, b) => b - a)) {
        const ck = ring.get(id)
        if (ck && !candidates.includes(ck)) candidates.push(ck)
      }
    }
    const plain = await this.tryCandidates(parsed, candidates, convId, purpose)
    if (plain !== null) return plain
    // 首次未解开可能是密钥刚轮换 / 本地密钥缓存过期：强制重取密钥列表再试一次
    if (!(await this.ensureKey(convId, true))) return UNDECRYPTABLE
    const retry: Uint8Array[] = []
    const refreshed = this.keyRing.get(convId)
    if (parsed.keyId !== null) {
      const specific = refreshed?.get(parsed.keyId)
      if (specific) retry.push(specific)
    }
    const freshCurrent = this.currentKey.get(convId)
    if (freshCurrent && !retry.includes(freshCurrent)) retry.push(freshCurrent)
    if (refreshed) {
      for (const id of [...refreshed.keys()].sort((a, b) => b - a)) {
        const ck = refreshed.get(id)
        if (ck && !retry.includes(ck)) retry.push(ck)
      }
    }
    return (await this.tryCandidates(parsed, retry, convId, purpose)) ?? UNDECRYPTABLE
  }

  private async tryCandidates(
    parsed: ParsedEnvelope,
    candidates: Uint8Array[],
    convId: number,
    purpose: E2eePurpose
  ): Promise<string | null> {
    for (const ck of candidates) {
      try {
        return await decryptParsed(parsed, ck, convId, purpose)
      } catch {
        // 历史密钥轮换：继续尝试下一个候选 CK
      }
    }
    return null
  }
}

export const e2ee = new E2eeManager()
