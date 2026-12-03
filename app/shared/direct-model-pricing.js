const literal = value => ({ type: 'literal', value })
const variable = name => ({ type: 'variable', name })
const numeric = node => node?.type === 'literal' && typeof node.value === 'number' && Number.isFinite(node.value) ? node.value : null
const clone = value => JSON.parse(JSON.stringify(value))

export function defaultDirectPricingRule(category) {
  return ['reasoning', 'multimodal'].includes(category)
    ? { category, mode: 'per_token', inputPer1k: 0, outputPer1k: 0, cachedPer1k: 0 }
    : { category, mode: 'per_request', amount: 0 }
}

export function readDirectPricingRule(rule, category = rule?.category || 'image') {
  const original = clone({ ...(rule || defaultDirectPricingRule(category)), category })
  const state = { category: original.category || category, token: original.mode === 'per_token', amount: 0, inputPer1k: original.inputPer1k ?? 0, outputPer1k: original.outputPer1k ?? 0, cachedPer1k: original.cachedPer1k ?? 0, rows: [], quantity: true, supported: true, original }
  if (original.mode === 'per_token') return state
  if (original.mode === 'per_request') { state.amount = original.amount ?? 0; return state }
  let node = original.expression
  state.quantity = false
  if (node?.op === 'multiply') {
    const index = node.args?.findIndex(child => child?.type === 'variable' && child.name === 'count')
    if (index >= 0) { state.quantity = true; node = node.args[1 - index] }
  }
  // 价格表：优先命中第一条，使用该行完整价格，未命中使用默认单价。
  while (node?.op === 'if') {
    const condition = node.condition
    const amount = numeric(node.then)
    if (condition?.op !== '==' || condition.args?.[0]?.type !== 'variable' || !['resolution', 'quality', 'ratio'].includes(condition.args[0].name) || condition.args?.[1]?.type !== 'literal' || typeof condition.args[1].value !== 'string' || amount === null) break
    state.rows.push({ field: condition.args[0].name, value: condition.args[1].value, amount })
    node = node.else
  }
  const base = numeric(node)
  if (base !== null) { state.amount = base; return state }
  // 兼容历史单字段叠加公式，等价回填成完整价格；多字段叠加保留原式。
  if (!state.rows.length) {
    let amount = 0; const rows = []
    const walk = part => {
      const value = numeric(part)
      if (value !== null) { amount += value; return true }
      if (part?.op === 'add') return walk(part.args?.[0]) && walk(part.args?.[1])
      const c = part?.condition, delta = numeric(part?.then)
      if (part?.op !== 'if' || c?.op !== '==' || !['resolution', 'quality', 'ratio'].includes(c.args?.[0]?.name) || typeof c.args?.[1]?.value !== 'string' || delta === null || numeric(part.else) !== 0) return false
      rows.push({ field: c.args[0].name, value: c.args[1].value, amount: delta }); return true
    }
    if (walk(node) && new Set(rows.map(row => row.field)).size <= 1) {
      const merged = []
      for (const row of rows) { const previous = merged.find(item => item.value === row.value); if (previous) previous.amount += row.amount; else merged.push({ ...row }) }
      state.amount = amount; state.rows = merged.map(row => ({ ...row, amount: row.amount + amount })); return state
    }
  }
  state.supported = false; state.rows = []; state.reason = '现有特殊计费规则已保留。要直接设置单价，请先选择“重新设置价格”。'
  return state
}

export function buildDirectPricingRule(state) {
  if (!state.supported) return clone(state.original)
  const number = value => { const n = Number(value); if (value === '' || value === null || !Number.isFinite(n) || n < 0) throw new Error('价格必须是非负有限数字'); return n }
  const category = state.category
  if (state.token) return { category, mode: 'per_token', inputPer1k: number(state.inputPer1k), outputPer1k: number(state.outputPer1k), cachedPer1k: number(state.cachedPer1k) }
  const amount = number(state.amount)
  if (!state.rows.length && state.quantity) return { category, mode: 'per_request', amount }
  if (state.rows.length > 10) throw new Error('最多设置 10 条价格规则')
  let expression = literal(amount); const seen = new Set()
  for (const row of [...state.rows].reverse()) {
    if (!['resolution', 'quality', 'ratio'].includes(row.field) || !String(row.value).trim()) throw new Error('请填写有效的价格条件')
    const key = row.field + ':' + String(row.value).trim(); if (seen.has(key)) throw new Error('价格条件重复'); seen.add(key)
    expression = { op: 'if', condition: { op: '==', args: [variable(row.field), literal(String(row.value).trim())] }, then: literal(number(row.amount)), else: expression }
  }
  if (state.quantity) expression = { op: 'multiply', args: [expression, variable('count')] }
  return { category, mode: 'formula', expression }
}
