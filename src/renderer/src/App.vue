<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import TitleBar from './components/TitleBar.vue'
import AuthScene from './components/AuthScene.vue'
import AuthView from './components/AuthView.vue'
import LanguageGate from './components/LanguageGate.vue'
import ChatView from './views/ChatView.vue'
import SettingsView from './views/SettingsView.vue'
import MediaTitleBar from './components/media/MediaTitleBar.vue'
import VideoPlayerWindow from './components/media/VideoPlayerWindow.vue'
import ImageEditorWindow from './components/media/ImageEditorWindow.vue'
import DownloadWindow from './components/media/DownloadWindow.vue'
import ErrorDialog from './components/ErrorDialog.vue'
import CallWindow from './views/CallWindow.vue'
import GroupCallWindow from './views/GroupCallWindow.vue'
import { api, isAuthFailure, type User } from './api'
import { e2ee } from './api/e2ee'
import { clearMessageCache } from './api/messageCache'
import { applyTheme, getAppPrefs, saveAppPrefs, type AppBgPattern, type Lang, type ThemeMode } from './api/preferences'
import { setLang, t } from './i18n'

const mediaParams = new URLSearchParams(window.location.search)
const mediaKind = mediaParams.get('media')
const isMediaWindow = mediaKind === 'video' || mediaKind === 'image' || mediaKind === 'download'
const isCallWindow = mediaParams.get('call') === '1'
const isGroupCallWindow = isCallWindow && mediaParams.get('group') === '1'
const isErrorWindow = mediaParams.get('error') === '1'
const mediaUrl = mediaParams.get('url') ?? ''
const mediaName = mediaParams.get('name') ?? ''
const mediaTitle = mediaParams.get('title') || mediaName

const coreVersion = ref<string | null>(null)
const coreReady = ref<boolean>(false)
const authenticated = ref(false)
const page = ref<'chat' | 'settings'>('chat')
const currentUser = ref<User | null>(null)
const languageReady = ref(false)
const restoringName = ref('')
const themeMode = ref<ThemeMode>('dark')
const appBgPattern = ref<AppBgPattern>('none')

const bridge = window.modernChat
const bgClass = computed(() => (appBgPattern.value === 'none' ? '' : `app-bg-${appBgPattern.value}`))

let mediaQuery: MediaQueryList | null = null
function onSystemThemeChange(): void {
  if (themeMode.value === 'auto') applyTheme('auto')
}

onMounted(async () => {
  try {
    const prefs = await getAppPrefs()
    themeMode.value = prefs.theme
    appBgPattern.value = prefs.appBgPattern
    applyTheme(prefs.theme)
    if (prefs.language) {
      setLang(prefs.language)
      languageReady.value = true
    }
    mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null
    mediaQuery?.addEventListener('change', onSystemThemeChange)
  } catch {
    languageReady.value = true
  }

  if (isMediaWindow || isCallWindow) return
  try {
    coreVersion.value = await bridge.coreVersion()
    coreReady.value = (await bridge.coreInit()) === 0
  } catch {
    coreVersion.value = null
  }

  if (!languageReady.value) return

  try {
    const session = await bridge.getSession()
    if (session?.token) {
      const saved = session.user as Record<string, unknown> | null
      restoringName.value = String(saved?.nickname || saved?.username || '')
      // 会话校验与 WS 启动并行，且主进程网络请求已异步化，不再阻塞窗口交互
      const [me] = await Promise.all([
        api.me().catch((err) => {
          if (isAuthFailure(err)) throw err
          return null
        }),
        bridge.wsStart().catch(() => {})
      ])
      currentUser.value = (me as unknown as User) ?? (saved as unknown as User | null)
      authenticated.value = true
    }
  } catch (err) {
    if (isAuthFailure(err)) {
      await bridge.setSession(null)
    }
  } finally {
    restoringName.value = ''
  }
})

onUnmounted(() => {
  mediaQuery?.removeEventListener('change', onSystemThemeChange)
})

interface PrefsUpdate {
  language?: Lang
  theme?: ThemeMode
  appBgPattern?: AppBgPattern
}

async function handleLanguageChoose(lang: Lang): Promise<void> {
  setLang(lang)
  const prefs = await saveAppPrefs({ language: lang })
  themeMode.value = prefs.theme
  appBgPattern.value = prefs.appBgPattern
  applyTheme(prefs.theme)
  languageReady.value = true
}

function handlePrefsChanged(patch: PrefsUpdate): void {
  if (patch.language) setLang(patch.language)
  if (patch.theme) {
    themeMode.value = patch.theme
    applyTheme(patch.theme)
  }
  if (patch.appBgPattern) appBgPattern.value = patch.appBgPattern
}

function handleProfileUpdated(user: User): void {
  currentUser.value = user
}

function handleAuthenticated(user: User): void {
  e2ee.reset()
  currentUser.value = user
  authenticated.value = true
}

async function handleLogout() {
  try {
    await api.logout()
  } catch {
    // 服务端登出失败也清理本地会话
  }
  await bridge.setSession(null)
  await bridge.wsStop()
  e2ee.reset()
  clearMessageCache()
  currentUser.value = null
  authenticated.value = false
  page.value = 'chat'
}
</script>

<template>
  <div v-if="isErrorWindow" class="media-shell">
    <ErrorDialog />
  </div>
  <GroupCallWindow v-else-if="isGroupCallWindow" />
  <CallWindow v-else-if="isCallWindow" />
  <div v-else-if="isMediaWindow" class="media-shell">
    <MediaTitleBar :title="mediaTitle" :kind="mediaKind === 'video' ? 'video' : mediaKind === 'download' ? 'download' : 'image'" />
    <VideoPlayerWindow v-if="mediaKind === 'video'" :src="mediaUrl" :name="mediaName" />
    <DownloadWindow v-else-if="mediaKind === 'download'" :initial-id="mediaParams.get('id') ?? ''" />
    <ImageEditorWindow v-else :src="mediaUrl" :name="mediaName" />
  </div>
  <div v-else class="shell">
    <TitleBar />
    <div v-if="restoringName" class="restore-overlay">
      <i class="restore-overlay__spinner" aria-hidden="true" />
      <span>{{ t('desktop.signingInTo', { name: restoringName }) }}</span>
    </div>
    <div class="content" :class="bgClass">
      <LanguageGate v-if="!languageReady" @choose="handleLanguageChoose" />
      <template v-else>
        <AuthScene v-if="!authenticated" />
        <AuthView
          v-if="!authenticated"
          @authenticated="handleAuthenticated"
        />
        <!-- 登录后才挂载聊天页，确保首次加载会话列表带有效 token；切换设置时保持挂载 -->
        <ChatView
          v-if="authenticated"
          v-show="page === 'chat'"
          :user="currentUser"
          @logout="handleLogout"
          @open-settings="page = 'settings'"
        />
        <SettingsView
          v-if="page === 'settings'"
          @back="page = 'chat'"
          @logout="handleLogout"
          @prefs-changed="handlePrefsChanged"
          @profile-updated="handleProfileUpdated"
        />
      </template>
    </div>
  </div>
</template>

<style scoped>
.media-shell {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.shell {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.content {
  position: relative;
  flex: 1;
  min-height: 0;
}

.restore-overlay {
  position: absolute;
  inset: 40px 0 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: var(--td-bg-color-page);
  color: var(--td-text-color-primary);
  font-size: 14px;
  font-weight: 500;
}
.restore-overlay__spinner {
  width: 18px;
  height: 18px;
  border: 2px solid var(--td-brand-color);
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
</style>
