<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { api, type FriendItem, type FriendOutgoingItem, type FriendRequestItem, type UserBrief } from '../../api'
import { t } from '../../i18n'
import AvatarBadge from '../common/AvatarBadge.vue'

const props = defineProps<{ visible: boolean; userId: number | null }>()
const emit = defineEmits<{ close: []; changed: [] }>()

const keyword = ref('')
const results = ref<UserBrief[]>([])
const friends = ref<FriendItem[]>([])
const requests = ref<FriendRequestItem[]>([])
const outgoing = ref<FriendOutgoingItem[]>([])
const searching = ref(false)
const searched = ref(false)
const busy = ref('')
const error = ref('')
const sentIds = ref<number[]>([])
let debounce: number | undefined
let seq = 0

async function loadStates(): Promise<void> {
  try {
    const [f, r, o] = await Promise.all([
      api.friends(),
      api.friendRequests().catch(() => [] as FriendRequestItem[]),
      api.friendOutgoing().catch(() => [] as FriendOutgoingItem[])
    ])
    friends.value = Array.isArray(f) ? f : []
    requests.value = Array.isArray(r) ? r : []
    outgoing.value = Array.isArray(o) ? o : []
  } catch {
    // 状态拉取失败不阻断搜索
  }
}

async function search(kw: string): Promise<void> {
  const id = ++seq
  searching.value = true
  error.value = ''
  try {
    const list = await api.searchUsers(kw)
    if (id !== seq) return
    results.value = (Array.isArray(list) ? list : []).filter((u) => u.id !== props.userId)
    searched.value = true
  } catch (err) {
    if (id !== seq) return
    results.value = []
    searched.value = true
    error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    if (id === seq) searching.value = false
  }
}

watch(() => props.visible, (open) => {
  if (!open) {
    keyword.value = ''
    results.value = []
    searched.value = false
    sentIds.value = []
    error.value = ''
    window.clearTimeout(debounce)
    return
  }
  void loadStates()
})

watch(keyword, (kw) => {
  window.clearTimeout(debounce)
  const text = kw.trim()
  if (!text) {
    seq++
    results.value = []
    searched.value = false
    searching.value = false
    error.value = ''
    return
  }
  debounce = window.setTimeout(() => { void search(text) }, 300)
})

function isFriend(u: UserBrief): boolean {
  return friends.value.some((f) => f.status === 1 && f.friend.id === u.id)
}
function incoming(u: UserBrief): FriendRequestItem | undefined {
  return requests.value.find((r) => r.from.id === u.id)
}
function outgoingReq(u: UserBrief): FriendOutgoingItem | undefined {
  const friendIds = new Set(friends.value.filter((f) => f.status === 1).map((f) => f.friend.id))
  return outgoing.value.find((r) => r.to.id === u.id && !friendIds.has(r.to.id))
}

async function apply(u: UserBrief): Promise<void> {
  if (busy.value) return
  busy.value = `apply-${u.id}`
  error.value = ''
  try {
    await api.friendApply(u.username)
    sentIds.value = [...sentIds.value, u.id]
    await loadStates()
    emit('changed')
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    busy.value = ''
  }
}

async function accept(u: UserBrief): Promise<void> {
  const req = incoming(u)
  if (!req || busy.value) return
  busy.value = `accept-${u.id}`
  try {
    await api.friendHandle(req.id, true)
    await loadStates()
    emit('changed')
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    busy.value = ''
  }
}

async function withdraw(u: UserBrief): Promise<void> {
  const req = outgoingReq(u)
  if (!req || busy.value) return
  busy.value = `withdraw-${u.id}`
  try {
    await api.friendWithdraw(req.id)
    await loadStates()
    emit('changed')
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    busy.value = ''
  }
}

onUnmounted(() => window.clearTimeout(debounce))
</script>

