<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { hasT, t } from '../i18n'
import { GroupCallEngine, type GroupCallInfo } from '../api/groupCall'
import { parseFrame } from '../api/ws'

const info = ref<GroupCallInfo>({
  state: 'idle',
  callId: '',
  convId: 0,
  convName: '',
  inviterName: '',
  members: [],
  micOn: true,
  relayOnly: false,
  elapsed: 0,
  error: ''
})
const pinned = ref(false)
const errorText = ref('')
let errorTimer: number | undefined
let selfId = 0

function showError(key: string): void {
  if (errorTimer) window.clearTimeout(errorTimer)
  errorText.value = key
  errorTimer = window.setTimeout(() => { errorText.value = '' }, 15_000)
}

const engine = new GroupCallEngine({
  sendFrame: (frame) => {
    void window.modernChat.wsSend(JSON.stringify(frame))
    return true
  },
  selfId: () => selfId,
  onChange: (next) => {
    info.value = next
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
  if (info.value.state === 'incoming') return t('desktop.groupCallInvite')
  return t('desktop.groupCallTitle')
})
const elapsedText = computed(() => {
  const s = Math.max(0, info.value.elapsed)
  const m = Math.floor(s / 60)
  const sec = s % 60
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
})
const memberCount = computed(() => Math.max(info.value.members.length, info.value.state === 'active' ? 1 : 0))
const subtitle = computed(() =>
  info.value.state === 'incoming'
    ? `${t('desktop.groupCallFrom', { name: info.value.inviterName || t('desktop.callUnknownPeer') })} · ${info.value.convName}`
    : `${t('desktop.groupCallMembers', { n: memberCount.value })}${info.value.state === 'active' ? ` · ${elapsedText.value}` : ''}`
)
const resolvedError = computed(() => {
  const key = errorText.value
  if (!key) return ''
  const full = `desktop.callErr_${key}`
  return hasT(full) ? t(full) : t('desktop.callErr_unknown')
})

let entered = false
watch(
  () => info.value.state,
  (state) => {
    if (state === 'active' || state === 'incoming') entered = true
    if (state === 'idle' && entered) void window.modernChat.callClose()
  }
)

onMounted(async () => {
  try {
    const session = await window.modernChat.getSession()
    selfId = Number(session?.user?.id ?? 0)
  } catch { /* 默认 0 */ }
  unsubFrame = window.modernChat.onCallFrame((raw) => {
    const frame = parseFrame(raw)
    if (frame && frame.type.startsWith('call.group.')) engine.handleFrame(frame)
  })
  unsubIntent = window.modernChat.onCallIntent((intent) => {
    if (intent.type === 'group-start' || intent.type === 'group-incoming') {
      void engine.startGroupCall(intent.convId ?? 0, intent.peerName || t('groupChat'), '')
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

function onBeforeUnload(): void {
  if (info.value.state === 'active') engine.leave()
}
function onPin(): void { void window.modernChat.callPin() }
function onMinimize(): void { void window.modernChat.callMinimize() }
function onLeave(): void {
  engine.leave()
  void window.modernChat.callClose()
}
function onClose(): void {
  if (info.value.state === 'active') engine.leave()
  void window.modernChat.callClose()
}

let unsubFrame: (() => void) | null = null
let unsubIntent: (() => void) | null = null
let unsubPinned: (() => void) | null = null
let unsubStatus: (() => void) | null = null
</script>

<template>
  <div class="gcall">
    <div class="gcall__bg" aria-hidden="true" />
    <div class="gcall__veil" aria-hidden="true" />

    <header class="gcall__top">
      <span class="gcall__brand">{{ t('desktop.groupCallTitle') }}</span>
      <div class="gcall__ctrls">
        <button
          type="button"
          class="gcall__ctrl"
          :class="{ 'is-active': pinned }"
          :title="pinned ? t('desktop.callUnpin') : t('desktop.callPin')"
          @click="onPin"
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M9 4h6M10 4v6l-2 3h8l-2-3V4M12 13v7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
        <button type="button" class="gcall__ctrl" :title="t('desktop.callMinimize')" @click="onMinimize">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
        </button>
        <button type="button" class="gcall__ctrl is-close" :title="t('desktop.callCloseWindow')" @click="onClose">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
        </button>
      </div>
    </header>

    <div v-if="visible" class="gcall__center">
      <div class="gcall__avatar">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="9" cy="8.5" r="3.2" stroke="currentColor" stroke-width="1.7" />
          <path d="M3.5 19a5.5 5.5 0 0 1 11 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
          <circle cx="17" cy="9.5" r="2.5" stroke="currentColor" stroke-width="1.6" />
          <path d="M15 14.2a4.2 4.2 0 0 1 5.5 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        </svg>
      </div>
      <div class="gcall__name">{{ info.convName || t('groupChat') }}</div>
      <div class="gcall__status">{{ title }}</div>
      <div class="gcall__meta">{{ subtitle }}</div>
      <span v-if="info.state === 'active' && info.relayOnly" class="gcall__route">{{ t('desktop.callRouteRelay') }}</span>
    </div>

    <div v-if="resolvedError" class="gcall__error">{{ resolvedError }}</div>

    <footer class="gcall__footer">
      <template v-if="info.state === 'incoming'">
        <button type="button" class="gcall__round is-danger" :title="t('desktop.callReject')" @click="onClose">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 5 19 19M5 15.5c4.5-3.5 9.5-3.5 14 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
        </button>
        <button
          type="button"
          class="gcall__round is-accept"
          :title="t('desktop.callAccept')"
          @click="engine.startGroupCall(info.convId, info.convName, info.callId)"
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6.5 4.5 9 7l-1.5 2a11 11 0 0 0 7.5 7.5L17 15l2.5 2.5-2 2.5c-6.5-.5-12-6-12.5-12.5l2.5-3Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" /></svg>
        </button>
      </template>
      <template v-else-if="info.state === 'active'">
        <button
          type="button"
          class="gcall__action"
          :class="info.micOn ? 'is-light' : 'is-dim'"
          :title="info.micOn ? t('desktop.callMicOff') : t('desktop.callMicOn')"
          @click="engine.toggleMic()"
        >
          <span class="gcall__icon">
            <svg v-if="info.micOn" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" stroke-width="1.8" />
              <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" stroke-width="1.8" />
              <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M4 4l16 16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
          </span>
          <span class="gcall__label">{{ info.micOn ? t('desktop.callMicOff') : t('desktop.callMicOn') }}</span>
        </button>
        <button type="button" class="gcall__action is-danger" :title="t('desktop.callExit')" @click="onLeave">
          <span class="gcall__icon">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M3.5 13.2c4.8-3.4 12.2-3.4 17 0v3.1a1.5 1.5 0 0 1-1.9 1.4l-2.6-.8a1.5 1.5 0 0 1-1.1-1.4v-1.3c-1.9-.6-4.6-.6-6.5 0v1.3a1.5 1.5 0 0 1-1.1 1.4l-2.6.8a1.5 1.5 0 0 1-1.9-1.4v-3.1Z" fill="currentColor" />
            </svg>
          </span>
          <span class="gcall__label">{{ t('desktop.callExit') }}</span>
        </button>
      </template>
    </footer>
  </div>
</template>

<style scoped>
.gcall { position: relative; width: 100vw; height: 100vh; overflow: hidden; color: #f5f6f8; background: #141216; user-select: none; }
.gcall__bg {
  position: absolute; inset: -60px;
  background: radial-gradient(circle at 30% 30%, #3b3252 0%, #1b2233 45%, #101116 100%);
  filter: blur(46px); transform: scale(1.15);
}
.gcall__veil { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(12,11,15,.62), rgba(12,11,15,.42) 45%, rgba(10,9,13,.88)); }
.gcall__top { position: absolute; top: 0; left: 0; right: 0; z-index: 10; height: 44px; display: flex; align-items: center; justify-content: space-between; padding: 0 8px 0 14px; -webkit-app-region: drag; }
.gcall__brand { font-size: 12px; color: rgba(255,255,255,.55); }
.gcall__ctrls { display: flex; gap: 2px; -webkit-app-region: no-drag; }
.gcall__ctrl { width: 32px; height: 32px; display: grid; place-items: center; border: 0; border-radius: 8px; background: transparent; color: rgba(255,255,255,.7); cursor: pointer; }
.gcall__ctrl:hover { background: rgba(255,255,255,.12); color: #fff; }
.gcall__ctrl.is-active { color: #60a5fa; }
.gcall__ctrl.is-close:hover { background: #e11d48; color: #fff; }
.gcall__ctrl svg { width: 16px; height: 16px; }
.gcall__center { position: absolute; inset: 44px 0 170px; z-index: 4; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; text-align: center; }
.gcall__avatar { width: 112px; height: 112px; border-radius: 50%; display: grid; place-items: center; background: linear-gradient(145deg, #3b3a48, #24232c); border: 2px solid rgba(255,255,255,.26); box-shadow: 0 18px 56px rgba(0,0,0,.45); color: #fff; }
.gcall__avatar svg { width: 52px; height: 52px; }
.gcall__name { font-size: 20px; font-weight: 600; max-width: 90%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gcall__status { font-size: 13px; color: rgba(255,255,255,.72); }
.gcall__meta { font-size: 13px; color: rgba(255,255,255,.72); font-variant-numeric: tabular-nums; }
.gcall__route { padding: 4px 11px; border-radius: 999px; background: rgba(59,130,246,.18); color: #93c5fd; border: 1px solid rgba(96,165,250,.28); font-size: 12px; }
.gcall__error { position: absolute; left: 18px; right: 18px; bottom: 168px; z-index: 6; padding: 9px 12px; border-radius: 10px; font-size: 12px; background: rgba(225,29,72,.2); border: 1px solid rgba(248,113,113,.4); color: #fecaca; }
.gcall__footer { position: absolute; left: 0; right: 0; bottom: 0; z-index: 8; padding: 0 18px 38px; display: flex; align-items: flex-start; justify-content: center; gap: 18px; }
.gcall__round { width: 62px; height: 62px; border-radius: 50%; border: 0; display: grid; place-items: center; cursor: pointer; color: #fff; box-shadow: 0 10px 28px rgba(0,0,0,.35); transition: transform 0.08s; }
.gcall__round:active { transform: scale(0.92); }
.gcall__round svg { width: 26px; height: 26px; }
.gcall__round.is-danger { background: #e11d48; }
.gcall__round.is-accept { background: #16a34a; }
.gcall__action { width: 66px; display: flex; flex-direction: column; align-items: center; gap: 7px; border: 0; background: transparent; color: rgba(255,255,255,.86); cursor: pointer; }
.gcall__icon { width: 58px; height: 58px; border-radius: 17px; display: grid; place-items: center; box-shadow: 0 8px 22px rgba(0,0,0,.28); transition: transform 0.08s; }
.gcall__action:active .gcall__icon { transform: scale(0.92); }
.gcall__icon svg { width: 23px; height: 23px; }
.gcall__action.is-light .gcall__icon { background: #fff; color: #17171b; }
.gcall__action.is-dim .gcall__icon { background: rgba(255,255,255,.18); color: #fff; }
.gcall__action.is-danger .gcall__icon { background: #e11d48; color: #fff; }
.gcall__label { font-size: 11px; white-space: nowrap; color: rgba(255,255,255,.82); }
</style>
