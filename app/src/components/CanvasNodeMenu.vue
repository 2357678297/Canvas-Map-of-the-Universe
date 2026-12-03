<template>
  <div
    class="canvas-node-menu"
    :style="{ left: menu.left + 'px', top: menu.top + 'px' }"
    @pointerdown.stop
    @wheel.stop
    @dblclick.stop
  >
    <span class="canvas-node-menu-title">添加到画布</span>
    <button
      v-for="node in entries"
      :key="node.type"
      type="button"
      class="canvas-node-menu-item"
      @click.stop="emit('choose', node.type)"
    >
      <span class="canvas-node-menu-icon" :class="node.iconClass">
        <svg aria-hidden="true"><use :href="`#wc-icon-${node.icon}`" /></svg>
      </span>
      <span><strong>{{ node.title }}</strong><small>{{ node.description }}</small></span>
    </button>
  </div>
</template>

<script setup>
defineProps({
  menu: { type: Object, required: true },
  entries: { type: Array, default: () => [] },
})
const emit = defineEmits(['choose'])
</script>
