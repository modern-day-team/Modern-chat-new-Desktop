<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import PluginHost from '../components/PluginHost.vue'
import type { PluginManifest } from '../env.d'

const emit = defineEmits<{ back: []; logout: [] }>()

interface NavGroup {
  title: string
  items: Array<{ id: string; label: string }>
}

const navGroups: NavGroup[] = [
  {
    title: '个性化',
    items: [
      { id: 'appearance', label: '外观' },
      { id: 'video-loading', label: '自动加载视频' },
      { id: 'notifications', label: '通知' },
      { id: 'layout', label: '布局' }
    ]
  },
  {
    title: '账号与安全',
    items: [
      { id: 'account-profile', label: '账号资料' },
      { id: 'sessions', label: '登录设备' },
      { id: 'twofa', label: '两步验证' }
    ]
  },
  {
    title: '扩展',
    items: [{ id: 'plugins', label: '插件管理' }]
  },
  {
    title: '关于',
    items: [{ id: 'about', label: '关于' }]
  }
]

const activeSection = ref('twofa')
const bodyRef = ref<HTMLElement | null>(null)

function goToSection(id: string) {
  activeSection.value = id
  const el = document.getElementById(`section-${id}`)
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// 外观（仅本地演示）
const language = ref('简体中文')
const theme = ref('深色')
const notifyOn = ref(false)
const pushOn = ref(false)
const videoAutoLoad = ref(false)
const videoSize = ref(50)

// 账号资料
const nickname = ref('测试')
const email = ref('')
const profileSaved = ref(false)

// 两步验证
const twofaEnabled = ref(false)

// 布局（仅保留会话列表）
const convWidth = ref(300)
const convDrawer = ref('常驻')

const plugins = ref<PluginManifest[]>([])
const pluginMessage = ref('')
const pluginLoading = ref(false)
const installAction = ref<{ kind: 'reload' | 'restart'; name: string } | null>(null)

onMounted(async () => {
  try {
    plugins.value = await window.modernChat.pluginList()
  } catch {
    plugins.value = []
  }
})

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
        ? `需要重启客户端插件「${m?.name}」才能生效，请点击下方按钮重启并加载插件。`
        : `插件「${m?.name}」已安装，重载页面后即可生效。`
      installAction.value = {
        kind: hasDll ? 'restart' : 'reload',
        name: m?.name ?? ''
      }
    } else if (res.message) {
      pluginMessage.value = res.message
    }
  } catch (err) {
    pluginMessage.value = err instanceof Error ? err.message : '导入失败'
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
  pluginMessage.value = '插件已移除，重载页面后生效'
  installAction.value = { kind: 'reload', name: '' }
}

async function loadNative(id: string) {
  const result = await window.modernChat.pluginNativeLoad(id)
  pluginMessage.value = result
}

const webVersion = '0.0.1'
const serverVersion = ref('—')
const copied = ref(false)

const sidebarWidthLabel = computed(() => `${convWidth.value}px`)

function saveProfile() {
  profileSaved.value = true
  setTimeout(() => (profileSaved.value = false), 2000)
}

function copyVersion() {
  const value = `Modern Chat Desktop ${webVersion} | ${serverVersion.value}`
  navigator.clipboard?.writeText(value).catch(() => undefined)
  copied.value = true
  setTimeout(() => (copied.value = false), 1500)
}
</script>

