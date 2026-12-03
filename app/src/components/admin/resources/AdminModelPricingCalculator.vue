<template>
  <div class="pricing-mini-calculator">
    <div class="pmc-head">
      <div>
        <strong>计费快捷试算</strong>
        <small>成本价 · 用户售价公式 · 实时毛利率预测</small>
      </div>
      <div class="pmc-tabs" role="tablist">
        <button type="button" :class="{ active: mode === 'per_token' }" @click="setMode('per_token')">按 Token 计费</button>
        <button type="button" :class="{ active: mode === 'per_request' }" @click="setMode('per_request')">按次固定计费</button>
        <button type="button" :class="{ active: mode === 'formula' }" @click="setMode('formula')">按参数公式</button>
      </div>
    </div>

    <!-- 1. 按 Token 模式 -->
    <div v-if="mode === 'per_token'" class="pmc-grid">
      <div class="pmc-section">
        <span class="pmc-sec-title">上游基础成本 (人民币 / 1K Token)</span>
        <div class="pmc-fields">
          <label><span>输入 Input / 1K</span><input v-model.number="cost.inputPer1k" type="number" step="0.0001" min="0" placeholder="0.0008" /></label>
          <label><span>输出 Output / 1K</span><input v-model.number="cost.outputPer1k" type="number" step="0.0001" min="0" placeholder="0.0020" /></label>
        </div>
      </div>

      <div class="pmc-section">
        <span class="pmc-sec-title">用户收费配置 (积分 / 1K Token · 1元 = 100积分)</span>
        <div class="pmc-fields">
          <label><span>用户输入积分 / 1K</span><input v-model.number="userPrice.inputPer1k" type="number" step="0.01" min="0" placeholder="0.20" /></label>
          <label><span>用户输出积分 / 1K</span><input v-model.number="userPrice.outputPer1k" type="number" step="0.01" min="0" placeholder="0.60" /></label>
        </div>
      </div>
    </div>

    <!-- 2. 按次固定模式 -->
    <div v-else-if="mode === 'per_request'" class="pmc-grid">
      <div class="pmc-section">
        <span class="pmc-sec-title">上游单次成本 (元 / 次)</span>
        <div class="pmc-fields single">
          <label><span>成本 (元 / 次)</span><input v-model.number="cost.perRequest" type="number" step="0.001" min="0" placeholder="0.05" /></label>
        </div>
      </div>

      <div class="pmc-section">
        <span class="pmc-sec-title">用户单次扣费 (积分 / 次)</span>
        <div class="pmc-fields single">
          <label><span>单次积分 (点)</span><input v-model.number="userPrice.perRequest" type="number" step="0.1" min="0" placeholder="10" /></label>
        </div>
      </div>
    </div>

    <!-- 3. 按参数公式模式：基础价在上方表格行维护，这里只做命中加价与试算 -->
    <div v-else class="pmc-formula">
      <div class="pmc-hithead">
        <span class="pmc-sec-title">定价规则 <small>满足「字段 = 值」时叠加，可多条组合；分辨率按百万像素量级：≈1MP=1K、≈2MP=2K、≥3MP=4K（3K 以上并入 4K）</small>
          <small v-if="pixelVariableActive" class="pmc-var-conflict">计价变量已选 megapixels（按像素倍乘），分辨率因素由变量承担——分辨率规则已禁用</small>
        </span>
        <button type="button" class="pmc-mini" :disabled="!hitFields.length" @click="addHitRule">＋ 添加定价规则</button>
      </div>
      <div v-if="!hitFields.length" class="pmc-empty">当前分类（{{ category }}）没有可命中的字段，仅按基础价计费。</div>
      <div v-else-if="hitRules.length" class="pmc-hitlist">
        <div v-for="(rule, index) in hitRules" :key="index" class="pmc-hitrow" :class="{ 'is-conflict': pixelVariableActive && rule.field === 'resolution' }">
          <span class="pmc-hit-when">当</span>
          <select v-model="rule.field">
            <option v-for="f in hitFields" :key="f.key" :value="f.key">{{ f.label }}</option>
          </select>
          <span class="pmc-hit-eq">=</span>
          <input v-model="rule.value" :list="`pmc-hit-values-${index}`" placeholder="如 4K / high / 1024×1024" spellcheck="false" @change="normalizeRuleValue(rule)" />
          <datalist :id="`pmc-hit-values-${index}`">
            <option v-for="v in hitFields.find(f => f.key === rule.field)?.values || []" :key="v" :value="v">{{ valueHint(rule.field, v) }}</option>
          </datalist>
          <span class="pmc-hit-then">时</span>
          <label class="pmc-hit-add"><span>+积分</span><input v-model.number="rule.addCredits" type="number" step="1" min="0" /></label>
          <label class="pmc-hit-add"><span>+成本(元)</span><input v-model.number="rule.addCost" type="number" step="0.01" min="0" /></label>
          <button type="button" class="pmc-mini danger" title="删除该规则" @click="hitRules.splice(index, 1)">✕</button>
        </div>
      </div>
      <div v-else class="pmc-empty">尚未添加定价规则，仅按基础价计费。可添加「分辨率 = 4K」「质量 = high」等规则叠加加价。</div>
      <div v-if="pixelVariableActive && hitRules.some(rule => rule.field === 'resolution')" class="pmc-conflict-tip">存在分辨率加价规则，但计价变量已选 megapixels（按像素倍乘）——分辨率因素会被双重计价。请删除分辨率规则，或将计费变量改回 count。</div>
    </div>

    <!-- 实时模拟测算卡片 -->
    <div class="pmc-simulator">
      <div class="pmc-sim-head">
        <strong>📊 实时场景测算 & 利润率</strong>
        <small>调整模拟输入，实时验证扣费与收益模型</small>
      </div>

      <div class="pmc-sim-inputs">
        <template v-if="mode === 'per_token'">
          <label><span>模拟用户输入 Tokens:</span><input v-model.number="sim.inputTokens" type="number" step="100" min="0" /></label>
          <label><span>模拟 AI 回复 Tokens:</span><input v-model.number="sim.outputTokens" type="number" step="100" min="0" /></label>
        </template>
        <template v-else-if="mode === 'per_request'">
          <label><span>模拟调用次数:</span><input v-model.number="sim.requests" type="number" step="1" min="1" /></label>
        </template>
        <template v-else>
          <label v-for="f in hitFields" :key="f.key"><span>模拟 {{ f.label }}:</span>
            <select v-model="sim[f.key]">
              <option value="">（未设置）</option>
              <option v-for="v in f.values" :key="v" :value="v">{{ valueHint(f.key, v) || v }}</option>
            </select>
          </label>
        </template>
      </div>

      <div class="pmc-sim-results">
        <div class="pmc-card">
          <span>用户实扣积分</span>
          <strong>{{ calculated.userCredits.toFixed(1) }} <small>点</small></strong>
          <em>折合人民币约 ¥{{ (calculated.userCredits / 100).toFixed(3) }}</em>
        </div>

        <div class="pmc-card">
          <span>上游预估成本</span>
          <strong>¥{{ calculated.supplierCost.toFixed(4) }}</strong>
          <em>上游实际 API 账单</em>
        </div>

        <div class="pmc-card" :class="{ 'is-profit': calculated.marginRate >= 0, 'is-loss': calculated.marginRate < 0 }">
          <span>预估毛利率</span>
          <strong>{{ calculated.marginRate.toFixed(1) }}%</strong>
          <em>单次净利润 ¥{{ calculated.netProfit.toFixed(3) }}</em>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue'
