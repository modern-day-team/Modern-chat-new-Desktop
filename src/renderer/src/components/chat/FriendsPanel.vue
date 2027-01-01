<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { api, type FriendItem, type FriendRequestItem } from '../../api'
import { t } from '../../i18n'
import AvatarBadge from '../common/AvatarBadge.vue'

const props = defineProps<{ width?: number }>()
const emit = defineEmits<{ openAddFriend: []; openChat: [convId: number]; changed: [] }>()

const friends = ref<FriendItem[]>([])
const requests = ref<FriendRequestItem[]>([])
const loading = ref(false)
const busy = ref('')
const error = ref('')
const confirmRemove = ref<FriendItem | null>(null)

const accepted = computed(() => {
  const seen = new Set<number>()
  return friends.value.filter((f) => {
    if (f.status !== 1 || seen.has(f.friend.id)) return false
    seen.add(f.friend.id)
    return true
  })
})
const pendingRequests = computed(() => {
  const ids = new Set(accepted.value.map((f) => f.friend.id))
  const seen = new Set<number>()
  return requests.value.filter((r) => {
    if (ids.has(r.from.id) || seen.has(r.from.id)) return false
    seen.add(r.from.id)
    return true
  })
})

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const [f, r] = await Promise.all([api.friends(), api.friendRequests().catch(() => [] as FriendRequestItem[])])
    friends.value = Array.isArray(f) ? f : []
    requests.value = Array.isArray(r) ? r : []
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    loading.value = false
  }
}

async function handleRequest(id: number, ok: boolean): Promise<void> {
  if (busy.value) return
  busy.value = `req-${id}`
  try {
    await api.friendHandle(id, ok)
    await load()
    emit('changed')
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    busy.value = ''
  }
}

async function openChat(friendId: number): Promise<void> {
  if (busy.value) return
  busy.value = `chat-${friendId}`
  try {
    const conv = await api.createSingle(friendId)
    emit('openChat', conv.id)
    emit('changed')
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    busy.value = ''
  }
}

async function confirmRemoveFriend(): Promise<void> {
  const item = confirmRemove.value
  if (!item || busy.value) return
  busy.value = `del-${item.friend.id}`
  try {
    await api.friendRemove(item.friend.id)
    confirmRemove.value = null
    await load()
    emit('changed')
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    busy.value = ''
  }
}

onMounted(() => { void load() })
defineExpose({ load })
</script>

