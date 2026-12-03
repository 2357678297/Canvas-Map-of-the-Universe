export const MEDIA_DURATION_OPTIONS = Object.freeze([5, 10, 15, 20, 30])

function nonNegativeInteger(value, fallback = null) {
  if (value === '' || value === null || value === undefined) return fallback
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : fallback
}

function normalizeDurationOptions(value) {
  const source = Array.isArray(value) ? value : MEDIA_DURATION_OPTIONS
  const options = [...new Set(source
    .map((item) => Number(item))
    .filter((item) => MEDIA_DURATION_OPTIONS.includes(item)))]
    .sort((a, b) => a - b)
  return options.length ? options : [...MEDIA_DURATION_OPTIONS]
}

export function normalizeMediaPricing(value = {}) {
  if (!value || typeof value !== 'object') return null
  const imageCredits = nonNegativeInteger(value.imageCredits)
  const rawVideo = value.videoCreditsByDuration && typeof value.videoCreditsByDuration === 'object'
    ? value.videoCreditsByDuration
    : {}
  const durationOptions = normalizeDurationOptions(value.durationOptions)
  const videoCreditsByDuration = {}
  for (const duration of durationOptions) {
    const credits = nonNegativeInteger(rawVideo[duration] ?? rawVideo[String(duration)])
    if (credits !== null) videoCreditsByDuration[String(duration)] = credits
  }
  if (imageCredits === null && !Object.keys(videoCreditsByDuration).length) return null
  const configuredMax = nonNegativeInteger(value.maxVideoSeconds, null)
  const maxVideoSeconds = configuredMax === null
    ? Math.max(...durationOptions)
    : ([...durationOptions].reverse().find((duration) => duration <= configuredMax) || durationOptions[0])
  return {
    billingUnit: 'request',
    imageCredits,
    videoCreditsByDuration,
    durationOptions,
    maxVideoSeconds,
  }
}

export function normalizeMediaDuration(value, pricing = {}) {
  const normalized = normalizeMediaPricing(pricing)
  const options = normalized?.durationOptions?.length ? normalized.durationOptions : [...MEDIA_DURATION_OPTIONS]
  const maxVideoSeconds = normalized?.maxVideoSeconds || Math.max(...options)
  const requested = Math.max(1, Number(value) || options[0])
  const capped = Math.min(requested, maxVideoSeconds)
  return options.find((duration) => duration >= capped) || options[options.length - 1]
}

export function resolveMediaDescriptionCost(pricing = {}, input = {}) {
  const normalized = normalizeMediaPricing(pricing)
  if (!normalized) return null
  const mediaType = String(input.mediaType || 'image').trim().toLowerCase() === 'video' ? 'video' : 'image'
  if (mediaType === 'image') {
    if (normalized.imageCredits === null) return null
    return { mediaType, unitCost: normalized.imageCredits, billedDuration: null }
  }
  const requestedDuration = Math.max(1, Math.ceil(Number(input.duration) || normalized.durationOptions[0]))
  const maxDuration = normalized.maxVideoSeconds
  const completeSegments = Math.floor((requestedDuration - 1) / maxDuration)
  const remainder = requestedDuration - completeSegments * maxDuration
  const remainderDuration = normalizeMediaDuration(remainder, normalized)
  const completeSegmentCost = normalized.videoCreditsByDuration[String(maxDuration)]
  const remainderCost = normalized.videoCreditsByDuration[String(remainderDuration)]
  if (completeSegmentCost === undefined || remainderCost === undefined) return null
  return {
    mediaType,
    unitCost: completeSegments * completeSegmentCost + remainderCost,
    billedDuration: completeSegments * maxDuration + remainderDuration,
    requestedDuration,
    segmentCount: completeSegments + 1,
  }
}
