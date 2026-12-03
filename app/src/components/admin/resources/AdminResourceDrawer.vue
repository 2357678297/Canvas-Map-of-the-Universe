<template>
  <Teleport to="body">
    <div v-if="open" class="resource-drawer-layer" @mousedown.self="$emit('close')">
      <aside class="resource-drawer" role="dialog" aria-modal="true" :aria-label="title">
        <header>
          <div>
            <span>{{ eyebrow }}</span>
            <h2>{{ title }}</h2>
          </div>
          <button type="button" class="resource-icon-button" title="关闭" aria-label="关闭" @click="$emit('close')">x</button>
        </header>
        <div class="resource-drawer-body"><slot /></div>
        <footer v-if="$slots.footer"><slot name="footer" /></footer>
      </aside>
    </div>
  </Teleport>
</template>

<script setup>
defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  eyebrow: { type: String, default: '资源配置' },
})
defineEmits(['close'])
</script>
