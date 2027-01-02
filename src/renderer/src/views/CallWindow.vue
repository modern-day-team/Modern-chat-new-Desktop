<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { hasT, t } from '../i18n'
import { AudioCallEngine, type CallInfo, type CallRoute } from '../api/call'
import { parseFrame } from '../api/ws'

const ROUTE_KEY: Record<CallRoute, string> = {
  lan: 'desktop.callRouteLan',
  p2p: 'desktop.callRouteP2p',
  relay: 'desktop.callRouteRelay',
  sfu: 'desktop.callRouteSfu'
}

const initial: CallInfo = {
  state: 'idle',
  callId: '',
  peerId: 0,
  peerName: '',
  peerAvatar: '',
  isCaller: false,
  micOn: true,
  mediaType: 'audio',
  camOn: false,
  screenSharing: false,
  route: null,
  elapsed: 0,
  error: '',
  sfuRetrying: false,
  mediaPending: false
}

const info = ref<CallInfo>({ ...initial })
const localStream = shallowRef<MediaStream | null>(null)
const remoteStream = shallowRef<MediaStream | null>(null)
const localVideoEl = ref<HTMLVideoElement | null>(null)
const remoteVideoEl = ref<HTMLVideoElement | null>(null)
const pinned = ref(false)
const started = ref(false)
const errorText = ref('')
const fallbackAvatar = ref('')
let errorTimer: number | undefined
let selfId = 0

function showError(key: string): void {
  if (errorTimer) window.clearTimeout(errorTimer)
  errorText.value = key
  errorTimer = window.setTimeout(() => { errorText.value = '' }, 15_000)
}

const engine = new AudioCallEngine({
  sendFrame: (frame) => {
    void window.modernChat.wsSend(JSON.stringify(frame))
    return true
  },
  selfId: () => selfId,
  onChange: (next) => {
    info.value = next
    if (localStream.value !== engine.localMedia) localStream.value = engine.localMedia
    if (remoteStream.value !== engine.remoteMedia) remoteStream.value = engine.remoteMedia
    if (next.error) showError(next.error)
    else if (errorTimer) {
      window.clearTimeout(errorTimer)
      errorTimer = undefined
      errorText.value = ''
    }
  }
})

const visible = computed(() => info.value.state !== 'idle' && info.value.state !== 'ended')
const title = computed(() => {
  if (info.value.state === 'incoming') return t('desktop.callIncoming')
  if (info.value.mediaType === 'video') return t('desktop.callVideoInProgress')
  if (info.value.state === 'connecting') return t('desktop.callConnecting')
  return t('desktop.callInProgress')
})
const statusText = computed(() => {
  if (info.value.route) return t(ROUTE_KEY[info.value.route])
  if (info.value.sfuRetrying) return t('desktop.callRouteTryingRelay')
  return t('desktop.callRouteTrying')
})
const elapsedText = computed(() => {
  const s = Math.max(0, info.value.elapsed)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`
})
const peerLabel = computed(() => info.value.peerName || t('desktop.callUnknownPeer'))
const avatarSrc = computed(() => info.value.peerAvatar || fallbackAvatar.value)
const bgStyle = computed(() =>
  avatarSrc.value ? { backgroundImage: `url("${avatarSrc.value.replace(/"/g, '')}")` } : {}
)
const resolvedError = computed(() => {
  const key = errorText.value
  if (!key) return ''
  const full = `desktop.callErr_${key}`
  return hasT(full) ? t(full) : t('desktop.callErr_unknown')
})

watch(
  () => [info.value.state, info.value.mediaType, localStream.value, remoteStream.value],
  async () => {
    await nextTick()
    const rv = remoteVideoEl.value
    if (rv && remoteStream.value && rv.srcObject !== remoteStream.value) {
      rv.srcObject = remoteStream.value
      void rv.play().catch(() => {})
    }
    const lv = localVideoEl.value
    if (lv && localStream.value && lv.srcObject !== localStream.value) {
      lv.srcObject = localStream.value
      void lv.play().catch(() => {})
    }
  },
  { flush: 'post' }
)

watch(
  () => info.value.state,
  (state) => {
    if (state === 'connecting' || state === 'active' || state === 'incoming') started.value = true
    if (state === 'idle' && started.value) {
      void window.modernChat.callClose()
    }
  }
)

function onBeforeUnload(): void {
  if (['incoming', 'connecting', 'active'].includes(info.value.state)) engine.hangup()
}

let unsubFrame: (() => void) | null = null
let unsubIntent: (() => void) | null = null
let unsubPinned: (() => void) | null = null
let unsubStatus: (() => void) | null = null

