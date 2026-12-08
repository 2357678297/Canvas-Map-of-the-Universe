<template>
  <div ref="el" class="canvas-node-bar" :data-node-bar="kind" role="group" :aria-label="label">
    <slot />
  </div>
</template>

<script setup>
import { ref } from 'vue'

defineProps({
  kind: { type: String, required: true },
  label: { type: String, required: true },
})
const el = ref(null)
defineExpose({ el })
</script>
