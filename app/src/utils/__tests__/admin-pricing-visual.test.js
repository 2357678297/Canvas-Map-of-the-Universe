import { describe, expect, it } from 'vitest'
import { pricingExpressionToVisual, pricingVisualVariables, visualPricingToExpression } from '../admin-pricing-visual.js'

const screenshotExpression = {
  op: 'multiply',
  args: [
    { op: 'max', args: [{ type: 'literal', value: 0 }, { type: 'variable', name: 'count' }] },
    {
      op: 'if',
      condition: { op: 'in', args: [{ type: 'variable', name: 'resolution' }, { type: 'literal', value: ['1k', '1K'] }] },
      then: { type: 'literal', value: 25 },
      else: {
        op: 'if',
        condition: { op: '<=', args: [{ op: 'multiply', args: [{ type: 'variable', name: 'width' }, { type: 'variable', name: 'height' }] }, { type: 'literal', value: 1048576 }] },
        then: { type: 'literal', value: 25 },
        else: { type: 'literal', value: 50 },
      },
    },
  ],
}

describe('定价公式可视化闭环', () => {
  it('将复合图片公式展开为通用 AST 节点表并无损往返', () => {
    const parsed = pricingExpressionToVisual(screenshotExpression, 'image')
    expect(parsed.supported).toBe(true)
    expect(parsed.generic).toBe(true)
    expect(parsed.state.kind).toBe('expression_tree')
    expect(visualPricingToExpression(parsed.state)).toEqual(screenshotExpression)
    expect(pricingVisualVariables(parsed.state)).toEqual(expect.arrayContaining(['count', 'resolution', 'width', 'height']))
  })

  it('编辑 AST 中一个叶子只改变目标节点', () => {
    const parsed = pricingExpressionToVisual(screenshotExpression, 'image')
    const expression = parsed.state.expression
    expression.args[1].then.value = 31
    const updated = visualPricingToExpression(parsed.state)
    expect(updated.args[0]).toEqual(screenshotExpression.args[0])
    expect(updated.args[1].then.value).toBe(31)
    expect(updated.args[1].else).toEqual(screenshotExpression.args[1].else)
  })

  it('区分仅大小写不同的分辨率，并保留原始分支顺序', () => {
    const expression = {
      op: 'multiply',
      args: [
        { type: 'variable', name: 'count' },
        {
          op: 'if',
          condition: { op: '==', args: [{ type: 'variable', name: 'resolution' }, { type: 'literal', value: '1k' }] },
          then: { type: 'literal', value: 25 },
          else: {
            op: 'if',
            condition: { op: '==', args: [{ type: 'variable', name: 'resolution' }, { type: 'literal', value: '1K' }] },
            then: { type: 'literal', value: 35 },
            else: { type: 'literal', value: 10 },
          },
        },
      ],
    }
    const parsed = pricingExpressionToVisual(expression, 'image')
    expect(parsed.state.kind).toBe('image_matrix')
    expect(parsed.state.resolutions).toEqual(['1k', '1K'])
    expect(visualPricingToExpression(parsed.state)).toEqual(expression)
  })

  it('将 in 列表条件留在通用公式表，避免近似改写', () => {
    const expression = {
      op: 'if',
      condition: { op: 'in', args: [{ type: 'variable', name: 'resolution' }, { type: 'literal', value: ['1k', '1K'] }] },
      then: { type: 'literal', value: 25 },
      else: { type: 'literal', value: 10 },
    }
    const parsed = pricingExpressionToVisual(expression, 'image')
    expect(parsed.state.kind).toBe('expression_tree')
    expect(visualPricingToExpression(parsed.state)).toEqual(expression)
  })

  it('拒绝无效节点结构和超限表达式', () => {
    const invalid = pricingExpressionToVisual({ op: 'mystery', args: [] }, 'image')
    expect(invalid.supported).toBe(false)
    expect(invalid.reason).toContain('不支持的操作符')

    const tooDeep = { op: 'ceil', args: [{ type: 'literal', value: 1 }] }
    let current = tooDeep
    for (let index = 0; index < 18; index += 1) {
      const child = { op: 'ceil', args: [{ type: 'literal', value: 1 }] }
      current.args = [child]
      current = child
    }
    const deep = pricingExpressionToVisual(tooDeep, 'image')
    expect(deep.supported).toBe(false)
    expect(deep.reason).toContain('深度')
  })

  it('保留服务端允许的所有字面量类型和运算符 AST', () => {
    const expression = {
      op: 'divide',
      args: [
        { op: 'ceil', args: [{ op: 'max', args: [{ type: 'literal', value: 1 }, { type: 'variable', name: 'count' }] }] },
        { op: 'if', condition: { op: 'in', args: [{ type: 'variable', name: 'quality' }, { type: 'literal', value: ['low', 'high'] }] }, then: { type: 'literal', value: true }, else: { type: 'literal', value: 'fallback' } },
      ],
    }
    const parsed = pricingExpressionToVisual(expression, 'image')
    expect(visualPricingToExpression(parsed.state)).toEqual(expression)
  })
})
