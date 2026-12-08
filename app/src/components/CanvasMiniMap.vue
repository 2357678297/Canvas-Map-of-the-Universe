<template>
  <div
    class="canvas-mini-map"
    data-sg-surface="soft"
    role="button"
    tabindex="0"
    aria-label="画布小地图，点击定位"
    @pointerdown.stop.prevent="emit('pointer-down', $event)"
    @pointermove.stop.prevent="emit('pointer-move', $event)"
    @pointerup.stop.prevent="emit('pointer-up', $event)"
    @pointercancel.stop.prevent="emit('pointer-up', $event)"
    @keydown.enter.prevent="emit('keydown', $event)"
    @keydown.space.prevent="emit('keydown', $event)"
  >
    <span class="canvas-mini-map-label">画布地图</span>
    <div class="canvas-mini-map-stage">
      <span
        v-for="item in items"
        :key="item.id"
        class="canvas-mini-map-item"
        :class="item.kind"
        :style="item.style"
      ><img v-if="item.previewUrl && !item.kind.includes('map-video')" :src="item.previewUrl" alt="" loading="lazy" decoding="async" /><video v-else-if="item.previewUrl" :src="item.previewUrl" alt="" muted playsinline preload="metadata"></video></span>
      <span ref="viewportEl" class="canvas-mini-map-viewport" :style="viewportStyle"></span>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'

defineProps({
  items: { type: Array, default: () => [] },
  viewportStyle: { type: Object, default: null },
})
const emit = defineEmits(['pointer-down', 'pointer-move', 'pointer-up', 'keydown'])
const viewportEl = ref(null)
// 暴露视口指示器元素：父组件在相机 RAF 帧里直接写样式保持 60fps 平滑。
defineExpose({ el: viewportEl })
</script>