<template>
  <aside class="friends-panel" :style="width ? { width: width + 'px' } : {}">
    <div class="friends-panel__top">
      <button type="button" class="friends-panel__add" @click="emit('openAddFriend')">{{ t('friends.addTitle') }}</button>
    </div>
    <div v-if="error" class="friends-panel__error">{{ error }}</div>
    <div class="friends-panel__list">
      <div v-if="loading" class="friends-panel__empty">{{ t('common.loading') }}</div>
      <template v-else>
        <template v-if="pendingRequests.length">
          <div class="friends-panel__label">{{ t('friends.requests') }}</div>
          <div v-for="r in pendingRequests" :key="r.id" class="friend-row">
            <AvatarBadge :name="r.from.nickname || r.from.username" :src="r.from.avatarThumb || r.from.avatar" :color="r.from.avatarColor" :size="32" />
            <span class="friend-row__name">{{ r.from.nickname || r.from.username }}</span>
            <div class="friend-row__ops">
              <button type="button" class="friend-row__btn is-primary" :disabled="!!busy" @click="handleRequest(r.id, true)">{{ t('friends.accept') }}</button>
              <button type="button" class="friend-row__btn" :disabled="!!busy" @click="handleRequest(r.id, false)">{{ t('friends.reject') }}</button>
            </div>
          </div>
        </template>

        <div class="friends-panel__label">{{ t('friends.mine', { n: accepted.length }) }}</div>
        <div v-for="f in accepted" :key="f.id" class="friend-row">
          <AvatarBadge :name="f.friend.nickname || f.friend.username" :src="f.friend.avatarThumb || f.friend.avatar" :color="f.friend.avatarColor" :size="32" />
          <span class="friend-row__name">{{ f.friend.nickname || f.friend.username }}</span>
          <div class="friend-row__ops">
            <button type="button" class="friend-row__btn is-primary" :disabled="!!busy" @click="openChat(f.friend.id)">{{ t('friends.send') }}</button>
            <button type="button" class="friend-row__btn is-danger" :disabled="!!busy" @click="confirmRemove = f">{{ t('friends.remove') }}</button>
          </div>
        </div>
        <div v-if="!accepted.length && !pendingRequests.length" class="friends-panel__empty">{{ t('friends.empty') }}</div>
      </template>
    </div>

    <div v-if="confirmRemove" class="friends-panel__mask" @click.self="confirmRemove = null">
      <div class="friends-panel__dialog">
        <h3>{{ t('friends.removeTitle') }}</h3>
        <p>{{ t('friends.removeBody', { name: confirmRemove.friend.nickname || confirmRemove.friend.username }) }}</p>
        <div class="friends-panel__dialog-ops">
          <button type="button" @click="confirmRemove = null">{{ t('common.cancel') }}</button>
          <button type="button" class="is-danger" :disabled="!!busy" @click="confirmRemoveFriend">{{ t('friends.remove') }}</button>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.friends-panel {
  position: relative;
  width: 300px;
  flex: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--td-bg-color-container);
  border-right: 1px solid var(--mc-hairline);
}
.friends-panel__top { padding: 12px 14px; border-bottom: 1px solid var(--mc-hairline); }
.friends-panel__add {
  width: 100%;
  height: 32px;
  border: 1px solid var(--td-component-stroke);
  border-radius: 6px;
  background: transparent;
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.friends-panel__add:hover { border-color: var(--td-brand-color); color: var(--td-brand-color); }
.friends-panel__error { padding: 8px 14px; font-size: 12px; color: #e34d59; }
.friends-panel__list { flex: 1; overflow-y: auto; padding-bottom: 16px; }
.friends-panel__label { padding: 12px 14px 6px; font-size: 12px; color: var(--mc-text-faint); }
.friends-panel__empty { padding: 32px 14px; text-align: center; font-size: 13px; color: var(--mc-text-faint); }
.friend-row { display: flex; align-items: center; gap: 8px; padding: 6px 14px; }
.friend-row:hover { background: var(--td-bg-color-container-hover); }
.friend-row__name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.friend-row__ops { display: flex; align-items: center; gap: 4px; flex: none; }
.friend-row__btn { padding: 3px 6px; border: 0; border-radius: 4px; background: transparent; color: var(--mc-text-faint); font: inherit; font-size: 12px; cursor: pointer; }
.friend-row__btn:hover { color: var(--td-text-color-primary); }
.friend-row__btn.is-primary:hover { color: var(--td-brand-color); }
.friend-row__btn.is-danger:hover { color: #e34d59; }
.friend-row__btn:disabled { opacity: 0.5; cursor: not-allowed; }

.friends-panel__mask { position: absolute; inset: 0; z-index: 30; display: grid; place-items: center; background: #0008; }
.friends-panel__dialog { width: min(320px, 90%); padding: 20px; border-radius: 10px; background: var(--td-bg-color-secondarycontainer); border: 1px solid var(--td-component-border); color: var(--td-text-color-primary); }
.friends-panel__dialog h3 { margin: 0 0 8px; font-size: 15px; }
.friends-panel__dialog p { margin: 0 0 18px; font-size: 13px; color: var(--mc-text-faint); }
.friends-panel__dialog-ops { display: flex; justify-content: flex-end; gap: 8px; }
.friends-panel__dialog-ops button { padding: 6px 14px; border: 1px solid var(--td-component-stroke); border-radius: 6px; background: transparent; color: var(--td-text-color-primary); font: inherit; font-size: 13px; cursor: pointer; }
.friends-panel__dialog-ops button.is-danger { border-color: #e34d59; color: #e34d59; }
</style>