import { normalizeImageResolutionOption } from '../../../../shared/image-resolution-options.js'

const props = defineProps({
  modelValue: {
    type: Object,
    default: () => ({ mode: 'per_token' })
  },
  // 模型分类：决定「命中字段」可选哪些运行时变量（分辨率/质量/比例…）
  category: {
    type: String,
    default: 'image'
  }
})

const emit = defineEmits(['update:modelValue'])

const mode = ref(props.modelValue?.mode || 'per_token')

const cost = ref({
  inputPer1k: 0.0008,
  outputPer1k: 0.002,
  perRequest: 0.05,
  baseRate: 0.1,
  multiplier: 1.0,
})

const userPrice = ref({
  inputPer1k: 0.2, // 1000 input = 0.2积分 (0.002元, 2.5倍成本)
  outputPer1k: 0.6, // 1000 output = 0.6积分 (0.006元, 3倍成本)
  perRequest: 10, // 10积分 (0.10元, 2倍成本)
  baseCredits: 20,
  multiplier: 1.5,
})

// 命中字段规则：{ field, value, addCredits, addCost }，满足 field==value 时叠加
const hitRules = ref([])

// 各分类可命中的运行时字段（与后端 CATEGORY_VARIABLES 的字符串变量对齐）
const HIT_FIELDS = {
  image: [
    { key: 'resolution', label: '分辨率', values: ['1K', '2K', '4K'] },
    { key: 'quality', label: '质量', values: ['low', 'medium', 'high'] },
    { key: 'ratio', label: '比例', values: ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9'] },
  ],
  video: [
    { key: 'resolution', label: '分辨率', values: ['480p', '720p', '1080p', '4K'] },
    { key: 'ratio', label: '比例', values: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] },
  ],
  reasoning: [],
  multimodal: [],
}
// 计价变量选 megapixels（按像素倍乘）时，分辨率因素已由变量承担，禁止再用分辨率命中规则叠加，避免双重计价
const pixelVariableActive = computed(() => {
  const costVariable = String(props.modelValue?.cost?.variable || '')
  const userVariable = String(props.modelValue?.userPrice?.variable || props.modelValue?.user?.variable || '')
  return costVariable === 'megapixels' || userVariable === 'megapixels'
})

