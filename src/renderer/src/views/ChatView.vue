<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import AppRail, { type RailTab } from '../components/chat/AppRail.vue'
import ConvSidebar from '../components/chat/ConvSidebar.vue'
import FriendsPanel from '../components/chat/FriendsPanel.vue'
import AddFriendDialog from '../components/chat/AddFriendDialog.vue'
import NotificationDrawer from '../components/chat/NotificationDrawer.vue'
import FavoriteDrawer from '../components/chat/FavoriteDrawer.vue'
import MessagePane from '../components/chat/MessagePane.vue'
import { api, isAuthFailure, type Conversation, type MemberView, type User } from '../api'
import { e2ee, isEncrypted } from '../api/e2ee'
import { parseFrame } from '../api/ws'
import { t } from '../i18n'
import { getAppPrefs } from '../api/preferences'
import { onDecryptedPreview, prefetchMessages, publishPreview, type PreviewUpdate } from '../api/messageCache'
import { hydrateReadState, recordRead, resetReadState } from '../api/readState'

const props = defineProps<{ user: User | null }>()
const emit = defineEmits<{ logout: []; openSettings: [] }>()

const conversations = ref<Conversation[]>([])
const activeId = ref<number | null>(null)
const members = ref<MemberView[]>([])
const loadError = ref('')
const loading = ref(false)
const convWidth = ref(300)
const convDrawer = ref(false)
const drawerOpen = ref(true)
const railTab = ref<RailTab>('chats')
const addFriendOpen = ref(false)
const favVersion = ref(0)
const friendRequestsCount = ref(0)
const friendsPanelRef = ref<InstanceType<typeof FriendsPanel> | null>(null)

const notifyBadge = computed(() =>
  friendRequestsCount.value + conversations.value.filter((c) => c.type !== 3 && c.mentionUnread).length
)

// E2EE 会话的服务端预览为空/密文，解密后按会话记住最后一条明文用于列表回填
const previews = new Map<number, PreviewUpdate>()
let savePreviewsTimer: number | undefined
function scheduleSaveConversations(): void {
  window.clearTimeout(savePreviewsTimer)
  savePreviewsTimer = window.setTimeout(() => {
    // Vue 响应式 Proxy 不可被 Electron IPC 克隆，先序列化成普通对象
    void window.modernChat.msgCacheSet('convs', JSON.parse(JSON.stringify(conversations.value))).catch(() => {})
  }, 500)
}
function applyPreview(u: PreviewUpdate): void {
  const conv = conversations.value.find((c) => c.id === u.convId)
  if (!conv || conv.lastMessageType === 'recalled') return
  if (conv.lastMessageId && u.messageId < conv.lastMessageId) return
  conv.lastMessagePreview = u.content
  conv.lastMessageType = u.msgType
  scheduleSaveConversations()
}
function reapplyPreviews(): void {
  for (const u of previews.values()) applyPreview(u)
}
const unsubscribePreview = onDecryptedPreview((u) => {
  previews.set(u.convId, u)
  applyPreview(u)
})

function toggleConv(): void {
  if (convDrawer.value) drawerOpen.value = !drawerOpen.value
}

function applyLocalRead(convId: number, upToId: number): void {
  const conv = conversations.value.find((c) => c.id === convId)
  if (!conv) return
  const latest = conv.lastMessageId ?? 0
  if (latest === 0 || upToId >= latest) {
    conv.unreadCount = 0
    conv.mentionUnread = false
  }
  conv.lastReadMessageId = Math.max(conv.lastReadMessageId ?? 0, upToId)
}

function selectConversation(id: number): void {
  activeId.value = id
  const conv = conversations.value.find((c) => c.id === id)
  if (conv) {
    conv.unreadCount = 0
    conv.mentionUnread = false
  }
  if (convDrawer.value) drawerOpen.value = false
}

const activeConversation = computed(
  () => conversations.value.find((c) => c.id === activeId.value) ?? null
)

/** 服务端对 E2EE 会话的 lastMessagePreview 可能为空/密文：错峰拉消息解密后回填列表预览。 */
const previewLoaded = new Set<number>()
function ensurePreviews(rows: Conversation[]): void {
  const need = rows.filter((c) =>
    (!c.lastMessagePreview || isEncrypted(c.lastMessagePreview)) && !previewLoaded.has(c.id)
  )
  need.forEach((c, i) => {
    previewLoaded.add(c.id)
    window.setTimeout(() => { void prefetchMessages(c.id, true).catch(() => { previewLoaded.delete(c.id) }) }, 150 + i * 150)
  })
}

function warmConversations(rows: Conversation[]): void {
  conversations.value = rows
  // 不自动选中第一个会话；仅当当前选中会话已不存在时清空
  if (activeId.value !== null && !rows.some((c) => c.id === activeId.value)) {
    activeId.value = null
  }
  reapplyPreviews()
  // 错峰预热前几个会话，避免启动瞬间并发请求占满网络与主线程
  rows.slice(0, 3).forEach((c, i) => {
    window.setTimeout(() => { void prefetchMessages(c.id).catch(() => {}) }, 200 + i * 180)
  })
  // 补齐所有预览为空/密文的会话（含群聊），不点进去也能看到最新消息
  ensurePreviews(rows)
}

