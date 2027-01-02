<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import PluginHost from '../components/PluginHost.vue'
import { api, isAuthFailure, type SiteConfig, type TwofaStatus, type User, type UserSession } from '../api'
import {
  applyTheme,
  getAppPrefs,
  getVideoAutoLoad,
  normalizeVideoAutoLoad,
  saveAppPrefs,
  setVideoAutoLoad,
  type AppBgPattern,
  type ConvDrawerMode,
  type Lang,
  type ThemeMode
} from '../api/preferences'
import { lang, setLang, t } from '../i18n'
import type { PluginManifest } from '../env.d'

const emit = defineEmits<{
  back: []
  logout: []
  'prefs-changed': [patch: { language?: Lang; theme?: ThemeMode; appBgPattern?: AppBgPattern }]
  'profile-updated': [user: User]
}>()

interface NavGroup {
  title: string
  items: Array<{ id: string; label: string }>
}

const navGroups = computed<NavGroup[]>(() => [
  {
    title: t('desktop.navPersonalization'),
    items: [
      { id: 'appearance', label: t('desktop.navAppearance') },
      { id: 'video-loading', label: t('desktop.navVideoLoading') },
      { id: 'notifications', label: t('desktop.navNotifications') },
      { id: 'layout', label: t('desktop.navLayout') }
    ]
  },
  {
    title: t('desktop.navAccountSecurity'),
    items: [
      { id: 'account-profile', label: t('desktop.navProfile') },
      { id: 'sessions', label: t('desktop.navSessions') },
      { id: 'twofa', label: t('desktop.navTwofa') }
    ]
  },
  {
    title: t('desktop.navExtensions'),
    items: [{ id: 'plugins', label: t('desktop.navPlugins') }]
  },
  {
    title: t('desktop.navAbout'),
    items: [{ id: 'about', label: t('desktop.navAbout') }]
  }
])

const activeSection = ref('appearance')
const bodyRef = ref<HTMLElement | null>(null)
const loading = ref(true)
const loadError = ref('')

