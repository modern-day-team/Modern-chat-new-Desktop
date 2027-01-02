<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { fileToBase64, formatSize, kindOfFile, limitOf, type UploadKind } from '../../api/upload'
import { getSiteOnce } from '../../api/siteCache'
import { t } from '../../i18n'
import { api, extractMediaUrl, isAllowedMediaUrl, mediaKind, type Conversation, type MemberView, type Message, type ReplyBrief, type User } from '../../api'
import { addProtectedURLs, e2ee, isEncrypted } from '../../api/e2ee'
import { fetchOlderMessages, getMessageFlight, loadCachedMessages, prefetchMessages, publishPreview } from '../../api/messageCache'
import { fileNameFromUrl, getMediaSize } from '../../api/media'
import { getVideoAutoLoad, VIDEO_AUTOLOAD_DEFAULT, type VideoAutoLoadPref } from '../../api/preferences'
import { markRead, mergeReadCursors, peerReadUpTo } from '../../api/readState'
import { callRoute, callTypeOf, parseCallRecord, type CallRecord } from '../../api/callRecord'
import CallRecordCard from './CallRecordCard.vue'
import { frameToMessage, parseFrame, type ServerMessageFrame } from '../../api/ws'
import AvatarBadge from '../common/AvatarBadge.vue'
import AudioBubble from './AudioBubble.vue'
import VideoCover from './VideoCover.vue'
import CachedImage from './CachedImage.vue'

const props = defineProps<{
  conversation: Conversation
  user: User | null
  userId: number | null
  members: MemberView[]
  favVersion?: number
}>()
const emit = defineEmits<{
  voiceCall: [peerId: number, peerName: string]
  groupVoiceCall: [convId: number, convName: string]
  notify: [payload: { title: string; body: string; convId: number }]
}>()

const callEnabled = ref(false)
void getSiteOnce().then((s) => { callEnabled.value = s.call?.enabled === true })
const canVoiceCall = computed(
  () => callEnabled.value && (
    (props.conversation.type === 1 && !!props.conversation.peer) ||
    props.conversation.type === 2
  )
)

const messages = ref<Message[]>([])
const loading = ref(false)
const error = ref('')

/** 输入框上方所有提示（含通话记录点击提示）统一 15 秒后自动收起 */
const ERROR_TOAST_MS = 15000
let errorTimer: number | undefined
function showError(msg: string): void {
  error.value = msg
  window.clearTimeout(errorTimer)
  errorTimer = window.setTimeout(() => { error.value = '' }, ERROR_TOAST_MS)
}
function clearError(): void {
  window.clearTimeout(errorTimer)
  error.value = ''
}
const hasMore = ref(false)
const loadingMore = ref(false)
const showJumpBottom = ref(false)
const text = ref('')
const replyTarget = ref<Message | null>(null)
const uploading = ref(false)
const wsConnected = ref(false)
const uploadProgress = ref<{ sent: number; total: number; percent: number; name: string } | null>(null)
const activeUploadToken = ref('')
const activeUploadName = ref('')
const unsubscribeUploadProgress = window.modernChat.onUploadProgress((p) => {
  if (p.token !== activeUploadToken.value) return
  uploadProgress.value = {
    sent: p.sent,
    total: p.total,
    percent: Math.min(100, p.percent),
    name: activeUploadName.value
  }
})

async function runWithProgress<T>(name: string, fn: (token: string) => Promise<T>): Promise<T> {
  const token = crypto.randomUUID()
  activeUploadToken.value = token
  activeUploadName.value = name
  uploadProgress.value = { sent: 0, total: 0, percent: 0, name }
  try {
    return await fn(token)
  } finally {
    activeUploadToken.value = ''
    uploadProgress.value = null
  }
}
const emojiOpen = ref(false)
const mentionOpen = ref(false)
const mentionQuery = ref('')
const recording = ref(false)
const recordSeconds = ref(0)
const dropFiles = ref<File[] | null>(null)
const dropActive = ref(false)
const mentionIds: number[] = []
const EMOJIS = ['😀','😃','😄','😁','😆','😅','😂','🤣','😊','😇','🙂','😉','😍','🥰','😘','😋','😎','🤩','🥳','😏','🤔','🤨','😐','😑','😶','🙄','😬','😴','🤒','🤯','😭','😤','😡','🥺','😱','🫠','👍','👎','👏','🙌','🤝','💪','🙏','❤️','🧡','💛','💚','💙','💜','🔥','✨','🎉','🎊','💡','✅','❌','⭐','🚀','📌','📎','📷','🎬','🎵','☕','🍀','🌈','🐱','🐶']

let recorder: MediaRecorder | null = null
let audioStream: MediaStream | null = null
let recordChunks: Blob[] = []
let recordTimer: number | undefined

const limitSummary = ref('')
void getSiteOnce().then((s) => {
  limitSummary.value = `图片 ${s.maxImageMB} MB · 视频 ${s.maxVideoMB} MB · 音频 ${s.maxAudioMB} MB · 文件 ${s.maxFileMB} MB`
}).catch(() => {})

const mentionCandidates = computed(() => {
  const list: Array<{ id: number; name: string; username: string }> = []
  if (props.conversation.type === 1 && props.conversation.peer) {
    const peer = props.conversation.peer
    list.push({ id: peer.id, name: peer.nickname || peer.username, username: peer.username })
  }
  for (const m of props.members) {
    list.push({ id: m.user.id, name: m.user.nickname || m.user.username, username: m.user.username })
  }
  const q = mentionQuery.value.trim().toLowerCase()
  const unique = [...new Map(list.map((x) => [x.id, x])).values()]
  return q ? unique.filter((x) => x.name.toLowerCase().includes(q) || x.username.toLowerCase().includes(q)) : unique
})
let cachedMediaDomains: string[] = []
const mediaDomains = ref<string[]>(cachedMediaDomains)
const videoPref = ref<VideoAutoLoadPref>({ ...VIDEO_AUTOLOAD_DEFAULT })
const autoOpenedIds = new Set<number>()
const feedRef = ref<HTMLElement | null>(null)

void getSiteOnce().then((s) => {
  cachedMediaDomains = s.mediaDomains ?? []
  mediaDomains.value = cachedMediaDomains
})

function allowedMedia(msg: Message): { url: string; kind: 'image' | 'video' | 'audio'; name: string } | null {
  if (msg.isRecalled || typeof msg.content !== 'string') return null
  const url = extractMediaUrl(msg.content)
  if (!url) return null
  if (!isAllowedMediaUrl(url, mediaDomains.value)) return null
  const kind = mediaKind(url, msg.msgType)
  return kind ? { url, kind, name: fileNameFromUrl(url, msg.msgType) } : null
}

