<template>
  <div class="resource-drawer-footer">
    <button type="button" class="resource-btn secondary" @click="$emit('cancel')">取消</button>
    <button type="submit" class="resource-btn primary" :disabled="busy">
      {{ busy ? '保存中...' : label }}
    </button>
  </div>
</template>

<script setup>
defineProps({
  busy: { type: Boolean, default: false },
  label: { type: String, default: '校验并保存' },
})

defineEmits(['cancel'])
</script>
