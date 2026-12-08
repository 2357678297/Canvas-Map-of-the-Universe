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
      <slot />
    </section>
  </Teleport>
</template>

<script setup>
import { ref } from 'vue'
import { useCanvasAnchoredPanel } from '../composables/useCanvasAnchoredPanel.js'

defineOptions({ inheritAttrs: false })
const props = defineProps({
  label: { type: String, required: true },
  anchor: { required: true },
  viewport: { required: true },
})
const emit = defineEmits(['close'])
const panel = ref(null)
useCanvasAnchoredPanel(panel, () => props.anchor, () => props.viewport)
</script>
