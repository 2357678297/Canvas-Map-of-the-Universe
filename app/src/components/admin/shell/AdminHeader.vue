<template>
  <header class="admin-topbar" aria-label="后台顶栏">
    <div class="admin-topbar-brand">
      <span class="admin-page-title-icon" aria-hidden="true">⚙</span>
      <div>
        <h1 class="admin-page-title">后台管理</h1>
        <p class="admin-topbar-sub">系统配置与运行控制</p>
      </div>
    </div>
    <div class="admin-topbar-meta">
      <span class="admin-topbar-chip">{{ label }}</span>
      <span v-if="status === 'loading'" class="admin-topbar-loading" aria-live="polite">正在同步</span>
      <button v-else-if="status === 'error'" type="button" class="admin-topbar-retry" @click="$emit('retry')">重新加载</button>
      <span class="admin-topbar-note">{{ hint }}</span>
    </div>
  </header>
</template>

<script setup>
defineProps({
  label: { type: String, required: true },
  hint: { type: String, default: '' },
  status: { type: String, default: 'idle' },
})

defineEmits(['retry'])
</script>

<style scoped>
.admin-topbar{position:sticky;top:0;z-index:30;grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:58px;padding:9px 12px;border:1px solid var(--admin-line);border-radius:8px;background:var(--c-surface);box-shadow:0 6px 18px rgba(31,48,79,.05);backdrop-filter:blur(12px)}
.admin-topbar-brand{display:flex;align-items:center;gap:10px;min-width:0}
.admin-page-title-icon{display:grid;place-items:center;width:36px;height:36px;flex:0 0 auto;border-radius:7px;background:var(--admin-blue);color:#fff;font-size:17px}
.admin-page-title{display:block;margin:0;color:var(--admin-ink);font-family:inherit;font-size:18px;font-weight:760;letter-spacing:0;line-height:1.25}
.admin-topbar-sub{margin:2px 0 0;color:var(--admin-muted);font-size:11px;line-height:1.35}
.admin-topbar-meta{min-width:0;display:flex;align-items:center;justify-content:flex-end;gap:9px}
.admin-topbar-chip{display:inline-flex;align-items:center;min-height:26px;padding:0 9px;border-radius:5px;background:var(--admin-blue);color:#fff;font-size:11px;font-weight:750;white-space:nowrap}
.admin-topbar-note{max-width:460px;overflow:hidden;color:var(--admin-muted);font-size:10px;text-overflow:ellipsis;white-space:nowrap}
.admin-topbar-loading,.admin-topbar-retry{min-height:24px;padding:0 8px;border:1px solid var(--c-border);border-radius:5px;background:var(--c-surface-2);color:var(--c-accent-hi);font:700 10px inherit;white-space:nowrap}
.admin-topbar-loading::before{content:"";display:inline-block;width:7px;height:7px;margin-right:6px;border-radius:50%;background:var(--c-accent);animation:admin-load-pulse 1s ease-in-out infinite}
.admin-topbar-retry{cursor:pointer}.admin-topbar-retry:hover{border-color:var(--admin-blue);color:var(--admin-blue)}
@keyframes admin-load-pulse{50%{opacity:.35}}
@media(max-width:720px){.admin-topbar{position:static;align-items:flex-start}.admin-topbar-meta{align-items:flex-end}.admin-topbar-note,.admin-topbar-loading,.admin-topbar-retry{display:none}}
</style>
