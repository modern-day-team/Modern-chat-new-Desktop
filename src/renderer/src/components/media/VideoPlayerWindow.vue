<script setup lang="ts">
import { t } from '../../i18n'
import { shouldFallbackHevc } from '../../api/hevc'
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'

const props = defineProps<{ src: string; name: string }>()
const src = ref(props.src)

const containerRef = ref<HTMLElement | null>(null)
const videoRef = ref<HTMLVideoElement | null>(null)
const audioRef = ref<HTMLAudioElement | null>(null)
const loop = ref(false)
const audioFallback = ref(false)
const hevcNotice = ref(false)
const playing = ref(false)
const waiting = ref(false)
const failed = ref(false)
const current = ref(0)
const duration = ref(0)
const buffered = ref(0)
const volume = ref(1)
const muted = ref(false)
const rate = ref(1)
const rateMenu = ref(false)
const controlsVisible = ref(true)
const mini = ref(false)
const isFullscreen = ref(false)
const seeking = ref(false)

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]

let hideTimer: number | undefined
let unsubscribeMini: (() => void) | null = null
let unsubscribeCached: (() => void) | null = null
let pendingSwitch = false
let resumeTime = 0
let resumePlay = false

const progress = computed(() => (duration.value > 0 ? Math.min(100, (current.value / duration.value) * 100) : 0))
const bufferedPercent = computed(() => (duration.value > 0 ? Math.min(100, buffered.value * 100) : 0))

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const s = Math.floor(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`
}

function showControls(): void {
  controlsVisible.value = true
  window.clearTimeout(hideTimer)
  if (playing.value && !rateMenu.value) {
    hideTimer = window.setTimeout(() => { controlsVisible.value = false }, 2600)
  }
}

function activeMedia(): HTMLMediaElement | null {
  return audioFallback.value ? audioRef.value : videoRef.value
}

/** HEVC 无法解码时：保留同一文件源，降级为仅音频播放并弹出提示 */
async function fallbackToAudio(): Promise<void> {
  if (audioFallback.value) return
  const v = videoRef.value
  const resume = v?.currentTime ?? 0
  const resumePlay = v ? !v.paused : true
  audioFallback.value = true
  hevcNotice.value = true
  failed.value = false
  waiting.value = false
  await nextTick()
  const a = audioRef.value
  if (!a) return
  a.volume = volume.value
  a.muted = muted.value
  a.playbackRate = rate.value
  a.loop = loop.value
  if (resume > 0) a.currentTime = resume
  if (resumePlay) void a.play().catch(() => { failed.value = true })
}

function togglePlay(): void {
  const v = activeMedia()
  if (!v || failed.value) return
  if (v.paused) {
    void v.play().catch((err: unknown) => {
      if (!audioFallback.value && !failed.value &&
          shouldFallbackHevc(props.name, props.src) &&
          (err as { name?: string })?.name === 'NotSupportedError') {
        void fallbackToAudio()
      } else {
        failed.value = true
      }
    })
  } else {
    v.pause()
  }
  showControls()
}

function toggleLoop(): void {
  loop.value = !loop.value
  const m = activeMedia()
  if (m) m.loop = loop.value
  showControls()
}

function seekTo(clientX: number): void {
  const v = activeMedia()
  const bar = document.getElementById('video-progress')
  if (!v || !bar || duration.value <= 0) return
  const rect = bar.getBoundingClientRect()
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  v.currentTime = ratio * duration.value
  current.value = v.currentTime
}

function onProgressDown(e: PointerEvent): void {
  seeking.value = true
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  seekTo(e.clientX)
}

function onProgressMove(e: PointerEvent): void {
  if (seeking.value) seekTo(e.clientX)
}

function onProgressUp(): void {
  seeking.value = false
}

function setRate(r: number): void {
  rate.value = r
  const m = activeMedia()
  if (m) m.playbackRate = r
  rateMenu.value = false
  showControls()
}

function toggleMute(): void {
  const v = activeMedia()
  if (!v) return
  muted.value = !muted.value
  v.muted = muted.value
  showControls()
}

function updateVolume(e: Event): void {
  const val = Number((e.target as HTMLInputElement).value) / 100
  volume.value = val
  const m = activeMedia()
  if (m) {
    m.volume = val
    m.muted = val === 0
    muted.value = val === 0
  }
  showControls()
}

async function toggleMini(): Promise<void> {
  mini.value = await window.modernChat.mediaMiniToggle()
  showControls()
}

async function toggleFullscreen(): Promise<void> {
  const el = containerRef.value
  if (!el) return
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await el.requestFullscreen()
  } catch {
    // 忽略不支持全屏的环境
  }
  showControls()
}

function onKeydown(e: KeyboardEvent): void {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  const v = activeMedia()
  if (!v) return
  if (e.key === ' ' || e.key === 'k') {
    e.preventDefault()
    togglePlay()
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    v.currentTime = Math.max(0, v.currentTime - 5)
    showControls()
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    v.currentTime = Math.min(duration.value || 0, v.currentTime + 5)
    showControls()
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    v.volume = Math.min(1, volume.value + 0.1)
    volume.value = v.volume
    showControls()
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    v.volume = Math.max(0, volume.value - 0.1)
    volume.value = v.volume
    showControls()
  } else if (e.key.toLowerCase() === 'l') {
    e.preventDefault()
    toggleLoop()
  } else if (e.key.toLowerCase() === 'f') {
    void toggleFullscreen()
  } else if (e.key === 'Escape' && rateMenu.value) {
    rateMenu.value = false
  }
}

function onFullscreenChange(): void {
  isFullscreen.value = Boolean(document.fullscreenElement)
}

function onProgress(e: Event): void {
  const v = e.target as HTMLMediaElement
  if (v && v.buffered.length && duration.value > 0) {
    buffered.value = v.buffered.end(v.buffered.length - 1) / duration.value
  }
}

function onPlaying(): void {
  playing.value = true
  waiting.value = false
  failed.value = false
  showControls()
}

function onMediaError(e: Event): void {
  const m = e.target as HTMLMediaElement
  waiting.value = false
  const code = m.error?.code ?? 0
  // 仅在解码/源不支持（3/4）时按 HEVC 处理，避免网络错误被误判
  if (!audioFallback.value && (code === 3 || code === 4) &&
      shouldFallbackHevc(props.name, props.src, m.currentSrc || m.src)) {
    void fallbackToAudio()
    return
  }
  failed.value = true
}

function applyLocal(localUrl: string): void {
  if (!localUrl || src.value === localUrl) return
  const v = activeMedia()
  if (v) {
    resumeTime = v.currentTime
    resumePlay = !v.paused
    pendingSwitch = true
  }
  src.value = localUrl
}

function onLoadedMetadata(e: Event): void {
  const v = e.target as HTMLMediaElement
  duration.value = v.duration || 0
  if (pendingSwitch) {
    pendingSwitch = false
    if (resumeTime > 0 && resumeTime < duration.value) v.currentTime = resumeTime
    if (resumePlay) void v.play().catch(() => {})
  }
}

onMounted(async () => {
  unsubscribeMini = window.modernChat.onMediaMiniState((value) => { mini.value = value })
  unsubscribeCached = window.modernChat.onMediaCached(({ url, localUrl }) => {
    if (url === props.src && localUrl) applyLocal(localUrl)
  })
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('fullscreenchange', onFullscreenChange)
  showControls()

  const resolved = await window.modernChat.mediaResolve(props.src)
  if (resolved.localUrl) applyLocal(resolved.localUrl)
  else void window.modernChat.mediaCache(props.src)
})

onUnmounted(() => {
  window.clearTimeout(hideTimer)
  unsubscribeMini?.()
  unsubscribeCached?.()
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('fullscreenchange', onFullscreenChange)
})
</script>

<template>
  <div
    ref="containerRef"
    class="vplayer"
    :class="{ 'is-mini': mini, 'hide-controls': !controlsVisible && playing }"
    @mousemove="showControls"
    @mouseleave="playing && !rateMenu && (controlsVisible = false)"
  >
    <video
      v-if="!audioFallback"
      ref="videoRef"
      class="vplayer__video"
      :src="src"
      :title="name"
      :loop="loop"
      playsinline
      preload="metadata"
      @loadedmetadata="onLoadedMetadata"
      @timeupdate="current = ($event.target as HTMLVideoElement).currentTime"
      @progress="onProgress"
      @waiting="waiting = true"
      @playing="onPlaying"
      @pause="playing = false; controlsVisible = true"
      @ended="playing = false; controlsVisible = true"
      @error="onMediaError"
      @click="togglePlay"
    />
    <audio
      v-else
      ref="audioRef"
      :src="src"
      :loop="loop"
      preload="metadata"
      @loadedmetadata="onLoadedMetadata"
      @timeupdate="current = ($event.target as HTMLAudioElement).currentTime"
      @progress="onProgress"
      @waiting="waiting = true"
      @playing="onPlaying"
      @pause="playing = false; controlsVisible = true"
      @ended="playing = false; controlsVisible = true"
      @error="onMediaError"
    />
    <div v-if="audioFallback" class="vplayer__audio-stage" :title="name">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M9 18V5l12-2v13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="6" cy="18" r="3" stroke="currentColor" stroke-width="1.6" />
        <circle cx="18" cy="16" r="3" stroke="currentColor" stroke-width="1.6" />
      </svg>
      <span>{{ t('desktop.hevcAudioOnly') }}</span>
      <strong>{{ name }}</strong>
    </div>

    <div v-if="waiting && !failed" class="vplayer__spinner" :aria-label="t('common.loading')" />
    <div v-if="failed" class="vplayer__overlay">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6" />
        <path d="M12 8v5M12 16h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      </svg>
      <p>{{ t('desktop.videoLoadFailed') }}</p>
      <button type="button" @click="failed = false; videoRef?.load()">{{ t('desktop.retry') }}</button>
    </div>
    <button v-if="!playing && !failed && !hevcNotice" type="button" class="vplayer__bigplay" :aria-label="t('desktop.mediaPlay')" @click="togglePlay">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="m9 6 10 6-10 6V6Z" fill="currentColor" />
      </svg>
    </button>

    <div v-if="hevcNotice" class="vplayer__notice" role="alertdialog" :aria-label="t('desktop.hevcTitle')">
      <div class="vplayer__notice-card">
        <div class="vplayer__notice-icon">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 3 2.5 20h19L12 3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
            <path d="M12 9v5M12 17h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        </div>
        <h3>{{ t('desktop.hevcTitle') }}</h3>
        <p>{{ t('desktop.hevcUnsupported') }}</p>
        <button type="button" @click="hevcNotice = false">{{ t('desktop.gotIt') }}</button>
      </div>
    </div>

    <div class="vplayer__controls">
      <div
        id="video-progress"
        class="vprogress"
        @pointerdown="onProgressDown"
        @pointermove="onProgressMove"
        @pointerup="onProgressUp"
        @pointercancel="onProgressUp"
      >
        <div class="vprogress__buffer" :style="{ width: bufferedPercent + '%' }" />
        <div class="vprogress__played" :style="{ width: progress + '%' }" />
        <div class="vprogress__thumb" :style="{ left: progress + '%' }" />
      </div>

      <div class="vbar">
        <div class="vbar__left">
          <button type="button" class="vbtn" :title="playing ? t('desktop.mediaPause') + ' (Space)' : t('desktop.mediaPlay') + ' (Space)'" @click="togglePlay">
            <svg v-if="!playing" viewBox="0 0 24 24" fill="none"><path d="m8 5 11 7-11 7V5Z" fill="currentColor" /></svg>
            <svg v-else viewBox="0 0 24 24" fill="none"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg>
          </button>
          <span class="vtime">{{ fmt(current) }} <i>/</i> {{ fmt(duration) }}</span>
        </div>

        <div class="vbar__right">
          <button
            type="button"
            class="vbtn"
            :class="{ 'is-active': loop }"
            :title="(loop ? t('desktop.loopOn') : t('desktop.loopOff')) + ' (L)'"
            @click="toggleLoop"
          >
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="m17 2 4 4-4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M3 11V9a3 3 0 0 1 3-3h15" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
              <path d="m7 22-4-4 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M21 13v2a3 3 0 0 1-3 3H3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
            </svg>
          </button>

          <div class="vrate">
            <button type="button" class="vbtn vbtn--rate" :title="t('desktop.playbackRate')" @click="rateMenu = !rateMenu; showControls()">
              {{ rate }}x
            </button>
            <div v-if="rateMenu" class="vrate__menu" @mouseenter="showControls">
              <button v-for="r in RATES" :key="r" type="button" :class="{ 'is-active': r === rate }" @click="setRate(r)">
                {{ r }}x
              </button>
            </div>
          </div>

          <button type="button" class="vbtn" :title="muted ? t('desktop.unmute') : t('desktop.mute')" @click="toggleMute">
            <svg v-if="muted || volume === 0" viewBox="0 0 24 24" fill="none"><path d="M4 9v6h3.5l5 4V5l-5 4H4Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /><path d="m16 9 5 6M21 9l-5 6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
            <svg v-else viewBox="0 0 24 24" fill="none"><path d="M4 9v6h3.5l5 4V5l-5 4H4Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
          </button>
          <input class="vvolume" type="range" min="0" max="100" :value="muted ? 0 : Math.round(volume * 100)" :aria-label="t('desktop.volume')" @input="updateVolume" />

          <button type="button" class="vbtn" :class="{ 'is-active': mini }" :title="mini ? t('desktop.miniRestore') : t('desktop.mediaMini')" @click="toggleMini">
            <svg viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" stroke-width="1.6" /><rect x="11" y="11" width="8" height="7" rx="1.2" fill="currentColor" /></svg>
          </button>
          <button type="button" class="vbtn" :title="isFullscreen ? t('desktop.exitFullscreen') : t('desktop.enterFullscreen')" @click="toggleFullscreen">
            <svg v-if="!isFullscreen" viewBox="0 0 24 24" fill="none"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>
            <svg v-else viewBox="0 0 24 24" fill="none"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vplayer {
  position: relative;
  flex: 1;
  min-height: 0;
  background: #0b0c0e;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  user-select: none;
}

.vplayer__video {
  width: 100%;
  height: 100%;
  object-fit: contain;
  cursor: pointer;
}

.vplayer__spinner {
  position: absolute;
  width: 34px;
  height: 34px;
  border: 2.5px solid #ffffff30;
  border-top-color: #6aa4ff;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin { to { transform: rotate(360deg); } }

.vplayer__overlay,
.vplayer__bigplay {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
}

.vplayer__overlay {
  inset: 0;
  flex-direction: column;
  gap: 10px;
  background: #0b0c0ec8;
  color: #c9ccd1;
  font-size: 13px;
}

.vplayer__overlay svg { width: 36px; height: 36px; color: #f6685d; }
.vplayer__overlay p { margin: 0; }
.vplayer__overlay button {
  padding: 7px 16px;
  border: 1px solid #3a3f47;
  border-radius: 6px;
  background: #242830;
  color: #e8eaed;
  cursor: pointer;
  font: inherit;
}

.vplayer__bigplay {
  width: 64px;
  height: 64px;
  border: 0;
  border-radius: 50%;
  background: #6aa4ffdd;
  color: #fff;
  box-shadow: 0 10px 30px #0008;
  cursor: pointer;
  transition: transform 0.15s;
}
.vplayer__bigplay:hover { transform: scale(1.08); }
.vplayer__bigplay svg { width: 28px; height: 28px; margin-left: 3px; }

.vplayer__audio-stage {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  color: #9aa0a6;
  font-size: 13px;
  text-align: center;
  pointer-events: none;
}
.vplayer__audio-stage svg { width: 54px; height: 54px; color: #6aa4ff; }
.vplayer__audio-stage strong { color: #e8eaed; font-size: 14px; font-weight: 500; max-width: 80%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.vplayer__notice {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: #08090bcc;
}
.vplayer__notice-card {
  width: min(460px, 100%);
  padding: 22px 24px;
  border: 1px solid #363c46;
  border-radius: 12px;
  background: #1b1f26;
  color: #e8eaed;
  box-shadow: 0 18px 48px #000a;
  text-align: center;
}
.vplayer__notice-icon { color: #f0b357; }
.vplayer__notice-icon svg { width: 34px; height: 34px; }
.vplayer__notice-card h3 { margin: 10px 0 8px; font-size: 15px; font-weight: 600; }
.vplayer__notice-card p { margin: 0 0 18px; font-size: 13px; line-height: 1.7; color: #b9bec7; }
.vplayer__notice-card button {
  padding: 8px 26px;
  border: 0;
  border-radius: 7px;
  background: #6aa4ff;
  color: #fff;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.vplayer__notice-card button:hover { background: #7fb1ff; }

.vplayer__controls {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 26px 14px 10px;
  background: linear-gradient(transparent, #08090bd9 55%, #08090bf2);
  transition: opacity 0.2s;
}
.vplayer.hide-controls .vplayer__controls { opacity: 0; pointer-events: none; }

.vprogress {
  position: relative;
  height: 5px;
  margin: 0 4px 8px;
  border-radius: 999px;
  background: #ffffff33;
  cursor: pointer;
  touch-action: none;
}
.vprogress:hover { height: 7px; margin-bottom: 6px; }
.vprogress__buffer,
.vprogress__played {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 999px;
  pointer-events: none;
}
.vprogress__buffer { background: #ffffff55; }
.vprogress__played { background: #6aa4ff; }
.vprogress__thumb {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 0 6px #0008;
  transform: translate(-50%, -50%);
  opacity: 0;
  pointer-events: none;
}
.vprogress:hover .vprogress__thumb { opacity: 1; }

.vbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.vbar__left, .vbar__right { display: flex; align-items: center; gap: 4px; }
.vbtn {
  min-width: 30px;
  height: 30px;
  padding: 0 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #e8eaed;
  cursor: pointer;
  font: inherit;
  font-size: 12px;
}
.vbtn svg { width: 18px; height: 18px; }
.vbtn:hover { background: #ffffff1e; }
.vbtn.is-active { color: #6aa4ff; }
.vbtn--rate { min-width: 42px; font-weight: 600; }

.vtime { font-size: 11.5px; color: #d6d9df; font-variant-numeric: tabular-nums; padding: 0 6px; }
.vtime i { color: #7d838d; font-style: normal; }

.vrate { position: relative; }
.vrate__menu {
  position: absolute;
  right: 0;
  bottom: 36px;
  min-width: 74px;
  padding: 4px;
  background: #22252c;
  border: 1px solid #363a43;
  border-radius: 8px;
  box-shadow: 0 12px 28px #0008;
  display: flex;
  flex-direction: column;
}
.vrate__menu button {
  padding: 6px 10px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #d6d9df;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.vrate__menu button:hover { background: #323741; }
.vrate__menu button.is-active { color: #6aa4ff; font-weight: 600; }

.vvolume {
  width: 64px;
  height: 3px;
  accent-color: #6aa4ff;
  cursor: pointer;
}

.vplayer.is-mini .vtime,
.vplayer.is-mini .vvolume,
.vplayer.is-mini .vrate { display: none; }
.vplayer.is-mini .vplayer__controls { padding: 14px 8px 6px; }
</style>
