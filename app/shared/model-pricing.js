const IMAGE_MODE_FEATURES = ['text-to-image', 'image-to-image']
const KNOWN_FEATURES = new Set([
  ...IMAGE_MODE_FEATURES,
  'layer-decompose',
  'ai-edit',
  'ai-edit-max',
  'video-generate',
  'video-understanding',
])

function normalizedModelKey(modelId) {
  return String(modelId || '').trim().toLowerCase()
}

export function modelPricingFeatures(modelId, model = {}) {
  const key = normalizedModelKey(modelId)
  const role = String(model.role || '').trim().toLowerCase()
  const current = String(model.pricingFeature || '').trim()

  if (key === 'qianwen-image2-pro') return []
  if (key === 'qwen-image-layered' || key.includes('sam3') || role === 'segment') return ['layer-decompose']
  if (key === 'nano-banana-pro-4k-vip') return [...IMAGE_MODE_FEATURES, 'ai-edit-max']
  if (key.includes('nano-banana-pro')) return [...IMAGE_MODE_FEATURES, 'ai-edit']
  if (key === 'nano-banana-2' || key.includes('nano-banana-2')) return IMAGE_MODE_FEATURES
  if (key.includes('banana') || role === 'ai-edit') return ['ai-edit']
  if (role === 'video-generate') return ['video-generate']
  if (role === 'video-understanding') return ['video-understanding']
  if (/seedream|gpt[-_]?image|(^|[-_])image2($|[-_])/.test(key)) return IMAGE_MODE_FEATURES

  if (['text', 'multimodal', 'vision', 'video-understanding', 'ocr', 'selling-points'].includes(role) || !role) return []
  if (role === 'generate') return KNOWN_FEATURES.has(current) ? [current] : ['text-to-image']
  return KNOWN_FEATURES.has(current) ? [current] : []
}

export function normalizeModelPricingFeature(modelId, model = {}, requestedFeature) {
  const allowed = modelPricingFeatures(modelId, model)
  if (!allowed.length) return ''
  const requested = String(requestedFeature || '').trim()
  if (allowed.includes(requested)) return requested
  const current = String(model.pricingFeature || '').trim()
  if (allowed.includes(current)) return current
  return allowed[0]
}
