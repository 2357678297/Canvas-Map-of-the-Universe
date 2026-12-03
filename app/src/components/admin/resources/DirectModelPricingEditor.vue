<template>
  <div class="direct-pricing">
    <section v-for="side in sides" :key="side" class="direct-price-side">
      <strong>{{ side === 'supplier' ? '供应商成本 · 元' : '用户收费 · 积分' }}</strong>
      <template v-if="states[side].supported">
        <div v-if="supportsTokenPricing" class="direct-billing-unit" role="group" :aria-label="`${side === 'supplier' ? '供应商成本' : '用户收费'}计费单位`">
          <button type="button" :aria-pressed="states[side].token" @click="setBillingUnit(side, true)">按 Token</button>
          <button type="button" :aria-pressed="!states[side].token" @click="setBillingUnit(side, false)">单次请求</button>
        </div>
        <div v-if="states[side].token" class="direct-token-fields">
          <label v-for="field in tokenFields" :key="field.key"><span>{{ field.label }} / 1K Token</span><input v-model.number="states[side][field.key]" type="number" min="0" step="0.0001" @input="update" /></label>
        </div>
        <template v-else>
          <label class="direct-base"><span>{{ supportsTokenPricing ? '每次请求' : '默认价格 / ' + unit(states[side]) }} · {{ side === 'supplier' ? '元' : '积分' }}</span><input v-model.number="states[side].amount" type="number" min="0" step="0.0001" @input="update" /></label>
          <div v-for="(row, index) in states[side].rows" :key="index" class="direct-price-row">
            <select v-model="row.field" :aria-label="`${side} 规则 ${index + 1} 条件`" @change="row.value = options[row.field][0]; update()"><option v-for="(label, field) in fields" :key="field" :value="field">{{ label }}</option></select>
            <select v-model="row.value" :aria-label="`${side} 规则 ${index + 1} 值`" @change="update"><option v-for="value in Array.from(new Set([row.value, ...options[row.field]]))" :key="value" :value="value">{{ value }}</option></select>
            <label><span>价格 / {{ unit(states[side]) }}</span><input v-model.number="row.amount" type="number" min="0" step="0.01" @input="update" /></label>
            <button type="button" :aria-label="`删除${side}价格规则 ${index + 1}`" @click="states[side].rows.splice(index, 1); update()">×</button>
          </div>
          <button v-if="['image', 'video'].includes(category)" type="button" class="direct-add" :disabled="states[side].rows.length >= 10" @click="add(side)">＋ 添加价格条件</button>
          <small v-if="supportsTokenPricing">每次请求按填写的固定价格计费，不随 Token 用量变化。</small>
          <small v-else>{{ states[side].quantity ? `填写每${unit(states[side])}单价；总价仅按数量计算。` : '现有规则按单次请求收取固定总价。' }}条件命中时使用该行完整价格，不叠加；多条命中取第一条。</small>
        </template>
      </template>
      <div v-else class="direct-legacy"><p>{{ states[side].reason }}</p><button type="button" @click="reset(side)">重新设置价格</button></div>
    </section>
    <p v-if="error" class="direct-error" role="alert">{{ error }}</p>
  </div>
