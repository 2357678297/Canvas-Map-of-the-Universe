<template>
  <article class="lc-script" aria-label="逐镜脚本">
    <header>
      <span>逐镜脚本</span>
      <strong>{{ duration }}</strong>
    </header>
    <h4>{{ title }}</h4>
    <p v-if="theme" class="lc-script-theme">{{ theme }}</p>
    <ol>
      <li v-for="shot in shots" :key="shot.shotId || shot.order">
        <div class="lc-script-head">
          <b>镜头 {{ shot.order }}</b>
          <span>{{ shot.range }}</span>
        </div>
        <p v-if="shot.visual"><small>画面</small><span>{{ shot.visual }}</span></p>
        <p v-if="shot.dialogue"><small>台词</small><span>{{ shot.dialogue }}</span></p>
        <p v-if="shot.screenText"><small>字幕</small><span>{{ shot.screenText }}</span></p>
        <p v-if="shot.sound"><small>声音</small><span>{{ shot.sound }}</span></p>
        <p v-if="shot.transition"><small>转场</small><span>{{ shot.transition }}</span></p>
      </li>
    </ol>
  </article>
</template>
<script>
export default {
  name: 'LalangVideoScriptCard',
  props: {
    title: { type: String, default: '优化视频脚本' },
    theme: { type: String, default: '' },
    duration: { type: String, default: '' },
    shots: { type: Array, default: () => [] },
  },
}
</script>
<style scoped>
.lc-script{width:min(100%,430px);margin-top:9px;overflow:hidden;border:1px solid color-mix(in srgb, var(--ui-text,#172033) 12%, transparent);border-radius:var(--ui-radius-sm,8px);background:var(--ui-surface,#fff);color:var(--ui-text,#172033);font-size:var(--ui-font-small,12px)}
.lc-script>header{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:1px solid color-mix(in srgb, var(--ui-text,#172033) 10%, transparent);background:color-mix(in srgb, var(--ui-text,#172033) 4%, transparent)}
.lc-script>header span{font-size:var(--ui-font-label,13px);font-weight:700;color:var(--ui-link,var(--ui-action,#1D4ED8))}
.lc-script>header strong{font-size:var(--ui-font-small,12px);color:var(--ui-muted,#536173)}
.lc-script h4{margin:12px 12px 0;font-size:var(--ui-font-label,13px);line-height:1.4}
.lc-script-theme{margin:5px 12px 0;color:var(--ui-muted,#536173);font-size:var(--ui-font-small,12px);line-height:var(--ui-line-compact,1.4)}
.lc-script ol{max-height:430px;margin:10px 0 0;padding:0 12px 12px;overflow:auto;list-style:none}
.lc-script li{padding:11px 0;border-top:1px solid color-mix(in srgb, var(--ui-text,#172033) 10%, transparent)}
.lc-script-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:7px}
.lc-script-head b{font-size:var(--ui-font-label,13px)}
.lc-script-head span{color:var(--ui-subtle,#5C687A);font-size:var(--ui-font-micro,11px)}
.lc-script li p{display:grid;grid-template-columns:40px minmax(0,1fr);gap:7px;margin:6px 0 0;font-size:var(--ui-font-small,12px);line-height:var(--ui-line-compact,1.4)}
.lc-script li small{color:var(--ui-muted,#536173);font-size:var(--ui-font-micro,11px)}
</style>
