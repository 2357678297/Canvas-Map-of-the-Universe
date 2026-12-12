import { inboundLinks } from './canvasLinks.js'

export const PRODUCT_INFO_FIELD_PRESETS = [
  '品牌',
  '产品名',
  '型号',
  '规格',
  '尺寸',
  '材质',
  '颜色',
  '核心卖点',
  '目标人群',
  '使用场景',
  '平台规范',
  '禁用内容',
]

export function normalizeProductInfoFields(fields) {
  if (!Array.isArray(fields)) return []
  return fields.flatMap((field) => {
    if (!field || typeof field !== 'object') return []
    const label = String(field.label || '').trim()
    const value = String(field.value || '').trim()
    if (!label && !value) return []
    return [{
      id: field.id == null ? '' : String(field.id),
      label,
      value,
      custom: !!field.custom,
    }]
  })
}

export function findProductInfoFieldTrigger(text, cursor) {
  const value = String(text || '')
  const end = Math.max(0, Math.min(value.length, Number.isFinite(Number(cursor)) ? Number(cursor) : value.length))
  const before = value.slice(0, end)
  const productMatch = before.match(/产品[：:]$/u)
  if (productMatch) {
    return { start: end - productMatch[0].length, end, query: '', token: productMatch[0] }
  }
  const atMatch = before.match(/(?:^|\s)@(?:产品)?([^\s@：:，,。]{0,12})$/u)
  if (!atMatch) return null
  const token = atMatch[0].trimStart()
  return {
    start: end - token.length,
    end,
    query: String(atMatch[1] || '').trim(),
    token,
  }
}

export function removeProductInfoFieldTrigger(text, trigger) {
  const value = String(text || '')
  if (!trigger) return value
  const start = Math.max(0, Math.min(value.length, Number(trigger.start) || 0))
  const end = Math.max(start, Math.min(value.length, Number(trigger.end) || start))
  return value.slice(0, start) + value.slice(end)
}

export function isProductInfoCard(card) {
  return !!(card && (card.kind === 'info' || card.type === 'info'))
}

export function collectLinkedProductInfo(cards, links, targetId) {
  const byId = new Map((cards || []).filter(Boolean).map((card) => [String(card.id), card]))
  return inboundLinks(links, targetId).flatMap((link) => {
    if (link.role === 'workflow_dependency') return []
    const card = byId.get(String(link.from))
    if (!isProductInfoCard(card)) return []
    const title = String(card.infoTitle || '').trim()
    const text = String(card.infoText || '').trim()
    const fields = normalizeProductInfoFields(card.infoFields)
    if (!title && !text && !fields.length) return []
    return [{
      id: card.id,
      linkId: link.id,
      title,
      text,
      fields,
      order: Number(link.order) || 0,
    }]
  })
}

export function appendProductInfoToPrompt(prompt, infoItems) {
  const base = String(prompt || '').trim()
  const blocks = (infoItems || []).flatMap((item, index) => {
    const title = String(item?.title || '').trim()
    const text = String(item?.text || '').trim()
    const fieldText = normalizeProductInfoFields(item?.fields)
      .filter((field) => field.label && field.value)
      .map((field) => field.label + '：' + field.value)
      .join('\n')
    if (!title && !text && !fieldText) return []
    const heading = '[补充信息 ' + (index + 1) + (title ? '：' + title : '') + ']'
    const content = [fieldText, text].filter(Boolean).join('\n')
    return [content ? heading + '\n' + content : heading]
  })
  return [base, ...blocks].filter(Boolean).join('\n\n')
}
