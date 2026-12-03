export const IMAGE_QUALITY_KEYS = Object.freeze(['low', 'medium', 'high'])
/** 质量档位展示顺序：声明了什么就支持什么，这里只决定排序 */
export const QUALITY_KEY_ORDER = Object.freeze(['auto', 'low', 'medium', 'high', 'xhigh', 'max'])
export const IMAGE_RESOLUTION_KEYS = Object.freeze(['1K', '2K', '4K'])
export const IMAGE_QUALITY_LABELS = Object.freeze({
  auto: '自动',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高',
})

import { normalizeImageResolutionTier } from './image-resolution-tier.js'

const TIER_KEYS = ['free', 'silver', 'gold', 'diamond']

export function normalizeImageQuality(value = 'low') {
  const key = String(value || '').trim().toLowerCase()
  return QUALITY_KEY_ORDER.includes(key) ? key : 'low'
}

export function supportedImageQualities(model = {}, fallback = IMAGE_QUALITY_KEYS) {
  const capabilityValues = model?.capabilities?.controls?.quality?.enabled !== false
    ? model?.capabilities?.controls?.quality?.values
    : []
  const configured = Array.isArray(capabilityValues) && capabilityValues.length
    ? capabilityValues
    : (Array.isArray(model?.supportedQualities) ? model.supportedQualities : [])
  // 声明即真源：档位不再被默认三档裁剪，只按展示顺序排序（未知档位排在末尾）
  const normalized = [...new Set(configured.map((value) => String(value || '').trim().toLowerCase()).filter(Boolean))]
  if (normalized.length) {
    return [
      ...QUALITY_KEY_ORDER.filter((key) => normalized.includes(key)),
      ...normalized.filter((key) => !QUALITY_KEY_ORDER.includes(key)),
    ]
  }
  const fallbackKeys = Array.isArray(fallback) ? fallback : IMAGE_QUALITY_KEYS
  return IMAGE_QUALITY_KEYS.filter((key) => fallbackKeys.includes(key))
}

export function normalizeImageQualityForModel(value, model = {}) {
  const supported = supportedImageQualities(model)
  if (!supported.length) return ''
  const requested = normalizeImageQuality(value)
  if (supported.includes(requested)) return requested
  const preferred = normalizeImageQuality(model?.defaultQuality)
  return supported.includes(preferred) ? preferred : supported[0]
}

export function normalizeImageResolution(value = '') {
  return normalizeImageResolutionTier(value)
}

function normalizeTierPrice(value, fallback = 0) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const free = Math.max(0, Number(value.free ?? fallback) || 0)
    return Object.fromEntries(TIER_KEYS.map((tier) => [tier, Math.max(0, Number(value[tier] ?? free) || 0)]))
  }
  const amount = Math.max(0, Number(value ?? fallback) || 0)
  return Object.fromEntries(TIER_KEYS.map((tier) => [tier, amount]))
}

export function normalizeQualityResolutionSurcharges(input = {}, fallbackResolutionSurcharges = {}) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const fallback = fallbackResolutionSurcharges && typeof fallbackResolutionSurcharges === 'object'
    ? fallbackResolutionSurcharges
    : {}
  return Object.fromEntries(IMAGE_QUALITY_KEYS.map((quality) => {
    const qualitySource = source[quality] && typeof source[quality] === 'object' ? source[quality] : {}
    const resolutions = Object.fromEntries(IMAGE_RESOLUTION_KEYS.map((resolution) => {
      const fallbackValue = fallback[resolution] ?? fallback[resolution.toLowerCase()] ?? 0
      return [resolution, normalizeTierPrice(qualitySource[resolution], fallbackValue?.free ?? fallbackValue)]
    }))
    return [quality, resolutions]
  }))
}

export function qualityResolutionSurcharge(matrix, quality, resolution, tier = 'free', fallbackResolutionSurcharges = {}) {
  const normalized = normalizeQualityResolutionSurcharges(matrix, fallbackResolutionSurcharges)
  const qualityKey = normalizeImageQuality(quality)
  const resolutionKey = normalizeImageResolution(resolution)
  return Math.max(0, Number(normalized[qualityKey]?.[resolutionKey]?.[tier] ?? normalized[qualityKey]?.[resolutionKey]?.free ?? 0) || 0)
}

export function isGptImage2ModelId(modelId = '', model = {}) {
  const candidates = [
    modelId,
    model?.name,
    model?.label,
    model?.api?.model,
    ...(Array.isArray(model?.models) ? model.models : []),
  ].map((value) => String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, ''))
  return candidates.some((key) => key === 'image2' || key.includes('gptimage2'))
}
