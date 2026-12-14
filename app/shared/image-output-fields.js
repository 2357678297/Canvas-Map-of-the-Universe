/**
 * 图片输出字段的协议映射。
 *
 * 同一个「透明背景 / 接受 SVG」意图，在不同上游协议里落在不同的 JSON 位置：
 * - openai-images：顶层 `background`、`output_format`
 * - gemini-images：Banana 3 使用 `generationConfig.imageConfig.background`，旧版保留提示词兼容
 *
 * 这里只描述"该发什么"，具体请求体的拼装仍由各自 adapter 完成。
 */

import { gptImageProfileForName } from './image-size-presets.js'

// Only inspect the upstream model name. Display labels and local route IDs are arbitrary.
export function isBanana3ImageModel(name) {
  return /^(?:google\/)?(?:gemini[-_. ]?)?(?:nano[-_. ]?)?banana[-_. ]?3(?=$|[-_:@/#\s]|\.(?!\d))/i.test(String(name || '').trim())
}

export function geminiSvgLayering(model, acceptSvg) {
  return acceptSvg === true && isBanana3ImageModel(model)
}

export const GEMINI_LAYERED_SVG_HINT = '请生成可编辑的分层 SVG，将主要元素分成独立图层。'

export function imageBackgroundMode(adapter, model) {
  const banana = isBanana3ImageModel(model)
  if (!banana && !gptImageProfileForName(model)) return ''
  if (adapter === 'gemini-image') return banana ? 'gemini' : ''
  if (adapter === 'openai-images' || adapter === 'agnes-image') return 'images'
  if (adapter === 'openai-responses-image') return 'responses'
  if (adapter === 'openai-chat') return 'prompt'
  return ''
}

// Gemini Developer API expects an uppercase enum in generationConfig.imageConfig.
// Leave the MIME type unset so a transparent result is returned as PNG.
export function geminiImageBackground(model, background) {
  return isBanana3ImageModel(model) && ['transparent', 'opaque'].includes(background)
    ? { background: background.toUpperCase() } : {}
}

const OPENAI_IMAGES = Object.freeze({
  background: Object.freeze({
    transparent: Object.freeze({ background: 'transparent', output_format: 'png' }),
    opaque: Object.freeze({ background: 'opaque' }),
    auto: Object.freeze({ background: 'auto' }),
  }),
  svg: Object.freeze({
    output_format: 'png',
    promptHint: '如果接口支持矢量输出，请直接返回 SVG 源码；否则返回最高分辨率位图。',
  }),
})

const GEMINI_IMAGES = Object.freeze({
  background: Object.freeze({
    transparent: Object.freeze({ promptHint: '输出透明背景 PNG，保留 alpha 通道，不要绘制任何背景色或渐变底。' }),
    opaque: Object.freeze({ promptHint: '输出不透明背景的完整画面。' }),
    auto: Object.freeze({}),
  }),
  svg: Object.freeze({
    promptHint: '输出可编辑的 SVG 矢量源码：根节点为 <svg>，每个图层用 <g id="layer-…"> 分组，不要返回位图。',
    responseModalities: Object.freeze(['TEXT']),
  }),
})

export const IMAGE_OUTPUT_PROTOCOL_FIELDS = Object.freeze({
  'openai-images': OPENAI_IMAGES,
  'gemini-images': GEMINI_IMAGES,
})

/** 已知协议判断：openai / gemini 两族的字段位置不同。 */
export function imageOutputProtocol(protocol = '') {
  const value = String(protocol || '')
  if (/gemini/i.test(value)) return 'gemini-images'
  if (/openai|gpt|images/i.test(value)) return 'openai-images'
  return ''
}

/**
 * 拆出协议字段与提示词补充。
 * @returns {{ fields: Record<string, unknown>, promptHints: string[], protocol: string }}
 */
export function resolveImageOutputFields(protocol, { background = 'auto', acceptSvg = false } = {}) {
  const key = IMAGE_OUTPUT_PROTOCOL_FIELDS[protocol] ? protocol : imageOutputProtocol(protocol)
  const table = key ? IMAGE_OUTPUT_PROTOCOL_FIELDS[key] : null
  if (!table) return { fields: {}, promptHints: [], protocol: '' }
  const fields = {}
  const promptHints = []
  const apply = entry => {
    if (!entry) return
    for (const [name, value] of Object.entries(entry)) {
      if (name === 'promptHint') promptHints.push(value)
      else if (name === 'responseModalities') fields.responseModalities = [...value]
      else fields[name] = value
    }
  }
  if (background && Object.hasOwn(table.background, background)) apply(table.background[background])
  if (acceptSvg) apply(table.svg)
  return { fields, promptHints, protocol: key }
}

/** 把提示词补充拼进原始 prompt，去重且保持顺序。 */
export function withPromptHints(prompt, hints = []) {
  const text = String(prompt || '')
  const seen = new Set()
  const merged = []
  for (const hint of hints) {
    if (!hint || seen.has(hint) || text.includes(hint)) continue
    seen.add(hint)
    merged.push(hint)
  }
  return merged.length ? `${text}\n\n${merged.join('\n')}` : text
}