function openMedia(kind: 'video' | 'image', url: string, name: string): void {
  void window.modernChat.mediaOpen({ kind, url, name, title: name })
}

/** 自动加载视频：仅当开关开启且服务器记录的大小 ≤ 阈值时自动打开独立视频窗口；无法确认大小则保持手动加载。 */
async function maybeAutoOpenVideo(msg: Message, media: { url: string; name: string }): Promise<boolean> {
  if (!videoPref.value.enabled || autoOpenedIds.has(msg.id)) return false
  autoOpenedIds.add(msg.id)
  const maxBytes = videoPref.value.maxMB * 1024 * 1024
  const size = await getMediaSize(media.url)
  if (size !== null && size <= maxBytes) {
    openMedia('video', media.url, media.name)
    return true
  }
  return false
}

async function autoOpenHistoryVideos(rows: Message[]): Promise<void> {
  if (!videoPref.value.enabled) return
  // 打开会话时最多自动打开一条最新且符合阈值的小视频，避免历史消息刷屏弹窗
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const msg = rows[i]
    const media = allowedMedia(msg)
    if (!media || media.kind !== 'video') continue
    if (await maybeAutoOpenVideo(msg, media)) return
  }
}

function scrollToBottom(force = false): void {
  if (!force && showJumpBottom.value) return
  setTimeout(() => {
    if (feedRef.value) {
      feedRef.value.scrollTop = feedRef.value.scrollHeight
      showJumpBottom.value = false
    }
  }, 0)
}

function onFeedScroll(): void {
  const el = feedRef.value
  if (!el) return
  showJumpBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight > 120
  if (el.scrollTop < 80 && hasMore.value && !loadingMore.value) void loadOlder()
}

/** 上翻加载更早消息，保持当前阅读位置不跳动。 */
async function loadOlder(): Promise<void> {
  const convId = props.conversation.id
  const minId = messages.value.reduce((min, m) => (m.id > 0 && m.id < min ? m.id : min), Number.MAX_SAFE_INTEGER)
  if (!Number.isFinite(minId) || loadingMore.value || !hasMore.value) return
  loadingMore.value = true
  const el = feedRef.value
  const prevHeight = el?.scrollHeight ?? 0
  const prevTop = el?.scrollTop ?? 0
  try {
    const older = await fetchOlderMessages(convId, minId)
    if (props.conversation.id !== convId) return
    const seen = new Set(messages.value.map((m) => m.id))
    const fresh = older.messages.filter((m) => !seen.has(m.id))
    if (fresh.length) messages.value = [...fresh, ...messages.value]
    hasMore.value = older.hasMore
    await nextTick()
    if (el) el.scrollTop = prevTop + (el.scrollHeight - prevHeight)
  } catch {
    /* 加载失败时保留 hasMore，下次滚动可重试 */
  } finally {
    loadingMore.value = false
  }
}

function upsertMessage(msg: Message) {
  const idx = messages.value.findIndex((m) => m.id === msg.id || (msg.clientMsgId && m.clientMsgId === msg.clientMsgId))
  if (idx >= 0) {
    messages.value.splice(idx, 1, msg)
  } else {
    messages.value.push(msg)
    messages.value.sort((a, b) => a.id - b.id)
  }
  scrollToBottom()
}

function briefOf(content: string): string {
  const chars = [...content]
  return chars.length > 60 ? `${chars.slice(0, 60).join('')}…` : content
}

/** 消息/编辑解密完成后，把明文摘要回填到引用它的气泡 */
function syncQuoteOf(convId: number, msg: Message): void {
  if (convId !== props.conversation.id || isEncrypted(msg.content)) return
  const summary = briefOf(msg.content)
  for (const m of messages.value) {
    if (m.replyTo && m.replyTo.id === msg.id) m.replyTo.content = summary
    if (m.replyToId === msg.id && !m.replyTo) {
      m.replyTo = {
        id: msg.id,
        senderId: msg.senderId,
        senderNickname: senderOf(msg).name,
        msgType: msg.msgType,
        content: summary,
        isRecalled: msg.isRecalled
      }
    }
  }
}

void getVideoAutoLoad().then((p) => { videoPref.value = p })

/** 单聊对方已读游标（来自 read 帧），用于自己发出消息的「已读 / 未读」。 */
const peerReadCursor = computed(() =>
  props.conversation.type === 1 ? peerReadUpTo(props.conversation.id, props.conversation.peer?.id) : 0
)
function isReadByPeer(msg: Message): boolean {
  return peerReadCursor.value > 0 && peerReadCursor.value >= msg.id
}
function maxMessageId(): number {
  let max = 0
  for (const m of messages.value) if (m.id > max) max = m.id
  return max
}
function markReadCurrent(convId: number, upToId: number): void {
  if (upToId > 0) markRead(convId, upToId)
}

const unsubscribe = window.modernChat.onWsFrame((raw) => {
  const frame = parseFrame(raw)
  if (!frame) return
  if (frame.type === 'message' && frame.convId === props.conversation.id) {
    const convId = props.conversation.id
    const msg = frameToMessage(frame as unknown as ServerMessageFrame)
    void e2ee.decrypt(convId, msg.content, 'msg').then((plain) => {
      if (frame.convId !== props.conversation.id) return
      msg.content = plain
      if (msg.replyTo && isEncrypted(msg.replyTo.content)) {
        const target = messages.value.find((m) => m.id === msg.replyTo!.id)
        if (target && !isEncrypted(target.content)) msg.replyTo.content = briefOf(target.content)
      }
      upsertMessage(msg)
      syncQuoteOf(convId, msg)
      publishPreview(convId, msg)
      const media = allowedMedia(msg)
      if (media?.kind === 'video') void maybeAutoOpenVideo(msg, media)
      if (msg.senderId !== props.userId) {
        markReadCurrent(convId, Math.max(msg.id, maxMessageId()))
        if (!props.conversation.muted && !document.hasFocus()) {
          emit('notify', {
            title: props.conversation.type === 1 ? senderOf(msg).name : (props.conversation.name || t('groupChat')),
            body: messageText(msg),
            convId
          })
        }
      }
    })
  } else if (frame.type === 'message_update' && frame.convId === props.conversation.id) {
    const target = messages.value.find((m) => m.id === frame.id)
    if (target && typeof frame.content === 'string') {
      void e2ee.decrypt(props.conversation.id, frame.content, 'edit').then((plain) => {
        target.content = plain
        syncQuoteOf(props.conversation.id, target)
        publishPreview(props.conversation.id, target)
      })
    }
  } else if (frame.type === 'recall' && frame.convId === props.conversation.id) {
    const target = messages.value.find((m) => m.id === frame.messageId)
    if (target) target.isRecalled = true
    for (const m of messages.value) {
      if (m.replyTo && m.replyTo.id === frame.messageId) m.replyTo.isRecalled = true
    }
  }
})

