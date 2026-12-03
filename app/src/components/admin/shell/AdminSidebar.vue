<template>
  <aside class="admin-side-rail" :class="{ 'is-collapsed': collapsed }" aria-label="后台管理导航">
    <div class="admin-rail-card">
      <div class="admin-rail-brand">
        <span class="admin-rail-mark" aria-hidden="true">W</span>
        <span class="admin-rail-brand-copy"><b>WalAngX</b><small>后台控制台</small></span>
      </div>
      <span class="admin-rail-eyebrow">管理模块</span>
      <nav class="admin-rail-nav">
        <button
          v-for="item in items"
          :key="item.id"
          type="button"
          :class="{ on: activeGroup === item.id }"
          :title="collapsed ? `${item.label} · ${item.hint}` : undefined"
          :aria-current="activeGroup === item.id ? 'page' : undefined"
          @click="$emit('select', item.id)"
        >
          <span class="admin-rail-ico" aria-hidden="true">{{ item.icon }}</span>
          <span class="admin-rail-copy"><b>{{ item.label }}</b><small>{{ item.hint }}</small></span>
        </button>
      </nav>
    </div>
  </aside>
</template>

<script setup>
defineProps({
  activeGroup: { type: String, required: true },
  items: { type: Array, required: true },
  collapsed: { type: Boolean, default: false },
})

defineEmits(['select'])
</script>

<style scoped>
.admin-side-rail{position:sticky;top:calc(var(--nav-h, 64px) + 12px);z-index:8;align-self:start}
.admin-rail-card{display:flex;flex-direction:column;padding:10px;border:1px solid var(--c-border-soft);border-radius:var(--c-radius);background:var(--c-surface)}
.admin-rail-brand{display:flex;align-items:center;gap:10px;padding:6px 6px 12px;margin-bottom:6px;border-bottom:1px solid var(--c-border-soft)}
.admin-rail-mark{flex:none;width:30px;height:30px;display:grid;place-items:center;border-radius:9px;background:linear-gradient(135deg,var(--c-accent),var(--c-accent));color:var(--c-on-accent);font-size:14px;font-weight:800;box-shadow:0 4px 12px -3px rgba(59,130,246,.6)}
.admin-rail-brand-copy{min-width:0;display:grid}
.admin-rail-brand-copy b{color:var(--c-text);font-size:14px;font-weight:700;letter-spacing:.2px}
.admin-rail-brand-copy small{color:var(--c-faint);font-size:10px;letter-spacing:.6px}
.admin-rail-eyebrow{display:block;margin:6px 8px 8px;color:var(--c-faint);font-size:10px;font-weight:600;letter-spacing:1.2px}
.admin-rail-nav{display:grid;gap:3px}
.admin-rail-card button{position:relative;width:100%;min-height:46px;display:grid;grid-template-columns:28px minmax(0,1fr);align-items:center;gap:10px;padding:7px 10px;border:0;border-radius:8px;background:transparent;color:var(--c-muted);font-family:inherit;text-align:left;cursor:pointer;transition:background-color .14s ease,color .14s ease}
.admin-rail-card button:hover{background:var(--c-surface-3);color:var(--c-text)}
.admin-rail-card button:active{transform:translateY(1px)}
.admin-rail-card button.on{background:var(--c-accent-wash);color:var(--c-accent-hi)}
.admin-rail-card button.on::before{content:"";position:absolute;left:-10px;top:50%;width:3px;height:22px;border-radius:0 4px 4px 0;background:var(--c-accent);transform:translateY(-50%)}
.admin-rail-ico{width:28px;height:28px;display:grid;place-items:center;border-radius:7px;color:var(--c-faint);font-size:14px}
.admin-rail-card button:hover .admin-rail-ico{color:var(--c-text)}
.admin-rail-card button.on .admin-rail-ico{color:var(--c-accent-hi)}
.admin-rail-copy{min-width:0;display:grid;gap:1px}
.admin-rail-copy b{color:inherit;font-size:13px;font-weight:600}
.admin-rail-copy small{overflow:hidden;color:var(--c-faint);font-size:10.5px;text-overflow:ellipsis;white-space:nowrap}
.admin-rail-card button.on .admin-rail-copy small{color:color-mix(in srgb,var(--c-accent-hi) 70%,var(--c-muted))}

/* 折叠：只保留图标，悬停用 title 提示 */
.is-collapsed .admin-rail-card{padding:10px 6px;align-items:center}
.is-collapsed .admin-rail-brand{padding:4px 0 10px;justify-content:center}
.is-collapsed .admin-rail-brand-copy,.is-collapsed .admin-rail-eyebrow,.is-collapsed .admin-rail-copy{display:none}
.is-collapsed .admin-rail-card button{grid-template-columns:28px;justify-content:center;padding:7px 0}
.is-collapsed .admin-rail-card button.on::before{left:-6px}

@media(max-width:1100px){
  .admin-side-rail{position:static}
  .admin-rail-brand,.admin-rail-eyebrow{display:none}
  .admin-rail-nav{display:flex;gap:4px;width:100%;overflow-x:auto;padding-bottom:2px}
  .admin-rail-card button{min-width:156px}
  .admin-rail-card button.on::before{display:none}
  .is-collapsed .admin-rail-copy{display:grid}
}
@media(max-width:720px){.admin-rail-card button{min-width:0;width:auto;flex:0 0 auto;padding:6px 10px}.admin-rail-copy small{display:none}.admin-rail-copy b{font-size:12px;white-space:nowrap}}
</style>
