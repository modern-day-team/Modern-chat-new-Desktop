<script setup lang="ts">
import { t } from '../../i18n'
import { onMounted, onUnmounted, ref } from 'vue'
import AudioBubble from './AudioBubble.vue'
import MediaDownloadButton from './MediaDownloadButton.vue'

const props = defineProps<{ url: string; name: string }>()
const emit = defineEmits<{ open: [] }>()

interface CoverEntry { dataUrl: string; time: number | null }
/** 内存缓存：同一会话内重复展示零开销；磁盘由 Rust 侧 media-cache/covers 持久化。 */
const coverCache = new Map<string, CoverEntry>()
const videoRef = ref<HTMLVideoElement | null>(null)
const src = ref('')
const coverUrl = ref('')
const noVideoFrame = ref(false)
const mode = ref<'loading' | 'canvas' | 'native' | 'failed'>('loading')

let timer: number | undefined
let disposed = false
let chosenTime: number | null = null
let unsubscribe: (() => void) | null = null

function cleanupVideo(): void {
  const v = videoRef.value
  if (!v) return
  v.pause()
  v.removeAttribute('src')
  v.load()
}

function fail(): void {
  if (disposed) return
  mode.value = 'failed'
  cleanupVideo()
}

function captureFrame(): void {
  const v = videoRef.value
  if (!v || disposed) return
  try {
    const canvas = document.createElement('canvas')
    canvas.width = Math.min(640, v.videoWidth || 320)
    canvas.height = Math.max(1, Math.round(canvas.width * ((v.videoHeight || 180) / (v.videoWidth || 320))))
    const c = canvas.getContext('2d')
    if (!c) throw new Error('no canvas')
    c.drawImage(v, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL('image/jpeg', 0.86)
    const entry: CoverEntry = { dataUrl: data, time: chosenTime }
    coverCache.set(props.url, entry)
    coverUrl.value = data
    mode.value = 'canvas'
    // 持久化封面与选帧时间，之后（含重启客户端）直接展示，不再随机
    void window.modernChat.mediaCoverSave(props.url, entry)
    cleanupVideo()
  } catch {
    // 跨域对象存储不允许 canvas 读取：直接以暂停的 video 元素显示该帧
    mode.value = 'native'
  }
}

/** 无视频轨的 MP4/WebM 直接按音频处理（避免音频文件卡在「生成封面…」）。 */
function hasNoVideoFrame(v: HTMLVideoElement): boolean {
  return v.videoWidth === 0 && v.videoHeight === 0
}

function onLoadedMetadata(): void {
  const v = videoRef.value
  if (!v || disposed) return
  if (hasNoVideoFrame(v)) {
    noVideoFrame.value = true
    cleanupVideo()
    return
  }
  const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0
  if (chosenTime === null) {
    if (d > 0) {
      const ratio = 0.1 + Math.random() * 0.55
      chosenTime = Math.min(d * 0.8, Math.max(0.1, d * ratio))
    } else {
      chosenTime = 0.1
    }
    // 首次随机后立即记录选帧时间，即使本次画布读取失败，下次也复用同一帧
    void window.modernChat.mediaCoverSave(props.url, { time: chosenTime })
  }
  v.currentTime = Math.min(d > 0 ? d * 0.9 : Math.max(0.1, chosenTime), chosenTime)
}

function onSeeked(): void {
  window.clearTimeout(timer)
  const v = videoRef.value
  if (!v || disposed) return
  v.pause()
  if (hasNoVideoFrame(v)) {
    noVideoFrame.value = true
    cleanupVideo()
    return
  }
  captureFrame()
}

function onError(): void {
  const v = videoRef.value
  if (!v || disposed) return
  if (v.crossOrigin) {
    v.crossOrigin = ''
    v.removeAttribute('crossorigin')
    v.load()
  } else {
    fail()
  }
}

onMounted(async () => {
  const cached = coverCache.get(props.url)
  if (cached?.dataUrl) {
    coverUrl.value = cached.dataUrl
    chosenTime = cached.time
    mode.value = 'canvas'
    return
  }
  // 优先使用已持久化的封面：直接展示记录的图片，完全不再加载视频或重新随机
  try {
    const record = await window.modernChat.mediaCoverGet(props.url)
    if (disposed) return
    if (record.dataUrl) {
      coverCache.set(props.url, record)
      coverUrl.value = record.dataUrl
      chosenTime = record.time
      mode.value = 'canvas'
      return
    }
    if (typeof record.time === 'number' && Number.isFinite(record.time) && record.time >= 0) {
      chosenTime = record.time
    }
  } catch {
    // 忽略读取失败，回退到生成流程
  }
  const v = videoRef.value
  if (!v) { fail(); return }
  v.crossOrigin = 'anonymous'
  v.addEventListener('loadedmetadata', onLoadedMetadata)
  v.addEventListener('seeked', onSeeked)
  v.addEventListener('error', onError)
  timer = window.setTimeout(fail, 5000)

  const resolved = await window.modernChat.mediaResolve(props.url)
  if (disposed) return
  src.value = resolved.localUrl || props.url
  if (!resolved.localUrl) void window.modernChat.mediaCache(props.url)

  unsubscribe = window.modernChat.onMediaCached(({ url, localUrl }) => {
    if (url === props.url && localUrl && src.value !== localUrl) src.value = localUrl
  })
})

onUnmounted(() => {
  disposed = true
  window.clearTimeout(timer)
  unsubscribe?.()
  const v = videoRef.value
  if (v) {
    v.removeEventListener('loadedmetadata', onLoadedMetadata)
    v.removeEventListener('seeked', onSeeked)
    v.removeEventListener('error', onError)
  }
  cleanupVideo()
})
</script>

<template>
  <AudioBubble v-if="noVideoFrame" :url="url" :name="name" />
  <div v-else class="vcover" :title="name" @click="emit('open')">
    <img v-if="mode === 'canvas'" class="vcover__img" :src="coverUrl" :alt="name" referrerpolicy="no-referrer" />
    <video
      v-show="mode === 'loading' || mode === 'native'"
      ref="videoRef"
      class="vcover__video"
      :src="src"
      muted
      playsinline
      preload="metadata"
      referrerpolicy="no-referrer"
    />
    <div v-if="mode === 'loading'" class="vcover__loading">{{ t('desktop.generatingCover') }}</div>
    <div v-else-if="mode === 'failed'" class="vcover__failed">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 10 6-10 6V6Z" fill="currentColor" /></svg>
      <span>{{ name }}</span>
    </div>
    <span v-if="mode === 'canvas' || mode === 'native'" class="vcover__hint">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 10 6-10 6V6Z" fill="currentColor" /></svg>
    </span>
    <MediaDownloadButton :url="url" :name="name" />
  </div>
</template>

<style scoped>
.vcover {
  position: relative;
  display: block;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: #1b1e24;
  overflow: hidden;
  cursor: pointer;
  line-height: 0;
}
.vcover__img,
.vcover__video {
  display: block;
  max-width: 320px;
  max-height: 220px;
  width: auto;
  height: auto;
  object-fit: cover;
}
.vcover__loading,
.vcover__failed {
  width: 220px;
  height: 130px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: #9aa0a6;
  font-size: 12px;
  line-height: 1.3;
  padding: 12px;
}
.vcover__failed span {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.vcover__failed svg { width: 26px; height: 26px; color: #6aa4ff; }
.vcover__hint {
  position: absolute;
  left: 8px;
  bottom: 8px;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: #000000a8;
  color: #fff;
  opacity: 0;
  transition: opacity 0.15s;
  line-height: 1;
}
.vcover:hover .vcover__hint { opacity: 1; }
.vcover__hint svg { width: 14px; height: 14px; margin-left: 2px; }
</style>