const unsubscribeStatus = window.modernChat.onWsStatus((s) => {
  wsConnected.value = Boolean(s.connected)
})
window.modernChat.wsStatus()
  .then((s) => { wsConnected.value = Boolean(s.connected) })
  .catch(() => {})

onUnmounted(() => {
  window.clearTimeout(errorTimer)
  unsubscribeUploadProgress()
  unsubscribe()
  unsubscribeStatus()
  window.clearInterval(recordTimer)
  if (recorder && recorder.state !== 'inactive') recorder.stop()
  audioStream?.getTracks().forEach((tr) => tr.stop())
})

async function sendChatFrame(msgType: string, content: string, mentions?: number[]): Promise<boolean> {
  const frame: Record<string, unknown> = {
    type: 'chat',
    convId: props.conversation.id,
    clientMsgId: crypto.randomUUID(),
    content,
    msgType
  }
  if (mentions?.length) frame.mentions = mentions
  if (replyTarget.value?.id) frame.replyToId = replyTarget.value.id
  const result = await window.modernChat.wsSend(JSON.stringify(frame))
  if (result !== 0) {
    showError(t('desktop.loadFailed'))
    return false
  }
  replyTarget.value = null
  return true
}

async function send() {
  const value = text.value.trim()
  if (!value || !wsConnected.value) return
  const convId = props.conversation.id
  const enabled = await e2ee.isEnabledAsync(convId)
  let content = value
  if (enabled) {
    const encrypted = await e2ee.encrypt(convId, value, 'msg')
    if (!encrypted) {
      showError(t('e2ee.noKey'))
      return
    }
    content = encrypted
  }
  const mentions = [...mentionIds]
  const ok = await sendChatFrame('text', content, mentions)
  if (ok) {
    text.value = ''
    mentionIds.length = 0
    const refs = value.match(/\/uploads\/[A-Za-z0-9._~%/-]+/g)
    if (enabled && refs?.length) {
      void addProtectedURLs(convId, [...new Set(refs)])
    }
  }
}

/** 前端按服务端 /api/site 单文件上限预检，超限直接拒绝且不发起上传 */
async function checkFileLimit(size: number, kind: UploadKind, name: string): Promise<string | null> {
  try {
    const site = await getSiteOnce()
    const limit = limitOf(kind, site)
    if (limit !== null && size > limit * 1024 * 1024) {
      return t('desktop.fileTooLarge', { name, limit })
    }
  } catch {
    // 站点配置不可用时由主进程/服务端继续校验
  }
  return null
}

async function pickAndSend(kind: UploadKind): Promise<void> {
  if (uploading.value || !wsConnected.value) return
  clearError()
  const chosen = await window.modernChat.uploadChoose(kind)
  if (chosen.canceled) return
  const name = chosen.name ?? 'file'
  const limitMsg = await checkFileLimit(chosen.size ?? 0, kind, name)
  if (limitMsg) {
    showError(limitMsg)
    return
  }
  if (!chosen.ok || !chosen.path) return
  uploading.value = true
  try {
    const res = await runWithProgress(name, (token) =>
      window.modernChat.uploadPath({ path: chosen.path!, kind, token })
    )
    if (!res.ok || !res.url) {
      showError(res.error || t('desktop.uploadFailed'))
      return
    }
    await sendChatFrame(kind, res.url)
  } catch (err) {
    showError(err instanceof Error ? err.message : t('desktop.uploadFailed'))
  } finally {
    uploading.value = false
  }
}

function insertText(value: string): void {
  text.value += value
}

function pickEmoji(emoji: string): void {
  insertText(emoji)
  emojiOpen.value = false
}

function pickMention(m: { id: number; name: string }): void {
  insertText(`@${m.name} `)
  mentionIds.push(m.id)
  mentionOpen.value = false
  mentionQuery.value = ''
}

function stopRecording(): void {
  if (recorder && recorder.state !== 'inactive') recorder.stop()
}

async function toggleRecording(): Promise<void> {
  if (recording.value) {
    stopRecording()
    return
  }
  if (!wsConnected.value || uploading.value) return
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    audioStream = stream
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm'
    recorder = new MediaRecorder(stream, { mimeType: mime })
    recordChunks = []
    recorder.ondataavailable = (e) => { if (e.data.size > 0) recordChunks.push(e.data) }
    recorder.onstop = async () => {
      window.clearInterval(recordTimer)
      recording.value = false
      recordSeconds.value = 0
      audioStream?.getTracks().forEach((tr) => tr.stop())
      audioStream = null
      const blob = new Blob(recordChunks, { type: 'audio/webm' })
      recordChunks = []
      if (blob.size < 200) return
      const limitMsg = await checkFileLimit(blob.size, 'audio', 'voice.webm')
      if (limitMsg) {
        showError(limitMsg)
        return
      }
      uploading.value = true
      try {
        const b64 = await fileToBase64(blob)
        const res = await runWithProgress('voice.webm', (token) =>
          window.modernChat.uploadBlob({
            base64: b64,
            kind: 'audio',
            filename: 'voice.webm',
            mime: blob.type || 'audio/webm',
            token
          })
        )
        if (res.ok && res.url) await sendChatFrame('audio', res.url)
        else showError(res.error || t('desktop.uploadFailed'))
      } catch (err) {
        showError(err instanceof Error ? err.message : t('desktop.uploadFailed'))
      } finally {
        uploading.value = false
      }
    }
    recorder.start(250)
    recording.value = true
    recordSeconds.value = 0
    recordTimer = window.setInterval(() => {
      recordSeconds.value += 1
      if (recordSeconds.value >= 60) stopRecording()
    }, 1000)
  } catch {
    // 无录音权限或设备时降级为选择音频文件
    void pickAndSend('audio')
  }
}

function onDragOver(e: DragEvent): void {
  if (!e.dataTransfer?.types.includes('Files')) return
  e.preventDefault()
  dropActive.value = true
}

function onDragLeave(e: DragEvent): void {
  if (e.currentTarget === e.target) dropActive.value = false
}

function onDrop(e: DragEvent): void {
  e.preventDefault()
  dropActive.value = false
  const files = Array.from(e.dataTransfer?.files ?? [])
  if (files.length) dropFiles.value = files
}