const hitFields = computed(() => {
  const fields = HIT_FIELDS[props.category] || []
  if (!pixelVariableActive.value) return fields
  return fields.filter(field => field.key !== 'resolution')
})

function addHitRule() {
  const field = hitFields.value[0]
  if (!field) return
  hitRules.value.push({ field: field.key, value: field.values[0] || '', addCredits: 0, addCost: 0 })
}

// 分辨率量级按标准百万像素（MP = 宽×高/1e6）判定：≈1MP=1K、≈2MP=2K、≥3MP（含 3K）=4K
const RESOLUTION_PIXEL_HINTS = {
  '1K': '≈1MP（1024×1024）',
  '2K': '≈2MP（1920×1080）',
  '4K': '≥3MP（2048×2048 及更高，3K 并入）',
}

function valueHint(fieldKey, value) {
  if (fieldKey !== 'resolution') return ''
  return `${value} · ${RESOLUTION_PIXEL_HINTS[value] || ''}`
}

// 规则值支持直接填像素（如 1024*1024），change 时归一到量级标签，保证与请求侧变量可比
function normalizeRuleValue(rule) {
  if (rule.field !== 'resolution') return
  const normalized = normalizeImageResolutionOption(String(rule.value || '').replace(/\*/g, 'x'))
  if (normalized) rule.value = normalized
}

const sim = ref({
  inputTokens: 1000,
  outputTokens: 500,
  requests: 1,
  stepMultiplier: 1.0,
  resolution: '',
  quality: '',
  ratio: '',
})

function setMode(nextMode) {
  mode.value = nextMode
  emitState()
}

// 命中字段求值：基础价 + Σ(命中规则的加价)
function evalFormula(base, isUser, ctx) {
  let total = Number(base) || 0
  for (const rule of hitRules.value) {
    if (!rule.field || !rule.value) continue
    if (String(ctx[rule.field] || '') !== String(rule.value)) continue
    total += Number(isUser ? rule.addCredits : rule.addCost) || 0
  }
  return total
}

// 生成后端可校验的 JSON AST：base + Σ if(field==value, add, 0)
function buildFormulaExpression(base, isUser) {
  let expr = { type: 'literal', value: Number(base) || 0 }
  for (const rule of hitRules.value) {
    if (!rule.field || !rule.value) continue
    const add = Number(isUser ? rule.addCredits : rule.addCost) || 0
    if (!add) continue
    const term = {
      op: 'if',
      condition: { op: '==', args: [{ type: 'variable', name: rule.field }, { type: 'literal', value: String(rule.value) }] },
      then: { type: 'literal', value: add },
      else: { type: 'literal', value: 0 },
    }
    expr = { op: 'add', args: [expr, term] }
  }
  return expr
}

const calculated = computed(() => {
  let userCredits = 0
  let supplierCost = 0

  if (mode.value === 'per_token') {
    const inTokens = Math.max(0, sim.value.inputTokens || 0)
    const outTokens = Math.max(0, sim.value.outputTokens || 0)

    userCredits = (inTokens / 1000) * userPrice.value.inputPer1k + (outTokens / 1000) * userPrice.value.outputPer1k
    supplierCost = (inTokens / 1000) * cost.value.inputPer1k + (outTokens / 1000) * cost.value.outputPer1k
  } else if (mode.value === 'per_request') {
    const count = Math.max(1, sim.value.requests || 1)
    userCredits = count * userPrice.value.perRequest
    supplierCost = count * cost.value.perRequest
  } else {
    const ctx = { resolution: sim.value.resolution || '', quality: sim.value.quality || '', ratio: sim.value.ratio || '' }
    userCredits = evalFormula(userPrice.value.baseCredits, true, ctx)
    supplierCost = evalFormula(cost.value.baseRate, false, ctx)
  }

  const userRmb = userCredits / 100 // 假设 100 积分 = 1 元
  const netProfit = userRmb - supplierCost
  const marginRate = userRmb > 0 ? (netProfit / userRmb) * 100 : (supplierCost > 0 ? -100 : 0)

  return {
    userCredits,
    supplierCost,
    userRmb,
    netProfit,
    marginRate
  }
})