function goToSection(id: string) {
  activeSection.value = id
  document.getElementById(`section-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// ===== 外观偏好 =====
const language = ref<Lang>('zh-CN')
const theme = ref<ThemeMode>('dark')
const appBgPattern = ref<AppBgPattern>('none')
const notifyOn = ref(false)
const pushOn = ref(false)
const downloadDir = ref('')
const videoAutoLoad = ref(false)
const videoSize = ref(50)

// ===== 布局 =====
const convWidth = ref(300)
const convDrawer = ref<ConvDrawerMode>('docked')
const sliderPercent = computed(() => `${((convWidth.value - 220) / (460 - 220)) * 100}%`)

// ===== 账号资料 =====
const nickname = ref('')
const savedNickname = ref('')
const email = ref('')
const savedEmail = ref('')
const emailCode = ref('')
const emailCodeCooldown = ref(0)
const profileSaving = ref(false)
const profileSaved = ref(false)
const profileError = ref('')

// ===== 两步验证 =====
const twofa = ref<TwofaStatus>({ enabled: false, method: '', email: false })
const twofaLoading = ref(false)
const twofaError = ref('')
const twofaPanel = ref<'none' | 'enable' | 'disable'>('none')
const twofaMethod = ref<'app' | 'email'>('app')
const twofaSetup = ref<{ secret: string; otpauthUrl: string } | null>(null)
const twofaCode = ref('')
const twofaPassword = ref('')
const twofaEmailCooldown = ref(0)
const recoveryCodes = ref<string[]>([])

// ===== 登录设备 =====
const sessions = ref<UserSession[]>([])
const sessionsLoading = ref(false)
const sessionsExpanded = ref(false)
const sessionsError = ref('')
const visibleSessions = computed(() =>
  sessionsExpanded.value ? sessions.value : sessions.value.slice(0, 3)
)

// ===== 插件 =====
const plugins = ref<PluginManifest[]>([])
const pluginMessage = ref('')
const pluginLoading = ref(false)
const installAction = ref<{ kind: 'reload' | 'restart'; name: string } | null>(null)

// ===== 关于 =====
const clientVersion = '0.2.0'
const serverVersion = ref('—')
const siteConfig = ref<SiteConfig | null>(null)
const copied = ref(false)

function sessionLabel(s: UserSession): string {
  return (
    {
      web: t('desktop.platformWeb'),
      desktop: t('desktop.platformDesktop'),
      mobile: t('desktop.platformMobile'),
      tablet: t('desktop.platformTablet'),
      other: t('desktop.platformOther')
    }[s.platform] || t('desktop.platformOther')
  )
}

function sessionTime(iso: string): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  const pad = (n: number) => String(n).padStart(2, '0')
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return `${t('desktop.today')} ${hm}`
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return `${t('desktop.yesterday')} ${hm}`
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`
}

async function handleApiError(err: unknown): Promise<void> {
  if (isAuthFailure(err)) {
    await window.modernChat.setSession(null)
    emit('logout')
  }
}

async function loadSessions(): Promise<void> {
  sessionsLoading.value = true
  sessionsError.value = ''
  try {
    const res = await api.sessions()
    sessions.value = res.sessions ?? []
  } catch (err) {
    await handleApiError(err)
    sessionsError.value = err instanceof Error ? err.message : t('desktop.loadFailed')
    sessions.value = []
  } finally {
    sessionsLoading.value = false
  }
}

async function revokeSession(id: number): Promise<void> {
  sessionsError.value = ''
  try {
    await api.revokeSession(id)
    await loadSessions()
  } catch (err) {
    await handleApiError(err)
    sessionsError.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  }
}

async function loadTwofa(): Promise<void> {
  twofaLoading.value = true
  twofaError.value = ''
  try {
    twofa.value = await api.twofaStatus()
  } catch (err) {
    await handleApiError(err)
    twofaError.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    twofaLoading.value = false
  }
}

async function loadProfile(): Promise<void> {
  try {
    const me = await api.me()
    nickname.value = me.nickname ?? ''
    savedNickname.value = nickname.value
    email.value = me.email ?? ''
    savedEmail.value = email.value
  } catch (err) {
    await handleApiError(err)
    profileError.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  }
}

async function loadAbout(): Promise<void> {
  try {
    const v = await api.getVersion()
    serverVersion.value = v.version || '—'
  } catch {
    serverVersion.value = '—'
  }
  try {
    siteConfig.value = await api.getSite()
  } catch {
    siteConfig.value = null
  }
}

function startCountdown(seconds: number, setter: (n: number) => void): void {
  let left = Math.max(0, Math.floor(seconds))
  setter(left)
  const timer = window.setInterval(() => {
    left -= 1
    setter(Math.max(0, left))
    if (left <= 0) window.clearInterval(timer)
  }, 1000)
}

async function sendProfileEmailCode(): Promise<void> {
  if (!email.value.trim()) return
  profileError.value = ''
  try {
    const res = await api.sendEmailChangeCode(email.value.trim())
    startCountdown(res.cooldownSeconds ?? 60, (n) => (emailCodeCooldown.value = n))
  } catch (err) {
    profileError.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  }
}

async function saveProfile(): Promise<void> {
  profileSaving.value = true
  profileSaved.value = false
  profileError.value = ''
  try {
    const body: { nickname?: string; email?: string; emailCode?: string } = {}
    if (nickname.value.trim() !== savedNickname.value) body.nickname = nickname.value.trim()
    if (email.value.trim() !== savedEmail.value) {
      body.email = email.value.trim()
      if (emailCode.value.trim()) body.emailCode = emailCode.value.trim()
    }
    if (!Object.keys(body).length) {
      profileSaved.value = true
      return
    }
    const me = await api.updateMe(body)
    nickname.value = me.nickname ?? nickname.value
    savedNickname.value = nickname.value
    email.value = me.email ?? ''
    savedEmail.value = email.value
    emailCode.value = ''
    profileSaved.value = true
    emit('profile-updated', me)
    window.setTimeout(() => (profileSaved.value = false), 2000)
  } catch (err) {
    await handleApiError(err)
    profileError.value = err instanceof Error ? err.message : t('settings.profileSaveFailed')
  } finally {
    profileSaving.value = false
  }
}

function toggleTwofaButton(): void {
  if (twofa.value.enabled) {
    twofaPanel.value = 'disable'
    twofaPassword.value = ''
    twofaError.value = ''
  } else {
    void openTwofaEnable()
  }
}

async function openTwofaEnable(): Promise<void> {
  twofaError.value = ''
  twofaSetup.value = null
  twofaCode.value = ''
  twofaPassword.value = ''
  recoveryCodes.value = []
  twofaPanel.value = 'enable'
  if (twofaMethod.value === 'app') await requestTotpSetup()
}

function switchTwofaMethod(method: 'app' | 'email'): void {
  twofaMethod.value = method
  void openTwofaEnable()
}

async function requestTotpSetup(): Promise<void> {
  twofaError.value = ''
  try {
    twofaSetup.value = await api.twofaTotpSetup()
  } catch (err) {
    twofaError.value = err instanceof Error ? err.message : t('desktop.twofaSetupFailed')
  }
}

async function sendTwofaEmailCode(): Promise<void> {
  twofaError.value = ''
  try {
    const res = await api.twofaEmailCode()
    startCountdown(res.cooldownSeconds ?? 60, (n) => (twofaEmailCooldown.value = n))
  } catch (err) {
    twofaError.value = err instanceof Error ? err.message : t('desktop.twofaSetupFailed')
  }
}

async function confirmEnableTwofa(): Promise<void> {
  twofaLoading.value = true
  twofaError.value = ''
  try {
    const res =
      twofaMethod.value === 'app'
        ? await api.twofaTotpEnable(twofaCode.value.trim(), twofaPassword.value)
        : await api.twofaEmailEnable(twofaCode.value.trim(), twofaPassword.value)
    recoveryCodes.value = res.recoveryCodes ?? []
    twofaPassword.value = ''
    twofaCode.value = ''
    await loadTwofa()
  } catch (err) {
    twofaError.value = err instanceof Error ? err.message : t('desktop.twofaSetupFailed')
  } finally {
    twofaLoading.value = false
  }
}

async function confirmDisableTwofa(): Promise<void> {
  twofaLoading.value = true
  twofaError.value = ''
  try {
    await api.twofaDisable(twofaPassword.value)
    twofaPassword.value = ''
    twofaPanel.value = 'none'
    await loadTwofa()
  } catch (err) {
    twofaError.value = err instanceof Error ? err.message : t('desktop.twofaDisableFailed')
  } finally {
    twofaLoading.value = false
  }
}

async function switchLanguage(next: Lang): Promise<void> {
  language.value = next
  setLang(next)
  const prefs = await saveAppPrefs({ language: next })
  emit('prefs-changed', { language: prefs.language ?? next, theme: prefs.theme, appBgPattern: prefs.appBgPattern })
}

async function switchTheme(next: ThemeMode): Promise<void> {
  theme.value = next
  applyTheme(next)
  const prefs = await saveAppPrefs({ theme: next })
  emit('prefs-changed', { theme: prefs.theme, appBgPattern: prefs.appBgPattern })
}

async function switchAppBg(next: AppBgPattern): Promise<void> {
  appBgPattern.value = next
  const prefs = await saveAppPrefs({ appBgPattern: next })
  emit('prefs-changed', { appBgPattern: prefs.appBgPattern })
}

async function chooseDownloadDir(): Promise<void> {
  const dir = await window.modernChat.downloadPickDefaultDir()
  if (!dir) return
  downloadDir.value = dir
  await saveAppPrefs({ downloadDir: dir })
}

async function clearDownloadDir(): Promise<void> {
  downloadDir.value = ''
  await saveAppPrefs({ downloadDir: '' })
}

async function toggleNotify(): Promise<void> {
  notifyOn.value = !notifyOn.value
  await saveAppPrefs({ notifyOn: notifyOn.value })
  if (notifyOn.value) {
    void window.modernChat.notifyShow({
      title: window.modernChat.appNameZh,
      body: t('desktop.newMessageNotifyDesc'),
      force: true
    })
  }
}

async function togglePush(): Promise<void> {
  pushOn.value = !pushOn.value
  await saveAppPrefs({ pushOn: pushOn.value })
}

async function toggleVideoAutoLoad(): Promise<void> {
  videoAutoLoad.value = !videoAutoLoad.value
  const next = await setVideoAutoLoad({ enabled: videoAutoLoad.value })
  videoAutoLoad.value = next.enabled
}

async function updateVideoSize(): Promise<void> {
  const raw = Number(videoSize.value)
  if (!Number.isFinite(raw) || raw < 1 || raw > 1024) {
    videoSize.value = (await getVideoAutoLoad()).maxMB
    return
  }
  videoSize.value = Math.round(raw * 10) / 10
  const next = await setVideoAutoLoad({ maxMB: videoSize.value })
  videoSize.value = next.maxMB
}

function normalizeSizeOnBlur(): void {
  videoSize.value = normalizeVideoAutoLoad({ enabled: videoAutoLoad.value, maxMB: videoSize.value }).maxMB
  void updateVideoSize()
}

async function setConvWidth(next: number): Promise<void> {
  convWidth.value = Math.min(460, Math.max(220, Math.round(next)))
  await saveAppPrefs({ convWidth: convWidth.value })
}

async function setConvDrawer(next: ConvDrawerMode): Promise<void> {
  convDrawer.value = next
  await saveAppPrefs({ convDrawer: next })
}

async function resetLayout(): Promise<void> {
  await saveAppPrefs({ convWidth: 300, convDrawer: 'docked' })
  convWidth.value = 300
  convDrawer.value = 'docked'
}

async function importPlugin() {
  pluginLoading.value = true
  pluginMessage.value = ''
  installAction.value = null
  try {
    const res = await window.modernChat.pluginImport()
    if (res.ok) {
      plugins.value = res.plugins ?? plugins.value
      const m = res.manifest
      const hasDll = Boolean(m?.entry?.native)
      pluginMessage.value = hasDll
        ? t('desktop.pluginRestartNotice', { name: m?.name ?? '' })
        : t('desktop.pluginReloadNotice', { name: m?.name ?? '' })
      installAction.value = { kind: hasDll ? 'restart' : 'reload', name: m?.name ?? '' }
    } else if (res.message) {
      pluginMessage.value = res.message
    }
  } catch (err) {
    pluginMessage.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    pluginLoading.value = false
  }
}

function reloadPage() {
  window.location.reload()
}

async function restartClient() {
  await window.modernChat.pluginRelaunch()
}

async function removePlugin(id: string) {
  const res = await window.modernChat.pluginRemove(id)
  plugins.value = res.plugins ?? []
  pluginMessage.value = t('desktop.pluginRemoveNotice')
  installAction.value = { kind: 'reload', name: '' }
}

async function loadNative(id: string) {
  pluginMessage.value = await window.modernChat.pluginNativeLoad(id)
}

async function logoutOthers(): Promise<void> {
  try {
    await api.logoutOthers()
    emit('logout')
  } catch (err) {
    await handleApiError(err)
  }
}

function copyVersion() {
  const value = `Modern Chat Desktop ${clientVersion} | ${serverVersion.value}`
  navigator.clipboard?.writeText(value).catch(() => undefined)
  copied.value = true
  window.setTimeout(() => (copied.value = false), 1500)
}

onMounted(async () => {
  loading.value = true
  try {
    const [prefs, videoPref, pluginList] = await Promise.all([
      getAppPrefs(),
      getVideoAutoLoad(),
      window.modernChat.pluginList().catch(() => [] as PluginManifest[])
    ])
    language.value = prefs.language ?? lang.value
    theme.value = prefs.theme
    appBgPattern.value = prefs.appBgPattern
    convWidth.value = prefs.convWidth
    convDrawer.value = prefs.convDrawer
    notifyOn.value = prefs.notifyOn
    pushOn.value = prefs.pushOn
    downloadDir.value = prefs.downloadDir
    videoAutoLoad.value = videoPref.enabled
    videoSize.value = videoPref.maxMB
    plugins.value = pluginList

    await Promise.all([loadProfile(), loadTwofa(), loadSessions(), loadAbout()])
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : t('desktop.loadFailed')
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="settings-page">
    <header class="settings-top">
      <button type="button" class="settings-top__back" @click="emit('back')">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m14 6-6 6 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        {{ t('desktop.back') }}
      </button>
      <h1 class="settings-top__title">{{ t('desktop.settings') }}</h1>
      <span v-if="loading" class="settings-top__loading">{{ t('common.loading') }}</span>
    </header>

    <div class="settings-layout">
      <aside class="settings-anchors" :aria-label="t('desktop.settingsSections')">
        <div v-for="group in navGroups" :key="group.title" class="settings-anchors__group">
          <div class="settings-anchors__title">{{ group.title }}</div>
          <button
            v-for="item in group.items"
            :key="item.id"
            type="button"
            class="settings-anchors__link"
            :class="{ 'is-active': activeSection === item.id }"
            @click="goToSection(item.id)"
          >
            {{ item.label }}
          </button>
        </div>
        <button
          type="button"
          class="settings-anchors__link settings-anchors__link--danger"
          :class="{ 'is-active': activeSection === 'danger' }"
          @click="goToSection('danger')"
        >
          {{ t('desktop.navDanger') }}
        </button>
      </aside>

      <div ref="bodyRef" class="settings-body">
        <p v-if="loadError" class="settings-card__hint settings-card__hint--error">{{ loadError }}</p>

        <!-- 外观 -->
        <section id="section-appearance" class="settings-card">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 3a9 9 0 1 0 0 18c1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H16a5 5 0 0 0 5-5c0-3.9-4-7-9-7Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
              <circle cx="7.5" cy="11" r="1" fill="currentColor" />
              <circle cx="10" cy="7.5" r="1" fill="currentColor" />
              <circle cx="15" cy="7.5" r="1" fill="currentColor" />
            </svg>
            {{ t('desktop.appearance') }}
          </h2>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.language') }}</span>
            </div>
            <div class="segmented">
              <button type="button" :class="{ 'is-active': language === 'zh-CN' }" @click="switchLanguage('zh-CN')">简体中文</button>
              <button type="button" :class="{ 'is-active': language === 'en-US' }" @click="switchLanguage('en-US')">English</button>
            </div>
          </div>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.theme') }}</span>
            </div>
            <div class="segmented">
              <button type="button" :class="{ 'is-active': theme === 'auto' }" @click="switchTheme('auto')">{{ t('desktop.themeAuto') }}</button>
              <button type="button" :class="{ 'is-active': theme === 'light' }" @click="switchTheme('light')">{{ t('desktop.themeLight') }}</button>
              <button type="button" :class="{ 'is-active': theme === 'dark' }" @click="switchTheme('dark')">{{ t('desktop.themeDark') }}</button>
            </div>
          </div>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.pageBackground') }}</span>
              <span class="settings-row__desc">{{ t('settings.appBackgroundHint') }}</span>
            </div>
            <div class="segmented">
              <button type="button" :class="{ 'is-active': appBgPattern === 'none' }" @click="switchAppBg('none')">{{ t('desktop.followTheme') }}</button>
              <button type="button" :class="{ 'is-active': appBgPattern === 'grid' }" @click="switchAppBg('grid')">{{ t('settings.appBgPatternGrid') }}</button>
              <button type="button" :class="{ 'is-active': appBgPattern === 'dots' }" @click="switchAppBg('dots')">{{ t('settings.appBgPatternDots') }}</button>
              <button type="button" :class="{ 'is-active': appBgPattern === 'diagonal' }" @click="switchAppBg('diagonal')">{{ t('settings.appBgPatternDiagonal') }}</button>
            </div>
          </div>
        </section>

        <!-- 自动加载视频 -->
        <section id="section-video-loading" class="settings-card">
          <h2 class="settings-card__title">{{ t('desktop.videoAutoLoadTitle') }}</h2>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.videoAutoLoadTitle') }}</span>
              <span class="settings-row__desc">{{ t('desktop.videoAutoLoadDesc') }}</span>
            </div>
            <button type="button" class="switch" :class="{ 'is-on': videoAutoLoad }" @click="toggleVideoAutoLoad">
              <i />
            </button>
          </div>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.videoAutoLoadSize') }}</span>
              <span class="settings-row__desc">{{ t('desktop.videoAutoLoadSizeDesc') }}</span>
            </div>
            <div class="size-input">
              <input v-model.number="videoSize" type="number" min="1" max="1024" step="0.1" @change="normalizeSizeOnBlur" />
              <span>MB</span>
            </div>
          </div>
        </section>

        <!-- 通知 -->
        <section id="section-notifications" class="settings-card">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M18 9a6 6 0 0 0-12 0c0 5-2 6-2 6h16s-2-1-2-6Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
              <path d="M10 19a2 2 0 0 0 4 0" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
            {{ t('desktop.notificationsTitle') }}
          </h2>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.newMessageNotify') }}</span>
              <span class="settings-row__desc">{{ t('desktop.newMessageNotifyDesc') }}</span>
            </div>
            <button type="button" class="switch" :class="{ 'is-on': notifyOn }" @click="toggleNotify">
              <i />
            </button>
          </div>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.offlinePush') }}</span>
              <span class="settings-row__desc">{{ t('desktop.offlinePushDesc') }}</span>
            </div>
            <button type="button" class="switch" :class="{ 'is-on': pushOn }" @click="togglePush">
              <i />
            </button>
          </div>
        </section>

        <!-- 默认下载目录 -->
        <section id="section-downloads" class="settings-card">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
            </svg>
            {{ t('desktop.downloadsTitle') }}
          </h2>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.defaultDownloadDir') }}</span>
              <span class="settings-row__desc">{{ downloadDir || t('desktop.defaultDownloadDirHint') }}</span>
            </div>
            <div class="download-dir-tools">
              <button type="button" class="btn btn--outline" @click="chooseDownloadDir">{{ t('desktop.chooseDir') }}</button>
              <button v-if="downloadDir" type="button" class="btn btn--outline" @click="clearDownloadDir">{{ t('desktop.resetDir') }}</button>
            </div>
          </div>
        </section>

        <!-- 布局 -->
        <section id="section-layout" class="settings-card">
          <div class="settings-card__head">
            <h2 class="settings-card__title">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" stroke-width="1.6" />
                <path d="M9 4v16" stroke="currentColor" stroke-width="1.6" />
              </svg>
              {{ t('desktop.layoutTitle') }}
            </h2>
            <button type="button" class="btn btn--outline" @click="resetLayout">{{ t('desktop.resetLayout') }}</button>
          </div>
          <p class="settings-card__hint">{{ t('desktop.layoutHint') }}</p>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.sidebarList') }}</span>
            </div>
            <div class="layout-tools">
              <div class="segmented">
                <button type="button" :class="{ 'is-active': convDrawer === 'docked' }" @click="setConvDrawer('docked')">{{ t('desktop.docked') }}</button>
                <button type="button" :class="{ 'is-active': convDrawer === 'drawer' }" @click="setConvDrawer('drawer')">{{ t('desktop.drawer') }}</button>
              </div>
              <span class="settings-row__value">{{ convWidth }}px</span>
            </div>
          </div>
          <input
            :value="convWidth"
            class="slider"
            type="range"
            min="220"
            max="460"
            :style="{ '--range-progress': sliderPercent }"
            @input="setConvWidth(Number(($event.target as HTMLInputElement).value))"
          />
        </section>

        <!-- 账号资料 -->
        <section id="section-account-profile" class="settings-card">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="8" r="3.5" stroke="currentColor" stroke-width="1.6" />
              <path d="M5 19c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
            {{ t('desktop.profileTitle') }}
          </h2>
          <p class="settings-card__hint">{{ t('desktop.profileHint') }}</p>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.nickname') }}</span>
            </div>
            <input v-model="nickname" class="text-input" type="text" maxlength="24" :placeholder="t('desktop.nicknamePlaceholder')" />
          </div>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.email') }}</span>
              <span class="settings-row__desc">{{ t('desktop.emailHint') }}</span>
            </div>
            <div class="inline-inputs">
              <input v-model="email" class="text-input" type="email" :placeholder="t('desktop.emailNotBound')" />
              <button
                v-if="email.trim() !== savedEmail"
                type="button"
                class="btn btn--outline"
                :disabled="emailCodeCooldown > 0"
                @click="sendProfileEmailCode"
              >
                {{ emailCodeCooldown > 0 ? `${emailCodeCooldown}s` : t('desktop.emailSendCode') }}
              </button>
            </div>
          </div>
          <div v-if="email.trim() !== savedEmail" class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.emailVerifyCode') }}</span>
            </div>
            <input v-model="emailCode" class="text-input" type="text" maxlength="6" :placeholder="t('desktop.twofaTotpCode')" />
          </div>
          <p v-if="profileError" class="settings-card__hint settings-card__hint--error">{{ profileError }}</p>
          <div class="settings-card__actions">
            <span v-if="profileSaved" class="settings-saved">{{ t('desktop.saved') }}</span>
            <button type="button" class="btn btn--primary" :disabled="profileSaving" @click="saveProfile">
              {{ profileSaving ? t('desktop.saving') : t('desktop.save') }}
            </button>
          </div>
        </section>

        <!-- 登录设备 -->
        <section id="section-sessions" class="settings-card">
          <div class="settings-card__head">
            <h2 class="settings-card__title">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="4" width="18" height="13" rx="2" stroke="currentColor" stroke-width="1.6" />
                <path d="M8 21h8M12 17v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
              </svg>
              {{ t('desktop.sessionsTitle') }}
            </h2>
            <button type="button" class="btn btn--ghost" :disabled="sessionsLoading" @click="loadSessions">
              {{ sessionsLoading ? t('desktop.refreshing') : t('desktop.refresh') }}
            </button>
          </div>
          <p class="settings-card__hint">{{ t('desktop.sessionsHint') }}</p>
          <p v-if="sessionsError" class="settings-card__hint settings-card__hint--error">{{ sessionsError }}</p>
          <div v-for="s in visibleSessions" :key="s.id" class="session-item">
            <div class="session-item__text">
              <span class="session-item__title">{{ sessionLabel(s) }} <em v-if="s.current">{{ t('desktop.sessionCurrent') }}</em></span>
              <span class="session-item__meta" :title="`${s.appVersion || '-'} | ${s.ip || '-'} | ${s.lastSeenAt}`">
                {{ s.appVersion || '-' }} | {{ s.ip || '-' }} | {{ sessionTime(s.lastSeenAt) }}
              </span>
            </div>
            <div class="session-item__spacer" />
            <button v-if="!s.current" type="button" class="btn btn--danger" @click="revokeSession(s.id)">
              {{ t('desktop.sessionRevoke') }}
            </button>
          </div>
          <p v-if="!sessionsLoading && !sessions.length && !sessionsError" class="settings-card__hint">{{ t('desktop.sessionsEmpty') }}</p>
          <button v-if="sessions.length > 3" type="button" class="btn btn--ghost" @click="sessionsExpanded = !sessionsExpanded">
            {{ sessionsExpanded ? t('desktop.sessionsCollapse') : t('desktop.sessionsExpand', { n: sessions.length }) }}
          </button>
        </section>

        <!-- 两步验证 -->
        <section id="section-twofa" class="settings-card">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="5" y="10" width="14" height="10" rx="2" stroke="currentColor" stroke-width="1.6" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
            {{ t('desktop.twofaTitle') }}
          </h2>
          <p class="settings-card__hint">{{ t('desktop.twofaHint') }}</p>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.twofaStatus') }}</span>
              <span v-if="twofa.enabled" class="settings-row__desc">
                {{ twofa.method === 'app' ? t('desktop.twofaMethodApp') : t('desktop.twofaMethodEmail') }}
              </span>
            </div>
            <div class="twofa-actions">
              <span class="twofa-status">{{ twofa.enabled ? t('desktop.twofaOn') : t('desktop.twofaOff') }}</span>
              <button
                type="button"
                class="btn btn--outline"
                :disabled="twofaLoading"
                @click="toggleTwofaButton"
              >
                {{ twofa.enabled ? t('desktop.twofaDisable') : t('desktop.twofaEnable') }}
              </button>
            </div>
          </div>

          <div v-if="twofaPanel === 'enable'" class="twofa-panel">
            <div class="segmented">
              <button type="button" :class="{ 'is-active': twofaMethod === 'app' }" @click="switchTwofaMethod('app')">{{ t('desktop.twofaMethodApp') }}</button>
              <button type="button" :class="{ 'is-active': twofaMethod === 'email' }" @click="switchTwofaMethod('email')">{{ t('desktop.twofaMethodEmail') }}</button>
            </div>
            <div v-if="twofaMethod === 'app' && twofaSetup" class="twofa-secret">
              <div><b>{{ t('desktop.twofaTotpSecret') }}:</b> <code>{{ twofaSetup.secret }}</code></div>
              <div class="twofa-url"><b>{{ t('desktop.twofaTotpUrl') }}:</b> <code>{{ twofaSetup.otpauthUrl }}</code></div>
            </div>
            <div v-if="twofaMethod === 'email'" class="twofa-email-row">
              <button type="button" class="btn btn--outline" :disabled="twofaEmailCooldown > 0" @click="sendTwofaEmailCode">
                {{ twofaEmailCooldown > 0 ? `${twofaEmailCooldown}s` : t('desktop.twofaSendEmailCode') }}
              </button>
            </div>
            <div class="twofa-form">
              <input v-model="twofaCode" class="text-input" type="text" maxlength="6" :placeholder="t('desktop.twofaTotpCode')" />
              <input v-model="twofaPassword" class="text-input" type="password" :placeholder="t('desktop.twofaPassword')" />
              <button type="button" class="btn btn--primary" :disabled="twofaLoading" @click="confirmEnableTwofa">
                {{ t('desktop.twofaConfirmEnable') }}
              </button>
            </div>
            <div v-if="recoveryCodes.length" class="twofa-recovery">
              <div class="settings-row__title">{{ t('desktop.twofaRecoveryCodes') }}</div>
              <code v-for="code in recoveryCodes" :key="code" class="twofa-recovery__code">{{ code }}</code>
            </div>
          </div>
          <div v-else-if="twofaPanel === 'disable'" class="twofa-panel twofa-form">
            <input v-model="twofaPassword" class="text-input" type="password" :placeholder="t('desktop.twofaDisablePassword')" />
            <button type="button" class="btn btn--danger" :disabled="twofaLoading" @click="confirmDisableTwofa">
              {{ t('desktop.twofaDisable') }}
            </button>
          </div>
          <p v-if="twofaError" class="settings-card__hint settings-card__hint--error">{{ twofaError }}</p>
        </section>

        <!-- 插件管理 -->
        <section id="section-plugins" class="settings-card">
          <div class="settings-card__head">
            <h2 class="settings-card__title">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M10 3h4l.7 2.6 2.3 1.1 2.5-.9 2 3.4-1.9 1.9v2.4l1.9 1.9-2 3.4-2.5-.9-2.3 1.1L14 21h-4l-.7-2.6-2.3-1.1-2.5.9-2-3.4L4.4 13v-2.4L2.5 8.7l2-3.4 2.5.9 2.3-1.1L10 3Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
                <circle cx="12" cy="12" r="2.5" stroke="currentColor" stroke-width="1.4" />
              </svg>
              {{ t('desktop.pluginsTitle') }}
            </h2>
            <button type="button" class="btn btn--primary" :disabled="pluginLoading" @click="importPlugin">
              {{ pluginLoading ? t('desktop.importing') : t('desktop.importPlugin') }}
            </button>
          </div>
          <p class="settings-card__hint">{{ t('desktop.pluginHint') }}</p>

          <div v-if="pluginMessage" class="plugin-msg">
            <span>{{ pluginMessage }}</span>
            <button v-if="installAction?.kind === 'reload'" type="button" class="btn btn--primary" @click="reloadPage">
              {{ t('desktop.pluginReload') }}
            </button>
            <button v-else-if="installAction?.kind === 'restart'" type="button" class="btn btn--primary" @click="restartClient">
              {{ t('desktop.pluginRestart') }}
            </button>
          </div>

          <div v-if="!plugins.length" class="plugin-empty">{{ t('desktop.pluginEmpty') }}</div>

          <div v-for="p in plugins" :key="p.id" class="plugin-item">
            <div class="plugin-item__head">
              <div>
                <span class="plugin-item__name">{{ p.name }}</span>
                <span class="plugin-item__ver">v{{ p.version }}</span>
                <span v-if="p.granted" class="plugin-item__badge">{{ t('desktop.pluginGrantBadge') }}</span>
              </div>
              <div class="plugin-item__actions">
                <button v-if="p.entry.native" type="button" class="btn btn--outline" @click="loadNative(p.id)">{{ t('desktop.pluginLoadDll') }}</button>
                <button type="button" class="btn btn--danger-outline" @click="removePlugin(p.id)">{{ t('desktop.pluginRemove') }}</button>
              </div>
            </div>
            <p v-if="p.description" class="plugin-item__desc">{{ p.description }}</p>
            <p v-if="p.permissions?.length" class="plugin-item__perms">{{ t('desktop.pluginPermissions', { list: p.permissions.join('、') }) }}</p>
            <PluginHost v-if="p.entry.frontend" :plugin="p" />
          </div>
        </section>

        <!-- 关于 -->
        <section id="section-about" class="settings-card">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6" />
              <path d="M12 11v5M12 8h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
            {{ t('desktop.aboutTitle') }}
          </h2>
          <div class="settings-row">
            <div class="settings-row__text"><span class="settings-row__title">{{ t('desktop.frontendVersion') }}</span></div>
            <span class="settings-row__value">{{ clientVersion }}</span>
          </div>
          <div class="settings-row">
            <div class="settings-row__text"><span class="settings-row__title">{{ t('desktop.serverVersion') }}</span></div>
            <span class="settings-row__value">{{ serverVersion }}</span>
          </div>
          <div v-if="siteConfig" class="settings-row">
            <div class="settings-row__text"><span class="settings-row__title">Site</span></div>
            <span class="settings-row__value">{{ siteConfig.name }}</span>
          </div>
          <div class="settings-row settings-row--link" @click="copyVersion">
            <span class="settings-row__title">{{ t('desktop.copyVersion') }}</span>
            <span class="settings-row__hint">{{ copied ? t('desktop.copied') : '' }}</span>
          </div>
          <div class="settings-row settings-row--link">
            <span class="settings-row__title">{{ t('desktop.changelog') }}</span>
            <span class="chevron">›</span>
          </div>
          <div class="settings-row settings-row--link">
            <span class="settings-row__title">{{ t('desktop.terms') }}</span>
            <span class="chevron">›</span>
          </div>
          <div class="settings-row settings-row--link settings-row--last">
            <span class="settings-row__title">{{ t('desktop.privacy') }}</span>
            <span class="chevron">›</span>
          </div>
        </section>

        <!-- 危险操作区 -->
        <section id="section-danger" class="settings-card settings-card--danger">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 4 2.5 20h19L12 4Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
              <path d="M12 10v5M12 17.5h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
            {{ t('desktop.dangerTitle') }}
          </h2>
          <p class="settings-card__hint">{{ t('desktop.dangerHint') }}</p>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">{{ t('desktop.logoutOthers') }}</span>
              <span class="settings-row__desc">{{ t('desktop.logoutOthersDesc') }}</span>
            </div>
            <button type="button" class="btn btn--danger-outline" @click="logoutOthers">{{ t('desktop.logoutOthers') }}</button>
          </div>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text"><span class="settings-row__title">{{ t('desktop.logout') }}</span></div>
            <button type="button" class="btn btn--danger" @click="emit('logout')">{{ t('desktop.logout') }}</button>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings-page {
  height: 100%;
  overflow-y: auto;
  background: var(--td-bg-color-page);
}

.settings-top {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  background: var(--td-bg-color-container);
  border-bottom: 1px solid var(--mc-hairline);
}

.settings-top__back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--td-text-color-secondary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.settings-top__back:hover {
  background: var(--td-bg-color-secondarycontainer);
  color: var(--td-text-color-primary);
}

.settings-top__back svg { width: 15px; height: 15px; }

.settings-top__title { margin: 0; font-size: 16px; font-weight: 600; }
.settings-top__loading { margin-left: auto; font-size: 12px; color: var(--td-text-color-secondary); }

.settings-layout {
  max-width: 1160px;
  margin: 0 auto;
  padding: 24px 24px 48px;
  display: grid;
  grid-template-columns: 184px minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}

.settings-anchors {
  position: sticky;
  top: 64px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-height: calc(100vh - 96px);
  overflow-y: auto;
}

.settings-anchors__group { display: flex; flex-direction: column; gap: 2px; }

.settings-anchors__title {
  padding: 0 10px 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--td-text-color-secondary);
}

.settings-anchors__link {
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--td-text-color-secondary);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.settings-anchors__link:hover {
  background: var(--td-bg-color-secondarycontainer);
  color: var(--td-text-color-primary);
}

.settings-anchors__link.is-active {
  background: var(--mc-active-bg);
  color: var(--mc-active-fg);
  font-weight: 600;
  box-shadow: inset 2px 0 0 var(--td-brand-color);
}

.settings-anchors__link--danger {
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--mc-hairline);
  border-radius: 0 0 5px 5px;
  color: var(--mc-danger);
}

.settings-body { min-width: 0; display: flex; flex-direction: column; gap: 18px; }

.settings-card {
  background: var(--td-bg-color-container);
  border: 1px solid var(--mc-hairline);
  border-radius: 12px;
  padding: 20px 20px 8px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.04);
}

.settings-card--danger { border-color: var(--mc-danger-border); }
.settings-card--danger .settings-card__title { color: var(--mc-danger); }
.settings-card__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }

