<template>
  <article class="lc-video" :class="'is-' + status" aria-live="polite">
    <header class="lc-video-head">
      <div class="lc-video-title">
        <span class="lc-video-mark" aria-hidden="true"></span>
        <div>
          <strong>{{ stage }}</strong>
          <span>{{ statusLabel }}</span>
        </div>
      </div>
      <strong class="lc-video-percent">{{ safeProgress }}<small>%</small></strong>
    </header>
    <div
      class="lc-video-progress"
      role="progressbar"
      aria-label="视频分析进度"
      :aria-valuenow="safeProgress"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <i :style="{ width: safeProgress + '%' }"></i>
    </div>
    <div class="lc-video-meta">
      <span class="lc-video-meta-mark" aria-hidden="true"></span>
      <p>{{ rangeText }}</p>
    </div>
    <div v-if="error" class="lc-video-error" role="alert">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8 14.2 13H1.8L8 1.8Z"/><path d="M8 5.3v3.3M8 11.1h.01"/></svg>
      <span>{{ error }}</span>
    </div>
    <footer>
      <span class="lc-video-footer-copy">{{ footerCopy }}</span>
      <button v-if="status === 'running'" type="button" @click.stop="$emit('cancel')">取消分析</button>
      <button v-else-if="showRetry" type="button" :class="{ primary: status === 'completed' }" @click.stop="$emit('retry')">{{ retryLabel }}</button>
    </footer>
  </article>
</template>
<script>
const STATUS_LABELS = {
  running: '进行中',
  failed: '需要重试',
  completed: '结果已就绪',
  cancelled: '已取消',
}

const FOOTER_COPY = {
  running: '分析过程中可取消',
  failed: '检查片段后再次运行',
  completed: '可以继续生成脚本',
  cancelled: '未产生分析结果',
}

