<script setup lang="ts">
import { t } from '../../i18n'
import { onMounted, onUnmounted, reactive, ref } from 'vue'

const props = defineProps<{ initialId: string }>()

interface DownloadTask {
  id: string
  name: string
  url: string
  localFile?: string
  targetDir: string
  targetPath: string
  size: number
  copied: number
  status: 'waiting' | 'running' | 'done' | 'error'
  error?: string
}

const tasks = ref<DownloadTask[]>([])
const progressMap = reactive<Record<string, { copied: number; size: number }>>({})
const clipboardDone = ref(false)
let unsubUpdate: (() => void) | null = null
let unsubProgress: (() => void) | null = null
let unsubClipboard: (() => void) | null = null

function fmtSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function percent(task: DownloadTask): number {
  const p = progressMap[task.id]
  const copied = p?.copied ?? task.copied
  const size = p?.size ?? task.size
  if (!size || size <= 0) return task.status === 'done' ? 100 : 0
  return Math.min(100, Math.round((copied / size) * 100))
}

function copiedOf(task: DownloadTask): number {
  const p = progressMap[task.id]
  return p?.copied ?? task.copied
}

function sizeOf(task: DownloadTask): number {
  const p = progressMap[task.id]
  return p?.size ?? task.size
}

async function chooseDir(id: string): Promise<void> {
  await window.modernChat.downloadChooseDir(id)
}
function openDir(id: string): void { void window.modernChat.downloadOpenDir(id) }
function removeTask(id: string): void { void window.modernChat.downloadRemove(id) }
function deleteLocal(id: string): void { void window.modernChat.downloadDeleteLocal(id) }

onMounted(async () => {
  tasks.value = await window.modernChat.downloadList()
  unsubUpdate = window.modernChat.onDownloadUpdate((list) => { tasks.value = list })
  unsubProgress = window.modernChat.onDownloadProgress(({ id, copied, size }) => {
    progressMap[id] = { copied, size }
  })
  unsubClipboard = window.modernChat.onDownloadClipboard(() => {
    clipboardDone.value = true
    setTimeout(() => { clipboardDone.value = false }, 2600)
  })
})

onUnmounted(() => {
  unsubUpdate?.()
  unsubProgress?.()
  unsubClipboard?.()
})
</script>

<template>
  <div class="dwin">
    <div class="dwin__head">
      <span class="dwin__title">{{ t('desktop.downloadManager') }}</span>
      <span v-if="clipboardDone" class="dwin__clip">{{ t('desktop.mediaCopied') }}</span>
    </div>

    <div class="dwin__list">
      <p v-if="!tasks.length" class="dwin__empty">{{ t('desktop.noDownloads') }}</p>

      <div v-for="task in tasks" :key="task.id" class="dtask" :class="{ 'is-focus': task.id === initialId }">
        <div class="dtask__top">
          <span class="dtask__name" :title="task.name">{{ task.name }}</span>
          <span class="dtask__badge" :class="`is-${task.status}`">
            {{ task.status === 'waiting' ? t('desktop.waitingDir') : task.status === 'running' ? t('desktop.downloading') : task.status === 'done' ? t('desktop.completed') : t('desktop.failed') }}
          </span>
        </div>

        <div class="dtask__source">
          {{ task.localFile ? t('desktop.localCacheDirect') : t('desktop.willCacheFirst') }}
        </div>

        <div class="dtask__progress">
          <div class="dtask__bar"><i :style="{ width: percent(task) + '%' }" /></div>
          <div class="dtask__numbers">
            <span>{{ percent(task) }}%</span>
            <span>{{ fmtSize(copiedOf(task)) }} / {{ fmtSize(sizeOf(task)) }}</span>
          </div>
        </div>

        <p v-if="task.error" class="dtask__error">{{ task.error }}</p>

        <div class="dtask__actions">
          <button
            v-if="task.status !== 'done'"
            type="button"
            class="action action--primary"
            @click="chooseDir(task.id)"
          >
            {{ task.status === 'running' ? t('desktop.chooseDirAgain') : t('desktop.chooseDirStart') }}
          </button>
          <template v-else>
            <button type="button" class="icon-btn" :title="t('desktop.openDir')" @click="openDir(task.id)">
              <svg viewBox="0 0 24 24" fill="none"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /></svg>
            </button>
            <button type="button" class="icon-btn" :title="t('desktop.removeNoDelete')" @click="removeTask(task.id)">
              <svg viewBox="0 0 24 24" fill="none"><path d="M5 12h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
            </button>
            <button type="button" class="icon-btn icon-btn--danger" :title="t('desktop.deleteLocal')" @click="deleteLocal(task.id)">
              <svg viewBox="0 0 24 24" fill="none"><path d="M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </button>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dwin { flex: 1; min-height: 0; display: flex; flex-direction: column; background: #181a1f; color: #e8eaed; }
.dwin__head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid #2b2e35;
}
.dwin__title { font-size: 14px; font-weight: 600; }
.dwin__clip { font-size: 11px; color: #4ade80; }
.dwin__list { flex: 1; min-height: 0; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.dwin__empty { text-align: center; color: #8b919b; font-size: 13px; margin: 40px 0; }

.dtask { padding: 12px; border: 1px solid #2f333c; border-radius: 8px; background: #20232a; }
.dtask.is-focus { border-color: #2667d4; }
.dtask__top { display: flex; align-items: center; gap: 8px; }
.dtask__name { flex: 1; min-width: 0; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dtask__badge { font-size: 10px; padding: 2px 6px; border-radius: 4px; background: #2f333c; color: #9aa0a6; }
.dtask__badge.is-done { background: #1e3a2b; color: #4ade80; }
.dtask__badge.is-running { background: #1b2f51; color: #6aa4ff; }
.dtask__badge.is-error { background: #4a2424; color: #f6685d; }
.dtask__source { margin-top: 5px; font-size: 11px; color: #8b919b; }
.dtask__progress { margin-top: 10px; }
.dtask__bar { height: 6px; border-radius: 999px; background: #323740; overflow: hidden; }
.dtask__bar i { display: block; height: 100%; background: #2667d4; transition: width 0.12s; }
.dtask__numbers { display: flex; justify-content: space-between; margin-top: 5px; font-size: 11px; color: #b9bec7; font-variant-numeric: tabular-nums; }
.dtask__error { margin: 8px 0 0; font-size: 11px; color: #f6685d; }
.dtask__actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; margin-top: 10px; }

.action {
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 5px;
  background: #2667d4;
  color: #fff;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.icon-btn {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 1px solid #3a3f47;
  border-radius: 5px;
  background: #272b33;
  color: #b9bec7;
  cursor: pointer;
}
.icon-btn:hover { background: #343a45; color: #fff; }
.icon-btn--danger:hover { background: #d54941; border-color: #d54941; color: #fff; }
.icon-btn svg { width: 15px; height: 15px; }
</style>