.settings-card__title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 600;
}

.settings-card__title svg { width: 16px; height: 16px; flex: none; }
.settings-card__hint { margin: 0 0 8px; font-size: 12px; line-height: 1.5; color: var(--td-text-color-secondary); }
.settings-card__hint--error { color: var(--mc-danger); }
.settings-card__actions { display: flex; align-items: center; justify-content: flex-end; gap: 10px; padding: 10px 0 12px; }
.settings-saved { font-size: 12px; color: #2ba471; }

.settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 1px solid var(--mc-hairline);
}

.settings-row--last { border-bottom: 0; }
.settings-row--link { cursor: pointer; }
.settings-row__text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.settings-row__title { font-size: 14px; }
.settings-row__desc { font-size: 12px; line-height: 1.5; color: var(--td-text-color-secondary); }
.settings-row__value, .settings-row__hint { font-size: 12px; color: var(--td-text-color-secondary); white-space: nowrap; }

.segmented {
  display: inline-flex;
  padding: 3px;
  border-radius: 8px;
  background: var(--td-bg-color-secondarycontainer);
  border: 1px solid var(--mc-hairline);
}

.segmented button {
  padding: 5px 11px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--td-text-color-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.segmented button:hover { color: var(--td-text-color-primary); }

.segmented button.is-active {
  background: var(--td-brand-color);
  color: #fff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.14);
}

.switch {
  width: 38px;
  height: 22px;
  flex: none;
  padding: 3px;
  border: 0;
  border-radius: 11px;
  background: var(--mc-track);
  cursor: pointer;
  transition: background 0.2s;
}

.switch.is-on { background: var(--td-brand-color); }
.switch i { display: block; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.2); transition: transform 0.2s; }
.switch.is-on i { transform: translateX(16px); }

