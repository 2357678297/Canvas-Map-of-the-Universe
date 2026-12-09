import { describe, it, expect } from 'vitest'
import { readDirectPricingRule, buildDirectPricingRule } from '../../shared/direct-model-pricing.js'
import { validatePricingRule, quotePricingRule } from '../services/admin-resource-workspace-service.js'

describe('直接价格 → 实际计费规则', () => {
  it('已确认的多模态分类覆盖历史文本分类，保留单次金额', () => {
    expect(buildDirectPricingRule(readDirectPricingRule({ category: 'reasoning', mode: 'per_request', amount: 6 }, 'multimodal'))).toEqual({ category: 'multimodal', mode: 'per_request', amount: 6 })
  })
  it.each(['reasoning', 'multimodal'])('%s 单次价格保存回填后不受 Token 用量影响', category => {
    const state = readDirectPricingRule({ category, mode: 'per_token', inputPer1k: 0.5, outputPer1k: 2, cachedPer1k: 0.1 })
    state.token = false
    state.amount = 6
    const rule = validatePricingRule(buildDirectPricingRule(state))
    expect(rule).toEqual({ category, mode: 'per_request', amount: 6 })
    const loaded = buildDirectPricingRule(readDirectPricingRule(rule, category))
    for (const tokens of [0, 1000, 100000]) expect(quotePricingRule(loaded, { count: 1, inputTokens: tokens, outputTokens: tokens, cachedTokens: tokens }).amount).toBe(6)
    state.token = true
    expect(buildDirectPricingRule(state)).toEqual({ category, mode: 'per_token', inputPer1k: 0.5, outputPer1k: 2, cachedPer1k: 0.1 })
  })
  it('供应商按 Token、用户按次独立核价，零成本可保存', () => {
    const supplier = buildDirectPricingRule(readDirectPricingRule({ category: 'reasoning', mode: 'per_token', inputPer1k: 0.01, outputPer1k: 0.02, cachedPer1k: 0 }))
    const user = buildDirectPricingRule(readDirectPricingRule({ category: 'reasoning', mode: 'per_request', amount: 5 }))
    expect(quotePricingRule(supplier, { inputTokens: 1000, outputTokens: 2000 }).amount).toBe(0.05)
    expect(quotePricingRule(user, { inputTokens: 1000, outputTokens: 2000 }).amount).toBe(5)
    expect(quotePricingRule({ ...user, amount: 0 }, { count: 1 }).amount).toBe(0)
  })
  it('填写 20 即为每张 20，零成本不回退，数量仅乘一次', () => {
    const state = readDirectPricingRule({ category: 'image', mode: 'per_request', amount: 20 })
    const rule = buildDirectPricingRule(state)
    expect(quotePricingRule(rule, { count: 1 }).amount).toBe(20)
    expect(quotePricingRule(rule, { count: 3 }).amount).toBe(60)
    expect(buildDirectPricingRule(readDirectPricingRule({ category: 'image', mode: 'per_request', amount: 0 })).amount).toBe(0)
  })
  it('命中行设置完整单价，不叠加基础价，保存与后端收费一致', () => {
    const state = readDirectPricingRule({ category: 'image', mode: 'per_request', amount: 20 })
    state.rows = [{ field: 'resolution', value: '2K', amount: 32 }, { field: 'quality', value: 'high', amount: 50 }]
    const rule = validatePricingRule(buildDirectPricingRule(state))
    expect(quotePricingRule(rule, { resolution: '1K', count: 1 }).amount).toBe(20)
    expect(quotePricingRule(rule, { resolution: '2K', count: 1 }).amount).toBe(32)
    expect(quotePricingRule(rule, { resolution: '2K', quality: 'high', count: 2 }).amount).toBe(64)
    const loaded = readDirectPricingRule(rule)
    expect(loaded.rows).toEqual(state.rows)
    expect(buildDirectPricingRule(loaded).expression).toEqual(rule.expression)
  })
  it('读取旧 count 单价，不增加隐藏倍率', () => {
    const old = { category: 'image', mode: 'formula', expression: { op: 'multiply', args: [{ type: 'literal', value: 30 }, { type: 'variable', name: 'count' }] } }
    const state = readDirectPricingRule(old)
    expect(state.amount).toBe(30)
    state.amount = 20
    expect(quotePricingRule(buildDirectPricingRule(state), { count: 2 }).amount).toBe(40)
  })
  it('历史固定请求总价不被自动改成每张价', () => {
    const old = { category: 'image', mode: 'formula', expression: { type: 'literal', value: 20 } }
    const state = readDirectPricingRule(old)
    expect(state.quantity).toBe(false)
    expect(quotePricingRule(buildDirectPricingRule(state), { count: 3 }).amount).toBe(20)
  })
  it('旧单字段加价等价回填完整价格', () => {
    const old = { category: 'image', mode: 'formula', expression: { op: 'add', args: [{ type: 'literal', value: 20 }, { op: 'if', condition: { op: '==', args: [{ type: 'variable', name: 'resolution' }, { type: 'literal', value: '4K' }] }, then: { type: 'literal', value: 15 }, else: { type: 'literal', value: 0 } }] } }
    const state = readDirectPricingRule(old)
    expect(state.rows[0].amount).toBe(35)
    for (const resolution of ['1K', '4K']) expect(quotePricingRule(buildDirectPricingRule(state), { resolution }).amount).toBe(quotePricingRule(old, { resolution }).amount)
  })
  it('特殊像素倍率原式保持不变，不猜测转换', () => {
    const old = { category: 'image', mode: 'formula', expression: { op: 'multiply', args: [{ type: 'literal', value: 20 }, { type: 'variable', name: 'megapixels' }] } }
    const state = readDirectPricingRule(old)
    expect(state.supported).toBe(false)
    expect(buildDirectPricingRule(state)).toEqual(old)
  })
  it('Token 单价、缓存价格和零值完整回填', () => {
    const old = { category: 'reasoning', mode: 'per_token', inputPer1k: 0, outputPer1k: 2, cachedPer1k: 0.5 }
    const rule = buildDirectPricingRule(readDirectPricingRule(old))
    expect(rule).toEqual(old)
    expect(quotePricingRule(rule, { inputTokens: 1000, outputTokens: 2000, cachedTokens: 1000 }).amount).toBe(4.5)
  })
  it('空价格和重复条件不能保存', () => {
    const state = readDirectPricingRule({ category: 'image', mode: 'per_request', amount: 20 })
    state.amount = ''
    expect(() => buildDirectPricingRule(state)).toThrow('价格')
    state.amount = 20; state.rows = [{ field: 'resolution', value: '2K', amount: 30 }, { field: 'resolution', value: '2K', amount: 40 }]
    expect(() => buildDirectPricingRule(state)).toThrow('重复')
  })
})