async function confirmDropSend(): Promise<void> {
  const files = dropFiles.value
  dropFiles.value = null
  if (!files?.length || !wsConnected.value) return
  uploading.value = true
  clearError()
  try {
    for (const file of files) {
      const kind = kindOfFile(file)
      const limitMsg = await checkFileLimit(file.size, kind, file.name)
      if (limitMsg) {
        showError(limitMsg)
        continue
      }
      const path = window.modernChat.filePathForDropped(file)
      const res = await runWithProgress(file.name, (token) =>
        path
          ? window.modernChat.uploadPath({ path, kind, token, mime: file.type })
          : fileToBase64(file).then((base64) =>
              window.modernChat.uploadBlob({ base64, kind, filename: file.name, token, mime: file.type })
            )
      )
      if (!res.ok || !res.url) {
        showError(`${file.name}：${res.error || t('desktop.uploadFailed')}`)
        continue
      }
      await sendChatFrame(kind, res.url)
    }
  } catch (err) {
    showError(err instanceof Error ? err.message : t('desktop.uploadFailed'))
  } finally {
    uploading.value = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    send()
  }
}

function displayName(conv: Conversation): string {
  return conv.type === 1 ? (conv.peer?.nickname ?? conv.peer?.username ?? t('desktop.unknownUser')) : (conv.name ?? t('desktop.groupChat'))
}

function isSelf(msg: Message): boolean {
  return props.userId !== null && msg.senderId === props.userId
}

function avatarSrc(conv: Conversation): string {
  return conv.type === 1
    ? (conv.peer?.avatarThumb || conv.peer?.avatar || '')
    : (conv.avatarThumb || conv.avatar || '')
}

function avatarColor(conv: Conversation): string {
  return conv.type === 1 ? (conv.peer?.avatarColor || 'var(--td-brand-color)') : '#2ba471'
}

