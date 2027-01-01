<script setup lang="ts">
import { t } from '../../i18n'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import MediaDownloadButton from './MediaDownloadButton.vue'

const props = defineProps<{ url: string; name?: string; light?: boolean }>()

const audioRef = ref<HTMLAudioElement | null>(null)
const src = ref(props.url)
const playing = ref(false)
const current = ref(0)
const duration = ref(0)
const failed = ref(false)
const cached = ref(false)

const progress = computed(() => (duration.value > 0 ? Math.min(100, (current.value / duration.value) * 100) : 0))
const bars = [0.35, 0.6, 0.85, 0.5, 0.95, 0.7, 0.45, 0.8, 0.6, 0.9, 0.4, 0.75, 0.55, 0.85, 0.45, 0.65]

let unsubscribe: (() => void) | null = null
let pendingSwitch = false
let resumeTime = 0
let resumePlay = false

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const s = Math.floor(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function toggle(): void {
  const a = audioRef.value
  if (!a || failed.value) return
  if (a.paused) void a.play().catch(() => { failed.value = true })
  else a.pause()
}

function seek(e: MouseEvent): void {
  const a = audioRef.value
  if (!a || duration.value <= 0) return
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  a.currentTime = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * duration.value
}

function applyLocal(localUrl: string): void {
  if (!localUrl || src.value === localUrl) return
  const a = audioRef.value
  if (a) {
    resumeTime = a.currentTime
    resumePlay = !a.paused
    pendingSwitch = true
  }
  cached.value = true
  src.value = localUrl
}

function onLoadedMetadata(): void {
  const a = audioRef.value
  if (!a) return
  duration.value = a.duration || 0
  if (pendingSwitch) {
    pendingSwitch = false
    if (resumeTime > 0 && resumeTime < duration.value) a.currentTime = resumeTime
    if (resumePlay) void a.play().catch(() => {})
  }
}

onMounted(async () => {
  const resolved = await window.modernChat.mediaResolve(props.url)
  if (resolved.localUrl) {
    applyLocal(resolved.localUrl)
  } else {
    void window.modernChat.mediaCache(props.url)
  }
  unsubscribe = window.modernChat.onMediaCached(({ url, localUrl }) => {
    if (url === props.url && localUrl) applyLocal(localUrl)
  })
})

onUnmounted(() => unsubscribe?.())
</script>

<template>
  <div class="abubble" :class="{ 'is-failed': failed, 'is-light': light }" :title="name || t('desktop.voice')">
    <audio
      ref="audioRef"
      :src="src"
      preload="metadata"
      @loadedmetadata="onLoadedMetadata"
      @timeupdate="current = ($event.target as HTMLAudioElement).currentTime"
      @play="playing = true"
      @pause="playing = false"
      @ended="playing = false; current = 0"
      @error="failed = true"
    />
    <button type="button" class="abubble__play" :aria-label="playing ? t('desktop.mediaPause') : t('desktop.mediaPlay')" @click="toggle">
      <svg v-if="!playing" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 10 6-10 6V6Z" fill="currentColor" /></svg>
      <svg v-else viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg>
    </button>
    <div class="abubble__body">
      <div class="abubble__wave" @click="seek">
        <div class="abubble__fill" :style="{ width: progress + '%' }" />
        <div class="abubble__bars">
          <i v-for="(h, idx) in bars" :key="idx" :style="{ height: Math.round(h * 100) + '%' }" />
        </div>
      </div>
      <div class="abubble__meta">
        <span>{{ failed ? t('desktop.voiceLoadFailed') : (cached ? t('desktop.voiceCached') : t('desktop.voice')) }}</span>
        <span>{{ fmt(duration) }}</span>
      </div>
    </div>
    <MediaDownloadButton :url="url" :name="name || 'voice.webm'" :light="light" />
  </div>
</template>

<style scoped>
.abubble {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 190px;
  max-width: 280px;
  padding: 9px 13px;
  padding-right: 38px;
  border: 1px solid var(--td-component-border);
  border-radius: 10px;
  background: var(--td-bg-color-container);
  color: var(--td-text-color-primary);
  user-select: none;
}
.abubble__play {
  width: 32px;
  height: 32px;
  flex: none;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: var(--td-brand-color);
  color: #fff;
  cursor: pointer;
}
.abubble__play svg { width: 16px; height: 16px; }
.abubble__body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.abubble__wave {
  position: relative;
  height: 18px;
  cursor: pointer;
  overflow: hidden;
  border-radius: 3px;
}
.abubble__bars {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 2px;
}
.abubble__bars i {
  flex: 1;
  border-radius: 2px;
  background: var(--td-text-color-secondary);
  opacity: 0.5;
}
.abubble__fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: var(--td-brand-color);
  opacity: 0.25;
  pointer-events: none;
}
.abubble__meta {
  display: flex;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--mc-text-faint);
  font-variant-numeric: tabular-nums;
}
.abubble.is-light {
  background: var(--td-brand-color);
  border-color: var(--td-brand-color);
  color: #fff;
}
.abubble.is-light .abubble__play { background: #fff; color: var(--td-brand-color); }
.abubble.is-light .abubble__bars i { background: #fff; opacity: 0.8; }
.abubble.is-light .abubble__fill { background: #fff; opacity: 0.28; }
.abubble.is-light .abubble__meta { color: #ffffffcc; }

[theme-mode='light'] .abubble__bars i { opacity: 0.72; }
[theme-mode='light'] .abubble__meta { color: var(--td-text-color-secondary); }

.abubble.is-failed .abubble__play { opacity: 0.5; cursor: not-allowed; }
</style>