onMounted(async () => {
  try {
    const session = await window.modernChat.getSession()
    selfId = Number(session?.user?.id ?? 0)
  } catch { /* 默认 0 */ }
  unsubFrame = window.modernChat.onCallFrame((raw) => {
    const frame = parseFrame(raw)
    if (frame) engine.handleFrame(frame)
  })
  unsubIntent = window.modernChat.onCallIntent((intent) => {
    if (intent.type === 'start') {
      fallbackAvatar.value = intent.peerAvatar || ''
      void engine.startCall(intent.peerId ?? 0, intent.convId ?? 0, intent.peerName || '')
    }
  })
  unsubPinned = window.modernChat.onCallPinned((v) => { pinned.value = v })
  unsubStatus = window.modernChat.onWsStatus((status) => {
    if (!status.connected && engine.state.state !== 'idle') engine.onWsDisconnect()
  })
  window.addEventListener('beforeunload', onBeforeUnload)
})

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  if (errorTimer) window.clearTimeout(errorTimer)
  unsubFrame?.()
  unsubIntent?.()
  unsubPinned?.()
  unsubStatus?.()
  engine.destroy()
})

function onPin(): void { void window.modernChat.callPin() }
function onMinimize(): void { void window.modernChat.callMinimize() }
function onHangup(): void {
  engine.hangup()
  void window.modernChat.callClose()
}
function onClose(): void {
  if (['incoming', 'connecting', 'active'].includes(info.value.state)) engine.hangup()
  void window.modernChat.callClose()
}
</script>

