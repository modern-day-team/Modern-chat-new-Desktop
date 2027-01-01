<script setup lang="ts">
import { t } from '../../i18n'
import { onMounted, onUnmounted, ref } from 'vue'
import MediaDownloadButton from './MediaDownloadButton.vue'

const props = defineProps<{ url: string; name: string; light?: boolean }>()
const emit = defineEmits<{ open: [] }>()

const src = ref(props.url)
let unsubscribe: (() => void) | null = null

onMounted(async () => {
  const resolved = await window.modernChat.mediaResolve(props.url)
  if (resolved.localUrl) src.value = resolved.localUrl
  else void window.modernChat.mediaCache(props.url)

  unsubscribe = window.modernChat.onMediaCached(({ url, localUrl }) => {
    if (url === props.url && localUrl) src.value = localUrl
  })
})

onUnmounted(() => unsubscribe?.())
</script>

<template>
  <div class="cimg">
    <img
      class="cimg__img"
      :src="src"
      :alt="name"
      referrerpolicy="no-referrer"
      :title="t('desktop.imagePreview')"
      @click="emit('open')"
    />
    <MediaDownloadButton :url="url" :name="name" :light="light" />
  </div>
</template>

<style scoped>
.cimg { position: relative; display: inline-block; line-height: 0; }
.cimg__img {
  display: block;
  max-width: 320px;
  max-height: 220px;
  border-radius: 8px;
  object-fit: cover;
  cursor: zoom-in;
  transition: filter 0.15s;
}
.cimg__img:hover { filter: brightness(1.08); }
</style>
