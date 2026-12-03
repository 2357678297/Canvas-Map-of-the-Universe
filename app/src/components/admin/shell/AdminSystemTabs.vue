<template>
  <nav class="admin-system-tabs" aria-label="系统运维分区">
    <div class="admin-system-tablist" role="tablist" aria-label="系统运维视图">
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        role="tab"
        :aria-selected="activeSection === item.id"
        :class="{ on: activeSection === item.id }"
        @click="$emit('select', item.id)"
      >{{ item.label }}</button>
    </div>
    <span class="admin-system-tab-status" aria-live="polite">{{ status === 'loading' ? '同步中' : hint }}</span>
  </nav>
</template>

<script setup>
defineProps({
  activeSection: { type: String, required: true },
  hint: { type: String, default: '' },
  items: { type: Array, required: true },
  status: { type: String, default: 'idle' },
})

defineEmits(['select'])
</script>

<style scoped>
.admin-system-tabs{position:sticky;top:72px;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:14px;margin:0 0 10px;padding:7px 9px;border:1px solid var(--admin-line);border-radius:8px;background:var(--c-surface);box-shadow:0 5px 14px rgba(31,48,79,.05);backdrop-filter:blur(10px)}
.admin-system-tablist{display:flex;align-items:center;gap:3px;min-width:0;overflow-x:auto;scrollbar-width:none}.admin-system-tablist::-webkit-scrollbar{display:none}
.admin-system-tablist button{min-width:max-content;min-height:32px;padding:0 11px;border:0;border-radius:6px;background:transparent;color:var(--c-muted);font:720 11px inherit;cursor:pointer;transition:background-color .14s ease,color .14s ease}
.admin-system-tablist button:hover{background:var(--c-surface-2);color:var(--admin-blue)}
.admin-system-tablist button.on{background:var(--admin-blue);color:#fff}
.admin-system-tab-status{flex:0 0 auto;color:var(--admin-muted);font-size:10px;white-space:nowrap}
@media(max-width:720px){.admin-system-tabs{position:static;align-items:flex-start;flex-direction:column;gap:6px}.admin-system-tablist{width:100%}.admin-system-tab-status{padding-left:4px}}
</style>