<template>
  <div class="callwin">
    <div class="callwin__bg" :style="bgStyle" aria-hidden="true" />
    <div class="callwin__veil" aria-hidden="true" />

    <!-- 视频通话：远端画面铺满，本地预览小窗 -->
    <video
      v-if="info.mediaType === 'video'"
      id="mc-voice-call-video"
      ref="remoteVideoEl"
      class="callwin__remote"
      autoplay
      playsinline
    />
    <audio id="mc-voice-call-audio" autoplay playsinline style="display: none" />
    <video
      v-if="info.mediaType === 'video' && localStream"
      ref="localVideoEl"
      class="callwin__local"
      autoplay
      playsinline
      muted
    />

    <!-- 自定义窗口控制条（无原生标题栏） -->
    <header class="callwin__top">
      <span class="callwin__brand">{{ t('desktop.callInProgress') }}</span>
      <div class="callwin__ctrls">
        <button
          type="button"
          class="callwin__ctrl"
          :class="{ 'is-active': pinned }"
          :title="pinned ? t('desktop.callUnpin') : t('desktop.callPin')"
          @click="onPin"
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M9 4h6M10 4v6l-2 3h8l-2-3V4M12 13v7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
        <button type="button" class="callwin__ctrl" :title="t('desktop.callMinimize')" @click="onMinimize">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5 12h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        </button>
        <button type="button" class="callwin__ctrl is-close" :title="t('desktop.callCloseWindow')" @click="onClose">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </header>

    <div v-if="visible" class="callwin__center">
      <div v-if="info.mediaType === 'audio'" class="callwin__avatar" :class="{ 'is-ringing': info.state === 'incoming' }">
        <img v-if="avatarSrc" :src="avatarSrc" :alt="peerLabel" />
        <span v-else>{{ peerLabel.slice(0, 1) || 'M' }}</span>
      </div>
      <div class="callwin__name">{{ peerLabel }}</div>
      <div class="callwin__status">{{ title }}<template v-if="info.state === 'active'"> · {{ elapsedText }}</template></div>
      <div v-if="info.state === 'connecting' || info.state === 'active'" class="callwin__meta">
        <span class="callwin__route">{{ statusText }}</span>
      </div>
    </div>

    <div v-if="resolvedError" class="callwin__error">{{ resolvedError }}</div>

    <footer class="callwin__footer">
      <template v-if="info.state === 'incoming'">
        <button type="button" class="callwin__round is-danger" :title="t('desktop.callReject')" @click="engine.reject()">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5 5 19 19M5 15.5c4.5-3.5 9.5-3.5 14 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
        </button>
        <button type="button" class="callwin__round is-accept" :title="t('desktop.callAccept')" @click="engine.accept()">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6.5 4.5 9 7l-1.5 2a11 11 0 0 0 7.5 7.5L17 15l2.5 2.5-2 2.5c-6.5-.5-12-6-12.5-12.5l2.5-3Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" />
          </svg>
        </button>
      </template>
      <template v-else-if="info.state === 'connecting' || info.state === 'active'">
        <button
          type="button"
          class="callwin__action"
          :class="info.micOn ? 'is-light' : 'is-dim'"
          :title="info.micOn ? t('desktop.callMicOff') : t('desktop.callMicOn')"
          @click="engine.toggleMic()"
        >
          <span class="callwin__icon">
            <svg v-if="info.micOn" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" stroke-width="1.8" />
              <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" stroke-width="1.8" />
              <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M4 4l16 16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
          </span>
          <span class="callwin__label">{{ info.micOn ? t('desktop.callMicOff') : t('desktop.callMicOn') }}</span>
        </button>

        <button
          type="button"
          class="callwin__action"
          :class="[info.mediaType === 'video' ? 'is-blue' : 'is-dim', { 'is-pending': info.mediaPending }]"
          :disabled="info.state !== 'active' || info.mediaPending"
          :title="info.mediaType === 'video' ? t('desktop.callVideoOff') : t('desktop.callVideoOn')"
          @click="engine.toggleCamera()"
        >
          <span class="callwin__icon">
            <svg v-if="info.mediaType === 'video'" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="3" y="6" width="13" height="12" rx="2.5" stroke="currentColor" stroke-width="1.8" />
              <path d="m16 10 5-3v10l-5-3" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="3" y="6" width="13" height="12" rx="2.5" stroke="currentColor" stroke-width="1.8" />
              <path d="m16 10 5-3v10l-5-3M3 3l18 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
          <span class="callwin__label">{{ info.mediaType === 'video' ? t('desktop.callVideoOff') : t('desktop.callVideoOn') }}</span>
        </button>

        <button
          type="button"
          class="callwin__action"
          :class="[info.screenSharing ? 'is-blue' : 'is-dim', { 'is-pending': info.mediaPending }]"
          :disabled="info.state !== 'active' || info.mediaPending"
          :title="info.screenSharing ? t('desktop.callScreenShareStop') : t('desktop.callScreenShare')"
          @click="engine.toggleScreenShare()"
        >
          <span class="callwin__icon">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="3" y="4" width="18" height="13" rx="2" stroke="currentColor" stroke-width="1.8" />
              <path d="M8 20h8M12 17v3M12 8v5m0 0-2-2m2 2 2-2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
          <span class="callwin__label">{{ info.screenSharing ? t('desktop.callScreenShareStop') : t('desktop.callScreenShare') }}</span>
        </button>

        <button
          type="button"
          class="callwin__action is-danger"
          :title="t('desktop.callExit')"
          @click="onHangup"
        >
          <span class="callwin__icon">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M3.5 13.2c4.8-3.4 12.2-3.4 17 0v3.1a1.5 1.5 0 0 1-1.9 1.4l-2.6-.8a1.5 1.5 0 0 1-1.1-1.4v-1.3c-1.9-.6-4.6-.6-6.5 0v1.3a1.5 1.5 0 0 1-1.1 1.4l-2.6.8a1.5 1.5 0 0 1-1.9-1.4v-3.1Z" fill="currentColor" />
            </svg>
          </span>
          <span class="callwin__label">{{ t('desktop.callExit') }}</span>
        </button>
      </template>
    </footer>
  </div>
</template>

