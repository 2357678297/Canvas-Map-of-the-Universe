import { describe, it, expect } from "vitest"
import { validatePricingRule, quotePricingRule } from "../services/admin-resource-workspace-service.js"

/*
 * 命中字段公式契约：前端「按参数公式」生成的 AST（基础价 + Σ if(field==value, add, 0)）
 * 必须通过后端校验，并按运行时参数正确求值（分辨率/质量等命中字段可叠加）。
 */

// 与前端 AdminModelPricingCalculator.buildFormulaExpression 保持一致
function buildFormulaExpression(base, rules, isUser) {
  let expr = { type: "literal", value: Number(base) || 0 }
  for (const rule of rules) {
    if (!rule.field || !rule.value) continue
    const add = Number(isUser ? rule.addCredits : rule.addCost) || 0
    if (!add) continue
    const term = {
      op: "if",
      condition: { op: "==", args: [{ type: "variable", name: rule.field }, { type: "literal", value: String(rule.value) }] },
      then: { type: "literal", value: add },
      else: { type: "literal", value: 0 },
    }
    expr = { op: "add", args: [expr, term] }
  }
  return expr
}

describe("命中字段公式 · 分辨率/质量叠加", () => {
  const rules = [
    { field: "resolution", value: "4K", addCredits: 10, addCost: 0.1 },
    { field: "quality", value: "high", addCredits: 5, addCost: 0.05 },
  ]
  const userRule = validatePricingRule({ category: "image", mode: "formula", expression: buildFormulaExpression(20, rules, true) })
  const supplierRule = validatePricingRule({ category: "image", mode: "formula", expression: buildFormulaExpression(0.1, rules, false) })

  it("校验通过并提取命中变量", () => {
    expect(userRule.variables.sort()).toEqual(["quality", "resolution"])
    expect(supplierRule.variables.sort()).toEqual(["quality", "resolution"])
  })

  it("未命中任何字段 → 基础价", () => {
    expect(quotePricingRule(userRule, { resolution: "1K", quality: "low" }).amount).toBe(20)
  })

  it("命中单个字段 → 叠加对应加价", () => {
    expect(quotePricingRule(userRule, { resolution: "4K", quality: "low" }).amount).toBe(30)
    expect(quotePricingRule(userRule, { resolution: "1K", quality: "high" }).amount).toBe(25)
  })

  it("多字段同时命中 → 叠加全部加价", () => {
    expect(quotePricingRule(userRule, { resolution: "4K", quality: "high" }).amount).toBe(35)
    expect(quotePricingRule(supplierRule, { resolution: "4K", quality: "high" }).amount).toBe(0.25)
  })

  it("拒绝非有限数字，避免 JSON 序列化后改变公式语义", () => {
    expect(() => validatePricingRule({
      category: "image",
      mode: "formula",
      expression: { type: "literal", value: NaN },
    })).toThrow("有限数字")
    expect(() => validatePricingRule({
      category: "image",
      mode: "formula",
      expression: { type: "literal", value: ["1K", Infinity] },
    })).toThrow("有限数字")
  })
})