async function loadConversations(): Promise<void> {
  loadError.value = ''
  // 先渲染本地缓存会话列表，再后台拉取最新会话
  try {
    const cached = await window.modernChat.msgCacheGet('convs') as Conversation[] | null
    if (Array.isArray(cached) && cached.length) {
      warmConversations(cached)
      loading.value = false
    } else {
      loading.value = true
    }
  } catch {
    loading.value = true
  }
  try {
    const rows = await api.conversations()
    warmConversations(rows ?? [])
    void window.modernChat.msgCacheSet('convs', rows ?? [])
  } catch (err) {
    if (isAuthFailure(err)) {
      await window.modernChat.setSession(null)
      emit('logout')
      return
    }
    loadError.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    loading.value = false
  }
}

async function loadMembers(): Promise<void> {
  const conv = activeConversation.value
  if (!conv || conv.type !== 2) {
    members.value = []
    return
  }
  try {
    members.value = (await api.members(conv.id)) ?? []
  } catch {
    members.value = []
  }
}

watch(activeId, (id) => {
  void loadMembers()
  if (id !== null) void e2ee.refreshEnabled(id)
}, { immediate: true })

// 登录态/账号切换后重新拉取会话列表，防止沿用未登录时的空结果
watch(() => props.user?.id, (id, prev) => {
  if (id && id !== prev) {
    conversations.value = []
    activeId.value = null
    void loadConversations()
  }
})

let badgeTimer: number | undefined
async function refreshBadge(): Promise<void> {
  try {
    const rows = await api.friendRequests()
    friendRequestsCount.value = Array.isArray(rows) ? rows.length : 0
  } catch {
    // 忽略角标刷新失败
  }
}
function scheduleBadgeRefresh(): void {
  window.clearTimeout(badgeTimer)
  badgeTimer = window.setTimeout(() => { void refreshBadge() }, 1500)
}

function startVoiceCall(peerId: number, peerName: string): void {
  const peerAvatar = activeConversation.value?.peer?.avatarThumb || activeConversation.value?.peer?.avatar || ''
  void window.modernChat.callOpen({
    type: 'start',
    peerId,
    convId: activeId.value ?? 0,
    peerName,
    peerAvatar
  })
}

const unsubscribeWs = window.modernChat.onWsFrame((raw) => {
  const frame = parseFrame(raw)
  if (!frame) return
  // call.* 信令由主进程直接路由到独立通话窗口（来电时自动弹出）
  if (frame.type.startsWith('call.')) return
  if (frame.type === 'read') {
    const convId = Number(frame.convId ?? 0)
    const userId = Number(frame.userId ?? 0)
    const upToId = Number(frame.upToId ?? 0)
    recordRead(convId, userId, upToId)
    if (userId === (props.user?.id ?? 0)) applyLocalRead(convId, upToId)
    scheduleBadgeRefresh()
    return
  }
  if (frame.type === 'message') {
    const convId = Number(frame.convId ?? 0)
    const msgId = Number(frame.id ?? 0)
    const raw = String(frame.content ?? '')
    const msgType = String(frame.msgType ?? 'text')
    const fromId = Number((frame.from as { id?: number } | undefined)?.id ?? 0)
    const from = frame.from as { nickname?: string; username?: string } | undefined
    // 非当前会话的新消息：立即解密并回填列表预览（E2EE 群聊服务端预览为空/密文）
    if (convId > 0 && convId !== activeId.value && msgId > 0) {
      if (isEncrypted(raw)) {
        void e2ee.decrypt(convId, raw, 'msg').then((plain) => {
          publishPreview(convId, { id: msgId, content: plain, msgType })
        }).catch(() => {})
      } else {
        publishPreview(convId, { id: msgId, content: raw, msgType })
      }
    }
    if (convId > 0 && convId !== activeId.value && fromId !== (props.user?.id ?? 0) &&
        !conversations.value.find((c) => c.id === convId)?.muted && !document.hasFocus()) {
      const conv = conversations.value.find((c) => c.id === convId)
      const title = conv?.type === 1
        ? (from?.nickname || from?.username || conv.peer?.nickname || t('desktop.callUnknownPeer'))
        : (conv?.name || t('groupChat'))
      void window.modernChat.notifyShow({
        title,
        body: t('desktop.newMessageBody'),
        convId
      })
    }
    void refreshConversationsSilently()
    scheduleBadgeRefresh()
  } else if (
    frame.type === 'conv_change' ||
    frame.type === 'recall'
  ) {
    void refreshConversationsSilently()
    scheduleBadgeRefresh()
    if (frame.type === 'conv_change') void loadMembers()
  } else if (
    frame.type === 'e2ee_state' &&
    typeof frame.convId === 'number' &&
    typeof frame.enabled === 'boolean'
  ) {
    e2ee.applyRemoteState(frame.convId, frame.enabled)
    if (frame.convId === activeId.value) void e2ee.refreshEnabled(frame.convId)
  } else if (frame.type === 'kicked') {
    void window.modernChat.setSession(null).then(() => emit('logout'))
  }
})

