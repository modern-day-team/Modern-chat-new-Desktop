<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { t } from '../i18n'

const message = ref('')
const logPath = ref('')
const logDir = ref('')

function openFolder(): void {
  void window.modernChat.errorOpenFolder()
}
function quit(): void {
  void window.modernChat.errorQuit()
}

onMounted(async () => {
  try {
    const info = await window.modernChat.errorInfo()
    message.value = info.message || ''
    logPath.value = info.logPath || ''
    logDir.value = info.logDir || ''
  } catch {
    message.value = '无法读取错误信息'
  }
})
</script>

<template>
  <div class="err-dialog">
    <header class="err-dialog__bar">
      <span class="err-dialog__title">Modern Chat Desktop</span>
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6" />
        <path d="M12 7.5v5.5M12 16.5h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      </svg>
    </header>

    <div class="err-dialog__body">
      <p class="err-dialog__lead">{{ t('desktop.errorLead') }}</p>
      <pre class="err-dialog__message">{{ message }}</pre>
      <p class="err-dialog__log">{{ t('desktop.errorLogFile') }}<span :title="logPath">{{ logPath }}</span></p>
    </div>

    <footer class="err-dialog__ops">
      <button type="button" class="err-dialog__btn is-primary" @click="openFolder">
        {{ t('desktop.errorOpenFolder') }}
      </button>
      <button type="button" class="err-dialog__btn" @click="quit">
        {{ t('common.confirm') }}
      </button>
    </footer>
  </div>
</template>

<style scoped>
.err-dialog { height: 100vh; display: flex; flex-direction: column; background: var(--td-bg-color-page); color: var(--td-text-color-primary); }
.err-dialog__bar { height: 40px; flex: none; display: flex; align-items: center; justify-content: space-between; padding: 0 14px; background: var(--td-bg-color-container); border-bottom: 1px solid var(--mc-hairline); -webkit-app-region: drag; }
.err-dialog__title { font-size: 12px; color: var(--mc-text-faint); }
.err-dialog__bar svg { width: 16px; height: 16px; color: #e34d59; }
.err-dialog__body { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; padding: 18px 20px 10px; overflow: hidden; }
.err-dialog__lead { margin: 0; font-size: 14px; font-weight: 600; }
.err-dialog__message { flex: 1; min-height: 0; margin: 0; padding: 10px 12px; border: 1px solid var(--mc-hairline); border-radius: 7px; background: var(--td-bg-color-container); color: var(--td-text-color-primary); font: 12px/1.55 Consolas, 'Courier New', monospace; overflow: auto; white-space: pre-wrap; word-break: break-word; }
.err-dialog__log { margin: 0; font-size: 12px; color: var(--mc-text-faint); display: flex; flex-direction: column; gap: 3px; }
.err-dialog__log span { color: var(--td-brand-color); word-break: break-all; }
.err-dialog__ops { flex: none; display: flex; justify-content: flex-end; gap: 10px; padding: 10px 20px 18px; }
.err-dialog__btn { padding: 7px 18px; border: 1px solid var(--td-component-stroke); border-radius: 6px; background: transparent; color: var(--td-text-color-primary); font: inherit; font-size: 13px; cursor: pointer; }
.err-dialog__btn:hover { border-color: var(--td-brand-color); }
.err-dialog__btn.is-primary { border-color: var(--td-brand-color); background: var(--td-brand-color); color: #fff; }
.err-dialog__btn.is-primary:hover { filter: brightness(1.08); }
</style>