function senderOf(msg: Message): { name: string; src: string; color: string } {
  if (isSelf(msg)) {
    return {
      name: props.user?.nickname || props.user?.username || t('desktop.me'),
      src: props.user?.avatarThumb || props.user?.avatar || '',
      color: props.user?.avatarColor || 'var(--td-brand-color)'
    }
  }
  if (props.conversation.type === 1 && props.conversation.peer?.id === msg.senderId) {
    const peer = props.conversation.peer
    return {
      name: peer.nickname || peer.username || t('desktop.unknownUser'),
      src: peer.avatarThumb || peer.avatar || '',
      color: peer.avatarColor || 'var(--td-brand-color)'
    }
  }
  const member = props.members.find((m) => m.userId === msg.senderId)
  if (member) {
    return {
      name: member.user.nickname || member.user.username || t('desktop.unknownUser'),
      src: member.user.avatarThumb || member.user.avatar || '',
      color: member.user.avatarColor || '#7b8290'
    }
  }
  return {
    name: msg.sender?.nickname || msg.sender?.username || t('desktop.unknownUser'),
    src: msg.sender?.avatarThumb || msg.sender?.avatar || '',
    color: msg.sender?.avatarColor || '#7b8290'
  }
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function callPlaceholder(content: string): string {
  const type = callTypeOf(content)
  return type ? (type === 'video' ? t('desktop.videoCallPlaceholder') : t('desktop.voiceCallPlaceholder')) : ''
}

function messageText(msg: Message): string {
  if (msg.isRecalled) return t('desktop.recalling')
  const placeholder = callPlaceholder(msg.content)
  if (placeholder) return placeholder
  // 未命中域名白名单的链接（含 video/audio/image 等类型）一律显示原文，不渲染成媒体或类型占位
  return msg.content || `[${msg.msgType}]`
}

function nameOfUser(id: number | null): string {
  if (id === null) return ''
  if (props.user?.id === id) return props.user.nickname || props.user.username || t('desktop.me')
  if (props.conversation.type === 1 && props.conversation.peer?.id === id) {
    const p = props.conversation.peer
    return p.nickname || p.username || t('desktop.unknownUser')
  }
  const m = props.members.find((x) => x.userId === id)
  if (m) return m.user.nickname || m.user.username || t('desktop.unknownUser')
  return t('desktop.unknownUser')
}

function callOf(msg: Message): { record: CallRecord; route: string } | null {
  if (msg.isRecalled) return null
  const record = parseCallRecord(msg.content)
  if (!record) return null
  return { record, route: callRoute(record, nameOfUser) }
}

function peerNameOfCall(): string {
  return props.conversation.peer?.nickname ||
    props.conversation.peer?.username ||
    displayName(props.conversation)
}

function onVoiceCallClick(): void {
  if (!canVoiceCall.value) return
  if (props.conversation.type === 2) {
    emit('groupVoiceCall', props.conversation.id, props.conversation.name || t('groupChat'))
    return
  }
  if (!props.conversation.peer) return
  emit('voiceCall', props.conversation.peer.id, peerNameOfCall())
}

function onCallCard(record: CallRecord): void {
  if (record.mediaType === 'audio') {
    if (!callEnabled.value) {
      showError(t('desktop.callUnsupportedVoice'))
      return
    }
    const target = record.peerId ?? props.conversation.peer?.id ?? 0
    if (target > 0) emit('voiceCall', target, peerNameOfCall())
    else showError(t('desktop.callUnsupportedVoice'))
    return
  }
  // 视频通话卡片仅作通话记录展示，不再弹出「不支持客户端拨打」提示
}

const QUOTE_TYPE_KEY: Record<string, string> = {
  image: 'quoteImage',
  audio: 'quoteAudio',
  sticker: 'quoteSticker',
  video: 'quoteVideo',
  chatcard: 'quoteCard',
  file: 'quoteFile'
}

function quoteContentText(msgType: string, content: string, isRecalled: boolean): string {
  if (isRecalled) return t('desktop.quoteRecalled')
  // 通话记录优先于 msgType：即使服务端把通话记录标成 video/audio 也显示 [视频通话]/[语音通话]
  const callText = callPlaceholder(content)
  if (callText) return callText
  const key = QUOTE_TYPE_KEY[msgType]
  if (key) return t(`desktop.${key}`)
  if (isEncrypted(content)) return t('desktop.quoteEncrypted')
  return briefOf(content) || t('desktop.quoteEncrypted')
}

function quoteTextOf(r: ReplyBrief): string {
  return quoteContentText(r.msgType, r.content, r.isRecalled)
}

function quoteOf(msg: Message): { id: number; name: string; text: string } | null {
  let r = msg.replyTo
  if (!r && msg.replyToId) {
    const target = messages.value.find((m) => m.id === msg.replyToId)
    if (target) {
      r = {
        id: target.id,
        senderId: target.senderId,
        senderNickname: senderOf(target).name,
        msgType: target.msgType,
        content: isEncrypted(target.content) ? '' : briefOf(target.content),
        isRecalled: target.isRecalled
      }
    }
  }
  if (!r) return null
  return { id: r.id, name: r.senderNickname || t('desktop.unknownUser'), text: quoteTextOf(r) }
}

function startQuote(msg: Message): void {
  if (msg.isRecalled || isEncrypted(msg.content)) return
  replyTarget.value = msg
}

function cancelQuote(): void {
  replyTarget.value = null
}

const favoritedIds = ref<Set<number>>(new Set())
const favBusy = ref(false)
async function loadFavoriteIds(): Promise<void> {
  try {
    const rows = await api.favorites(200)
    favoritedIds.value = new Set((Array.isArray(rows) ? rows : []).map((r) => r.messageId))
  } catch {
    // 收藏状态拉取失败不影响消息展示
  }
}
async function toggleFavorite(msg: Message): Promise<void> {
  if (favBusy.value || !msg.id) return
  favBusy.value = true
  try {
    if (favoritedIds.value.has(msg.id)) {
      await api.unfavoriteMessage(msg.id)
      const next = new Set(favoritedIds.value)
      next.delete(msg.id)
      favoritedIds.value = next
    } else {
      await api.favoriteMessage(msg.id)
      const next = new Set(favoritedIds.value)
      next.add(msg.id)
      favoritedIds.value = next
    }
  } catch (err) {
    showError(err instanceof Error ? err.message : t('desktop.loadFailed'))
  } finally {
    favBusy.value = false
  }
}
watch(() => props.favVersion, () => { void loadFavoriteIds() })

function jumpToMessage(id: number): void {
  const el = document.getElementById(`msg-${id}`)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  el.classList.add('is-flash')
  window.setTimeout(() => el.classList.remove('is-flash'), 1400)
}

async function loadMessages(): Promise<void> {
  const convId = props.conversation.id
  replyTarget.value = null
  clearError()
  void loadFavoriteIds()
  // 先瞬间渲染本地缓存（内存或 Rust 磁盘），不显示「加载中…」
  const cached = await loadCachedMessages(convId)
  if (props.conversation.id !== convId) return
  if (cached) {
    messages.value = cached.messages
    hasMore.value = cached.hasMore
    loading.value = false
    scrollToBottom(true)
    void autoOpenHistoryVideos(cached.messages)
    markReadCurrent(convId, maxMessageId())
  } else {
    messages.value = []
    loading.value = true
  }
  try {
    const page = await (getMessageFlight(convId) ?? prefetchMessages(convId, true))
    if (props.conversation.id !== convId) return
    messages.value = page.messages
    hasMore.value = page.hasMore
    loading.value = false
    scrollToBottom(true)
    void autoOpenHistoryVideos(page.messages)
    markReadCurrent(convId, maxMessageId())
    // 尝试补拉服务端已读游标（后端未实现该接口时静默忽略，仍以实时 read 帧为准）
    void api.readCursors(convId)
      .then((res) => { if (props.conversation.id === convId) mergeReadCursors(convId, res?.cursors) })
      .catch(() => {})
  } catch (err) {
    if (props.conversation.id !== convId) return
    loading.value = false
    showError(err instanceof Error ? err.message : t('desktop.loadFailed'))
  }
}

watch(() => props.conversation.id, loadMessages, { immediate: true })
</script>

<template>
  <section
    class="msgpane"
    :class="{ 'is-drop-active': dropActive }"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <header class="msgpane__header">
      <div class="msgpane__identity">
        <AvatarBadge
          :name="displayName(conversation)"
          :src="avatarSrc(conversation)"
          :color="avatarColor(conversation)"
          :size="32"
        />
        <div class="msgpane__title">
          <span class="msgpane__name">{{ displayName(conversation) }}</span>
          <span class="msgpane__sub">
            {{ wsConnected ? (conversation.type === 2 ? `${conversation.memberCount} ${t('desktop.members')}` : t('desktop.online')) : t('desktop.connecting') }}
            <template v-if="e2ee.isEnabled(conversation.id)"> · {{ t('desktop.encrypted') }}</template>
          </span>
        </div>
      </div>
      <div class="msgpane__actions">
        <button
          v-if="canVoiceCall"
          type="button"
          class="msgpane__action"
          :title="t('desktop.voiceCall')"
          :aria-label="t('desktop.voiceCall')"
          @click="onVoiceCallClick"
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6.5 4.5 9 7l-1.5 2a11 11 0 0 0 7.5 7.5L17 15l2.5 2.5-2 2.5c-6.5-.5-12-6-12.5-12.5l2.5-3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
          </svg>
        </button>
      </div>
    </header>

    <div ref="feedRef" class="msgpane__feed" @scroll="onFeedScroll">
      <div v-if="loading" class="msgpane__empty">{{ t('common.loading') }}</div>
      <div v-else-if="!messages.length" class="msgpane__empty">
        <div class="msgpane__empty-icon">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.5" />
            <circle cx="9.5" cy="12" r="1" fill="currentColor" />
            <circle cx="12" cy="12" r="1" fill="currentColor" />
            <circle cx="14.5" cy="12" r="1" fill="currentColor" />
          </svg>
        </div>
        <p>{{ t('desktop.noMessages') }}</p>
      </div>

      <div v-else class="msgpane__messages">
        <button
          v-if="hasMore"
          type="button"
          class="msgpane__more"
          :disabled="loadingMore"
          @click="loadOlder"
        >{{ loadingMore ? t('common.loading') : t('desktop.earlierMessages') }}</button>
        <template v-for="msg in messages" :key="msg.id">
          <div v-if="msg.isRecalled" class="recall">
            <span class="recall__text">{{ t('desktop.recalling') }}</span>
            <span class="recall__time">{{ formatTime(msg.createdAt) }}</span>
          </div>
          <div
            v-else
            :id="'msg-' + msg.id"
            class="bubble"
            :class="{ 'is-self': isSelf(msg), 'is-quoted': replyTarget?.id === msg.id }"
          >
            <AvatarBadge
              :name="senderOf(msg).name"
              :src="senderOf(msg).src"
              :color="senderOf(msg).color"
              :size="32"
            />
            <div class="bubble__body">
              <div
                v-if="conversation.type === 2 && !isSelf(msg)"
                class="bubble__sender"
              >
                {{ senderOf(msg).name }}
              </div>
              <button
                v-if="quoteOf(msg)"
                type="button"
                class="bubble__quote"
                :title="t('desktop.jumpToQuote')"
                @click="jumpToMessage(quoteOf(msg)!.id)"
              >
                <span class="bubble__quote-name">{{ quoteOf(msg)!.name }}</span>
                <span class="bubble__quote-text">{{ quoteOf(msg)!.text }}</span>
              </button>
              <template v-if="allowedMedia(msg)">
                <CachedImage
                  v-if="allowedMedia(msg)?.kind === 'image'"
                  :url="allowedMedia(msg)!.url"
                  :name="allowedMedia(msg)!.name"
                  :light="isSelf(msg)"
                  @open="openMedia('image', allowedMedia(msg)!.url, allowedMedia(msg)!.name)"
                />
                <VideoCover
                  v-else-if="allowedMedia(msg)?.kind === 'video'"
                  :url="allowedMedia(msg)!.url"
                  :name="allowedMedia(msg)!.name"
                  @open="openMedia('video', allowedMedia(msg)!.url, allowedMedia(msg)!.name)"
                />
                <AudioBubble
                  v-else
                  :url="allowedMedia(msg)!.url"
                  :name="allowedMedia(msg)!.name"
                  :light="isSelf(msg)"
                />
              </template>
              <CallRecordCard
                v-else-if="callOf(msg)"
                :record="callOf(msg)!.record"
                :route="callOf(msg)!.route"
                :light="isSelf(msg)"
                @open="onCallCard(callOf(msg)!.record)"
              />
              <div v-else class="bubble__text">{{ messageText(msg) }}</div>
              <div class="bubble__foot">
                <span
                  v-if="isSelf(msg) && conversation.type === 1 && msg.id > 0"
                  class="bubble__read"
                  :class="{ 'is-read': isReadByPeer(msg) }"
                >{{ isReadByPeer(msg) ? t('message.read') : t('message.sent') }}</span>
                <span class="bubble__time">{{ formatTime(msg.createdAt) }}</span>
                <button type="button" class="bubble__quote-action" :title="t('desktop.quoteAction')" @click="startQuote(msg)">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M9 14H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2v5h2V5h2v7a2 2 0 0 1-2 2Zm10 0h-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2v5h2V5h2v7a2 2 0 0 1-2 2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="bubble__quote-action"
                  :class="{ 'is-favorited': favoritedIds.has(msg.id) }"
                  :title="favoritedIds.has(msg.id) ? t('favorites.remove') : t('favorites.title')"
                  @click="toggleFavorite(msg)"
                >
                  <svg viewBox="0 0 24 24" :fill="favoritedIds.has(msg.id) ? 'currentColor' : 'none'" aria-hidden="true">
                    <path d="m12 4 2.5 5.1 5.6.8-4.05 3.95.96 5.6L12 16.6l-5.01 2.65.96-5.6L3.9 9.9l5.6-.8L12 4Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </template>
      </div>
      <button
        v-if="showJumpBottom"
        type="button"
        class="msgpane__jump"
        @click="scrollToBottom(true)"
      >{{ t('message.backToBottom') }} ↓</button>
    </div>

    <footer class="composer">
      <div v-if="replyTarget" class="composer__reply">
        <span class="composer__reply-text">{{ t('desktop.replyingTo') }} {{ senderOf(replyTarget).name }}：{{ quoteContentText(replyTarget.msgType, replyTarget.content, replyTarget.isRecalled) }}</span>
        <button type="button" :title="t('desktop.cancelQuote')" @click="cancelQuote">×</button>
      </div>
      <div v-if="uploadProgress" class="upload-progress">
        <div class="upload-progress__top">
          <span class="upload-progress__name" :title="uploadProgress.name">{{ uploadProgress.name }}</span>
          <span>{{ formatSize(uploadProgress.sent) }} / {{ formatSize(uploadProgress.total) }} · {{ uploadProgress.percent }}%</span>
        </div>
        <div class="upload-progress__bar"><i :style="{ width: uploadProgress.percent + '%' }" /></div>
      </div>
      <div v-if="error && messages.length" class="composer__error">
        <span>{{ error }}</span>
        <button type="button" @click="clearError">×</button>
      </div>
      <div class="composer__box">
        <div v-if="emojiOpen" class="composer__popover composer__popover--emoji">
          <button v-for="e in EMOJIS" :key="e" type="button" class="composer__emoji" @click="pickEmoji(e)">{{ e }}</button>
        </div>
        <div v-if="mentionOpen" class="composer__popover composer__popover--mention">
          <input v-model="mentionQuery" class="composer__mention-search" type="text" :placeholder="t('desktop.mention')" />
          <div class="composer__mention-list">
            <button v-for="m in mentionCandidates" :key="m.id" type="button" class="composer__mention-item" @click="pickMention(m)">
              <span>{{ m.name }}</span><small>@{{ m.username }}</small>
            </button>
            <p v-if="!mentionCandidates.length" class="composer__mention-empty">{{ t('desktop.noConversations') }}</p>
          </div>
        </div>
        <textarea
          v-model="text"
          class="composer__input"
          rows="1"
          :placeholder="t('desktop.inputPlaceholder')"
          @keydown="onKeydown"
        ></textarea>
        <div class="composer__footer">
          <div class="composer__tools">
            <button type="button" class="composer__tool" :class="{ 'is-active': emojiOpen }" :title="t('desktop.emoji')" :aria-label="t('desktop.emoji')" @click="emojiOpen = !emojiOpen; mentionOpen = false">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.5" />
                <path d="M9 10h.01M15 10h.01M9 14.5c1.6 1.4 4.4 1.4 6 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
              </svg>
            </button>
            <button type="button" class="composer__tool" :disabled="uploading || !wsConnected" :title="t('desktop.sendImage')" :aria-label="t('desktop.sendImage')" @click="pickAndSend('image')">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3.5" y="4.5" width="17" height="15" rx="2" stroke="currentColor" stroke-width="1.5" />
                <circle cx="8.5" cy="9" r="1.5" stroke="currentColor" stroke-width="1.5" />
                <path d="m4.5 17 5-5 3 3 3-3.5 4 4.5" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
              </svg>
            </button>
            <button type="button" class="composer__tool" :disabled="uploading || !wsConnected" :title="t('desktop.sendVideo')" :aria-label="t('desktop.sendVideo')" @click="pickAndSend('video')">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="5" width="13" height="14" rx="2" stroke="currentColor" stroke-width="1.5" />
                <path d="m16 10 5-3v10l-5-3v-4Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
              </svg>
            </button>
            <button type="button" class="composer__tool" :disabled="uploading || !wsConnected" :title="t('desktop.sendFile')" :aria-label="t('desktop.sendFile')" @click="pickAndSend('file')">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
              </svg>
            </button>
            <button type="button" class="composer__tool" :class="{ 'is-active': mentionOpen }" :title="t('desktop.mention')" :aria-label="t('desktop.mention')" @click="mentionOpen = !mentionOpen; emojiOpen = false">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="3.5" stroke="currentColor" stroke-width="1.5" />
                <path d="M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.4 6.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
              </svg>
            </button>
            <button
              type="button"
              class="composer__tool"
              :class="{ 'is-recording': recording }"
              :disabled="!recording && (uploading || !wsConnected)"
              :title="recording ? t('desktop.stopRecord') : t('desktop.sendVoice')"
              :aria-label="recording ? t('desktop.stopRecord') : t('desktop.sendVoice')"
              @click="toggleRecording"
            >
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="9" y="3.5" width="6" height="11" rx="3" stroke="currentColor" stroke-width="1.5" />
                <path d="M6 11.5a6 6 0 0 0 12 0M12 17.5v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
              </svg>
            </button>
            <span class="composer__hint">
              {{ recording ? `${t('desktop.recording')} ${recordSeconds}s` : uploading ? t('desktop.uploading') : t('desktop.shiftEnter') }}
            </span>
          </div>
          <button type="button" class="composer__send" :disabled="uploading || !text.trim() || !wsConnected" @click="send">{{ t('desktop.send') }}</button>
        </div>
      </div>
    </footer>

    <!-- 拖入文件确认弹窗：按文件换行展示待发送列表 -->
    <div v-if="dropFiles" class="drop-modal" @click.self="dropFiles = null">
      <div class="drop-modal__card">
        <h3 class="drop-modal__title">{{ t('desktop.dropFilesTitle') }}</h3>
        <ul class="drop-modal__list">
          <li v-for="(f, i) in dropFiles" :key="i" class="drop-modal__item">
            <span class="drop-modal__name" :title="f.name">{{ f.name }}</span>
            <span class="drop-modal__size">{{ formatSize(f.size) }}</span>
          </li>
        </ul>
        <p class="drop-modal__hint">{{ t('desktop.dropFilesHint') }}<span v-if="limitSummary"> · {{ limitSummary }}</span></p>
        <div class="drop-modal__actions">
          <button type="button" class="drop-modal__btn" @click="dropFiles = null">{{ t('desktop.dropFilesCancel') }}</button>
          <button type="button" class="drop-modal__btn drop-modal__btn--primary" @click="confirmDropSend">{{ t('desktop.dropFilesSend') }}</button>
        </div>
      </div>
    </div>

    <div v-if="dropActive" class="drop-overlay">{{ t('desktop.dropFilesTitle') }}</div>
  </section>
</template>

<style scoped>
.msgpane {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--td-bg-color-page);
}

