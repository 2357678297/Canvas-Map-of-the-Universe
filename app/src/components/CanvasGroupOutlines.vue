<template>
  <div
    v-for="outline in outlines"
    :key="outline.id"
    class="canvas-group-outline"
    :class="{ selected: outline.selected }"
    :style="outline.style"
    :data-group-id="outline.id"
  >
    <span>{{ outline.title }}</span>
  </div>
</template>

<script setup>
defineProps({
  outlines: { type: Array, default: () => [] },
})
</script>
