/**
 * 上下文预算：把要发给模型的对话裁剪到所选窗口以内。
 *
 * - 窗口可选 200k / 500k / 1M tokens；
 * - 自动压缩开启时，累计用量超过「窗口 × 阈值」就开始丢弃最早的消息，并留一条系统说明；
 * - 自动压缩关闭时只在真的超过整个窗口才裁剪，避免请求被上游拒绝。
 *
 * 估算用轻量规则：中日韩字符按 1 token、其余字符按 4 字符 1 token，和常见分词器够接近，
 * 只用于「会不会超」的判断，不参与计费。
 */

export const CONTEXT_WINDOW_CHOICES = Object.freeze([
  { value: '200k', label: '200k', tokens: 200_000 },
  { value: '500k', label: '500k', tokens: 500_000 },
  { value: '1M', label: '1M', tokens: 1_000_000 },
])
export const CONTEXT_WINDOW_DEFAULT = '200k'
export const COMPACT_THRESHOLD_DEFAULT = 60
export const COMPACT_THRESHOLD_MIN = 40
export const COMPACT_THRESHOLD_MAX = 90

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/g

export function contextWindowTokens(value) {
  const match = CONTEXT_WINDOW_CHOICES.find(item => item.value === String(value || ''))
  return match ? match.tokens : CONTEXT_WINDOW_CHOICES[0].tokens
}

export function estimateTokens(text) {
  const value = String(text ?? '')
  if (!value) return 0
  const cjk = value.match(CJK)?.length || 0
  const rest = value.length - cjk
  return cjk + Math.ceil(rest / 4)
}

export function messageTokens(message) {
  if (!message) return 0
  let total = estimateTokens(message.content)
  if (Array.isArray(message.images)) total += message.images.length * 800
  if (message.media) total += 800
  return total
}

export function normalizeCompactThreshold(value, fallback = COMPACT_THRESHOLD_DEFAULT) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(COMPACT_THRESHOLD_MAX, Math.max(COMPACT_THRESHOLD_MIN, Math.round(number)))
}

/**
 * @returns {{ messages: Array, trimmed: number, estimatedTokens: number, budgetTokens: number, windowTokens: number, threshold: number }}
 */
export function fitMessagesToContext(messages, {
  window = CONTEXT_WINDOW_DEFAULT,
  autoCompact = true,
  threshold = COMPACT_THRESHOLD_DEFAULT,
  minimumKeep = 2,
} = {}) {
  const list = Array.isArray(messages) ? messages : []
  const windowTokens = contextWindowTokens(window)
  const ratio = normalizeCompactThreshold(threshold) / 100
  const budgetTokens = Math.floor(windowTokens * (autoCompact ? ratio : 1))
  const estimatedTokens = list.reduce((sum, message) => sum + messageTokens(message), 0)
  if (estimatedTokens <= budgetTokens) {
    return { messages: list.slice(), trimmed: 0, estimatedTokens, budgetTokens, windowTokens, threshold: normalizeCompactThreshold(threshold) }
  }
  // 从最新往回装，保证最后几轮一定留下。
  const kept = []
  let used = 0
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const cost = messageTokens(list[index])
    if (kept.length >= minimumKeep && used + cost > budgetTokens) break
    kept.unshift(list[index])
    used += cost
  }
  const trimmed = list.length - kept.length
  if (trimmed > 0 && autoCompact) {
    kept.unshift({ role: 'system', content: `较早的 ${trimmed} 条对话已按上下文设置省略，请基于后续内容回答。` })
  }
  return { messages: kept, trimmed, estimatedTokens: used, budgetTokens, windowTokens, threshold: normalizeCompactThreshold(threshold) }
}
