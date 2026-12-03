<template>
  <div class="canvas-hud" :style="hudStyle" @pointerdown.stop @wheel.stop>
    <button type="button" class="canvas-hud-btn canvas-history-btn" :disabled="!canUndo" title="撤销上一步操作" aria-label="撤销上一步操作" @click="emit('undo')">↶</button>
    <button type="button" class="canvas-hud-btn canvas-history-btn" :disabled="!canRedo" title="重做上一步操作" aria-label="重做上一步操作" @click="emit('redo')">↷</button>
    <button type="button" class="canvas-hud-btn" title="缩小" @click="emit('zoom-out')">−</button>
    <span class="canvas-hud-zoom">{{ zoomPct }}%</span>
    <button type="button" class="canvas-hud-btn" title="放大" @click="emit('zoom-in')">+</button>
    <button type="button" class="canvas-hud-btn wide" title="适应全部" @click="emit('fit')">适应</button>
    <button type="button" class="canvas-hud-btn wide" title="重置视图" @click="emit('reset')">重置</button>
    <button
      type="button"
      class="canvas-grid-snap"
      :class="{ on: snap }"
      role="switch"
      :aria-checked="snap"
      :title="snap ? '网格吸附已开启' : '网格吸附已关闭'"
      @click="emit('toggle-snap')"
    >
      <span class="canvas-grid-snap-track" aria-hidden="true"><i></i></span>
      <span class="canvas-grid-snap-label">网格吸附</span>
    </button>
    <button type="button" class="canvas-hud-btn wide" :class="{ on: miniMap }" title="显示或隐藏小地图" @click="emit('toggle-map')">地图</button>
  </div>
</template>

<script setup>
defineProps({
  canUndo: { type: Boolean, default: false },
  canRedo: { type: Boolean, default: false },
  zoomPct: { type: Number, default: 100 },
  snap: { type: Boolean, default: false },
  miniMap: { type: Boolean, default: false },
  hudStyle: { type: Object, default: null },
})
const emit = defineEmits(['undo', 'redo', 'zoom-out', 'zoom-in', 'fit', 'reset', 'toggle-snap', 'toggle-map'])
</script>
