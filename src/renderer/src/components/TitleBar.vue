<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { lang, t } from '../i18n'

const api = window.modernChat
const maximized = ref(false)
let unsubscribe: (() => void) | null = null

onMounted(async () => {
  maximized.value = await api.isMaximized()
  unsubscribe = api.onMaximized((value) => {
    maximized.value = value
  })
})

onUnmounted(() => {
  unsubscribe?.()
})

function toggleMaximize(): void {
  api.toggleMaximize()
}
</script>

<template>
  <header class="titlebar" @dblclick="toggleMaximize">
    <div class="titlebar__brand">
      <svg class="titlebar__logo" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="2.5" y="3.5" width="19" height="17" rx="4.5" stroke="currentColor" stroke-width="1.6" />
        <path d="M7 9.5h10M7 13.5h6.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
      </svg>
      <span class="titlebar__name">{{ lang === 'zh-CN' ? api.appNameZh : t('desktop.appNameEn') }}</span>
      <span v-if="lang === 'zh-CN'" class="titlebar__en">{{ api.appNameEn }}</span>
      <span class="titlebar__version">v{{ api.version }}</span>
    </div>

    <div class="titlebar__controls">
      <button class="ctrl" type="button" :title="t('desktop.minimize')" :aria-label="t('desktop.minimize')" @click="api.minimize()">
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 6h8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
        </svg>
      </button>
      <button class="ctrl" type="button" :title="maximized ? t('desktop.restore') : t('desktop.maximize')" :aria-label="maximized ? t('desktop.restore') : t('desktop.maximize')" @click="toggleMaximize">
        <svg v-if="!maximized" viewBox="0 0 12 12" aria-hidden="true">
          <rect x="2.25" y="2.25" width="7.5" height="7.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2" />
        </svg>
        <svg v-else viewBox="0 0 12 12" aria-hidden="true">
          <rect x="3.75" y="1.75" width="6.5" height="6.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2" />
          <path d="M1.75 3.75v6.5h6.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" />
        </svg>
      </button>
      <button class="ctrl ctrl--close" type="button" :title="t('desktop.close')" :aria-label="t('desktop.close')" @click="api.close()">
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.75 2.75l6.5 6.5M9.25 2.75l-6.5 6.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
        </svg>
      </button>
    </div>
  </header>
</template>

<style scoped>
.titlebar {
  position: relative;
  z-index: 2;
  height: 40px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-left: 16px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
  -webkit-app-region: drag;
  user-select: none;
}

.titlebar__brand {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.titlebar__logo {
  width: 18px;
  height: 18px;
  color: var(--accent);
  flex: none;
}

.titlebar__name {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.titlebar__en,
.titlebar__version {
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
}

.titlebar__version {
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
}

.titlebar__controls {
  height: 100%;
  display: flex;
  -webkit-app-region: no-drag;
}

.ctrl {
  width: 46px;
  height: 100%;
  display: grid;
  place-items: center;
  border: 0;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}

.ctrl svg {
  width: 12px;
  height: 12px;
}

.ctrl:hover {
  background: var(--hover);
  color: var(--fg);
}

.ctrl--close:hover {
  background: #e81123;
  color: #fff;
}
</style>
