<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api, isAuthFailure, type Conversation, type FavoriteItem } from '../../api'
import { e2ee, isEncrypted } from '../../api/e2ee'
import { callTypeOf } from '../../api/callRecord'
import { mediaPlaceholder } from '../../api/media'
import { t } from '../../i18n'
import AvatarBadge from '../common/AvatarBadge.vue'

const props = defineProps<{ visible: boolean; conversations: Conversation[] }>()
const emit = defineEmits<{ close: []; openChat: [convId: number]; changed: [] }>()

const items = ref<FavoriteItem[]>([])
const decrypted = ref<Record<number, string>>({})
const loading = ref(false)
const busyId = ref<number | null>(null)
const error = ref('')

const count = computed(() => items.value.length)

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const rows = await api.favorites(200)
    items.value = Array.isArray(rows) ? rows : []
    const next: Record<number, string> = {}
    const queue = items.value.filter((i) => !i.isRecalled && isEncrypted(i.content))
    for (let i = 0; i < queue.length; i += 4) {
      const batch = queue.slice(i, i + 4)
      await Promise.all(batch.map(async (item) => {
        const plain = await e2ee.decrypt(item.conversationId, item.content, 'msg').catch(() => null)
        if (plain && !isEncrypted(plain)) next[item.messageId] = plain
      }))
    }
    decrypted.value = next
  } catch (err) {
    if (isAuthFailure(err)) emit('close')
    else error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    loading.value = false
  }
}

function previewText(item: FavoriteItem): string {
  if (item.isRecalled) return t('desktop.quoteRecalled')
  const type = callTypeOf(item.content)
  if (type) return type === 'video' ? t('desktop.videoCallPlaceholder') : t('desktop.voiceCallPlaceholder')
  const plain = decrypted.value[item.messageId]
  const content = plain ?? item.content
  if (isEncrypted(content)) return t('desktop.quoteEncrypted')
  if (item.msgType === 'chatcard') return t('desktop.quoteCard')
  const m = mediaPlaceholder(content, item.msgType)
  if (m.startsWith('[')) return m
  return [...m].slice(0, 80).join('')
}

function convLabel(item: FavoriteItem): string {
  if (item.convName) return item.convName
  const c = props.conversations.find((x) => x.id === item.conversationId)
  return c ? (c.type === 1 ? (c.peer?.nickname || c.peer?.username || '') : (c.name || '')) : t('desktop.unknownConv')
}

function fmtTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function remove(item: FavoriteItem): Promise<void> {
  if (busyId.value !== null) return
  busyId.value = item.messageId
  try {
    await api.unfavoriteMessage(item.messageId)
    items.value = items.value.filter((x) => x.messageId !== item.messageId)
    emit('changed')
  } catch (err) {
    error.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    busyId.value = null
  }
}

function openItem(item: FavoriteItem): void {
  emit('close')
  emit('openChat', item.conversationId)
}

watch(() => props.visible, (v) => { if (v) void load() })
</script>

<template>
  <aside v-if="visible" class="drawer">
    <header class="drawer__head">
      <h3>{{ t('favorites.title') }}（{{ count }}）</h3>
      <button type="button" class="drawer__close" :aria-label="t('common.close')" @click="emit('close')">×</button>
    </header>
    <div class="drawer__body">
      <div v-if="loading" class="drawer__empty">{{ t('common.loading') }}</div>
      <div v-else-if="error" class="drawer__error">{{ error }}</div>
      <div v-else-if="!items.length" class="drawer__empty">{{ t('favorites.emptyTitle') }}</div>
      <div v-for="item in items" :key="item.messageId" class="drawer__item">
        <button type="button" class="drawer__main" @click="openItem(item)">
          <div class="drawer__row">
            <AvatarBadge :name="item.senderNickname || '?'" :color="'var(--td-brand-color)'" :size="26" />
            <strong>{{ item.senderNickname || '?' }}</strong>
            <span class="drawer__conv">{{ convLabel(item) }}</span>
            <time>{{ fmtTime(item.favoritedAt || item.createdAt) }}</time>
          </div>
          <p class="drawer__text">{{ previewText(item) }}</p>
        </button>
        <button
          type="button"
          class="drawer__remove"
          :title="t('favorites.remove')"
          :disabled="busyId !== null"
          @click="remove(item)"
        >×</button>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.drawer { position: absolute; top: 0; right: 0; bottom: 0; z-index: 25; width: min(420px, 90%); display: flex; flex-direction: column; background: var(--td-bg-color-secondarycontainer); border-left: 1px solid var(--mc-hairline); box-shadow: -12px 0 36px #0005; color: var(--td-text-color-primary); }
.drawer__head { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px; border-bottom: 1px solid var(--mc-hairline); }
.drawer__head h3 { margin: 0; font-size: 15px; }
.drawer__close { border: 0; background: none; color: var(--mc-text-faint); font-size: 20px; cursor: pointer; }
.drawer__body { flex: 1; overflow-y: auto; padding: 10px 12px; }
.drawer__empty { margin-top: 60px; text-align: center; font-size: 13px; color: var(--mc-text-faint); }
.drawer__error { padding: 10px; font-size: 12px; color: #e34d59; }
.drawer__item { position: relative; display: flex; align-items: stretch; margin-bottom: 8px; border: 1px solid var(--mc-hairline); border-radius: 8px; background: var(--td-bg-color-container); }
.drawer__item:hover { border-color: var(--td-brand-color); }
.drawer__main { flex: 1; min-width: 0; padding: 10px 12px; border: 0; background: none; color: inherit; text-align: left; font: inherit; cursor: pointer; }
.drawer__row { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.drawer__row strong { font-weight: 600; }
.drawer__conv { color: var(--td-brand-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drawer__row time { margin-left: auto; flex: none; color: var(--mc-text-faint); font-size: 11px; }
.drawer__text { margin: 6px 0 0; font-size: 13px; color: var(--td-text-color-primary); line-height: 1.5; word-break: break-word; }
.drawer__remove { width: 30px; flex: none; border: 0; border-left: 1px solid var(--mc-hairline); background: none; color: var(--mc-text-faint); font-size: 17px; cursor: pointer; }
.drawer__remove:hover { color: #e34d59; }
</style>
