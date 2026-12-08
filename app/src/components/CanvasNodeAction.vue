<template>
  <span class="canvas-node-action-box" :data-no-tip="!tooltip || undefined">
    <button
      type="button"
      class="canvas-node-action"
      :class="[`node-action--${tone}`, `node-action--${size}`]"
      :aria-label="label"
      :aria-description="detail || undefined"
      :title="tooltip ? undefined : [label, detail].filter(Boolean).join(' · ')"
      v-bind="$attrs"
    >
      <svg v-if="icon" class="canvas-node-glyph" aria-hidden="true"><use :href="`#wc-icon-${icon}`" /></svg>
      <slot />
    </button>
    <span v-if="tooltip" class="canvas-node-action-tip" aria-hidden="true">
      <strong>{{ label }}</strong><small v-if="detail">{{ detail }}</small>
    </span>
  </span>
</template>

<script setup>
defineOptions({ inheritAttrs: false })
defineProps({
  icon: { type: String, default: '' },
  label: { type: String, required: true },
  detail: { type: String, default: '' },
  tone: { type: String, default: 'normal' },
  size: { type: String, default: 'icon' },
  tooltip: { type: Boolean, default: true },
})
</script>
