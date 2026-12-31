<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Conversation } from '../../api'

const props = defineProps<{
  conversations: Conversation[]
  activeId: number | null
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
  return conv.type === 1 ? (conv.peer?.nickname ?? conv.peer?.username ?? '未知用户') : (conv.name ?? '群聊')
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
  <aside class="sidebar">
    <div class="sidebar__search">
      <div class="sidebar__input">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="11" cy="11" r="6" stroke="currentColor" stroke-width="1.7" />
          <path d="m15.5 15.5 4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
        </svg>
        <input v-model="keyword" type="text" placeholder="搜索用户 / 群聊" />
      </div>
      <button type="button" class="sidebar__add" title="新建" aria-label="新建">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
        </svg>
      </button>
    </div>

    <div class="sidebar__list">
      <p v-if="!filtered.length" class="sidebar__empty">暂无会话</p>
      <button
        v-for="conv in filtered"
        :key="conv.id"
        type="button"
        class="conv-item"
        :class="{ 'is-active': conv.id === activeId }"
        @click="emit('select', conv.id)"
      >
        <div class="conv-item__avatar" :class="{ 'is-group': conv.type === 2 }">
          <span>{{ displayName(conv).slice(0, 1) }}</span>
        </div>
        <div class="conv-item__mid">
          <span class="conv-item__name">{{ displayName(conv) }}</span>
          <span class="conv-item__preview">{{ conv.lastMessagePreview || '暂无消息' }}</span>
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
  display: flex;
  flex-direction: column;
  background: var(--td-bg-color-container);
  border-right: 1px solid var(--mc-hairline);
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

.conv-item__avatar {
  width: 36px;
  height: 36px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: linear-gradient(135deg, #7ec4ff, #2667d4);
  color: #fff;
  font-size: 14px;
  font-weight: 600;
}

.conv-item__avatar.is-group {
  border-radius: 10px;
  background: linear-gradient(135deg, #60e2c8, #2667d4);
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
