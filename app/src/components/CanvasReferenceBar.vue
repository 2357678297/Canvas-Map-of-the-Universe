<template>
  <CanvasNodeBar kind="reference" :label="`参考素材，共 ${total} 项`" class="canvas-reference-bar">
    <span class="node-bar-caption" aria-hidden="true">参考 {{ total }}</span>
    <div class="canvas-reference-rail" @wheel="scrollReferences">
      <CanvasNodeAction
        v-for="item in images"
        :key="item.linkId"
        size="thumbnail"
        :label="`移除参考图 ${item.index}`"
        :tooltip="false"
        :class="{ 'is-mentioned': mentioned.includes(item.index - 1) }"
        @click.stop="emit('remove', item.linkId)"
      >
        <img v-if="item.url" :src="item.url" alt="" draggable="false" @error="emit('image-error', item)" />
        <svg v-else class="canvas-node-glyph" aria-hidden="true"><use href="#wc-icon-image" /></svg>
        <span class="canvas-reference-index" aria-hidden="true">{{ item.index }}</span>
      </CanvasNodeAction>
      <CanvasNodeAction
        v-for="item in videos"
        :key="item.linkId"
        size="thumbnail"
        :label="`移除参考视频 ${item.index}`"
        :tooltip="false"
        @click.stop="emit('remove', item.linkId)"
      >
        <video v-if="item.url" :src="item.url" muted preload="metadata"></video>
        <svg v-else class="canvas-node-glyph" aria-hidden="true"><use href="#wc-icon-video-prompt" /></svg>
        <span class="canvas-reference-index" aria-hidden="true">{{ item.index }}</span>
      </CanvasNodeAction>
      <CanvasNodeAction
        v-for="item in info"
        :key="item.linkId"
        icon="info"
        size="label"
        :label="`移除信息：${item.title || '自由信息'}`"
        :detail="item.text || ''"
        :tooltip="false"
        @click.stop="emit('remove', item.linkId)"
      >
        <span class="canvas-reference-info" aria-hidden="true">{{ item.title || '自由信息' }}</span>
        <svg class="canvas-node-glyph" aria-hidden="true"><use href="#wc-icon-close" /></svg>
      </CanvasNodeAction>
    </div>
  </CanvasNodeBar>
</template>

<script setup>
import { computed } from 'vue'
import CanvasNodeBar from './CanvasNodeBar.vue'
import CanvasNodeAction from './CanvasNodeAction.vue'

const props = defineProps({
  images: { type: Array, default: () => [] },
  videos: { type: Array, default: () => [] },
  info: { type: Array, default: () => [] },
  mentioned: { type: Array, default: () => [] },
})
const emit = defineEmits(['remove', 'image-error'])
const total = computed(() => props.images.length + props.videos.length + props.info.length)
function scrollReferences(event) {
  const rail = event.currentTarget
  if (event.ctrlKey || event.deltaX || rail.scrollWidth <= rail.clientWidth) return
  event.preventDefault()
  rail.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rail.clientWidth : 1)
}
</script>
