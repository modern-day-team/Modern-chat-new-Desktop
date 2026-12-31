<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { api, extractMediaUrl, isAllowedMediaUrl, mediaKind, type Conversation, type Message } from '../../api'
import { frameToMessage, parseFrame, type ServerMessageFrame } from '../../api/ws'

const props = defineProps<{
  conversation: Conversation
  userId: number | null
}>()

const messages = ref<Message[]>([])
const loading = ref(false)
const error = ref('')
const hasMore = ref(false)
const text = ref('')
const wsConnected = ref(false)
const mediaDomains = ref<string[]>([])
const feedRef = ref<HTMLElement | null>(null)

api.getSite().then((s) => { mediaDomains.value = s.mediaDomains ?? [] }).catch(() => {})

function allowedMedia(msg: Message): { url: string; kind: 'image' | 'video' | 'audio' } | null {
  if (msg.msgType !== 'text' || msg.isRecalled) return null
  const url = extractMediaUrl(msg.content)
  if (!url) return null
  if (!isAllowedMediaUrl(url, mediaDomains.value)) return null
  const kind = mediaKind(url)
  return kind ? { url, kind } : null
}

function scrollToBottom() {
  setTimeout(() => {
    if (feedRef.value) feedRef.value.scrollTop = feedRef.value.scrollHeight
  }, 0)
}

function upsertMessage(msg: Message) {
  const idx = messages.value.findIndex((m) => m.id === msg.id || (msg.clientMsgId && m.clientMsgId === msg.clientMsgId))
  if (idx >= 0) {
    messages.value.splice(idx, 1, msg)
  } else {
    messages.value.push(msg)
  }
  scrollToBottom()
}

const unsubscribe = window.modernChat.onWsFrame((raw) => {
  const frame = parseFrame(raw)
  if (!frame) return
  if (frame.type === 'message' && frame.convId === props.conversation.id) {
    upsertMessage(frameToMessage(frame as unknown as ServerMessageFrame))
  } else if (frame.type === 'message_update' && frame.convId === props.conversation.id) {
    const target = messages.value.find((m) => m.id === frame.id)
    if (target && typeof frame.content === 'string') target.content = frame.content
  } else if (frame.type === 'recall' && frame.convId === props.conversation.id) {
    const target = messages.value.find((m) => m.id === frame.messageId)
    if (target) target.isRecalled = true
  }
})

function refreshStatus() {
  window.modernChat.wsStatus().then((s) => { wsConnected.value = Boolean(s.connected) }).catch(() => {})
}
refreshStatus()
const statusTimer = setInterval(refreshStatus, 3000)

onUnmounted(() => {
  unsubscribe()
  clearInterval(statusTimer)
})

async function send() {
  const value = text.value.trim()
  if (!value || !wsConnected.value) return
  const clientMsgId = crypto.randomUUID()
  const frame = {
    type: 'chat',
    convId: props.conversation.id,
    clientMsgId,
    content: value,
    msgType: 'text'
  }
  const result = await window.modernChat.wsSend(JSON.stringify(frame))
  if (result === 0) {
    text.value = ''
  } else {
    error.value = '消息发送失败，请检查连接'
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    send()
  }
}