<template>
  <div class="settings-page">
    <header class="settings-top">
      <button type="button" class="settings-top__back" @click="emit('back')">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m14 6-6 6 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        返回
      </button>
      <h1 class="settings-top__title">设置</h1>
    </header>

    <div class="settings-layout">
      <aside class="settings-anchors" aria-label="设置分区">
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
          危险操作
        </button>
      </aside>

      <div ref="bodyRef" class="settings-body">
        <!-- 外观 -->
        <section id="section-appearance" class="settings-card">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 3a9 9 0 1 0 0 18c1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H16a5 5 0 0 0 5-5c0-3.9-4-7-9-7Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
              <circle cx="7.5" cy="11" r="1" fill="currentColor" />
              <circle cx="10" cy="7.5" r="1" fill="currentColor" />
              <circle cx="15" cy="7.5" r="1" fill="currentColor" />
            </svg>
            外观
          </h2>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">语言</span>
            </div>
            <div class="segmented">
              <button type="button" :class="{ 'is-active': language === '简体中文' }" @click="language = '简体中文'">简体中文</button>
              <button type="button" :class="{ 'is-active': language === 'English' }" @click="language = 'English'">English</button>
            </div>
          </div>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">主题</span>
            </div>
            <div class="segmented">
              <button type="button" :class="{ 'is-active': theme === '跟随系统' }" @click="theme = '跟随系统'">跟随系统</button>
              <button type="button" :class="{ 'is-active': theme === '浅色' }" @click="theme = '浅色'">浅色</button>
              <button type="button" :class="{ 'is-active': theme === '深色' }" @click="theme = '深色'">深色</button>
            </div>
          </div>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">页面背景</span>
              <span class="settings-row__desc">全站页面通用，仅影响当前设备</span>
            </div>
            <span class="settings-row__hint">跟随主题</span>
          </div>
        </section>

        <!-- 自动加载视频 -->
        <section id="section-video-loading" class="settings-card">
          <h2 class="settings-card__title">自动加载视频</h2>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">自动加载视频</span>
              <span class="settings-row__desc">加载不等于播放；开启后，会话中的视频在不超过大小限制时自动加载，点击即可播放。</span>
            </div>
            <button type="button" class="switch" :class="{ 'is-on': videoAutoLoad }" @click="videoAutoLoad = !videoAutoLoad">
              <i />
            </button>
          </div>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">自动加载视频大小</span>
              <span class="settings-row__desc">仅对此大小及以下的视频生效，可设置 1–1024 MB，默认 50 MB。</span>
            </div>
            <div class="size-input">
              <input v-model.number="videoSize" type="number" min="1" max="1024" />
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
            桌面通知
          </h2>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">新消息通知</span>
              <span class="settings-row__desc">页面在后台时弹出系统通知；免打扰的会话不会提示。</span>
            </div>
            <button type="button" class="switch" :class="{ 'is-on': notifyOn }" @click="notifyOn = !notifyOn">
              <i />
            </button>
          </div>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">离线推送</span>
              <span class="settings-row__desc">应用完全关闭时也能收到新消息提醒（需系统授权）。</span>
            </div>
            <button type="button" class="switch" :class="{ 'is-on': pushOn }" @click="pushOn = !pushOn">
              <i />
            </button>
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
              布局
            </h2>
            <button type="button" class="btn btn--outline" @click="convWidth = 300; convDrawer = '常驻'">恢复默认布局</button>
          </div>
          <p class="settings-card__hint">拖动聊天页区域之间的分隔条可调整宽度；双击分隔条可把该区域改成抽屉（浮层，不占空间）。</p>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">会话列表</span>
            </div>
            <div class="layout-tools">
              <div class="segmented">
                <button type="button" :class="{ 'is-active': convDrawer === '常驻' }" @click="convDrawer = '常驻'">常驻</button>
                <button type="button" :class="{ 'is-active': convDrawer === '抽屉' }" @click="convDrawer = '抽屉'">抽屉</button>
              </div>
              <span class="settings-row__value">{{ sidebarWidthLabel }}</span>
            </div>
          </div>
          <input v-model.number="convWidth" class="slider" type="range" min="240" max="420" />
        </section>

        <!-- 账号资料 -->
        <section id="section-account-profile" class="settings-card">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="8" r="3.5" stroke="currentColor" stroke-width="1.6" />
              <path d="M5 19c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
            账号资料
          </h2>
          <p class="settings-card__hint">修改昵称或邮箱后请保存；换绑邮箱需新邮箱验证码。</p>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">昵称</span>
            </div>
            <input v-model="nickname" class="text-input" type="text" maxlength="24" placeholder="别人看到的名字" />
          </div>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">邮箱</span>
              <span class="settings-row__desc">邮箱仅用于找回密码，可留空</span>
            </div>
            <input v-model="email" class="text-input" type="email" placeholder="未绑定" />
          </div>
          <div class="settings-card__actions">
            <span v-if="profileSaved" class="settings-saved">已保存</span>
            <button type="button" class="btn btn--primary" @click="saveProfile">保存</button>
          </div>
        </section>

        <!-- 登录设备 -->
        <section id="section-sessions" class="settings-card">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="3" y="4" width="18" height="13" rx="2" stroke="currentColor" stroke-width="1.6" />
              <path d="M8 21h8M12 17v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
            登录设备
          </h2>
          <p class="settings-card__hint">查看当前账号在哪些设备登录；退出后该设备的登录态立即失效。</p>
          <div class="session-item">
            <div class="session-item__text">
              <span class="session-item__title">本机 <em>当前设备</em></span>
              <span class="session-item__meta">0.0.1 | 127.0.0.1 | 今天</span>
            </div>
          </div>
        </section>

        <!-- 两步验证 -->
        <section id="section-twofa" class="settings-card">
          <h2 class="settings-card__title">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="5" y="10" width="14" height="10" rx="2" stroke="currentColor" stroke-width="1.6" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
            两步验证
          </h2>
          <p class="settings-card__hint">开启后登录需要第二因子（验证器应用 / 邮箱验证码 / 恢复码）。默认关闭，可随时关闭。</p>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">状态</span>
            </div>
            <div class="twofa-actions">
              <span class="twofa-status">{{ twofaEnabled ? '已开启' : '未开启' }}</span>
              <button type="button" class="btn btn--outline" @click="twofaEnabled = !twofaEnabled">
                {{ twofaEnabled ? '关闭' : '开启' }}
              </button>
            </div>
          </div>
        </section>

        <!-- 插件管理 -->
        <section id="section-plugins" class="settings-card">
          <div class="settings-card__head">
            <h2 class="settings-card__title">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M10 3h4l.7 2.6 2.3 1.1 2.5-.9 2 3.4-1.9 1.9v2.4l1.9 1.9-2 3.4-2.5-.9-2.3 1.1L14 21h-4l-.7-2.6-2.3-1.1-2.5.9-2-3.4L4.4 13v-2.4L2.5 8.7l2-3.4 2.5.9 2.3-1.1L10 3Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
                <circle cx="12" cy="12" r="2.5" stroke="currentColor" stroke-width="1.4" />
              </svg>
              插件管理
            </h2>
            <button type="button" class="btn btn--primary" :disabled="pluginLoading" @click="importPlugin">
              {{ pluginLoading ? '导入中…' : '导入插件包' }}
            </button>
          </div>
          <p class="settings-card__hint">
            插件包为加密归档（.modernchatplugin / 简称 .modcp），包含 Rust 侧 DLL 与前端 JS。前端插件运行在隔离沙箱中，无法触碰聊天消息、会话和服务器连接信息；请求敏感权限时会弹窗征求你的同意，未授权一律拒绝。
          </p>

          <div v-if="pluginMessage" class="plugin-msg">
            <span>{{ pluginMessage }}</span>
            <button
              v-if="installAction?.kind === 'reload'"
              type="button"
              class="btn btn--primary"
              @click="reloadPage"
            >
              重载页面
            </button>
            <button
              v-else-if="installAction?.kind === 'restart'"
              type="button"
              class="btn btn--primary"
              @click="restartClient"
            >
              重启客户端并加载插件
            </button>
          </div>

          <div v-if="!plugins.length" class="plugin-empty">尚未安装插件</div>

          <div v-for="p in plugins" :key="p.id" class="plugin-item">
            <div class="plugin-item__head">
              <div>
                <span class="plugin-item__name">{{ p.name }}</span>
                <span class="plugin-item__ver">v{{ p.version }}</span>
                <span v-if="p.granted" class="plugin-item__badge">已授权敏感权限</span>
              </div>
              <div class="plugin-item__actions">
                <button v-if="p.entry.native" type="button" class="btn btn--outline" @click="loadNative(p.id)">加载 DLL</button>
                <button type="button" class="btn btn--danger-outline" @click="removePlugin(p.id)">移除</button>
              </div>
            </div>
            <p v-if="p.description" class="plugin-item__desc">{{ p.description }}</p>
            <p v-if="p.permissions?.length" class="plugin-item__perms">权限：{{ p.permissions.join('、') }}</p>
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
            关于
          </h2>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">前端版本</span>
            </div>
            <span class="settings-row__value">{{ webVersion }}</span>
          </div>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">服务端版本</span>
            </div>
            <span class="settings-row__value">{{ serverVersion }}</span>
          </div>
          <div class="settings-row settings-row--link">
            <span class="settings-row__title">复制版本信息</span>
            <span class="settings-row__hint">{{ copied ? '已复制' : '' }}</span>
          </div>
          <div class="settings-row settings-row--link">
            <span class="settings-row__title">更新日志</span>
            <span class="chevron">›</span>
          </div>
          <div class="settings-row settings-row--link">
            <span class="settings-row__title">用户协议</span>
            <span class="chevron">›</span>
          </div>
          <div class="settings-row settings-row--link settings-row--last">
            <span class="settings-row__title">隐私协议</span>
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
            危险操作区
          </h2>
          <p class="settings-card__hint">以下操作会影响当前登录状态，请确认后再执行。</p>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__title">退出所有设备</span>
              <span class="settings-row__desc">让其他设备上的登录一并失效；当前页面也会退出并需要重新登录。</span>
            </div>
            <button type="button" class="btn btn--danger-outline">退出所有设备</button>
          </div>
          <div class="settings-row settings-row--last">
            <div class="settings-row__text">
              <span class="settings-row__title">退出登录</span>
            </div>
            <button type="button" class="btn btn--danger" @click="emit('logout')">退出登录</button>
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

