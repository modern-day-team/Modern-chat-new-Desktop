<script setup lang="ts">
import { computed, ref } from 'vue'
import { t } from '../../i18n'
import AvatarBadge from '../common/AvatarBadge.vue'
import type { Conversation } from '../../api'
import { ENCRYPTED_PREVIEW, isEncrypted } from '../../api/e2ee'
import { mediaPlaceholder } from '../../api/media'
import { callTypeOf } from '../../api/callRecord'

const props = defineProps<{
  conversations: Conversation[]
  activeId: number | null
  width?: number
  drawer?: boolean
}>()

const emit = defineEmits<{ select: [id: number] }>()
const keyword = ref('')

const filtered = computed(() => {
  const kw = keyword.value.trim()
  return kw
    ? props.conversations.filter((c) => displayName(c).includes(kw))
    : props.conversations
})

function displayName(conv: Conversation): string {
  return conv.type === 1 ? (conv.peer?.nickname ?? conv.peer?.username ?? t('desktop.unknownUser')) : (conv.name ?? t('desktop.groupChat'))
}

function avatarSrc(conv: Conversation): string {
  return conv.type === 1
    ? (conv.peer?.avatarThumb || conv.peer?.avatar || '')
    : (conv.avatarThumb || conv.avatar || '')
}

function avatarColor(conv: Conversation): string {
  return conv.type === 1 ? (conv.peer?.avatarColor || 'var(--td-brand-color)') : '#2ba471'
}

function preview(conv: Conversation): string {
  if (isEncrypted(conv.lastMessagePreview)) return ENCRYPTED_PREVIEW
  const callType = callTypeOf(conv.lastMessagePreview)
  if (callType) return callType === 'video' ? t('desktop.videoCallPlaceholder') : t('desktop.voiceCallPlaceholder')
  return mediaPlaceholder(conv.lastMessagePreview, conv.lastMessageType)
}

function displayTime(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return sameDay ? `${hh}:${mm}` : `${date.getMonth() + 1}/${date.getDate()}`
}
</script>

<template>
  <aside
    class="sidebar"
    :class="{ 'is-drawer': props.drawer }"
    :style="{ width: `${props.width ?? 300}px` }"
  >
    <div class="sidebar__search">
      <div class="sidebar__input">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="11" cy="11" r="6" stroke="currentColor" stroke-width="1.7" />
          <path d="m15.5 15.5 4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
        </svg>
        <input v-model="keyword" type="text" :placeholder="t('desktop.searchPlaceholder')" />
      </div>
      <button type="button" class="sidebar__add" :title="t('desktop.newChat')" :aria-label="t('desktop.newChat')">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
        </svg>
      </button>
    </div>

    <div class="sidebar__list">
      <p v-if="!filtered.length" class="sidebar__empty">{{ t('desktop.noConversations') }}</p>
      <button
        v-for="conv in filtered"
        :key="conv.id"
        type="button"
        class="conv-item"
        :class="{ 'is-active': conv.id === activeId }"
        @click="emit('select', conv.id)"
      >
        <AvatarBadge
          :name="displayName(conv)"
          :src="avatarSrc(conv)"
          :color="avatarColor(conv)"
          :size="36"
        />
        <div class="conv-item__mid">
          <span class="conv-item__name">{{ displayName(conv) }}</span>
          <span class="conv-item__preview">{{ preview(conv) }}</span>
        </div>
        <div class="conv-item__right">
          <span class="conv-item__time">{{ displayTime(conv.lastMessageAt) }}</span>
          <span v-if="conv.unreadCount" class="conv-item__badge">{{ conv.unreadCount }}</span>
        </div>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  width: 300px;
  flex: none;
  position: relative;
  display: flex;
  flex-direction: column;
  background: var(--td-bg-color-container);
  border-right: 1px solid var(--mc-hairline);
  overflow: hidden;
}

.sidebar.is-drawer {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 56px;
  z-index: 20;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.28);
  overflow: hidden;
}

.sidebar__search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border-bottom: 1px solid var(--mc-hairline);
}

.sidebar__input {
  flex: 1;
  min-width: 0;
  height: 34px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  border: 1px solid var(--mc-hairline);
  border-radius: 6px;
  background: var(--td-bg-color-secondarycontainer);
}

.sidebar__input:focus-within {
  border-color: var(--td-brand-color);
}

.sidebar__input svg {
  width: 15px;
  height: 15px;
  flex: none;
  color: var(--mc-text-faint);
}

.sidebar__input input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 13px;
}

.sidebar__input input::placeholder {
  color: var(--mc-text-faint);
}

.sidebar__add {
  width: 34px;
  height: 34px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid var(--mc-hairline);
  border-radius: 6px;
  background: var(--td-bg-color-secondarycontainer);
  color: var(--td-text-color-primary);
  cursor: pointer;
}

.sidebar__add:hover {
  border-color: var(--td-brand-color);
}

.sidebar__add svg {
  width: 16px;
  height: 16px;
}

.sidebar__list {
  flex: 1;
  overflow-y: auto;
  padding: 6px;
}

.sidebar__empty {
  margin: 0;
  padding: 32px 0;
  text-align: center;
  font-size: 13px;
  color: var(--mc-text-faint);
}

.conv-item {
  width: 100%;
  height: 60px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--td-text-color-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.conv-item:hover {
  background: var(--td-bg-color-secondarycontainer);
}

.conv-item.is-active {
  background: var(--td-bg-color-secondarycontainer);
}

.conv-item__mid {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.conv-item__name {
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.conv-item__preview {
  font-size: 12px;
  color: var(--td-text-color-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.conv-item__right {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.conv-item__time {
  font-size: 11px;
  color: var(--mc-text-faint);
}

.conv-item__badge {
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  background: var(--td-brand-color);
  color: #fff;
  font-size: 11px;
}
</style>
