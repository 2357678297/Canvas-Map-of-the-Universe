export const VIDEO_RESOLUTION_KEYS = Object.freeze(['480p', '720p', '768p', '1080p', '2k', '4k'])
export const VIDEO_RESOLUTION_LABELS = Object.freeze({
  '480p': '480p',
  '720p': '720p',
  '768p': '768p',
  '1080p': '1080p',
  '2k': '2K',
  '4k': '4K',
})

const VIDEO_RESOLUTION_ALIASES = Object.freeze({
  '480': '480p',
  '480p': '480p',
  sd: '480p',
  '720': '720p',
  '720p': '720p',
  hd: '720p',
  '768': '768p',
  '768p': '768p',
  '1080': '1080p',
  '1080p': '1080p',
  fullhd: '1080p',
  '2k': '2k',
  '2kp': '2k',
  '1440': '2k',
  '1440p': '2k',
  '4k': '4k',
  '4kp': '4k',
  '2160': '4k',
  '2160p': '4k',
  uhd: '4k',
})

export function normalizeVideoResolutionKey(value, fallback = '') {
  const key = String(value || '').trim().toLowerCase().replace(/\s+/g, '')
  if (VIDEO_RESOLUTION_ALIASES[key]) return VIDEO_RESOLUTION_ALIASES[key]
  return /^\d{3,4}p$/.test(key) ? key : fallback
}

export function normalizeVideoResolutionList(value, fallback = VIDEO_RESOLUTION_KEYS) {
  const source = Array.isArray(value) ? value : fallback
  const normalized = [...new Set(source.map((item) => normalizeVideoResolutionKey(item)).filter(Boolean))]
  if (normalized.length) return normalized
  return [...new Set((Array.isArray(fallback) ? fallback : VIDEO_RESOLUTION_KEYS)
    .map((item) => normalizeVideoResolutionKey(item))
    .filter(Boolean))]
}