.settings-top__back svg {
  width: 15px;
  height: 15px;
}

.settings-top__title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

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

.settings-anchors__group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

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
  background: #1b2f51;
  color: #699ef5;
  font-weight: 600;
  box-shadow: inset 2px 0 0 var(--td-brand-color);
}

.settings-anchors__link--danger {
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--mc-hairline);
  border-radius: 0 0 5px 5px;
  color: #f6685d;
}

.settings-anchors__link--danger:hover {
  color: #f6685d;
}

.settings-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.settings-card {
  background: var(--td-bg-color-container);
  border: 1px solid var(--mc-hairline);
  border-radius: 10px;
  padding: 20px 20px 8px;
}

.settings-card--danger {
  border-color: #7a2b2b;
}

.settings-card--danger .settings-card__title {
  color: #f6685d;
}

.settings-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.settings-card__title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 600;
}

.settings-card__title svg {
  width: 16px;
  height: 16px;
  flex: none;
}

.settings-card__hint {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--td-text-color-secondary);
}

.settings-card__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 10px 0 12px;
}

.settings-saved {
  font-size: 12px;
  color: #2ba471;
}

.settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 1px solid var(--mc-hairline);
}

.settings-row--last {
  border-bottom: 0;
}

.settings-row--link {
  cursor: pointer;
}