function displayName(conv: Conversation): string {
  return conv.type === 1 ? (conv.peer?.nickname ?? conv.peer?.username ?? '未知用户') : (conv.name ?? '群聊')
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function messageText(msg: Message): string {
  if (msg.isRecalled) return '消息已撤回'
  if (msg.msgType === 'text') return msg.content
  return `[${msg.msgType}]`
}

async function loadMessages(): Promise<void> {
  loading.value = true
  error.value = ''
  messages.value = []
  try {
    const page = await api.messages(props.conversation.id, { limit: 30 })
    messages.value = page.messages ?? []
    hasMore.value = Boolean(page.hasMore)
    scrollToBottom()
  } catch (err) {
    error.value = err instanceof Error ? err.message : '消息加载失败'
  } finally {
    loading.value = false
  }
}

watch(() => props.conversation.id, loadMessages, { immediate: true })
</script>

<template>
  <section class="msgpane">
    <header class="msgpane__header">
      <div class="msgpane__identity">
        <div class="msgpane__avatar" :class="{ 'is-group': conversation.type === 2 }">
          <span>{{ displayName(conversation).slice(0, 1) }}</span>
        </div>
        <div class="msgpane__title">
          <span class="msgpane__name">{{ displayName(conversation) }}</span>
          <span class="msgpane__sub">{{ wsConnected ? (conversation.type === 2 ? `${conversation.memberCount} 人` : '在线') : '连接中…' }}</span>
        </div>
      </div>
      <div class="msgpane__actions">
        <button type="button" class="msgpane__action" title="语音通话" aria-label="语音通话">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6.5 4.5 9 7l-1.5 2a11 11 0 0 0 7.5 7.5L17 15l2.5 2.5-2 2.5c-6.5-.5-12-6-12.5-12.5l2.5-3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
          </svg>
        </button>
        <button type="button" class="msgpane__action" title="视频通话" aria-label="视频通话">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="6" width="12" height="12" rx="2" stroke="currentColor" stroke-width="1.6" />
            <path d="m15 10 6-3v10l-6-3" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
          </svg>
        </button>
      </div>
    </header>

    <div ref="feedRef" class="msgpane__feed">
      <div v-if="loading" class="msgpane__empty">加载中…</div>
      <div v-else-if="error" class="msgpane__empty msgpane__empty--error">{{ error }}</div>
      <div v-else-if="!messages.length" class="msgpane__empty">
        <div class="msgpane__empty-icon">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.5" />
            <circle cx="9.5" cy="12" r="1" fill="currentColor" />
            <circle cx="12" cy="12" r="1" fill="currentColor" />
            <circle cx="14.5" cy="12" r="1" fill="currentColor" />
          </svg>
        </div>
        <p>还没有消息，发一条打个招呼吧</p>
      </div>

      <div v-else class="msgpane__messages">
        <p v-if="hasMore" class="msgpane__more">以上为最近消息</p>
        <div
          v-for="msg in messages"
          :key="msg.id"
          class="bubble"
          :class="{ 'is-self': userId !== null && msg.senderId === userId }"
        >
          <template v-if="allowedMedia(msg)">
            <img
              v-if="allowedMedia(msg)?.kind === 'image'"
              class="bubble__media"
              :src="allowedMedia(msg)!.url"
              alt="图片"
              referrerpolicy="no-referrer"
            />
            <video
              v-else-if="allowedMedia(msg)?.kind === 'video'"
              class="bubble__media"
              :src="allowedMedia(msg)!.url"
              controls
              referrerpolicy="no-referrer"
            ></video>
            <audio
              v-else
              class="bubble__audio"
              :src="allowedMedia(msg)!.url"
              controls
              referrerpolicy="no-referrer"
            ></audio>
          </template>
          <div v-else class="bubble__text">{{ messageText(msg) }}</div>
          <span class="bubble__time">{{ formatTime(msg.createdAt) }}</span>
        </div>
      </div>
    </div>

    <footer class="composer">
      <div class="composer__box">
        <textarea
          v-model="text"
          class="composer__input"
          rows="1"
          placeholder="输入消息..."
          @keydown="onKeydown"
        ></textarea>
        <div class="composer__footer">
          <div class="composer__tools">
            <button type="button" class="composer__tool" title="表情" aria-label="表情">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.5" />
                <path d="M9 10h.01M15 10h.01M9 14.5c1.6 1.4 4.4 1.4 6 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
              </svg>
            </button>
            <button type="button" class="composer__tool" title="图片" aria-label="图片">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3.5" y="4.5" width="17" height="15" rx="2" stroke="currentColor" stroke-width="1.5" />
                <circle cx="8.5" cy="9" r="1.5" stroke="currentColor" stroke-width="1.5" />
                <path d="m4.5 17 5-5 3 3 3-3.5 4 4.5" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
              </svg>
            </button>
            <button type="button" class="composer__tool" title="文件" aria-label="文件">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
              </svg>
            </button>
            <button type="button" class="composer__tool" title="提及" aria-label="提及">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="3.5" stroke="currentColor" stroke-width="1.5" />
                <path d="M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.4 6.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
              </svg>
            </button>
            <button type="button" class="composer__tool" title="语音" aria-label="语音">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="9" y="3.5" width="6" height="11" rx="3" stroke="currentColor" stroke-width="1.5" />
                <path d="M6 11.5a6 6 0 0 0 12 0M12 17.5v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
              </svg>
            </button>
            <span class="composer__hint">Shift+Enter 换行</span>
          </div>
          <button type="button" class="composer__send" :disabled="!text.trim() || !wsConnected" @click="send">发送</button>
        </div>
      </div>
    </footer>
  </section>
</template>

<style scoped>
.msgpane {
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

.msgpane__avatar {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: linear-gradient(135deg, #7ec4ff, #2667d4);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
}

.msgpane__avatar.is-group {
  border-radius: 8px;
  background: linear-gradient(135deg, #60e2c8, #2667d4);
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
  flex: 1;
  min-height: 0;
  overflow-y: auto;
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

.msgpane__empty--error {
  color: #f6685d;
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
  margin: 0;
  text-align: center;
  font-size: 11px;
  color: var(--mc-text-faint);
}

.bubble {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.bubble.is-self {
  align-items: flex-end;
}

.bubble__text {
  max-width: 68%;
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

.bubble__media {
  max-width: 320px;
  max-height: 260px;
  border-radius: 8px;
  display: block;
}

.bubble__audio {
  max-width: 320px;
}

.composer {
  flex: none;
  padding: 12px 20px 20px;
}

.composer__box {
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

.composer__tool:hover {
  background: var(--td-bg-color-secondarycontainer);
  opacity: 1;
}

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
</style>
