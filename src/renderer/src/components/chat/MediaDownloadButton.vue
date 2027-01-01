<script setup lang="ts">
import { t } from '../../i18n'
import { ref } from 'vue'

const props = defineProps<{ url: string; name: string; light?: boolean }>()
const opened = ref(false)

async function download(e: MouseEvent): Promise<void> {
  e.stopPropagation()
  e.preventDefault()
  await window.modernChat.downloadOpen({ url: props.url, name: props.name })
  opened.value = true
  setTimeout(() => { opened.value = false }, 2000)
}
</script>

<template>
  <button
    type="button"
    class="dlbtn"
    :class="{ 'is-light': light, 'is-done': opened }"
    :title="opened ? t('desktop.downloadOpened') : t('desktop.downloadLocal')"
    :aria-label="opened ? t('desktop.downloadOpened') : t('desktop.mediaDownload')"
    @click="download"
  >
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 4v11m0 0-4-4m4 4 4-4M5 18h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </button>
</template>

<style scoped>
.dlbtn {
  position: absolute;
  right: 6px;
  bottom: 6px;
  z-index: 2;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: #000000a8;
  color: #fff;
  cursor: pointer;
  opacity: 0.85;
  transition: opacity 0.15s, background 0.15s;
}
.dlbtn:hover { opacity: 1; background: #2667d4; }
.dlbtn.is-light { background: #ffffff45; }
.dlbtn.is-light:hover { background: #ffffff55; }
.dlbtn.is-done { color: #4ade80; }
.dlbtn svg { width: 15px; height: 15px; }
</style>
