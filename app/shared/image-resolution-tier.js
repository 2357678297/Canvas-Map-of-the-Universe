export const IMAGE_RESOLUTION_TIERS = Object.freeze(['1K', '2K', '3K', '4K'])

export function imageResolutionLongEdge(value = '') {
  const raw = String(value || '').trim().toUpperCase()
  if (raw === '1K') return 1024
  if (raw === '2K') return 2048
  if (raw === '3K') return 3072
  if (raw === '4K') return 4096
  const match = raw.match(/^(\d{3,5})\s*[X×]\s*(\d{3,5})$/)
  return match ? Math.max(Number(match[1]), Number(match[2])) : 0
}

export function normalizeImageResolutionTier(value = '') {
  const raw = String(value || '').trim().toUpperCase()
  if (IMAGE_RESOLUTION_TIERS.includes(raw)) return raw
  const edge = imageResolutionLongEdge(raw)
  if (edge >= 3840) return '4K'
  if (edge >= 2560) return '3K'
  if (edge >= 1536) return '2K'
  return '1K'
}

export function isTimesCardResolution(value = '') {
  return normalizeImageResolutionTier(value) === '1K'
}
