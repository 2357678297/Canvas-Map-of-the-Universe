<template>
  <Teleport to="body">
    <section
      ref="panel"
      class="canvas-video-settings"
      role="dialog"
      :aria-label="label"
      tabindex="-1"
      v-bind="$attrs"
      @pointerdown.stop
      @click.stop
      @dblclick.stop
      @keydown.stop
      @keydown.esc.prevent="emit('close')"
      @keyup.space.stop
    >
      <header class="pc-params-head">
        <strong>生成参数</strong>
        <button type="button" aria-label="收起参数" @click="emit('close')">×</button>
      </header>
      <div class="pc-params-layout">
        <section class="pc-param-model-pane" aria-label="视频模型">
          <h3>模型</h3>
          <div ref="modelList" class="pc-param-model-options">
            <slot name="models" />
          </div>
        </section>
        <section class="pc-param-values" aria-label="视频参数">
          <slot />
        </section>
      </div>
    </section>
  </Teleport>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { useCanvasAnchoredPanel } from '../composables/useCanvasAnchoredPanel.js'

defineOptions({ inheritAttrs: false })
const props = defineProps({
  label: { type: String, required: true },
  anchor: { required: true },
  viewport: { required: true },
})
const emit = defineEmits(['close'])
const panel = ref(null)
const modelList = ref(null)
useCanvasAnchoredPanel(panel, () => props.anchor, () => props.viewport)

onMounted(() => {
  modelList.value?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' })
})
</script>
