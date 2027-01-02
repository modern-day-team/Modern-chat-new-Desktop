<script setup lang="ts">
import { t } from '../../i18n'
import { onMounted, onUnmounted, ref } from 'vue'

const props = defineProps<{ title: string; kind: 'video' | 'image' | 'download' }>()
const api = window.modernChat
const maximized = ref(false)
let unsubscribe: (() => void) | null = null

onMounted(async () => {
  maximized.value = await api.isMaximized()
  unsubscribe = api.onMaximized((value) => { maximized.value = value })
})

onUnmounted(() => unsubscribe?.())

function toggleMaximize(): void {
  void api.toggleMaximize()
}
</script>

<template>
  <header class="mtitle" @dblclick="toggleMaximize">
    <div class="mtitle__left">
      <svg v-if="props.kind === 'video'" class="mtitle__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="2.5" y="4.5" width="19" height="15" rx="3" stroke="currentColor" stroke-width="1.6" />
        <path d="m10 9 5 3-5 3V9Z" fill="currentColor" />
      </svg>
      <svg v-else-if="props.kind === 'download'" class="mtitle__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 4v11m0 0-4-4m4 4 4-4M5 18h14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <svg v-else class="mtitle__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="2.5" y="4.5" width="19" height="15" rx="3" stroke="currentColor" stroke-width="1.6" />
        <circle cx="8.5" cy="9.5" r="1.5" stroke="currentColor" stroke-width="1.4" />
        <path d="m4 17 5-5 3.5 3.5 3-3 4.5 4.5" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
      </svg>
      <span class="mtitle__name" :title="props.title">{{ props.title }}</span>
    </div>

    <div class="mtitle__controls">
      <button class="ctrl" type="button" :title="t('desktop.minimize')" :aria-label="t('desktop.minimize')" @click="api.minimize()">
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" /></svg>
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
.mtitle {
  position: relative;
  z-index: 3;
  height: 40px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-left: 14px;
  border-bottom: 1px solid var(--mt-stroke);
  background: var(--mt-bg);
  -webkit-app-region: drag;
  user-select: none;
}

.mtitle__left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.mtitle__icon {
  width: 17px;
  height: 17px;
  color: var(--mt-accent);
  flex: none;
}

.mtitle__name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--mt-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mtitle__controls {
  height: 100%;
  display: flex;
  -webkit-app-region: no-drag;
}

.ctrl {
  width: 44px;
  height: 100%;
  display: grid;
  place-items: center;
  border: 0;
  background: transparent;
  color: var(--mt-muted);
  cursor: pointer;
}

.ctrl svg { width: 12px; height: 12px; }
.ctrl:hover { background: var(--mt-hover); color: var(--mt-fg); }
.ctrl--close:hover { background: #e81123; color: #fff; }
</style>