export default {
  name: 'LalangVideoAnalysisCard',
  props: {
    status: { type: String, default: 'running' },
    stage: { type: String, default: '分析中' },
    progress: { type: [Number, String], default: 0 },
    rangeText: { type: String, default: '' },
    error: { type: String, default: '' },
    retryLabel: { type: String, default: '重新分析' },
    showRetry: { type: Boolean, default: false },
  },
  emits: ['cancel', 'retry'],
  computed: {
    safeProgress() {
      return Math.max(0, Math.min(100, Math.round(Number(this.progress) || 0)))
    },
    statusLabel() {
      return STATUS_LABELS[this.status] || '等待处理'
    },
    footerCopy() {
      return FOOTER_COPY[this.status] || '等待分析开始'
    },
  },
}
</script>
<style scoped>
.lc-video{width:min(100%,420px);padding:14px 15px;border:1px solid color-mix(in srgb,var(--ui-text,#172033) 12%,transparent);border-radius:12px;background:var(--ui-surface,#fff);color:var(--ui-text,#172033);font-size:var(--ui-font-small,12px);box-shadow:0 6px 18px color-mix(in srgb,var(--ui-text,#172033) 6%,transparent);transition:border-color .2s ease,box-shadow .2s ease}
.lc-video.is-running{border-color:color-mix(in srgb,var(--ui-action,#1D4ED8) 30%,var(--ui-border,#D7DDE6));box-shadow:0 7px 20px color-mix(in srgb,var(--ui-action,#1D4ED8) 10%,transparent)}
.lc-video.is-failed{border-color:color-mix(in srgb,var(--ui-danger,#B42318) 34%,var(--ui-border,#D7DDE6));background:color-mix(in srgb,var(--ui-danger,#B42318) 3%,var(--ui-surface,#fff))}
.lc-video.is-completed{border-color:color-mix(in srgb,var(--ui-success,#067647) 30%,var(--ui-border,#D7DDE6));background:color-mix(in srgb,var(--ui-success,#067647) 3%,var(--ui-surface,#fff))}
.lc-video.is-cancelled{opacity:.78}
.lc-video-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.lc-video-title{display:flex;align-items:center;min-width:0;gap:10px}
.lc-video-title>div{display:flex;flex-direction:column;min-width:0;gap:2px}
.lc-video-title strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--ui-font-label,13px);line-height:1.25}
.lc-video-title span:not(.lc-video-mark){color:var(--ui-muted,#536173);font-size:var(--ui-font-micro,11px);line-height:1.25}
.lc-video-mark{position:relative;display:inline-flex;flex:0 0 10px;width:10px;height:10px;border-radius:50%;background:var(--ui-action,#1D4ED8);box-shadow:0 0 0 4px color-mix(in srgb,var(--ui-action,#1D4ED8) 12%,transparent)}
.lc-video.is-running .lc-video-mark:after{content:'';position:absolute;inset:-4px;border:1px solid color-mix(in srgb,var(--ui-action,#1D4ED8) 42%,transparent);border-radius:inherit;animation:lc-video-pulse 1.5s ease-out infinite}
.lc-video.is-failed .lc-video-mark{background:var(--ui-danger,#B42318);box-shadow:0 0 0 4px color-mix(in srgb,var(--ui-danger,#B42318) 12%,transparent)}
.lc-video.is-completed .lc-video-mark{background:var(--ui-success,#067647);box-shadow:0 0 0 4px color-mix(in srgb,var(--ui-success,#067647) 12%,transparent)}
.lc-video.is-cancelled .lc-video-mark{background:var(--ui-muted,#536173);box-shadow:0 0 0 4px color-mix(in srgb,var(--ui-muted,#536173) 12%,transparent)}
.lc-video-percent{flex:0 0 auto;color:var(--ui-link,var(--ui-action,#1D4ED8));font-size:18px;font-variant-numeric:tabular-nums;line-height:1;font-weight:750}
.lc-video-percent small{margin-left:1px;font-size:11px;font-weight:700}
.lc-video.is-failed .lc-video-percent{color:var(--ui-danger,#B42318)}
.lc-video.is-completed .lc-video-percent{color:var(--ui-success,#067647)}
.lc-video.is-cancelled .lc-video-percent{color:var(--ui-muted,#536173)}
.lc-video-progress{height:8px;margin:15px 0 11px;overflow:hidden;border-radius:99px;background:color-mix(in srgb,var(--ui-text,#172033) 10%,transparent)}
.lc-video-progress i{display:block;height:100%;border-radius:inherit;background:var(--ui-action,#1D4ED8);transition:width .35s ease}
.lc-video.is-failed .lc-video-progress i{background:var(--ui-danger,#B42318)}
.lc-video.is-completed .lc-video-progress i{background:var(--ui-success,#067647)}
.lc-video.is-cancelled .lc-video-progress i{background:var(--ui-muted,#536173)}
.lc-video-meta{display:flex;align-items:flex-start;gap:7px;min-width:0;color:var(--ui-muted,#536173)}
.lc-video-meta-mark{width:6px;height:6px;flex:0 0 6px;margin-top:5px;border-radius:50%;background:color-mix(in srgb,var(--ui-muted,#536173) 62%,transparent)}
.lc-video-meta p{min-width:0;margin:0;font-size:var(--ui-font-small,12px);line-height:var(--ui-line-compact,1.4);overflow-wrap:anywhere}
.lc-video-error{display:flex;align-items:flex-start;gap:7px;margin-top:11px;padding:8px 9px;border:1px solid color-mix(in srgb,var(--ui-danger,#B42318) 20%,transparent);border-radius:8px;background:color-mix(in srgb,var(--ui-danger,#B42318) 7%,transparent);color:var(--ui-danger,#B42318);font-size:var(--ui-font-small,12px);line-height:1.4}
.lc-video-error svg{width:15px;height:15px;flex:0 0 15px;margin-top:1px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.lc-video footer{display:flex;align-items:center;justify-content:flex-end;gap:10px;min-height:36px;margin-top:13px}
.lc-video-footer-copy{margin-right:auto;color:var(--ui-subtle,#5C687A);font-size:var(--ui-font-micro,11px);line-height:1.3}
.lc-video button{min-height:36px;padding:0 12px;border:1px solid color-mix(in srgb,var(--ui-text,#172033) 16%,transparent);border-radius:8px;background:var(--ui-surface-raised,#fff);color:var(--ui-text,#172033);font-size:var(--ui-font-small,12px);font-weight:650;cursor:pointer;transition:background .16s ease,border-color .16s ease,transform .16s ease}
.lc-video button:hover{border-color:var(--ui-action,#1D4ED8);background:color-mix(in srgb,var(--ui-action,#1D4ED8) 7%,var(--ui-surface-raised,#fff))}
.lc-video button:active{transform:translateY(1px)}
.lc-video button:focus-visible{outline:2px solid var(--ui-action,#1D4ED8);outline-offset:2px}
.lc-video button.primary{border-color:var(--ui-action,#1D4ED8);background:var(--ui-action,#1D4ED8);color:var(--ui-on-action,#fff)}
.lc-video button.primary:hover{border-color:color-mix(in srgb,var(--ui-action,#1D4ED8) 84%,var(--ui-text,#172033));background:color-mix(in srgb,var(--ui-action,#1D4ED8) 84%,var(--ui-text,#172033))}
@keyframes lc-video-pulse{0%{opacity:.75;transform:scale(.75)}100%{opacity:0;transform:scale(1.4)}}
@media (max-width:420px){.lc-video{padding:13px}.lc-video-footer-copy{max-width:150px}.lc-video-percent{font-size:17px}}
@media (prefers-reduced-motion:reduce){.lc-video,.lc-video-progress i,.lc-video button{transition:none}.lc-video.is-running .lc-video-mark:after{animation:none}}
</style>
