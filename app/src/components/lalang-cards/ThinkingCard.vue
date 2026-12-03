<template>
  <details class="lc-think" :class="{ 'is-streaming': streaming }" open>
    <summary>
      <i></i>{{ streaming ? '正在思考…' : '思考过程' }}
      <small>{{ wordCount }} 字</small>
    </summary>
    <div class="lc-think-body">{{ text }}</div>
  </details>
</template>
<script>
export default {
  name: 'LalangThinkingCard',
  props: {
    text: { type: String, default: '' },
    streaming: { type: Boolean, default: false },
  },
  computed: {
    wordCount() { return String(this.text || '').length },
  },
}
</script>
<style scoped>
.lc-think{margin:0 0 6px;border:1px solid color-mix(in srgb, var(--ui-border-strong,#718096) 38%, transparent);border-radius:var(--ui-radius-md,12px);background:color-mix(in srgb, var(--ui-muted,#536173) 7%, var(--ui-surface,#fff));overflow:hidden;color:var(--ui-text,#172033)}
.lc-think summary{display:flex;align-items:center;gap:6px;min-height:36px;padding:6px 10px;font-size:var(--ui-font-label,13px);font-weight:650;color:var(--ui-muted,#536173);cursor:pointer;user-select:none;list-style:none}
.lc-think summary i{width:7px;height:7px;border-radius:50%;background:var(--ui-muted,#536173);flex:none}
.lc-think.is-streaming summary i{background:var(--ui-action,#1D4ED8);animation:lcThinkPulse 1s ease-in-out infinite}
.lc-think.is-streaming summary{color:var(--ui-action,#1D4ED8)}
.lc-think summary small{margin-left:auto;color:var(--ui-subtle,#5C687A);font-size:var(--ui-font-micro,11px);font-weight:400}
.lc-think-body{padding:9px 12px 11px;font-size:var(--card-type,14px);line-height:var(--card-leading,1.65);color:var(--ui-text,#172033);white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow-y:auto;border-top:1px dashed color-mix(in srgb, var(--ui-border,#D7DDE6) 70%, transparent)}
@keyframes lcThinkPulse{0%,100%{opacity:.35}50%{opacity:1}}
</style>