const unsubscribeNotifyClick = window.modernChat.onNotifyClick((convId) => {
  railTab.value = 'chats'
  if (conversations.value.some((c) => c.id === convId)) {
    selectConversation(convId)
  } else {
    void refreshConversationsSilently().then(() => selectConversation(convId))
  }
})

function startGroupVoiceCall(convId: number, convName: string): void {
  void window.modernChat.callOpen({ type: 'group-start', convId, peerName: convName })
}

function handleMessageNotify(payload: { title: string; body: string; convId: number }): void {
  void window.modernChat.notifyShow(payload)
}

async function refreshConversationsSilently(): Promise<void> {
  try {
    const rows = await api.conversations()
    conversations.value = rows ?? []
    // 当前正在阅读的会话本地保持已读，避免拉取列表与上报已读的竞态让角标复活
    if (activeId.value !== null) {
      const current = conversations.value.find((c) => c.id === activeId.value)
      if (current) {
        current.unreadCount = 0
        current.mentionUnread = false
      }
    }
    reapplyPreviews()
    ensurePreviews(conversations.value)
  } catch (err) {
    if (isAuthFailure(err)) {
      await window.modernChat.setSession(null)
      emit('logout')
    }
  }
}

function handleSelectTab(tab: RailTab): void {
  if (tab === 'notifications' || tab === 'favorites') {
    railTab.value = railTab.value === tab ? 'chats' : tab
    if (tab === 'notifications') void refreshBadge()
    return
  }
  railTab.value = tab
  if (tab === 'contacts') void friendsPanelRef.value?.load()
}

function handleDataChanged(rows?: Conversation[]): void {
  favVersion.value++
  if (rows) {
    conversations.value = rows
    reapplyPreviews()
  } else {
    void refreshConversationsSilently()
  }
  void refreshBadge()
}

async function handleOpenChat(convId: number): Promise<void> {
  railTab.value = 'chats'
  await refreshConversationsSilently()
  selectConversation(convId)
}

onMounted(async () => {
  void hydrateReadState()
  try {
    const prefs = await getAppPrefs()
    convWidth.value = prefs.convWidth
    convDrawer.value = prefs.convDrawer === 'drawer'
    drawerOpen.value = !convDrawer.value
  } catch {
    // 使用默认布局
  }
  await loadConversations()
  void refreshBadge()
  // 首次登录后服务端会话同步可能稍晚，延迟静默补拉一次
  window.setTimeout(() => { void refreshConversationsSilently() }, 1500)
})
onUnmounted(() => {
  window.clearTimeout(savePreviewsTimer)
  window.clearTimeout(badgeTimer)
  unsubscribePreview()
  unsubscribeWs()
  unsubscribeNotifyClick()
  resetReadState()
  previewLoaded.clear()
})
</script>

<template>
  <div class="chat-layout">
    <AppRail
      :user="props.user"
      :active="railTab"
      :badge="notifyBadge"
      @logout="emit('logout')"
      @open-settings="emit('openSettings')"
      @toggle-conv="toggleConv"
      @select-tab="handleSelectTab"
    />
    <FriendsPanel
      v-if="railTab === 'contacts'"
      ref="friendsPanelRef"
      :width="convWidth"
      @open-add-friend="addFriendOpen = true"
      @open-chat="handleOpenChat"
      @changed="handleDataChanged"
    />
    <ConvSidebar
      v-else-if="!convDrawer || drawerOpen"
      :conversations="conversations"
      :active-id="activeId"
      :width="convWidth"
      :drawer="convDrawer"
      @select="selectConversation"
    />
    <MessagePane
      v-if="activeConversation"
      :conversation="activeConversation"
      :user="props.user"
      :user-id="props.user?.id ?? null"
      :members="members"
      :fav-version="favVersion"
      @voice-call="startVoiceCall"
      @group-voice-call="startGroupVoiceCall"
      @notify="handleMessageNotify"
    />
    <div v-else class="chat-layout__empty">
      {{ loading ? t('common.loading') : loadError || t('desktop.noConversation') }}
    </div>

    <NotificationDrawer
      v-if="railTab === 'notifications'"
      :visible="true"
      :conversations="conversations"
      @close="railTab = 'chats'"
      @open-chat="handleOpenChat"
      @changed="handleDataChanged"
    />
    <FavoriteDrawer
      v-if="railTab === 'favorites'"
      :visible="true"
      :conversations="conversations"
      @close="railTab = 'chats'"
      @open-chat="handleOpenChat"
      @changed="handleDataChanged"
    />
    <AddFriendDialog
      :visible="addFriendOpen"
      :user-id="props.user?.id ?? null"
      @close="addFriendOpen = false"
      @changed="handleDataChanged"
    />
  </div>
</template>

<style scoped>
.chat-layout {
  position: relative;
  height: 100%;
  display: flex;
  overflow: hidden;
}

.chat-layout__empty {
  flex: 1;
  display: grid;
  place-items: center;
  color: var(--mc-text-faint);
  font-size: 13px;
}
</style>
