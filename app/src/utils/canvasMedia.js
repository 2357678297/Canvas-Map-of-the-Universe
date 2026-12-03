import { normalizeMediaMime } from '../../shared/media-mime.js'

export const CANVAS_VIDEO_HEADER_HEIGHT = 32
export const CANVAS_VIDEO_DEFAULT_WIDTH = 480

const VIDEO_EXTENSION_RE = /\.(mp4|webm|og[gv])$/i

export function canvasMediaType(item) {
  if (!item) return ''
  const explicit = String(item.mediaType || '').toLowerCase()
  if (explicit === 'image' || explicit === 'video') return explicit
  const kind = String(item.kind || item.type || '').toLowerCase()
  if (kind === 'image' || kind === 'video') return kind
  const mime = normalizeMediaMime(item.mime || item._mime)
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  return isVideoFileLike(item) ? 'video' : ''
}

export function isCanvasMediaCard(item) {
  if (!item) return false
  const kind = String(item.kind || item.type || '').toLowerCase()
  return kind === 'media' || item._blankUpload === true || item.mediaType === 'image' || item.mediaType === 'video'
}

export function isVideoFileLike(file) {
  if (!file) return false
  const mime = normalizeMediaMime(file.type || file.mime)
  if (['video/mp4', 'video/webm', 'video/ogg'].includes(mime)) return true
  return VIDEO_EXTENSION_RE.test(String(file.name || ''))
}

export function isVideoMediaItem(item) {
  return canvasMediaType(item) === 'video'
}

export function videoNodeSizeFromPixels(pixelWidth, pixelHeight, preferredWidth = CANVAS_VIDEO_DEFAULT_WIDTH) {
  const sourceWidth = Number(pixelWidth)
  const sourceHeight = Number(pixelHeight)
  const width = Math.max(240, Math.round(Number(preferredWidth) || CANVAS_VIDEO_DEFAULT_WIDTH))
  const aspect = sourceWidth > 0 && sourceHeight > 0 ? sourceWidth / sourceHeight : 16 / 9
  // 标题栏已移到节点外（浮在节点上方），节点高度不再需要预留 CANVAS_VIDEO_HEADER_HEIGHT
  return {
    w: width,
    h: Math.max(135, Math.round(width / aspect)),
  }
}

export function syncVideoNodeGeometry(card, pixelWidth, pixelHeight) {
  if (!card || typeof card !== 'object') return false
  const sourceWidth = Math.round(Number(pixelWidth) || 0)
  const sourceHeight = Math.round(Number(pixelHeight) || 0)
  if (!(sourceWidth > 0 && sourceHeight > 0)) return false

  const size = videoNodeSizeFromPixels(sourceWidth, sourceHeight, card.cw)
  const changed = Number(card.cw) !== size.w || Number(card.ch) !== size.h ||
    Number(card._pixelW) !== sourceWidth || Number(card._pixelH) !== sourceHeight

  card.cw = size.w
  card.ch = size.h
  card._pixelW = sourceWidth
  card._pixelH = sourceHeight
  return changed
}

export function isVideoControlStripPointer(clientY, rect, active = false) {
  if (!active || !rect) return false
  const top = Number(rect.top)
  const height = Number(rect.height)
  const pointerY = Number(clientY)
  if (![top, height, pointerY].every(Number.isFinite) || height <= 0) return false
  const controlHeight = Math.min(56, Math.max(36, height * 0.12))
  return pointerY >= top + height - controlHeight && pointerY <= top + height
}

export function normalizeMediaDuration(value, fallback = 0) {
  const duration = Number(value)
  if (Number.isFinite(duration) && duration > 0) return duration
  const fallbackDuration = Number(fallback)
  return Number.isFinite(fallbackDuration) && fallbackDuration > 0 ? fallbackDuration : 0
}

export function formatVideoDuration(seconds) {
  const total = Math.round(normalizeMediaDuration(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${minutes}:${String(secs).padStart(2, '0')}`
}
