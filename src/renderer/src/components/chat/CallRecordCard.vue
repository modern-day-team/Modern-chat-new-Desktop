<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../i18n'
import { formatCallDuration, type CallRecord } from '../../api/callRecord'

const props = defineProps<{ record: CallRecord; route: string; light?: boolean }>()
const emit = defineEmits<{ open: [] }>()

const label = computed(() => props.record.mediaType === 'video' ? t('desktop.videoCallRecord') : t('desktop.voiceCallRecord'))
const duration = computed(() => formatCallDuration(props.record.seconds))
</script>

<template>
  <button
    type="button"
    class="callcard"
    :class="{ 'is-light': light }"
    @click="emit('open')"
  >
    <span class="callcard__icon">
      <svg v-if="record.mediaType === 'video'" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="2.5" y="6" width="13" height="12" rx="2.2" stroke="currentColor" stroke-width="1.7" />
        <path d="m15.5 10 6-3.2v10.4l-6-3.2" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
      </svg>
      <svg v-else viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M6.5 4.5 9 7l-1.5 2a11 11 0 0 0 7.5 7.5L17 15l2.5 2.5-2 2.5c-6.5-.5-12-6-12.5-12.5l2.5-3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
      </svg>
    </span>
    <span class="callcard__body">
      <span class="callcard__title">{{ label }}</span>
      <span class="callcard__route">{{ route }}</span>
      <span class="callcard__duration">{{ t('desktop.callDuration', { duration }) }}</span>
    </span>
  </button>
</template>

<style scoped>
.callcard {
  display: flex;
  align-items: center;
  gap: 11px;
  max-width: 100%;
  padding: 10px 14px;
  border: 1px solid var(--td-component-stroke, #3a3f47);
  border-radius: 10px;
  background: var(--td-bg-color-container);
  color: var(--td-text-color-primary);
  text-align: left;
  font: inherit;
  cursor: pointer;
  transition: background-color 0.15s, border-color 0.15s;
}
.callcard:hover {
  background: var(--td-bg-color-container-hover);
  border-color: var(--td-brand-color);
}
/* 自己发出的通话卡片：与蓝色文字气泡同底色，深浅主题下都保持白字高对比 */
.callcard.is-light {
  background: var(--td-brand-color);
  border-color: var(--td-brand-color);
  color: #fff;
}
.callcard.is-light:hover {
  background: var(--brand-hover);
  border-color: var(--brand-hover);
}

.callcard__icon {
  width: 36px;
  height: 36px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--td-brand-color);
  color: #fff;
}
.callcard__icon svg { width: 19px; height: 19px; }

.callcard__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.callcard__title { font-size: 13.5px; font-weight: 600; }
.callcard__route {
  font-size: 12px;
  color: var(--mc-text-faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 260px;
}
.callcard__duration { font-size: 12px; color: var(--mc-text-faint); }
.callcard.is-light .callcard__route,
.callcard.is-light .callcard__duration { color: rgba(255, 255, 255, 0.82); }
</style>
