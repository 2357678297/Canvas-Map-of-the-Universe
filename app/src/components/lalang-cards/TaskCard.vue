<template>
  <article class="lc-task" :class="'is-' + status">
    <header class="lc-task-head">
      <strong>{{ title }}</strong>
      <span class="lc-task-state">{{ statusLabel }}</span>
    </header>
    <div v-if="inputs.length" class="lc-task-inputs" @pointerdown="$emit('inputs-pointerdown', $event)">
      <span v-for="item in inputs" :key="item.label + (item.name || '')" class="lc-task-input">
        <img v-if="item.previewUrl && !item.previewFailed" :src="item.previewUrl" :alt="item.label || ''" @error="$emit('preview-error', item)" />
        <span v-else class="lc-task-fallback">IMG</span>
        <b>{{ item.label }}</b>
        <small>{{ item.role }}</small>
      </span>
    </div>
    <p v-if="localEditCount" class="lc-task-edit">局部编辑 · 已框选 {{ localEditCount }} 个区域</p>
    <p v-if="instruction" class="lc-task-ins">{{ instruction }}</p>
    <div v-if="editable" class="lc-task-opts">
      <label class="lc-task-opt lc-task-opt-wide"><small>生成模型</small>
        <select :value="modelId" :disabled="busy" @change="$emit('update-options', { modelId: $event.target.value })">
          <option v-if="!modelOptions.some(item => item.id === modelId)" :value="modelId" disabled>请选择可用模型</option>
          <option v-for="item in modelOptions" :key="item.id" :value="item.id">{{ item.label }}</option>
        </select>
      </label>
      <label class="lc-task-opt"><small>比例</small>
        <select :value="ratio" :disabled="busy" @change="$emit('update-options', { ratio: $event.target.value })">
          <option v-if="!ratioChoices.includes(ratio)" :value="ratio" disabled>{{ ratio }}（当前不支持）</option>
          <option v-for="item in ratioChoices" :key="item" :value="item">{{ item === 'auto' ? (mode === 'generate' ? '由模型决定' : '保持原图') : item }}</option>
        </select>
      </label>
      <label class="lc-task-opt"><small>分辨率</small>
        <select :value="resolution" :disabled="busy" @change="$emit('update-options', { resolution: $event.target.value })">
          <option v-if="!resolutionChoices.includes(resolution)" :value="resolution" disabled>{{ resolution }}（当前不支持）</option>
          <option v-for="item in resolutionChoices" :key="item" :value="item">{{ item }}</option>
        </select>
      </label>
      <label class="lc-task-opt"><small>数量</small>
        <select :value="count" :disabled="busy" @change="$emit('update-options', { count: Number($event.target.value) })">
          <option v-if="!countChoices.includes(count)" :value="count" disabled>{{ count }} 张（当前不支持）</option>
          <option v-for="item in countChoices" :key="item" :value="item">{{ item }} 张</option>
        </select>
      </label>
    </div>
    <div v-else-if="meta.length" class="lc-task-meta">
      <span v-for="row in meta" :key="row.label"><small>{{ row.label }}</small><b>{{ row.value }}</b></span>
    </div>
    <p v-if="editable && localEditCount" class="lc-task-ins">局部编辑每次支持 1 张</p>
    <p v-if="editable && modelUnavailable" class="lc-task-error" role="alert">{{ modelOptions.length ? '原模型当前不可用，请重新选择模型。' : '当前没有可用于此任务的模型，请联系管理员配置。' }}</p>
    <p v-if="error" class="lc-task-error" role="alert">{{ error }}</p>
    <p v-if="editable && configurationError && configurationError !== error" class="lc-task-error" role="alert">{{ configurationError }}</p>
    <footer v-if="billing || status === 'confirmation_required'" class="lc-task-foot">
      <span>{{ billing || (status === 'confirmation_required' ? '确认后才会提交并结算' : '') }}</span>
      <div v-if="status === 'confirmation_required'" class="lc-task-btns">
        <button type="button" :disabled="busy" @pointerdown.stop @click.stop="$emit('cancel')">取消</button>
        <button type="button" class="primary" :disabled="busy || modelUnavailable || Boolean(configurationError)" @pointerdown.stop @click.stop="$emit('confirm')">确认生成</button>
      </div>
    </footer>
  </article>