<style scoped>
.callwin {
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  color: #f5f6f8;
  background: #141216;
  user-select: none;
}
.callwin__bg {
  position: absolute;
  inset: -60px;
  background-size: cover;
  background-position: center;
  filter: blur(56px) saturate(1.15) brightness(0.62);
  transform: scale(1.15);
}
.callwin__veil {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(12, 11, 15, 0.62) 0%, rgba(12, 11, 15, 0.42) 45%, rgba(10, 9, 13, 0.86) 100%);
}
.callwin__remote {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: #0e0e12;
}
.callwin__local {
  position: absolute;
  top: 54px;
  right: 16px;
  z-index: 3;
  width: 112px;
  height: 148px;
  object-fit: cover;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.4);
}
.callwin__top {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 10;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px 0 14px;
  -webkit-app-region: drag;
}
.callwin__brand { font-size: 12px; color: rgba(255, 255, 255, 0.55); letter-spacing: 0.02em; }
.callwin__ctrls { display: flex; gap: 2px; -webkit-app-region: no-drag; }
.callwin__ctrl {
  width: 32px; height: 32px; display: grid; place-items: center;
  border: 0; border-radius: 8px; background: transparent; color: rgba(255, 255, 255, 0.7);
  cursor: pointer; transition: background 0.15s, color 0.15s;
}
.callwin__ctrl:hover { background: rgba(255, 255, 255, 0.12); color: #fff; }
.callwin__ctrl.is-active { color: #60a5fa; }
.callwin__ctrl.is-close:hover { background: #e11d48; color: #fff; }
.callwin__ctrl svg { width: 16px; height: 16px; }

.callwin__center {
  position: absolute;
  inset: 44px 0 170px;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  text-align: center;
}
.callwin__avatar {
  width: 118px; height: 118px; border-radius: 50%;
  display: grid; place-items: center; overflow: hidden;
  background: linear-gradient(145deg, #3b3a48, #24232c);
  border: 2px solid rgba(255, 255, 255, 0.26);
  box-shadow: 0 18px 56px rgba(0, 0, 0, 0.45);
  font-size: 42px; font-weight: 600; color: #fff;
}
.callwin__avatar.is-ringing { animation: callwin-pulse 1.8s ease-in-out infinite; }
@keyframes callwin-pulse {
  0%, 100% { box-shadow: 0 18px 56px rgba(0, 0, 0, 0.45), 0 0 0 0 rgba(96, 165, 250, 0.42); }
  50% { box-shadow: 0 18px 56px rgba(0, 0, 0, 0.45), 0 0 0 16px rgba(96, 165, 250, 0); }
}
.callwin__avatar img { width: 100%; height: 100%; object-fit: cover; }
.callwin__name {
  font-size: 20px; font-weight: 600; letter-spacing: 0.01em;
  text-shadow: 0 2px 12px rgba(0, 0, 0, 0.45);
  max-width: 90%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.callwin__status { font-size: 13px; color: rgba(255, 255, 255, 0.72); font-variant-numeric: tabular-nums; }
.callwin__meta { display: flex; align-items: center; gap: 8px; }
.callwin__route {
  padding: 4px 11px; border-radius: 999px;
  background: rgba(59, 130, 246, 0.18); color: #93c5fd;
  border: 1px solid rgba(96, 165, 250, 0.28); font-size: 12px;
}
.callwin__error {
  position: absolute; left: 18px; right: 18px; bottom: 168px; z-index: 6;
  padding: 9px 12px; border-radius: 10px; font-size: 12px;
  background: rgba(225, 29, 72, 0.2); border: 1px solid rgba(248, 113, 113, 0.4); color: #fecaca;
}

.callwin__footer {
  position: absolute; left: 0; right: 0; bottom: 0; z-index: 8;
  padding: 0 18px 38px;
  display: flex; align-items: flex-start; justify-content: center; gap: 18px;
}
.callwin__round {
  width: 62px; height: 62px; border-radius: 50%; border: 0;
  display: grid; place-items: center; cursor: pointer; color: #fff;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
  transition: transform 0.12s, filter 0.15s;
}
.callwin__round:hover { filter: brightness(1.12); transform: translateY(-1px); }
.callwin__round:active { transform: scale(0.92); }
.callwin__round svg { width: 26px; height: 26px; }
.callwin__round.is-danger { background: #e11d48; }
.callwin__round.is-accept { background: #16a34a; }

.callwin__action {
  width: 66px; display: flex; flex-direction: column; align-items: center; gap: 7px;
  border: 0; background: transparent; color: rgba(255, 255, 255, 0.86); cursor: pointer;
}
.callwin__action:disabled { opacity: 0.45; cursor: not-allowed; }
.callwin__icon {
  position: relative;
  width: 58px; height: 58px; border-radius: 17px;
  display: grid; place-items: center;
  transition: transform 0.08s, filter 0.1s, background-color 0.1s;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.28);
}
.callwin__action:not(:disabled):hover .callwin__icon { filter: brightness(1.12); transform: translateY(-2px); }
.callwin__action:not(:disabled):active .callwin__icon { transform: scale(0.92); }
.callwin__action.is-pending .callwin__icon svg { opacity: 0.35; }
.callwin__action.is-pending .callwin__icon::after {
  content: '';
  position: absolute;
  width: 24px; height: 24px;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-top-color: #fff;
  border-radius: 50%;
  animation: callwin-spin 0.7s linear infinite;
}
@keyframes callwin-spin { to { transform: rotate(360deg); } }
.callwin__icon svg { width: 23px; height: 23px; }
.callwin__action.is-light .callwin__icon { background: #fff; color: #17171b; }
.callwin__action.is-dim .callwin__icon { background: rgba(255, 255, 255, 0.18); color: #fff; backdrop-filter: blur(8px); }
.callwin__action.is-blue .callwin__icon { background: #2563eb; color: #fff; }
.callwin__action.is-danger .callwin__icon { background: #e11d48; color: #fff; }
.callwin__label { font-size: 11px; white-space: nowrap; color: rgba(255, 255, 255, 0.82); }
</style>
