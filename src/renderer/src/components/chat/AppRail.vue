<script setup lang="ts">
import { ref } from 'vue'
import logo from '../../assets/logo.png'

const emit = defineEmits<{ logout: []; openSettings: [] }>()
const menuOpen = ref(false)
</script>

<template>
  <nav class="app-rail">
    <div class="app-rail__top">
      <button type="button" class="app-rail__avatar" title="账号" @click="menuOpen = !menuOpen">
        <img :src="logo" alt="" width="32" height="32" />
        <i class="app-rail__online" />
      </button>
      <div v-if="menuOpen" class="app-rail__menu">
        <button type="button" @click="menuOpen = false; emit('logout')">退出登录</button>
      </div>
    </div>

    <div class="app-rail__nav">
      <button type="button" class="app-rail__btn is-active" title="聊天" aria-label="聊天">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M20 11.5a7.5 7.5 0 0 1-11.2 6.5L4 19.5l1.5-4.3A7.5 7.5 0 1 1 20 11.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
        </svg>
      </button>
      <button type="button" class="app-rail__btn" title="联系人" aria-label="联系人">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="8" r="3.5" stroke="currentColor" stroke-width="1.7" />
          <path d="M5 19.5c0-3.4 3.1-5.8 7-5.8s7 2.4 7 5.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
        </svg>
      </button>
      <button type="button" class="app-rail__btn" title="通知" aria-label="通知">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M18 9a6 6 0 0 0-12 0c0 5-2 6-2 6h16s-2-1-2-6Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
          <path d="M10 19a2 2 0 0 0 4 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
        </svg>
      </button>
      <button type="button" class="app-rail__btn" title="收藏" aria-label="收藏">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m12 4 2.5 5.1 5.6.8-4.05 3.95.96 5.6L12 16.6l-5.01 2.65.96-5.6L3.9 9.9l5.6-.8L12 4Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
        </svg>
      </button>
    </div>

    <div class="app-rail__bottom">
      <button type="button" class="app-rail__btn" title="设置" aria-label="设置" @click="emit('openSettings')">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.7" />
          <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
        </svg>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.app-rail {
  width: 56px;
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 12px 0;
  background: var(--td-bg-color-container);
  border-right: 1px solid var(--mc-hairline);
}

.app-rail__top,
.app-rail__nav,
.app-rail__bottom {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.app-rail__nav {
  flex: 1;
  margin-top: 6px;
}

.app-rail__bottom {
  width: 100%;
  padding-top: 8px;
  border-top: 1px solid var(--mc-hairline);
}

.app-rail__avatar {
  position: relative;
  padding: 0;
  border: 0;
  background: none;
  border-radius: 50%;
  cursor: pointer;
  line-height: 0;
}

.app-rail__avatar img {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: #fff;
}

.app-rail__online {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #2ba471;
  border: 2px solid var(--td-bg-color-container);
}

.app-rail__menu {
  position: absolute;
  top: 52px;
  left: 8px;
  z-index: 10;
  min-width: 110px;
  padding: 4px;
  background: var(--td-bg-color-secondarycontainer);
  border: 1px solid var(--td-component-border);
  border-radius: 8px;
  box-shadow: 0 10px 28px -14px #000000a0;
}

.app-rail__menu button {
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 5px;
  background: none;
  color: var(--td-text-color-primary);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.app-rail__menu button:hover {
  background: var(--td-bg-color-container);
}

.app-rail__btn {
  width: 40px;
  height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--td-text-color-primary);
  opacity: 0.72;
  cursor: pointer;
}

.app-rail__btn svg {
  width: 20px;
  height: 20px;
}

.app-rail__btn:hover {
  background: var(--td-bg-color-secondarycontainer);
  opacity: 1;
}

.app-rail__btn.is-active {
  background: var(--td-brand-color);
  color: #fff;
  opacity: 1;
}
</style>
