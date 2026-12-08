// Native OpenAI Images templates use these wire sizes, not the tier's nominal edge.
export const OPENAI_FIXED_IMAGE_SIZES = Object.freeze({ '1:1': '1024x1024', '3:2': '1536x1024', '2:3': '1024x1536' })

// Only these models declare the GPT Image 1 quality and transparency contract.
export function supportsDesktopGptImageControls(model) {
  return model?.adapter === 'openai-images' && ['gpt-image-1', 'gpt-image-1-mini', 'gpt-image-1.5'].includes(String(model.model || '').toLowerCase())
}
