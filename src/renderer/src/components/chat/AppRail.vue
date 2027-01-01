<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { t } from '../../i18n'
import AvatarBadge from '../common/AvatarBadge.vue'
import type { User } from '../../api'

export type RailTab = 'chats' | 'contacts' | 'notifications' | 'favorites'

const props = defineProps<{ user: User | null; active?: RailTab; badge?: number }>()
const emit = defineEmits<{ logout: []; openSettings: []; toggleConv: []; selectTab: [tab: RailTab] }>()
const menuOpen = ref(false)
const topRef = ref<HTMLElement | null>(null)

function onOutsidePointer(e: PointerEvent): void {
  if (menuOpen.value && !topRef.value?.contains(e.target as Node)) menuOpen.value = false
}
function onWindowBlur(): void {
  menuOpen.value = false
}

onMounted(() => {
  document.addEventListener('pointerdown', onOutsidePointer)
  window.addEventListener('blur', onWindowBlur)
})
onUnmounted(() => {
  document.removeEventListener('pointerdown', onOutsidePointer)
  window.removeEventListener('blur', onWindowBlur)
})
</script>

<template>
  <nav class="app-rail">
    <div ref="topRef" class="app-rail__top">
      <button type="button" class="app-rail__avatar" :title="t('desktop.accountMenu')" @click="menuOpen = !menuOpen">
        <AvatarBadge
          :name="user?.nickname || user?.username || '?'"
          :src="user?.avatar || user?.avatarThumb"
          :color="user?.avatarColor || 'var(--td-brand-color)'"
          :size="36"
        />
      </button>
      <div v-if="menuOpen" class="app-rail__menu">
        <button type="button" @click="menuOpen = false; emit('logout')">{{ t('desktop.logout') }}</button>
      </div>
    </div>

    <div class="app-rail__nav">
      <button
        type="button"
        class="app-rail__btn"
        :class="{ 'is-active': props.active === 'chats' }"
        :title="t('chat.tabChats')"
        :aria-label="t('chat.tabChats')"
        @click="props.active === 'chats' ? emit('toggleConv') : emit('selectTab', 'chats')"
      >
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M20 11.5a7.5 7.5 0 0 1-11.2 6.5L4 19.5l1.5-4.3A7.5 7.5 0 1 1 20 11.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        class="app-rail__btn"
        :class="{ 'is-active': props.active === 'contacts' }"
        :title="t('desktop.contacts')"
        :aria-label="t('desktop.contacts')"
        @click="emit('selectTab', 'contacts')"
      >
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="8" r="3.5" stroke="currentColor" stroke-width="1.7" />
          <path d="M5 19.5c0-3.4 3.1-5.8 7-5.8s7 2.4 7 5.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
        </svg>
      </button>
      <button
        type="button"
        class="app-rail__btn"
        :class="{ 'is-active': props.active === 'notifications' }"
        :title="t('desktop.navNotifications')"
        :aria-label="t('desktop.navNotifications')"
        @click="emit('selectTab', 'notifications')"
      >
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M18 9a6 6 0 0 0-12 0c0 5-2 6-2 6h16s-2-1-2-6Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
          <path d="M10 19a2 2 0 0 0 4 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
        </svg>
        <span v-if="(props.badge ?? 0) > 0" class="app-rail__badge">{{ props.badge! > 99 ? '99+' : props.badge }}</span>
      </button>
      <button
        type="button"
        class="app-rail__btn"
        :class="{ 'is-active': props.active === 'favorites' }"
        :title="t('chat.tabFavorites')"
        :aria-label="t('chat.tabFavorites')"
        @click="emit('selectTab', 'favorites')"
      >
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m12 4 2.5 5.1 5.6.8-4.05 3.95.96 5.6L12 16.6l-5.01 2.65.96-5.6L3.9 9.9l5.6-.8L12 4Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
        </svg>
      </button>
    </div>

    <div class="app-rail__bottom">
      <button type="button" class="app-rail__btn" :title="t('desktop.settings')" :aria-label="t('desktop.settings')" @click="emit('openSettings')">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.7" />
          <path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.app-rail {
  width: 56px;
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 12px 0;
  background: var(--td-bg-color-container);
  border-right: 1px solid var(--mc-hairline);
}

.app-rail__top,
.app-rail__nav,
.app-rail__bottom {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.app-rail__nav {
  flex: 1;
  margin-top: 6px;
}

.app-rail__bottom {
  width: 100%;
  padding-top: 8px;
  border-top: 1px solid var(--mc-hairline);
}

.app-rail__avatar {
  position: relative;
  padding: 0;
  border: 0;
  background: none;
  border-radius: 50%;
  cursor: pointer;
  line-height: 0;
}

.app-rail__menu {
  position: absolute;
  top: 52px;
  left: 8px;
  z-index: 10;
  min-width: 110px;
  padding: 4px;
  background: var(--td-bg-color-secondarycontainer);
  border: 1px solid var(--td-component-border);
  border-radius: 8px;
  box-shadow: 0 10px 28px -14px #000000a0;
}

.app-rail__menu button {
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 5px;
  background: none;
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.app-rail__menu button:hover {
  background: var(--td-bg-color-container);
}

.app-rail__btn {
  position: relative;
  width: 40px;
  height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--td-text-color-primary);
  opacity: 0.72;
  cursor: pointer;
}

.app-rail__btn svg {
  width: 20px;
  height: 20px;
}

.app-rail__btn:hover {
  background: var(--td-bg-color-secondarycontainer);
  opacity: 1;
}

.app-rail__btn.is-active {
  background: var(--td-brand-color);
  color: #fff;
  opacity: 1;
}

.app-rail__badge {
  position: absolute;
  top: 3px;
  right: 3px;
  min-width: 15px;
  height: 15px;
  padding: 0 3px;
  border-radius: 999px;
  background: #e34d59;
  color: #fff;
  font-size: 10px;
  line-height: 15px;
  text-align: center;
}
</style>
