<script setup lang="ts">
import { t } from '../i18n'

const emit = defineEmits<{ choose: ['zh-CN' | 'en-US'] }>()
</script>

<template>
  <div class="lang-gate">
    <div class="lang-gate__card">
      <div class="lang-gate__mark">
        <img src="../assets/logo.png" alt="" width="56" height="56" />
      </div>
      <h1 class="lang-gate__title">{{ t('desktop.languageGateTitle') }}</h1>
      <p class="lang-gate__sub">{{ t('desktop.languageGateSub') }}</p>
      <p class="lang-gate__hint">{{ t('desktop.languageGateHint') }}</p>
      <div class="lang-gate__options">
        <button type="button" class="lang-gate__option" @click="emit('choose', 'zh-CN')">
          <span class="lang-gate__option-main">简体中文</span>
          <span class="lang-gate__option-sub">Chinese (Simplified)</span>
        </button>
        <button type="button" class="lang-gate__option" @click="emit('choose', 'en-US')">
          <span class="lang-gate__option-main">English</span>
          <span class="lang-gate__option-sub">英语</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lang-gate {
  height: 100%;
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--td-bg-color-page);
}

.lang-gate__card {
  width: 420px;
  max-width: 100%;
  padding: 36px 32px 32px;
  border: 1px solid var(--mc-hairline);
  border-radius: 18px;
  background: var(--td-bg-color-container);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.24);
  text-align: center;
}

.lang-gate__mark {
  width: 72px;
  height: 72px;
  margin: 0 auto 20px;
  display: grid;
  place-items: center;
  border-radius: 20px;
  background: linear-gradient(145deg, #e8f0ff, #cfe0ff);
  box-shadow: 0 8px 24px rgba(38, 103, 212, 0.2);
}

.lang-gate__title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  color: var(--td-text-color-primary);
}

.lang-gate__sub {
  margin: 6px 0 0;
  font-size: 17px;
  font-weight: 500;
  color: var(--td-text-color-secondary);
}

.lang-gate__hint {
  margin: 14px 0 24px;
  font-size: 12px;
  color: var(--mc-text-faint);
}

.lang-gate__options {
  display: grid;
  gap: 10px;
}

.lang-gate__option {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 13px 16px;
  border: 1px solid var(--mc-hairline);
  border-radius: 12px;
  background: var(--td-bg-color-secondarycontainer);
  color: var(--td-text-color-primary);
  font: inherit;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, transform 0.15s;
}

.lang-gate__option:hover {
  border-color: var(--td-brand-color);
  background: var(--mc-active-bg);
  transform: translateY(-1px);
}

.lang-gate__option-main {
  font-size: 15px;
  font-weight: 600;
}

.lang-gate__option-sub {
  font-size: 12px;
  color: var(--td-text-color-secondary);
}
</style>