<template>
  <div v-if="visible" class="add-friend" @click.self="emit('close')">
    <div class="add-friend__dialog">
      <div class="add-friend__head">
        <h3>{{ t('friends.addTitle') }}</h3>
        <button type="button" class="add-friend__close" @click="emit('close')">×</button>
      </div>
      <input
        v-model="keyword"
        class="add-friend__input"
        type="text"
        :placeholder="t('friends.searchPlaceholder')"
        maxlength="50"
      />
      <div v-if="error" class="add-friend__error">{{ error }}</div>
      <div class="add-friend__results">
        <div v-if="!keyword.trim()" class="add-friend__empty">{{ t('friends.searchHint') }}</div>
        <div v-else-if="searching" class="add-friend__empty">{{ t('common.loading') }}</div>
        <div v-else-if="!results.length" class="add-friend__empty">{{ t('friends.noResult') }}</div>
        <div v-for="u in results" :key="u.id" class="add-friend__row">
          <AvatarBadge :name="u.nickname || u.username" :src="u.avatarThumb || u.avatar" :color="u.avatarColor" :size="34" />
          <div class="add-friend__meta">
            <strong>{{ u.nickname || u.username }}</strong>
            <span>@{{ u.username }}</span>
          </div>
          <button
            v-if="isFriend(u)"
            type="button"
            class="add-friend__btn is-muted"
            disabled
          >{{ t('friends.already') }}</button>
          <button
            v-else-if="incoming(u)"
            type="button"
            class="add-friend__btn is-primary"
            :disabled="!!busy"
            @click="accept(u)"
          >{{ t('friends.accept') }}</button>
          <button
            v-else-if="outgoingReq(u) || sentIds.includes(u.id)"
            type="button"
            class="add-friend__btn"
            :disabled="!!busy || sentIds.includes(u.id)"
            @click="withdraw(u)"
          >{{ t('friends.withdraw') }}</button>
          <button
            v-else
            type="button"
            class="add-friend__btn is-primary"
            :disabled="!!busy"
            @click="apply(u)"
          >{{ t('friends.add') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.add-friend { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; background: #0009; }
.add-friend__dialog { width: min(440px, 90vw); max-height: 76vh; display: flex; flex-direction: column; padding: 18px; border-radius: 12px; border: 1px solid var(--td-component-border); background: var(--td-bg-color-secondarycontainer); color: var(--td-text-color-primary); box-shadow: 0 20px 60px #0009; }
.add-friend__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
.add-friend__head h3 { margin: 0; font-size: 16px; }
.add-friend__close { border: 0; background: none; color: var(--mc-text-faint); font-size: 20px; cursor: pointer; }
.add-friend__input { width: 100%; padding: 9px 12px; border: 1px solid var(--td-component-stroke); border-radius: 7px; background: var(--td-bg-color-container); color: var(--td-text-color-primary); font: inherit; font-size: 13px; outline: none; }
.add-friend__input:focus { border-color: var(--td-brand-color); }
.add-friend__error { margin-top: 8px; font-size: 12px; color: #e34d59; }
.add-friend__results { flex: 1; min-height: 120px; overflow-y: auto; margin-top: 12px; }
.add-friend__empty { padding: 30px 0; text-align: center; font-size: 13px; color: var(--mc-text-faint); }
.add-friend__row { display: flex; align-items: center; gap: 10px; padding: 8px 2px; border-bottom: 1px solid var(--mc-hairline); }
.add-friend__meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.add-friend__meta strong { font-size: 13px; font-weight: 500; }
.add-friend__meta span { font-size: 11.5px; color: var(--mc-text-faint); }
.add-friend__btn { padding: 5px 10px; border: 1px solid var(--td-component-stroke); border-radius: 5px; background: transparent; color: var(--td-text-color-primary); font: inherit; font-size: 12px; cursor: pointer; }
.add-friend__btn.is-primary { border-color: var(--td-brand-color); background: var(--td-brand-color); color: #fff; }
.add-friend__btn.is-muted { opacity: 0.55; cursor: default; }
.add-friend__btn:disabled:not(.is-muted) { opacity: 0.6; cursor: default; }
</style>
