<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api, isAuthFailure, type Conversation, type FriendRequestItem } from '../../api'
import { t } from '../../i18n'
import AvatarBadge from '../common/AvatarBadge.vue'

const props = defineProps<{ visible: boolean; conversations: Conversation[] }>()
const emit = defineEmits<{ close: []; openChat: [convId: number]; changed: [convs?: Conversation[]] }>()

const requests = ref<FriendRequestItem[]>([])
const loading = ref(false)
const busy = ref('')
const error = ref('')

const mentions = computed(() => props.conversations.filter((c) => c.type !== 3 && c.mentionUnread))
const total = computed(() => requests.value.length + mentions.value.length)

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const [r, convs] = await Promise.all([
      api.friendRequests(),
      api.conversations().catch(() => props.conversations)
    ])
    requests.value = Array.isArray(r) ? r : []
    if (Array.isArray(convs) && convs.length) emit('changed', convs)
  } catch (err) {
    if (isAuthFailure(err)) emit('close')
    else error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    loading.value = false
  }
}

async function handleRequest(id: number, ok: boolean): Promise<void> {
  if (busy.value) return
  busy.value = `req-${id}`
  try {
    await api.friendHandle(id, ok)
    requests.value = requests.value.filter((r) => r.id !== id)
    emit('changed')
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    busy.value = ''
  }
}

function convName(c: Conversation): string {
  return c.type === 1 ? (c.peer?.nickname || c.peer?.username || '') : (c.name || '')
}

async function openMention(c: Conversation): Promise<void> {
  emit('openChat', c.id)
  try { await api.readConversation(c.id, c.lastMessageId ?? undefined) } catch { /* 忽略已读失败 */ }
  emit('changed')
}

watch(() => props.visible, (v) => { if (v) void load() })
</script>

<template>
  <aside v-if="visible" class="drawer">
    <header class="drawer__head">
      <h3>{{ t('notify.title') }}（{{ total }}）</h3>
      <button type="button" class="drawer__close" :aria-label="t('common.close')" @click="emit('close')">×</button>
    </header>
    <div class="drawer__body">
      <div v-if="loading" class="drawer__empty">{{ t('common.loading') }}</div>
      <div v-else-if="error" class="drawer__error">{{ error }}</div>
      <template v-else-if="total">
        <section v-if="requests.length" class="drawer__section">
          <div class="drawer__label">{{ t('notify.friendRequests') }}</div>
          <div v-for="r in requests" :key="r.id" class="drawer__item">
            <AvatarBadge :name="r.from.nickname || r.from.username" :src="r.from.avatarThumb || r.from.avatar" :color="r.from.avatarColor" :size="32" />
            <div class="drawer__item-body">
              <div>{{ t('notify.friendRequestBody', { name: r.from.nickname || r.from.username }) }}</div>
              <span>@{{ r.from.username }}</span>
            </div>
            <div class="drawer__ops">
              <button type="button" class="is-primary" :disabled="!!busy" @click="handleRequest(r.id, true)">{{ t('friends.accept') }}</button>
              <button type="button" :disabled="!!busy" @click="handleRequest(r.id, false)">{{ t('friends.reject') }}</button>
            </div>
          </div>
        </section>

        <section v-if="mentions.length" class="drawer__section">
          <div class="drawer__label">{{ t('notify.mentions') }}</div>
          <button v-for="c in mentions" :key="c.id" type="button" class="drawer__item is-clickable" @click="openMention(c)">
            <AvatarBadge :name="convName(c)" :src="c.peer?.avatarThumb || c.peer?.avatar || c.avatarThumb || c.avatar" :color="c.peer?.avatarColor || 'var(--td-brand-color)'" :size="32" />
            <div class="drawer__item-body">
              <div>{{ convName(c) }}</div>
              <span>{{ c.lastMessagePreview }}</span>
            </div>
          </button>
        </section>
      </template>
      <div v-else class="drawer__empty">
        <p class="drawer__empty-title">{{ t('notify.emptyTitle') }}</p>
        <p>{{ t('notify.empty') }}</p>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.drawer { position: absolute; top: 0; right: 0; bottom: 0; z-index: 25; width: min(400px, 90%); display: flex; flex-direction: column; background: var(--td-bg-color-secondarycontainer); border-left: 1px solid var(--mc-hairline); box-shadow: -12px 0 36px #0005; color: var(--td-text-color-primary); }
.drawer__head { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px; border-bottom: 1px solid var(--mc-hairline); }
.drawer__head h3 { margin: 0; font-size: 15px; }
.drawer__close { border: 0; background: none; color: var(--mc-text-faint); font-size: 20px; cursor: pointer; }
.drawer__body { flex: 1; overflow-y: auto; padding: 12px 14px; }
.drawer__empty { margin-top: 60px; text-align: center; font-size: 13px; color: var(--mc-text-faint); line-height: 1.7; }
.drawer__empty-title { font-weight: 600; color: var(--td-text-color-primary); }
.drawer__error { padding: 10px; font-size: 12px; color: #e34d59; }
.drawer__label { padding: 8px 2px; font-size: 12px; color: var(--mc-text-faint); }
.drawer__item { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 4px; border: 0; border-bottom: 1px solid var(--mc-hairline); background: transparent; color: inherit; text-align: left; font: inherit; }
.drawer__item.is-clickable { cursor: pointer; }
.drawer__item.is-clickable:hover { background: var(--td-bg-color-container-hover); }
.drawer__item-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
.drawer__item-body span { font-size: 11.5px; color: var(--mc-text-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drawer__ops { display: flex; gap: 4px; flex: none; }
.drawer__ops button { padding: 4px 8px; border: 1px solid var(--td-component-stroke); border-radius: 5px; background: transparent; color: var(--td-text-color-primary); font: inherit; font-size: 12px; cursor: pointer; }
.drawer__ops button.is-primary { border-color: var(--td-brand-color); background: var(--td-brand-color); color: #fff; }
.drawer__ops button:disabled { opacity: 0.55; cursor: default; }
</style>
