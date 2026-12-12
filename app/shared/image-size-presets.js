// 主流图片比例：14 种（不含「自动」）。顺序按常用程度排，宽高都保留 16 的整数倍。
export const IMAGE_RATIO_CHOICES = Object.freeze([
  '1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16',
  '5:4', '4:5', '21:9', '9:21', '2:1', '1:2', '3:1',
])

/**
 * 比例对应的线上尺寸。前三个是 OpenAI Images 的原生尺寸，保持原样；
 * 其余按约 150 万像素、长边 1536 计算，四舍五入到 16 的倍数。
 */
export const OPENAI_FIXED_IMAGE_SIZES = Object.freeze({
  '1:1': '1024x1024',
  '3:2': '1536x1024',
  '2:3': '1024x1536',
  '4:3': '1408x1056',
  '3:4': '1056x1408',
  '16:9': '1536x864',
  '9:16': '864x1536',
  '5:4': '1280x1024',
  '4:5': '1024x1280',
  '21:9': '1536x656',
  '9:21': '656x1536',
  '2:1': '1536x768',
  '1:2': '768x1536',
  '3:1': '1536x512',
})

/** 'auto' 原样返回；未知比例退回 auto，避免把 undefined 发给上游。 */
export function imageSizeForRatio(ratio) {
  const value = String(ratio || '').trim()
  if (!value || value === 'auto') return 'auto'
  return OPENAI_FIXED_IMAGE_SIZES[value] || 'auto'
}

// Only these models declare the GPT Image 1 quality and transparency contract.
export function supportsDesktopGptImageControls(model) {
  return model?.adapter === 'openai-images' && ['gpt-image-1', 'gpt-image-1-mini', 'gpt-image-1.5'].includes(String(model.model || '').toLowerCase())
}