</template>
<script setup>
import { reactive, ref, watch, computed } from 'vue'
import { readDirectPricingRule, buildDirectPricingRule, defaultDirectPricingRule } from '../../../../shared/direct-model-pricing.js'
const props = defineProps({ modelValue: { type: Object, required: true }, category: { type: String, default: 'image' }, scope: { type: String, default: 'both' } })
const emit = defineEmits(['update:modelValue', 'validity'])
const states = reactive({}), error = ref('')
const sides = computed(() => props.scope === 'both' ? ['supplier', 'user'] : [props.scope])
const supportsTokenPricing = computed(() => ['reasoning', 'multimodal'].includes(props.category))
const fields = { resolution: '分辨率', quality: '质量', ratio: '比例' }
const options = computed(() => ({ resolution: props.category === 'video' ? ['480p','720p','1080p','4K'] : ['1K','2K','4K'], quality: ['low','medium','high'], ratio: ['1:1','16:9','9:16','4:3','3:4'] }))
const tokenFields = [{ key: 'inputPer1k', label: '输入' }, { key: 'outputPer1k', label: '输出' }, { key: 'cachedPer1k', label: '缓存' }]
let lastEmitted = ''
watch(() => [props.modelValue, props.category, props.scope], () => {
  const fingerprint = JSON.stringify(props.modelValue)
  if (fingerprint === lastEmitted) return
  for (const side of sides.value) states[side] = readDirectPricingRule(props.modelValue[side], props.category)
  error.value = ''; emit('validity', true)
}, { immediate: true, deep: true })
function unit(state) { return !state.quantity ? '请求' : props.category === 'image' ? '张' : props.category === 'video' ? '条视频' : '次' }
function setBillingUnit(side, token) {
  const state = states[side]
  if (state.token === token) return
  state.token = token
  if (!token) { state.rows = []; state.quantity = true }
  update()
}
function update() {
  try { const value = { ...props.modelValue }; for (const side of sides.value) value[side] = buildDirectPricingRule(states[side]); lastEmitted = JSON.stringify(value); error.value = ''; emit('update:modelValue', value); emit('validity', true) }
  catch (e) { error.value = e.message; emit('validity', false) }
}
function add(side) { states[side].rows.push({ field: 'resolution', value: options.value.resolution.find(value => !states[side].rows.some(row => row.field === 'resolution' && row.value === value)) || options.value.resolution[0], amount: states[side].amount }); update() }
function reset(side) { states[side] = readDirectPricingRule(defaultDirectPricingRule(props.category), props.category); update() }
</script>
<style scoped>
.direct-billing-unit{display:flex;gap:4px;justify-self:start;padding:3px;border:1px solid var(--c-border-soft);border-radius:9px;background:var(--c-surface-2)}.direct-pricing .direct-billing-unit button{padding:4px 12px;border-color:transparent}.direct-pricing .direct-billing-unit button[aria-pressed="true"]{color:var(--c-text);border-color:var(--c-accent);font-weight:600}
.direct-pricing{display:grid;gap:16px;min-width:0}.direct-price-side{display:grid;gap:8px;min-width:0}.direct-price-side strong{font-size:12px;color:var(--c-text)}.direct-price-side label{display:grid;gap:5px;min-width:0;font-size:11px;color:var(--c-muted)}.direct-pricing input,.direct-pricing select{width:100%;min-width:0;box-sizing:border-box;min-height:36px;border:1px solid var(--c-border-soft);border-radius:7px;background:var(--c-surface-2);color:var(--c-text);padding:6px 8px;font:inherit}.direct-price-row{display:grid;grid-template-columns:1fr 1fr 1.2fr 28px;gap:6px;align-items:end}.direct-token-fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.direct-pricing button{min-height:36px;background:transparent;border:1px solid var(--c-border-soft);border-radius:7px;color:var(--c-muted);cursor:pointer}.direct-add{justify-self:start;padding:4px 10px}.direct-price-side small{font-size:11px;line-height:1.5;color:var(--c-muted)}.direct-error{color:var(--c-danger);font-size:12px}.direct-legacy{font-size:12px;color:var(--c-muted)}.direct-pricing :is(input,select,button):focus-visible{outline:2px solid var(--c-accent);outline-offset:2px}
@media(max-width:600px){.direct-price-row{grid-template-columns:1fr 1fr 28px}.direct-price-row label{grid-column:1/3;grid-row:2}.direct-price-row button{grid-column:3;grid-row:1/3}.direct-pricing :is(input,select,button){min-height:44px}.direct-token-fields{grid-template-columns:1fr}}
</style>
