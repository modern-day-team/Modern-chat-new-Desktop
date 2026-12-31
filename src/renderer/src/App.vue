<script setup lang="ts">
import { onMounted, ref } from 'vue'
import TitleBar from './components/TitleBar.vue'
import AuthScene from './components/AuthScene.vue'
import AuthView from './components/AuthView.vue'
import ChatView from './views/ChatView.vue'
import SettingsView from './views/SettingsView.vue'
import { api, isAuthFailure, type User } from './api'

const coreVersion = ref<string | null>(null)
const coreReady = ref<boolean>(false)
const authenticated = ref(false)
const page = ref<'chat' | 'settings'>('chat')
const currentUser = ref<User | null>(null)

const bridge = window.modernChat

onMounted(async () => {
  try {
    coreVersion.value = await bridge.coreVersion()
    coreReady.value = (await bridge.coreInit()) === 0
  } catch {
    coreVersion.value = null
  }

  try {
    const session = await bridge.getSession()
    if (session?.token) {
      currentUser.value = (await api.me()) as unknown as User
      authenticated.value = true
      await bridge.wsStart()
    }
  } catch (err) {
    if (isAuthFailure(err)) {
      await bridge.setSession(null)
    }
  }
})

async function handleLogout() {
  try {
    await api.logout()
  } catch {
    // 服务端登出失败也清理本地会话
  }
  await bridge.setSession(null)
  await bridge.wsStop()
  currentUser.value = null
  authenticated.value = false
  page.value = 'chat'
}
</script>

<template>
  <div class="shell">
    <TitleBar />
    <div class="content">
      <AuthScene v-if="!authenticated" />
      <AuthView v-if="!authenticated" @authenticated="authenticated = true" />
      <ChatView
        v-else-if="page === 'chat'"
        :user="currentUser"
        @logout="handleLogout"
        @open-settings="page = 'settings'"
      />
      <SettingsView
        v-else
        @back="page = 'chat'"
        @logout="handleLogout"
      />
    </div>
  </div>
</template>

<style scoped>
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
</style>