.size-input, .text-input { display: inline-flex; align-items: center; gap: 6px; }
.inline-inputs { display: inline-flex; align-items: center; gap: 8px; }

.size-input input, .text-input {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--mc-hairline);
  border-radius: 6px;
  background: var(--td-bg-color-secondarycontainer);
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 13px;
  outline: 0;
}

.size-input input { width: 72px; text-align: right; }
.text-input { width: 210px; }
.size-input input:focus, .text-input:focus { border-color: var(--td-brand-color); box-shadow: 0 0 0 3px var(--brand-soft); }
.size-input span { font-size: 12px; color: var(--td-text-color-secondary); }
.layout-tools { display: flex; align-items: center; gap: 12px; }
.download-dir-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.twofa-actions { display: flex; align-items: center; gap: 12px; }
.twofa-status { font-size: 12px; color: var(--td-text-color-secondary); }
.twofa-panel { display: flex; flex-direction: column; gap: 12px; padding: 14px 0 16px; }
.twofa-form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.twofa-secret { font-size: 12px; color: var(--td-text-color-secondary); }
.twofa-secret code, .twofa-recovery__code {
  padding: 3px 7px;
  border-radius: 5px;
  background: var(--td-bg-color-secondarycontainer);
  color: var(--td-text-color-primary);
  font-size: 12px;
  word-break: break-all;
}
.twofa-url { margin-top: 6px; }
.twofa-recovery { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
.twofa-recovery__code { width: fit-content; }

.btn {
  height: 30px;
  padding: 0 12px;
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.15s, border-color 0.15s;
}

.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn--outline { border: 1px solid var(--td-component-border); background: transparent; color: var(--td-text-color-primary); }
.btn--outline:hover { border-color: var(--td-brand-color); }
.btn--primary { border: 0; background: var(--td-brand-color); color: #fff; }
.btn--primary:hover { background: var(--brand-hover); }
.btn--danger { border: 0; background: var(--mc-danger-solid); color: #fff; }
.btn--danger-outline { border: 1px solid var(--mc-danger-border); background: transparent; color: var(--mc-danger); }
.btn--ghost { border: 1px solid var(--td-component-border); background: transparent; color: var(--td-text-color-secondary); }
.btn--ghost:hover { color: var(--td-text-color-primary); border-color: var(--td-brand-color); }

.session-item__spacer { flex: 1; }
.session-item { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--mc-hairline); }
.session-item__text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.session-item__title { font-size: 13px; font-weight: 500; }
.session-item__title em {
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--mc-active-bg);
  color: var(--mc-active-fg);
  font-style: normal;
  font-size: 11px;
}
.session-item__meta { font-size: 11px; color: var(--td-text-color-secondary); }
.chevron { font-size: 16px; color: var(--td-text-color-secondary); }

.plugin-msg {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 12px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--td-bg-color-secondarycontainer);
  font-size: 12px;
  color: var(--td-text-color-primary);
}
.plugin-empty { padding: 24px 0; text-align: center; font-size: 13px; color: var(--mc-text-faint); }
.plugin-item { padding: 14px 0; border-top: 1px solid var(--mc-hairline); }
.plugin-item__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.plugin-item__name { font-size: 14px; font-weight: 600; }
.plugin-item__ver { margin-left: 8px; font-size: 12px; color: var(--td-text-color-secondary); }
.plugin-item__badge {
  margin-left: 8px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--mc-badge-bg);
  color: var(--mc-badge-fg);
  font-size: 11px;
}
.plugin-item__actions { display: flex; gap: 6px; }
.plugin-item__desc, .plugin-item__perms { margin: 6px 0 0; font-size: 12px; color: var(--td-text-color-secondary); }
</style>