.msgpane__header {
  height: 56px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  border-bottom: 1px solid var(--mc-hairline);
}

.msgpane__identity {
  display: flex;
  align-items: center;
  gap: 10px;
}

.msgpane__title {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.msgpane__name {
  font-size: 14px;
  font-weight: 600;
}

.msgpane__sub {
  font-size: 11px;
  color: var(--mc-text-faint);
}

.msgpane__actions {
  display: flex;
  gap: 4px;
}

.msgpane__action {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--td-text-color-primary);
  opacity: 0.72;
  cursor: pointer;
}

.msgpane__action:hover {
  background: var(--td-bg-color-secondarycontainer);
  opacity: 1;
}

.msgpane__action svg {
  width: 17px;
  height: 17px;
}

.msgpane__feed {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.msgpane__decrypting {
  margin: 0;
  padding: 6px 24px 0;
  font-size: 11px;
  color: var(--mc-text-faint);
}

.msgpane__empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--mc-text-faint);
  font-size: 13px;
}

.msgpane__empty p {
  margin: 0;
}

.msgpane__empty-icon {
  width: 46px;
  height: 46px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--td-bg-color-secondarycontainer);
}

.msgpane__empty-icon svg {
  width: 22px;
  height: 22px;
}

.msgpane__messages {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px 24px;
}

