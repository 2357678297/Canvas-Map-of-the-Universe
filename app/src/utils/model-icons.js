const MODEL_ICON_PATHS = Object.freeze({
  openai: '/model-icons/openai.png',
  gpt: '/model-icons/openai.png',
  image2: '/model-icons/openai.png',
  banana: '/model-icons/nanobanana-color.png',
  seedream: '/model-icons/volcengine.png',
  seedance: '/model-icons/volcengine.png',
  doubao: '/model-icons/doubao.png',
  jimeng: '/model-icons/volcengine.png',
  happyhorse: '/model-icons/aliyun.ico',
  qwen: '/model-icons/aliyun.ico',
})

function safeIconPath(value) {
  const raw = String(value || '').trim()
  if (/^\/(?:model-icons|favicon\.png)(?:[/?#]|$)/i.test(raw)) return raw
  return ''
}

export function modelIconPath(modelId = '', model = {}) {
  const configured = safeIconPath(model?.iconPath || model?.icon || model?.iconUrl)
  if (configured) return configured
  const id = String(modelId || model?.id || model?.name || '').toLowerCase()
  const match = Object.keys(MODEL_ICON_PATHS).find((key) => id.includes(key))
  return match ? MODEL_ICON_PATHS[match] : ''
}

export { MODEL_ICON_PATHS }
