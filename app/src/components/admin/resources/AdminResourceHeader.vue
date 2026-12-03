<template>
  <header class="resource-workspace-header">
    <div class="resource-config-block">
      <AdminStatusBadge :status="workspace?.storage?.valid ? 'ready' : 'warning'" :label="workspace?.storage?.valid ? 'OSS 正常' : '本地兼容存储'" />
    </div>
    <label class="resource-global-search">
      <span aria-hidden="true">⌕</span>
      <input :value="search" placeholder="模型 ID、供应商、渠道或协议..." @input="$emit('update:search', $event.target.value)" />
    </label>
    <div class="resource-header-actions">
      <button type="button" class="resource-btn secondary" @click="$emit('migration')">迁移中心</button>
      <button type="button" class="resource-btn primary" @click="$emit('create-supplier')"><span aria-hidden="true">+</span> 新增供应商</button>
    </div>
  </header>
</template>

<script setup>
import AdminStatusBadge from './AdminStatusBadge.vue'

defineProps({
  workspace: { type: Object, default: null },
  search: { type: String, default: '' },
})
defineEmits(['update:search', 'migration', 'create-supplier'])
</script>