.msgpane__more {
  display: block;
  margin: 0 auto 4px;
  padding: 4px 12px;
  border: 1px solid var(--mc-hairline);
  border-radius: 999px;
  background: var(--td-bg-color-container);
  font: inherit;
  font-size: 11px;
  color: var(--mc-text-faint);
  cursor: pointer;
}
.msgpane__more:hover:not(:disabled) { color: var(--td-brand-color); border-color: var(--td-brand-color); }
.msgpane__more:disabled { opacity: 0.6; cursor: default; }
.msgpane__jump {
  position: absolute;
  right: 22px;
  bottom: 18px;
  z-index: 4;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--mc-hairline);
  background: var(--td-bg-color-container);
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 12px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
  cursor: pointer;
}
.msgpane__jump:hover { color: var(--td-brand-color); border-color: var(--td-brand-color); }

.recall {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  margin: 2px 0;
  color: var(--mc-text-faint);
  text-align: center;
}
.recall__text { font-size: 12px; }
.recall__time { font-size: 11px; opacity: 0.8; font-variant-numeric: tabular-nums; }

.bubble {
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  gap: 10px;
}

.bubble.is-self {
  flex-direction: row-reverse;
}

.bubble__body {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  max-width: 68%;
  min-width: 0;
}

.bubble.is-self .bubble__body {
  align-items: flex-end;
}

.bubble__sender {
  font-size: 12px;
  color: var(--mc-text-faint);
  line-height: 1.3;
}

