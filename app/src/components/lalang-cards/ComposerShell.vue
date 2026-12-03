<template>
  <div class="lc-composer">
    <slot />
  </div>
</template>
<script>
export default { name: 'LalangComposerShell' }
</script>
<style scoped>
.lc-composer{
  display:flex;
  flex-direction:column;
  align-items:stretch;
}
.lc-composer:not(.agent-composer-shell){
  gap:8px;
  padding:var(--card-pad, 8px 12px);
  border-radius:var(--ui-radius-lg, 20px);
  border:1px solid color-mix(in srgb, var(--ui-text,#172033) 12%, transparent);
  background:var(--ui-surface,#fff);
  color:var(--ui-text,#172033);
  box-shadow:0 12px 32px color-mix(in srgb, var(--ui-text,#172033) 10%, transparent);
}
.lc-composer :slotted(.lc-composer-row){display:flex;align-items:center;justify-content:flex-end;gap:8px}
.lc-composer :slotted(.lc-chip){
  height:30px;padding:0 12px;border-radius:999px;
  border:1px solid color-mix(in srgb, var(--ui-text,#172033) 12%, transparent);
  background:transparent;color:var(--ui-muted,#637083);font-size:12px;
}
.lc-composer :slotted(.lc-send){
  width:34px;height:34px;border:0;border-radius:10px;
  background:var(--ui-action,#2563EB);color:#fff;font-size:14px;cursor:pointer;
}
</style>
