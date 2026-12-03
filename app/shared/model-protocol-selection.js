/** A channel holds endpoint/credentials; each model may select its own protocol. */
export function supportsModelProfile(preset, profileId) {
  return Array.isArray(preset?.capabilityProfileIds) && preset.capabilityProfileIds.includes(profileId)
}

export function geminiPresetIdForProfile(id, profileId) {
  if (id === 'gemini-images' && ['text-generation', 'multimodal'].includes(profileId)) return 'gemini-generate-content'
  if (id === 'gemini-generate-content' && profileId === 'image-generation') return 'gemini-images'
  return id
}

function findPreset(presets, id) {
  return Array.isArray(presets) ? presets.find(item => item.id === id) : presets[id]
}

export function modelProtocolPreset(model = {}, channel = {}, presets = {}) {
  const id = String(model.protocolPresetId || channel.presetId || '').trim()
  const geminiId = geminiPresetIdForProfile(id, model.capabilityProfileId)
  const preset = (geminiId !== id && findPreset(presets, geminiId)) || findPreset(presets, id)
  if (!preset) throw new Error('模型协议不存在：' + id)
  if (model.capabilityProfileId && !supportsModelProfile(preset, model.capabilityProfileId)) {
    throw new Error('模型协议「' + (preset.label || id) + '」不支持模型类型「' + model.capabilityProfileId + '」')
  }
  return preset
}

/** Suggest a known protocol variant; custom protocols require explicit selection. */
export function suggestModelProtocolId(channelPreset, profileId, presets = []) {
  const geminiId = geminiPresetIdForProfile(channelPreset?.id, profileId)
  if (geminiId !== channelPreset?.id && supportsModelProfile(findPreset(presets, geminiId), profileId)) return geminiId
  if (supportsModelProfile(channelPreset, profileId)) return ''
  if (!['openai-chat', 'openai-images', 'velapi-images', 'velapi-video-generations'].includes(channelPreset?.id)) return ''
  const id = ['text-generation', 'multimodal'].includes(profileId) ? 'openai-chat'
    : profileId === 'image-generation' ? 'openai-images'
      : profileId === 'video-generation' ? 'velapi-video-generations' : ''
  const preset = findPreset(presets, id)
  return supportsModelProfile(preset, profileId) ? id : ''
}

/** Names are discovery hints only; administrators must still confirm capability declarations. */
export function discoveredModelProfile(modelId, fallback = 'image-generation') {
  const id = String(modelId || '').toLowerCase()
  if (/video|seedance|veo|kling|hailuo|wan[-_ ]?\d|sora|luma|runway|happy[-_ ]?horse/.test(id)) return 'video-generation'
  if (/image|imagine|seedream|nano[-_ ]?banana|flux|dall[-_ ]?e|stable[-_ ]?diffusion/.test(id)) return 'image-generation'
  if (/^(grok[-_ ]?\d|gpt[-_ ]?\d|o[134](?:[-_.]|$)|claude|deepseek|qwen|glm[-_ ]?\d|gemini)/.test(id)) return 'text-generation'
  return fallback
}