function emitState() {
  emit('update:modelValue', {
    mode: mode.value,
    cost: { ...cost.value },
    userPrice: { ...userPrice.value },
    hitRules: hitRules.value.map(rule => ({ ...rule })),
    expression: mode.value === 'formula'
      ? {
          supplier: buildFormulaExpression(cost.value.baseRate, false),
          user: buildFormulaExpression(userPrice.value.baseCredits, true),
        }
      : undefined,
  })
}

// 幂等预填：传入配置里的成本/售价/模式/命中规则回填到内部状态；与内部一致时跳过，防止 emit→prop→watch 循环。
function numeric(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function seedFrom(value) {
  if (!value || typeof value !== 'object') return
  if (typeof value.mode === 'string') mode.value = value.mode
  const costPatch = {}
  const c = value.cost || {}
  const cKeys = { inputPer1k: numeric(c.inputPer1k), outputPer1k: numeric(c.outputPer1k), perRequest: numeric(c.perRequest), baseRate: numeric(c.baseRate), multiplier: numeric(c.multiplier) }
  Object.entries(cKeys).forEach(([key, val]) => { if (val !== undefined) costPatch[key] = val })
  const userPatch = {}
  const u = value.userPrice || {}
  const uKeys = { inputPer1k: numeric(u.inputPer1k), outputPer1k: numeric(u.outputPer1k), perRequest: numeric(u.perRequest), baseCredits: numeric(u.baseCredits), multiplier: numeric(u.multiplier) }
  Object.entries(uKeys).forEach(([key, val]) => { if (val !== undefined) userPatch[key] = val })
  const changed = Object.keys(costPatch).some(key => cost.value[key] !== costPatch[key])
    || Object.keys(userPatch).some(key => userPrice.value[key] !== userPatch[key])
  if (changed) {
    Object.assign(cost.value, costPatch)
    Object.assign(userPrice.value, userPatch)
  }
  // 命中规则：仅在传入时同步（避免空数组覆盖用户正在编辑的规则）
  if (Array.isArray(value.hitRules)) {
    const next = value.hitRules.filter(rule => rule && rule.field).map(rule => ({
      field: String(rule.field),
      value: String(rule.value ?? ''),
      addCredits: Number(rule.addCredits) || 0,
      addCost: Number(rule.addCost) || 0,
    }))
    if (JSON.stringify(next) !== JSON.stringify(hitRules.value.map(rule => ({ field: rule.field, value: rule.value, addCredits: rule.addCredits, addCost: rule.addCost })))) {
      hitRules.value = next
    }
  }
}

watch(() => props.modelValue, value => seedFrom(value), { immediate: true })

watch([cost, userPrice, hitRules], () => {
  emitState()
}, { deep: true })
</script>

<style scoped>
.pricing-mini-calculator {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  min-width: 0;
  max-width: 100%;
  background: var(--c-surface);
  border: 1px solid var(--c-border-soft);
  border-radius: 12px;
}

.pmc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.pmc-head strong {
  font-size: 13.5px;
  color: var(--c-text);
  display: block;
}

.pmc-head small {
  font-size: 11px;
  color: var(--c-muted);
}

.pmc-tabs {
  display: flex;
  gap: 4px;
  background: var(--c-surface-3);
  padding: 3px;
  border-radius: 8px;
}

.pmc-tabs button {
  height: 28px;
  padding: 0 12px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--c-muted);
  border: none;
  background: transparent;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.pmc-tabs button.active {
  background: var(--c-surface);
  color: var(--c-accent-hi);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
}

.pmc-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
}

.pmc-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  min-width: 0;
  background: var(--c-surface);
  border: 1px solid var(--c-border-soft);
  border-radius: 8px;
}

.pmc-sec-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--c-muted);
}

.pmc-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
}

.pmc-fields.single {
  grid-template-columns: minmax(0, 1fr);
}

.pmc-fields label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  font-size: 11px;
  color: var(--c-muted);
}

.pmc-fields input {
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 0 8px;
  font-size: 12px;
  font-family: ui-monospace, Consolas, monospace;
  color: var(--c-text);
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: 6px;
  outline: none;
  box-sizing: border-box;
}

