export const IMAGE_TIMEOUT_DEFAULT = 360
export const IMAGE_TIMEOUT_MAX = 3600
export const RESULT_TRANSPORTS = Object.freeze([
  { id: 'auto', label: '自动' },
  { id: 'base64', label: 'Base64' },
  { id: 'url', label: 'URL' },
])
export const RESULT_FORMATS = Object.freeze([
  { id: 'png', label: 'PNG', mime: 'image/png' },
  { id: 'jpg', label: 'JPEG', mime: 'image/jpeg' },
  { id: 'webp', label: 'WebP', mime: 'image/webp' },
  { id: 'gif', label: 'GIF', mime: 'image/gif' },
  { id: 'svg', label: 'SVG', mime: 'image/svg+xml' },
  { id: 'avif', label: 'AVIF', mime: 'image/avif' },
  { id: 'bmp', label: 'BMP', mime: 'image/bmp' },
  { id: 'heic', label: 'HEIC', mime: 'image/heic' },
  { id: 'heif', label: 'HEIF', mime: 'image/heif' },
])

export function resultFormat(mime) {
  const type = typeof mime === 'string' ? mime.split(';', 1)[0].trim().toLowerCase() : ''
  return RESULT_FORMATS.find(item => item.mime === type)
}

export function defaultResultPreferences() {
  return { formats: RESULT_FORMATS.map(item => item.id), transport: 'auto', timeoutSeconds: IMAGE_TIMEOUT_DEFAULT, autoExpandSvgLayers: false }
}

export function resultPreferenceError(value) {
  if (!Array.isArray(value?.formats) || !value.formats.length) return '至少选择一种接收格式。'
  if (value.transport !== undefined && !RESULT_TRANSPORTS.some(item => item.id === value.transport)) return '接收协议无效。'
  if (value.formats.length > RESULT_FORMATS.length || !value.formats.every(id => RESULT_FORMATS.some(format => format.id === id))) return '接收格式无效。'
  if (!Number.isInteger(value.timeoutSeconds) || value.timeoutSeconds < 1 || value.timeoutSeconds > IMAGE_TIMEOUT_MAX) {
    return `生图超时须为 1 至 ${IMAGE_TIMEOUT_MAX} 之间的整数秒。`
  }
  if (value.autoExpandSvgLayers !== undefined && typeof value.autoExpandSvgLayers !== 'boolean') return 'SVG 图层展开设置无效。'
  return ''
}
