import { describe, expect, it } from 'vitest'
import { MODEL_CATALOG, MODEL_CATEGORIES, MODEL_FAMILIES, countByCategory, groupByFamily, modelsOfCategory } from '../modelCatalog.js'

const categoryIds = new Set(MODEL_CATEGORIES.map(c => c.id))
const familyIds = new Set(MODEL_FAMILIES.map(f => f.id))

describe('模型表', () => {
  it('每条都有唯一 id、合法族与类别', () => {
    const ids = new Set()
    for (const model of MODEL_CATALOG) {
      expect(ids.has(model.id)).toBe(false)
      ids.add(model.id)
      expect(familyIds.has(model.family)).toBe(true)
      expect(model.categories.length).toBeGreaterThan(0)
      for (const category of model.categories) expect(categoryIds.has(category)).toBe(true)
      expect(model.label.length).toBeGreaterThan(0)
    }
  })

  it('覆盖 OpenAI / Gemini / 即梦 三族与四个类别', () => {
    for (const family of ['openai', 'gemini', 'jimeng']) {
      expect(MODEL_CATALOG.some(m => m.family === family)).toBe(true)
    }
    for (const category of MODEL_CATEGORIES) {
      expect(MODEL_CATALOG.some(m => m.categories.includes(category.id))).toBe(true)
    }
  })

  it('按类别与协议过滤', () => {
    const imageOpenai = modelsOfCategory('image', 'openai')
    expect(imageOpenai.length).toBeGreaterThan(0)
    expect(imageOpenai.every(m => m.categories.includes('image'))).toBe(true)
    expect(imageOpenai.every(m => m.family === 'openai' || m.family === 'jimeng')).toBe(true)
    expect(imageOpenai.some(m => m.id === 'seedream-4.0')).toBe(true)
    expect(imageOpenai.some(m => m.family === 'gemini')).toBe(false)
    const imageGemini = modelsOfCategory('image', 'gemini')
    expect(imageGemini.every(m => m.family === 'gemini')).toBe(true)
    expect(countByCategory('image', 'gemini')).toBe(imageGemini.length)
  })

  it('分组只保留有模型的族', () => {
    const groups = groupByFamily(MODEL_CATALOG)
    expect(groups.length).toBeGreaterThanOrEqual(3)
    for (const group of groups) expect(group.models.length).toBeGreaterThan(0)
  })
})
