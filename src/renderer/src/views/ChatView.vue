<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import AppRail from '../components/chat/AppRail.vue'
import ConvSidebar from '../components/chat/ConvSidebar.vue'
import MessagePane from '../components/chat/MessagePane.vue'
import { api, isAuthFailure, type Conversation, type User } from '../api'
import { parseFrame } from '../api/ws'

const props = defineProps<{ user: User | null }>()
const emit = defineEmits<{ logout: []; openSettings: [] }>()

const conversations = ref<Conversation[]>([])
const activeId = ref<number | null>(null)
const loadError = ref('')
const loading = ref(false)

const activeConversation = computed(
  () => conversations.value.find((c) => c.id === activeId.value) ?? null
)

async function loadConversations(): Promise<void> {
  loading.value = true
  loadError.value = ''
  try {
    const rows = await api.conversations()
    conversations.value = rows ?? []
    activeId.value = conversations.value[0]?.id ?? null
  } catch (err) {
    if (isAuthFailure(err)) {
      await window.modernChat.setSession(null)
      emit('logout')
      return
    }
    loadError.value = err instanceof Error ? err.message : '会话列表加载失败'
  } finally {
    loading.value = false
  }
}

const unsubscribeWs = window.modernChat.onWsFrame((raw) => {
  const frame = parseFrame(raw)
  if (!frame) return
  if (
    frame.type === 'message' ||
    frame.type === 'conv_change' ||
    frame.type === 'read' ||
    frame.type === 'recall'
  ) {
    void refreshConversationsSilently()
  } else if (frame.type === 'kicked') {
    void window.modernChat.setSession(null).then(() => emit('logout'))
  }
})

async function refreshConversationsSilently(): Promise<void> {
  try {
    const rows = await api.conversations()
    conversations.value = rows ?? []
  } catch (err) {
    if (isAuthFailure(err)) {
      await window.modernChat.setSession(null)
      emit('logout')
    }
  }
}

onMounted(loadConversations)
onUnmounted(unsubscribeWs)
</script>

<template>
  <div class="chat-layout">
    <AppRail @logout="emit('logout')" @open-settings="emit('openSettings')" />
    <ConvSidebar :conversations="conversations" :active-id="activeId" @select="activeId = $event" />
    <MessagePane
      v-if="activeConversation"
      :conversation="activeConversation"
      :user-id="props.user?.id ?? null"
    />
    <div v-else class="chat-layout__empty">
      {{ loading ? '加载会话中…' : loadError || '选择一个会话开始聊天' }}
    </div>
  </div>
</template>

<style scoped>
.chat-layout {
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
