const MAX_SLOTS = 5
const MAX_DOC_NODES = 200
const MAX_TEXT = 4000

function text(value, max = 200) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max)
}

function safeUrl(value) {
  const url = text(value, 800)
  if (!url) return ''
  if (url.startsWith('/') && !url.startsWith('//')) return url
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return url
  } catch {}
  throw new Error('图片地址仅支持本站相对路径或 HTTP/HTTPS 地址')
}

export function normalizeLalangReferenceSlots(input = []) {
  if (!Array.isArray(input)) throw new Error('参考图槽位格式无效')
  if (input.length > MAX_SLOTS) throw new Error(`参考图槽位最多 ${MAX_SLOTS} 个`)
  const ids = new Set()
  return input.map((slot, index) => {
    const id = text(slot?.id || `image-${index + 1}`, 60).toLowerCase()
    if (!/^[a-z0-9][a-z0-9_-]{1,59}$/.test(id)) throw new Error('槽位标识格式无效')
    if (ids.has(id)) throw new Error('槽位标识不能重复')
    ids.add(id)
    const label = text(slot?.label || `图${index + 1}`, 20)
    if (!label) throw new Error('槽位标签不能为空')
    return {
      id,
      label,
      role: text(slot?.role || '', 80),
      required: slot?.required !== false,
      // Existing presets used exampleImageUrl even though the uploaded image was
      // intended to be a real request attachment. Read it as the canonical
      // reference image so saved presets migrate without losing media.
      referenceImageUrl: safeUrl(slot?.referenceImageUrl || slot?.exampleImageUrl || ''),
      sortOrder: Number.isFinite(Number(slot?.sortOrder)) ? Math.trunc(Number(slot.sortOrder)) : (index + 1) * 10,
    }
  }).sort((a, b) => a.sortOrder - b.sortOrder)
}

function sanitizeInline(node, slots, state) {
  if (!node || typeof node !== 'object') return null
  state.count += 1
  if (state.count > MAX_DOC_NODES) throw new Error('预设富文本内容过于复杂')
  if (node.type === 'text') {
    const value = String(node.text || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    state.textLength += value.length
    if (state.textLength > MAX_TEXT) throw new Error('预设输入内容不能超过 4000 字')
    return value ? { type: 'text', text: value } : null
  }
  if (node.type === 'hardBreak') return { type: 'hardBreak' }
  if (node.type === 'imageMention') {
    const slotId = text(node.attrs?.slotId, 60).toLowerCase()
    const slot = slots.find(item => item.id === slotId)
    if (!slot) throw new Error('富文本包含未定义的参考图槽位')
    return { type: 'imageMention', attrs: { slotId: slot.id, label: slot.label } }
  }
  throw new Error('预设富文本包含不支持的节点')
}

export function plainPromptFromLalangDoc(doc) {
  const blocks = Array.isArray(doc?.content) ? doc.content : []
  return blocks.map(block => (block.content || []).map(node => {
    if (node.type === 'text') return node.text || ''
    if (node.type === 'hardBreak') return '\n'
    if (node.type === 'imageMention') return `@${node.attrs?.label || '图片'}`
    return ''
  }).join('')).join('\n').trim()
}

export function lalangDocFromPlainPrompt(prompt = '') {
  const lines = String(prompt || '').split(/\r?\n/)
  return {
    type: 'doc',
    content: (lines.length ? lines : ['']).map(line => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : [],
    })),
  }
}

export function normalizeLalangPromptDoc(input, referenceSlots = [], fallbackPrompt = '') {
  const slots = normalizeLalangReferenceSlots(referenceSlots)
  if (!input || typeof input !== 'object') return lalangDocFromPlainPrompt(fallbackPrompt)
  if (input.type !== 'doc' || !Array.isArray(input.content)) throw new Error('预设富文本格式无效')
  const state = { count: 0, textLength: 0 }
  const content = input.content.map(block => {
    state.count += 1
    if (state.count > MAX_DOC_NODES || block?.type !== 'paragraph') throw new Error('预设富文本只支持段落内容')
    const children = Array.isArray(block.content) ? block.content.map(node => sanitizeInline(node, slots, state)).filter(Boolean) : []
    return { type: 'paragraph', content: children }
  })
  const doc = { type: 'doc', content: content.length ? content : [{ type: 'paragraph', content: [] }] }
  if (!plainPromptFromLalangDoc(doc)) throw new Error('预设输入内容不能为空')
  return doc
}

export function presetMissingRequiredSlots(slots = [], bindings = []) {
  const bound = new Set((bindings || []).filter(item => item?.attachmentId).map(item => String(item.slotId || '')))
  return normalizeLalangReferenceSlots(slots).filter(slot => slot.required && !bound.has(slot.id))
}

export function bindLalangPresetSlots(slots = [], bindings = [], attachmentIds = []) {
  const normalizedSlots = normalizeLalangReferenceSlots(slots)
  const available = [...new Set((attachmentIds || []).map(String).filter(Boolean))]
  const live = new Set(available)
  const bySlot = new Map((bindings || []).filter(item => item?.slotId).map(item => [String(item.slotId), { ...item }]))
  const reserved = new Set()
  const next = normalizedSlots.map(slot => {
    const previous = bySlot.get(slot.id) || {}
    const previousId = String(previous.attachmentId || '')
    const attachmentId = live.has(previousId) && !reserved.has(previousId) ? previousId : ''
    if (attachmentId) reserved.add(attachmentId)
    return { ...previous, slotId: slot.id, label: slot.label, attachmentId }
  })
  const unreserved = available.filter(id => !reserved.has(id))
  let cursor = 0
  return next.map(binding => binding.attachmentId
    ? binding
    : { ...binding, attachmentId: unreserved[cursor++] || '' })
}