.settings-row__text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.settings-row__title {
  font-size: 14px;
}

.settings-row__desc {
  font-size: 12px;
  line-height: 1.5;
  color: var(--td-text-color-secondary);
}

.settings-row__value,
.settings-row__hint {
  font-size: 12px;
  color: var(--td-text-color-secondary);
  white-space: nowrap;
}

.segmented {
  display: inline-flex;
  padding: 2px;
  border-radius: 6px;
  background: var(--td-bg-color-secondarycontainer);
}

.segmented button {
  padding: 5px 12px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--td-text-color-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.segmented button.is-active {
  background: var(--td-brand-color);
  color: #fff;
}

.switch {
  width: 36px;
  height: 20px;
  flex: none;
  padding: 2px;
  border: 0;
  border-radius: 10px;
  background: #4a4a4a;
  cursor: pointer;
  transition: background 0.15s;
}

.switch.is-on {
  background: var(--td-brand-color);
}

.switch i {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.15s;
}

.switch.is-on i {
  transform: translateX(16px);
}

.size-input,
.text-input {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.size-input input,
.text-input {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--mc-hairline);
  border-radius: 5px;
  background: var(--td-bg-color-secondarycontainer);
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 13px;
  outline: 0;
}

.size-input input {
  width: 72px;
  text-align: right;
}

.text-input {
  width: 210px;
}

.size-input input:focus,
.text-input:focus {
  border-color: var(--td-brand-color);
}

.size-input span {
  font-size: 12px;
  color: var(--td-text-color-secondary);
}

.layout-tools {
  display: flex;
  align-items: center;
  gap: 12px;
}

.slider {
  width: 100%;
  margin: 6px 0 16px;
  accent-color: var(--td-brand-color);
}

.twofa-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.twofa-status {
  font-size: 12px;
  color: var(--td-text-color-secondary);
}

.btn {
  height: 30px;
  padding: 0 12px;
  border-radius: 5px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.btn--outline {
  border: 1px solid var(--td-component-border);
  background: transparent;
  color: var(--td-text-color-primary);
}

.btn--outline:hover {
  border-color: var(--td-brand-color);
}

.btn--primary {
  border: 0;
  background: var(--td-brand-color);
  color: #fff;
}

.btn--danger {
  border: 0;
  background: #d54941;
  color: #fff;
}

.btn--danger-outline {
  border: 1px solid #7a2b2b;
  background: transparent;
  color: #f6685d;
}

.session-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-bottom: 1px solid var(--mc-hairline);
}

.session-item__text {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.session-item__title {
  font-size: 13px;
  font-weight: 500;
}

.session-item__title em {
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 4px;
  background: #1b2f51;
  color: #699ef5;
  font-style: normal;
  font-size: 11px;
}

.session-item__meta {
  font-size: 11px;
  color: var(--td-text-color-secondary);
}

.chevron {
  font-size: 16px;
  color: var(--td-text-color-secondary);
}

.plugin-msg {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 12px;
  padding: 8px 10px;
  border-radius: 5px;
  background: var(--td-bg-color-secondarycontainer);
  font-size: 12px;
  color: var(--td-text-color-primary);
}

.plugin-empty {
  padding: 24px 0;
  text-align: center;
  font-size: 13px;
  color: var(--mc-text-faint);
}

.plugin-item {
  padding: 14px 0;
  border-top: 1px solid var(--mc-hairline);
}

.plugin-item__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.plugin-item__name {
  font-size: 14px;
  font-weight: 600;
}

.plugin-item__ver {
  margin-left: 8px;
  font-size: 12px;
  color: var(--td-text-color-secondary);
}

.plugin-item__badge {
  margin-left: 8px;
  padding: 1px 6px;
  border-radius: 4px;
  background: #4f2a1d;
  color: #e8935c;
  font-size: 11px;
}

.plugin-item__actions {
  display: flex;
  gap: 6px;
}

.plugin-item__desc,
.plugin-item__perms {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--td-text-color-secondary);
}
</style>