</template>
<script>
const LABELS = {
  confirmation_required: '待确认',
  submitted: '已提交',
  awaiting_details: '待补充',
  cancelled: '已取消',
}
export default {
  name: 'LalangTaskCard',
  props: {
    title: { type: String, default: '参考图生成任务' },
    status: { type: String, default: 'confirmation_required' },
    mode: { type: String, default: 'generate' },
    instruction: { type: String, default: '' },
    billing: { type: String, default: '' },
    error: { type: String, default: '' },
    localEditCount: { type: Number, default: 0 },
    busy: { type: Boolean, default: false },
    inputs: { type: Array, default: () => [] },
    meta: { type: Array, default: () => [] },
    editable: { type: Boolean, default: false },
    modelOptions: { type: Array, default: () => [] },
    modelId: { type: String, default: '' },
    modelUnavailable: { type: Boolean, default: false },
    ratio: { type: String, default: 'auto' },
    resolution: { type: String, default: '1K' },
    count: { type: Number, default: 1 },
    countChoices: { type: Array, default: () => [1, 2, 3, 4] },
    ratioChoices: { type: Array, default: () => [] },
    resolutionChoices: { type: Array, default: () => [] },
    configurationError: { type: String, default: '' },
  },
  emits: ['cancel', 'confirm', 'inputs-pointerdown', 'preview-error', 'update-options'],
  computed: {
    statusLabel() { return LABELS[this.status] || this.status },
  },
}
</script>
<style scoped>
.lc-task{padding:12px;border:1px solid color-mix(in srgb, var(--ui-text,#172033) 12%, transparent);border-radius:var(--ui-radius-sm,8px);background:var(--ui-surface,#fff);color:var(--ui-text,#172033);font-size:var(--card-type,14px);line-height:var(--card-leading,1.65);max-width:min(520px,100%)}
.lc-task-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.lc-task-head strong{font-size:var(--ui-font-label,13px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lc-task-state{flex:0 0 auto;padding:2px 7px;border-radius:5px;background:color-mix(in srgb, var(--ui-action,#1D4ED8) 16%, transparent);color:var(--ui-link,var(--ui-action,#1D4ED8));font-size:var(--ui-font-notice,13px);font-weight:750}
.lc-task.is-submitted .lc-task-state{background:color-mix(in srgb, var(--ui-success,#067647) 14%, transparent);color:var(--ui-success,#067647)}
.lc-task.is-cancelled{opacity:.82}
.lc-task.is-cancelled .lc-task-state{background:color-mix(in srgb, var(--ui-muted,#536173) 14%, transparent);color:var(--ui-muted,#536173)}
.lc-task-inputs{display:flex;gap:6px;margin-top:8px;overflow-x:auto;scrollbar-width:none;cursor:grab}
.lc-task-inputs::-webkit-scrollbar{display:none}
.lc-task-input{position:relative;flex:0 0 var(--card-thumb,76px);width:var(--card-thumb,76px);border-radius:8px;overflow:hidden;background:color-mix(in srgb, var(--ui-text,#172033) 6%, transparent)}
.lc-task-input img,.lc-task-fallback{display:block;width:100%;aspect-ratio:1;object-fit:cover}
.lc-task-fallback{display:flex;align-items:center;justify-content:center;font-size:var(--ui-font-micro,11px);color:var(--ui-muted,#536173)}
.lc-task-input b,.lc-task-input small{display:block;padding:0 4px;font-size:var(--ui-font-small,12px)}
.lc-task-ins,.lc-task-edit{margin:8px 0 0;font-size:var(--ui-font-small,12px);line-height:var(--ui-line-body,1.55);color:var(--ui-muted,#536173)}
.lc-task-edit{padding:6px 8px;border-radius:7px;background:color-mix(in srgb, var(--ui-action,#1D4ED8) 10%, transparent);color:var(--ui-link,var(--ui-action,#1D4ED8))}
.lc-task-opts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:8px}
.lc-task-opt{display:flex;flex-direction:column;min-width:0;padding:7px;border-radius:6px;background:color-mix(in srgb, var(--ui-text,#172033) 5%, transparent)}
.lc-task-opt-wide{grid-column:1 / -1}
.lc-task-opt small{color:var(--ui-muted,#536173);font-size:var(--ui-font-small,12px)}
.lc-task-opt select{margin-top:3px;min-height:30px;width:100%;padding:0 6px;border:1px solid color-mix(in srgb, var(--ui-text,#172033) 14%, transparent);border-radius:6px;background:var(--ui-surface,#fff);color:var(--ui-text,#172033);font-size:var(--ui-font-small,12px)}
.lc-task-opt select:disabled{opacity:.55}
.lc-task-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:8px}
.lc-task-meta span{display:flex;flex-direction:column;min-width:0;padding:7px;border-radius:6px;background:color-mix(in srgb, var(--ui-text,#172033) 5%, transparent)}
.lc-task-meta small{color:var(--ui-muted,#536173);font-size:var(--ui-font-small,12px)}
.lc-task-meta b{margin-top:3px;overflow-wrap:anywhere;font-size:var(--ui-font-small,12px)}
.lc-task-error{margin:8px 0 0;padding-left:8px;border-left:3px solid var(--ui-danger,#B42318);color:var(--ui-danger,#B42318);font-size:var(--ui-font-small,12px);line-height:var(--ui-line-compact,1.4)}
.lc-task-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;font-size:var(--ui-font-small,12px);color:var(--ui-muted,#536173)}
.lc-task-btns{display:flex;gap:6px}
.lc-task-btns button{flex:0 0 auto;min-width:48px;min-height:32px;padding:0 8px;border:1px solid color-mix(in srgb, var(--ui-text,#172033) 14%, transparent);border-radius:7px;background:transparent;color:var(--ui-text,#172033);font-size:var(--ui-font-small,12px);white-space:nowrap}
.lc-task-btns button:disabled{opacity:.55}
.lc-task-btns .primary{border-color:var(--ui-action,#1D4ED8);background:var(--ui-action,#1D4ED8);color:var(--ui-on-action,#fff)}
</style>
