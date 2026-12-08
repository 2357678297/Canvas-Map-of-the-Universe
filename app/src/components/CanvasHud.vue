<template>
  <div class="canvas-hud" role="group" aria-label="画布视图" data-sg-surface="soft" data-sg-track data-sg-optics :style="hudStyle" @pointerdown.stop @wheel.stop>
    <button type="button" class="canvas-hud-btn canvas-history-btn" :disabled="!canUndo" title="撤销上一步操作" aria-label="撤销上一步操作" @click="emit('undo')"><span class="sg-legacy-label">↶</span><svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11h10a5 5 0 0 1 0 10h-3M4 11l5-5m-5 5 5 5"/></svg></button>
    <button type="button" class="canvas-hud-btn canvas-history-btn" :disabled="!canRedo" title="重做上一步操作" aria-label="重做上一步操作" @click="emit('redo')"><span class="sg-legacy-label">↷</span><svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11H10a5 5 0 0 0 0 10h3m7-10-5-5m5 5-5 5"/></svg></button>
    <button type="button" class="canvas-hud-btn" title="缩小" aria-label="缩小" @click="emit('zoom-out')"><span class="sg-legacy-label">−</span><svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg></button>
    <span class="canvas-hud-zoom">{{ zoomPct }}%</span>
    <button type="button" class="canvas-hud-btn" title="放大" aria-label="放大" @click="emit('zoom-in')"><span class="sg-legacy-label">+</span><svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-7-7v14"/></svg></button>
    <button type="button" class="canvas-hud-btn wide" title="适应全部" aria-label="适应全部" @click="emit('fit')"><span class="sg-legacy-label">适应</span><svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/><rect x="9" y="9" width="6" height="6" rx="1"/></svg></button>
    <button type="button" class="canvas-hud-btn wide" title="重置视图" aria-label="重置视图" @click="emit('reset')"><span class="sg-legacy-label">重置</span><svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11a8 8 0 1 1 2 6.4M4 5v6h6"/></svg></button>
    <button
      type="button"
      class="canvas-hud-btn wide canvas-hud-prompt-info"
      :class="{ on: promptInfoPinned }"
      role="switch"
      aria-label="常显提示词卡信息"
      :aria-checked="promptInfoPinned"
      :title="promptInfoPinned ? '提示词卡信息：始终显示' : '提示词卡信息：悬停显示'"
      @keydown.space.stop
      @keyup.space.stop
      @click="emit('toggle-prompt-info')"
    >
      <span class="sg-legacy-label" aria-hidden="true">信息</span>
      <svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5m0-8h.01"/></svg>
    </button>
    <button
      type="button"
      class="canvas-grid-snap"
      :class="{ on: snap }"
      role="switch"
      aria-label="网格吸附"
      :aria-checked="snap"
      :title="snap ? '网格吸附已开启' : '网格吸附已关闭'"
      @click="emit('toggle-snap')"
    >
      <span class="canvas-grid-snap-track sg-legacy-label" aria-hidden="true"><i></i></span>
      <span class="canvas-grid-snap-label sg-legacy-label">网格吸附</span>
      <svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h4v7a3 3 0 0 0 6 0V6h4v7a7 7 0 0 1-14 0V6Zm0 4h4m6 0h4"/></svg>
    </button>
    <button type="button" class="canvas-hud-btn wide" :class="{ on: miniMap }" :aria-pressed="miniMap" title="显示或隐藏小地图" aria-label="小地图" @click="emit('toggle-map')"><span class="sg-legacy-label">地图</span><svg class="sg-ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2V6Zm6-2v14m6-12v14"/></svg></button>
  </div>
</template>

<script setup>
defineProps({
  canUndo: { type: Boolean, default: false },
  canRedo: { type: Boolean, default: false },
  zoomPct: { type: Number, default: 100 },
  snap: { type: Boolean, default: false },
  promptInfoPinned: { type: Boolean, default: false },
  miniMap: { type: Boolean, default: false },
  hudStyle: { type: Object, default: null },
})
const emit = defineEmits(['undo', 'redo', 'zoom-out', 'zoom-in', 'fit', 'reset', 'toggle-snap', 'toggle-map', 'toggle-prompt-info'])
</script>

<style scoped>
.canvas-hud-prompt-info:focus-visible {
  outline: 2px solid var(--ui-focus, var(--canvas-ui-accent, currentColor));
  outline-offset: 1px;
}
</style>
