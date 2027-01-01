<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { resolveAvatarUrl } from '../../api/avatar'
import defaultAvatar from '../../assets/default-avatar.svg'

const props = withDefaults(
  defineProps<{
    name?: string
    src?: string | null
    color?: string
    size?: number
    online?: boolean
  }>(),
  { name: '?', src: '', color: 'var(--td-brand-color)', size: 32, online: false }
)

const imageFailed = ref(false)
const url = computed(() => resolveAvatarUrl(props.src) || defaultAvatar)
const initial = computed(() => props.name?.trim()?.charAt(0)?.toUpperCase() || '?')

watch(url, () => { imageFailed.value = false })
</script>

<template>
  <div
    class="avatar"
    :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.45)}px` }"
  >
    <img
      v-if="url && !imageFailed"
      class="avatar__img"
      :src="url"
      :alt="name"
      draggable="false"
      referrerpolicy="no-referrer"
      @error="imageFailed = true"
    />
    <span v-else class="avatar__initial" :style="{ background: color }">{{ initial }}</span>
    <span v-if="online" class="avatar__dot" />
  </div>
</template>

<style scoped>
.avatar {
  position: relative;
  flex: none;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  user-select: none;
  overflow: visible;
}

.avatar__img {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  object-fit: cover;
  display: block;
  background: var(--td-bg-color-secondarycontainer);
}

.avatar__initial {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
}

.avatar__dot {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #2ba471;
  border: 2px solid var(--td-bg-color-container);
}
</style>
