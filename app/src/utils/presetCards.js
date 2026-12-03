/**
 * 浪浪预设卡的前端纯逻辑（从 PreviewArchitecture.vue 抽出，便于单测）。
 *
 * 这里只做「服务端返回值 → 视图所需形状」的归一化与兜底轮换，
 * 不含任何请求逻辑，所以可以在 node 环境下直接测。
 */

/** 一次展示几张卡（与服务端默认 count 一致） */
export const ASSISTANT_PRESET_CARD_COUNT = 3

export const PRESET_SOURCE_LABELS = {
  library: '提示词库抽调',
  admin: '后台预设',
  fallback: '内置兜底',
}

/** 把服务端返回的卡片统一成视图字段：label 优先、image 兼容 imageUrl */
export function normalizePresetCards(list) {
  const cards = Array.isArray(list) ? list.filter(Boolean) : []
  return cards.map(item => ({
    ...item,
    label: item.label || item.title || '',
    image: item.image || item.imageUrl || '',
  }))
}

/** 卡片来源的中文标签（未知来源回落到兜底文案，不抛错） */
export function presetSourceLabel(source) {
  return PRESET_SOURCE_LABELS[String(source || '')] || PRESET_SOURCE_LABELS.fallback
}

/** 这批卡涉及的类型标签（去重、保序、剔除空值），用于卡片区的小字提示 */
export function presetTypeLabels(list) {
  const seen = new Set()
  for (const item of Array.isArray(list) ? list : []) {
    const label = String(item?.typeLabel || '').trim()
    if (label) seen.add(label)
  }
  return [...seen]
}

/**
 * 内置兜底列表的轮换窗口。
 * 服务端已按 seed 算好一批时不需要轮换；只有内置列表才在本地滚动。
 */
export function fallbackPresetWindow(list, batch = 0, count = ASSISTANT_PRESET_CARD_COUNT) {
  const options = Array.isArray(list) ? list.filter(Boolean) : []
  if (!options.length) return []
  const size = Math.max(1, Math.min(Number(count) || ASSISTANT_PRESET_CARD_COUNT, options.length))
  const start = ((Math.round(Number(batch) || 0) % options.length) + options.length) % options.length
  return Array.from({ length: size }, (_, offset) => options[(start + offset) % options.length])
}

/** 计算下一批的 seed（「换一批」用），避免无界增长 */
export function nextPresetSeed(seed, modulo = 100000) {
  const current = Math.round(Number(seed) || 0)
  return (current + 1) % modulo
}