.pmc-fields input:focus {
  border-color: var(--c-accent);
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.12);
}

/* 按参数公式：命中字段规则 */
.pmc-formula {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pmc-hithead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.pmc-hithead .pmc-sec-title small {
  font-weight: 400;
  margin-left: 6px;
}

.pmc-mini {
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid rgba(37, 99, 235, 0.3);
  background: rgba(37, 99, 235, 0.06);
  color: var(--c-accent-hi);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease;
}
.pmc-mini:hover { background: rgba(37, 99, 235, 0.12); }
.pmc-mini:disabled { opacity: 0.5; cursor: not-allowed; }
.pmc-mini.danger {
  border-color: rgba(239, 68, 68, 0.3);
  background: rgba(239, 68, 68, 0.06);
  color: var(--c-danger);
  padding: 0 8px;
}
.pmc-mini.danger:hover { background: rgba(239, 68, 68, 0.12); }

.pmc-empty {
  font-size: 11.5px;
  color: var(--c-faint);
  padding: 8px 10px;
  border: 1px dashed var(--c-border-soft);
  border-radius: 8px;
  background: var(--c-surface);
}

.pmc-hitlist {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pmc-hitrow {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 8px 10px;
  background: var(--c-surface);
  border: 1px solid var(--c-border-soft);
  border-radius: 8px;
}
.pmc-hitrow.is-conflict { border-color: var(--c-danger-line); background: var(--c-surface); }

.pmc-var-conflict { display: block; margin-top: 2px; color: var(--c-warn); }
.pmc-conflict-tip {
  padding: 8px 10px;
  border: 1px solid var(--c-danger-line);
  border-radius: 8px;
  background: var(--c-surface);
  color: var(--c-danger);
  font-size: 11px;
  line-height: 1.5;
}

.pmc-hit-when,
.pmc-hit-eq,
.pmc-hit-then {
  font-size: 11.5px;
  color: var(--c-muted);
  font-weight: 600;
}
.pmc-hit-eq { color: var(--c-accent-hi); }

.pmc-hitrow select,
.pmc-hitrow input:not([type='number']) {
  height: 30px;
  padding: 0 8px;
  font-size: 12px;
  color: var(--c-text);
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: 6px;
  outline: none;
}
.pmc-hitrow select:focus,
.pmc-hitrow input:not([type='number']):focus {
  border-color: var(--c-accent);
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.12);
}
.pmc-hitrow input:not([type='number']) { width: 110px; }

.pmc-hit-add {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--c-muted);
  font-weight: 600;
}
.pmc-hit-add input {
  width: 72px;
  height: 30px;
  padding: 0 8px;
  font-size: 12px;
  font-family: ui-monospace, Consolas, monospace;
  color: var(--c-text);
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: 6px;
  outline: none;
  box-sizing: border-box;
}
.pmc-hit-add input:focus {
  border-color: var(--c-accent);
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.12);
}

/* 测算器卡片 */
.pmc-simulator {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  background: var(--c-surface);
  border: 1px solid var(--c-border-soft);
  border-radius: 10px;
}

.pmc-sim-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.pmc-sim-head strong {
  font-size: 12.5px;
  color: var(--c-text);
}

.pmc-sim-head small {
  font-size: 11px;
  color: var(--c-faint);
}

.pmc-sim-inputs {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
  padding: 8px 10px;
  background: var(--c-surface);
  border-radius: 6px;
}

.pmc-sim-inputs label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--c-muted);
}

.pmc-sim-inputs input {
  width: 90px;
  height: 26px;
  padding: 0 6px;
  font-size: 11.5px;
  border: 1px solid var(--c-border);
  border-radius: 5px;
  background: var(--c-surface);
}

.pmc-sim-results {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.2fr);
  gap: 10px;
}

.pmc-card {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 12px;
  min-width: 0;
  background: var(--c-surface);
  border: 1px solid var(--c-border-soft);
  border-radius: 8px;
}

.pmc-card span {
  font-size: 10.5px;
  color: var(--c-muted);
}

.pmc-card strong {
  font-size: 16px;
  color: var(--c-text);
  font-weight: 750;
}

.pmc-card strong small {
  font-size: 11px;
  font-weight: 500;
  color: var(--c-muted);
}

.pmc-card em {
  font-size: 10px;
  font-style: normal;
  color: var(--c-faint);
}

.pmc-card.is-profit strong {
  color: var(--c-ok);
}

.pmc-card.is-loss strong {
  color: var(--c-danger);
}
</style>
