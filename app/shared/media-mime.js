export const ALLOWED_CANVAS_MEDIA_MIME_TYPES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'video/mp4',
  'video/webm',
  'video/ogg',
])

export function normalizeMediaMime(value = '') {
  return String(value || '').split(';', 1)[0].trim().toLowerCase()
}

export function isAllowedCanvasMediaMime(value = '') {
  return ALLOWED_CANVAS_MEDIA_MIME_TYPES.includes(normalizeMediaMime(value))
}