.bubble__text {
  padding: 9px 13px;
  border-radius: 10px;
  background: var(--td-bg-color-container);
  color: var(--td-text-color-primary);
  font-size: 14px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.bubble.is-self .bubble__text {
  background: var(--td-brand-color);
  color: #fff;
}

.bubble__time {
  font-size: 11px;
  color: var(--mc-text-faint);
}

.bubble__foot {
  display: flex;
  align-items: center;
  gap: 4px;
}
.bubble__read {
  font-size: 11px;
  color: var(--mc-text-faint);
}
.bubble__read.is-read {
  color: var(--td-brand-color, #2563eb);
}
.bubble__quote-action {
  width: 20px;
  height: 20px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--mc-text-faint);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s, background-color 0.15s;
}
.bubble:hover .bubble__quote-action { opacity: 1; }
.bubble__quote-action:hover { background: var(--td-bg-color-container-hover); color: var(--td-brand-color); }
.bubble__quote-action svg { width: 13px; height: 13px; }
.bubble__quote-action.is-favorited { opacity: 1; color: #e8a838; }

.bubble__quote {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-width: 100%;
  padding: 5px 9px;
  border: 0;
  border-left: 2px solid var(--td-brand-color);
  border-radius: 4px;
  background: var(--td-bg-color-secondarycontainer);
  color: var(--td-text-color-primary);
  text-align: left;
  font: inherit;
  cursor: pointer;
}
.bubble__quote:hover { background: var(--td-bg-color-container-hover); }
.bubble__quote-name { font-size: 12px; color: var(--td-brand-color); }
.bubble__quote-text {
  font-size: 12px;
  color: var(--mc-text-faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.bubble.is-quoted .bubble__body { outline: 1px solid var(--td-brand-color); outline-offset: 4px; border-radius: 10px; }
.bubble.is-flash .bubble__body { animation: quote-flash 1.4s ease; }
@keyframes quote-flash {
  0%, 100% { background: transparent; }
  25%, 65% { background: color-mix(in srgb, var(--td-brand-color) 18%, transparent); }
}

.composer__reply {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  padding: 7px 10px;
  border-left: 2px solid var(--td-brand-color);
  border-radius: 6px;
  background: var(--td-bg-color-secondarycontainer);
  font-size: 12px;
  color: var(--mc-text-faint);
}
.composer__reply-text { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.composer__reply button {
  border: 0;
  background: transparent;
  color: var(--mc-text-faint);
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
}
.composer__reply button:hover { color: var(--td-text-color-primary); }

.bubble__media {
  max-width: 100%;
  max-height: 260px;
  border-radius: 8px;
  display: block;
}

.bubble__media--image {
  cursor: zoom-in;
  transition: filter 0.15s;
}
.bubble__media--image:hover { filter: brightness(1.08); }

.bubble.is-self :deep(.abubble) {
  background: var(--td-brand-color);
  border-color: var(--td-brand-color);
  color: #fff;
}
.bubble.is-self :deep(.abubble__play) { background: #fff; color: var(--td-brand-color); }
.bubble.is-self :deep(.abubble__bars i) { background: #fff; opacity: 0.8; }
.bubble.is-self :deep(.abubble__fill) { background: #fff; opacity: 0.28; }
.bubble.is-self :deep(.abubble__meta) { color: #ffffffcc; }

.composer {
  flex: none;
  padding: 12px 20px 20px;
}

.upload-progress {
  margin: 0 20px 8px;
  padding: 8px 12px;
  border: 1px solid var(--mc-hairline);
  border-radius: 8px;
  background: var(--td-bg-color-container);
}
.upload-progress__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
  font-size: 11px;
  color: var(--td-text-color-secondary);
  font-variant-numeric: tabular-nums;
}
.upload-progress__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--td-text-color-primary);
}
.upload-progress__bar {
  height: 5px;
  border-radius: 999px;
  background: var(--mc-track);
  overflow: hidden;
}
.upload-progress__bar i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--td-brand-color);
  transition: width 0.1s linear;
}
.composer__error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0 20px 8px;
  padding: 6px 10px;
  border: 1px solid var(--mc-danger-border);
  border-radius: 6px;
  background: var(--td-bg-color-container);
  color: var(--mc-danger);
  font-size: 12px;
}
.composer__error button {
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 15px;
  cursor: pointer;
}
.composer__box {
  position: relative;
  border: 1px solid var(--td-component-border);
  border-radius: 10px;
  background: var(--td-bg-color-container);
  padding: 12px 14px 10px;
}

.composer__input {
  display: block;
  outline: 0;
  resize: none;
  width: 100%;
  min-height: 24px;
  border: 0;
  outline: 0;
  resize: none;
  background: transparent;
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 14px;
  line-height: 1.6;
}

.composer__input::placeholder {
  color: var(--mc-text-faint);
}

.composer__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 8px;
  font-size: 12px;
}

.composer__tools {
  display: flex;
  align-items: center;
  gap: 4px;
}

.composer__tool {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--td-text-color-primary);
  opacity: 0.68;
  cursor: pointer;
}
.composer__tool:hover { opacity: 1; background: var(--td-bg-color-secondarycontainer); }
.composer__tool:disabled { opacity: 0.35; cursor: not-allowed; }
.composer__tool:disabled:hover { background: transparent; }
.composer__tool svg {
  width: 16px;
  height: 16px;
}

.composer__hint {
  margin-left: 8px;
  color: var(--mc-text-faint);
}

.composer__send {
  height: 28px;
  padding: 0 14px;
  border: 0;
  border-radius: 5px;
  background: var(--td-brand-color);
  color: #fff;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.composer__send:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.composer__tool.is-active {
  background: var(--mc-active-bg);
  color: var(--mc-active-fg);
  opacity: 1;
}
.composer__tool.is-recording {
  color: #f6685d;
  opacity: 1;
  animation: pulse 1s ease-in-out infinite;
}
@keyframes pulse { 50% { opacity: 0.45; } }

.composer__popover {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 8px;
  z-index: 30;
  border: 1px solid var(--mc-hairline);
  border-radius: 10px;
  background: var(--td-bg-color-container);
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.25);
}
.composer__popover--emoji {
  width: 300px;
  padding: 8px;
  display: grid;
  grid-template-columns: repeat(10, 1fr);
  gap: 2px;
}
.composer__emoji {
  height: 28px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  font-size: 17px;
  cursor: pointer;
}
.composer__emoji:hover { background: var(--td-bg-color-secondarycontainer); }
.composer__popover--mention { width: 240px; padding: 8px; }
.composer__mention-search {
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--mc-hairline);
  border-radius: 5px;
  background: var(--td-bg-color-secondarycontainer);
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 12px;
  outline: 0;
}
.composer__mention-list {
  max-height: 180px;
  overflow-y: auto;
  margin-top: 6px;
}
.composer__mention-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}
.composer__mention-item:hover { background: var(--td-bg-color-secondarycontainer); }
.composer__mention-item small { color: var(--td-text-color-secondary); }
.composer__mention-empty { margin: 8px; font-size: 12px; color: var(--mc-text-faint); }

.is-drop-active { outline: 2px dashed var(--td-brand-color); outline-offset: -4px; }
.drop-overlay {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: grid;
  place-items: center;
  background: var(--td-bg-color-page);
  border: 2px dashed var(--td-brand-color);
  color: var(--td-brand-color);
  font-size: 18px;
  font-weight: 600;
  pointer-events: none;
}
.drop-modal {
  position: absolute;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  background: rgba(0, 0, 0, 0.48);
  padding: 24px;
}
.drop-modal__card {
  width: 420px;
  max-width: 100%;
  max-height: 80%;
  display: flex;
  flex-direction: column;
  padding: 20px;
  border: 1px solid var(--mc-hairline);
  border-radius: 12px;
  background: var(--td-bg-color-container);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
}
.drop-modal__title { margin: 0 0 12px; font-size: 15px; font-weight: 600; }
.drop-modal__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.drop-modal__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--td-bg-color-secondarycontainer);
  font-size: 12px;
}
.drop-modal__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drop-modal__size { flex: none; color: var(--td-text-color-secondary); }
.drop-modal__hint { margin: 12px 0 0; font-size: 11px; color: var(--td-text-color-secondary); }
.drop-modal__actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.drop-modal__btn {
  height: 30px;
  padding: 0 14px;
  border: 1px solid var(--td-component-border);
  border-radius: 6px;
  background: transparent;
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.drop-modal__btn--primary { border-color: var(--td-brand-color); background: var(--td-brand-color); color: #fff; }
</style>
