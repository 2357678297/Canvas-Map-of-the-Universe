export const ARTBOARD_MAX_EXPORT_EDGE = 8192
export const ARTBOARD_MAX_STROKES = 500
export const ARTBOARD_MAX_POINTS_PER_STROKE = 4000

function finite(value, fallback = 0) {
  const next = Number(value)
  return Number.isFinite(next) ? next : fallback
}

export function normalizeArtboardPoint(point) {
  return {
    x: finite(point?.x),
    y: finite(point?.y),
    pressure: Math.max(0.1, Math.min(1, finite(point?.pressure, 0.5))),
  }
}

export function normalizeArtboardStroke(stroke) {
  const points = (Array.isArray(stroke?.points) ? stroke.points : [])
    .slice(0, ARTBOARD_MAX_POINTS_PER_STROKE)
    .map(normalizeArtboardPoint)
  return {
    id: String(stroke?.id || `stroke_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`),
    color: /^#[\da-f]{6}$/i.test(String(stroke?.color || '')) ? String(stroke.color) : '#ff8a3d',
    width: Math.max(1, Math.min(96, finite(stroke?.width, 8))),
    points,
  }
}

export function normalizeArtboardStrokes(strokes) {
  return (Array.isArray(strokes) ? strokes : [])
    .slice(-ARTBOARD_MAX_STROKES)
    .map(normalizeArtboardStroke)
    .filter((stroke) => stroke.points.length)
}

export function createArtboardStroke(point, options = {}) {
  return normalizeArtboardStroke({
    id: options.id,
    color: options.color,
    width: options.width,
    points: [point],
  })
}

export function appendArtboardPoint(stroke, point, minDistance = 0.8) {
  const next = normalizeArtboardPoint(point)
  const points = Array.isArray(stroke?.points) ? stroke.points : []
  const last = points[points.length - 1]
  if (last && Math.hypot(next.x - finite(last.x), next.y - finite(last.y)) < Math.max(0, finite(minDistance))) {
    return stroke
  }
  return {
    ...normalizeArtboardStroke(stroke),
    points: [...points, next].slice(-ARTBOARD_MAX_POINTS_PER_STROKE),
  }
}

export function artboardStrokePath(stroke) {
  const points = normalizeArtboardStroke(stroke).points
  if (!points.length) return ''
  if (points.length === 1) {
    const point = points[0]
    return `M ${point.x} ${point.y} L ${point.x + 0.01} ${point.y + 0.01}`
  }
  if (points.length === 2) return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`
  let path = `M ${points[0].x} ${points[0].y}`
  for (let index = 1; index < points.length - 1; index++) {
    const current = points[index]
    const next = points[index + 1]
    path += ` Q ${current.x} ${current.y} ${(current.x + next.x) / 2} ${(current.y + next.y) / 2}`
  }
  const last = points[points.length - 1]
  path += ` L ${last.x} ${last.y}`
  return path
}

function pointSegmentDistance(point, start, end) {
  const px = finite(point?.x)
  const py = finite(point?.y)
  const ax = finite(start?.x)
  const ay = finite(start?.y)
  const bx = finite(end?.x)
  const by = finite(end?.y)
  const dx = bx - ax
  const dy = by - ay
  if (!dx && !dy) return Math.hypot(px - ax, py - ay)
  const ratio = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - (ax + ratio * dx), py - (ay + ratio * dy))
}

export function artboardStrokeHitsPoint(stroke, point, radius = 10) {
  const normalized = normalizeArtboardStroke(stroke)
  const hitRadius = Math.max(1, finite(radius, 10)) + normalized.width / 2
  if (normalized.points.length === 1) {
    return pointSegmentDistance(point, normalized.points[0], normalized.points[0]) <= hitRadius
  }
  for (let index = 1; index < normalized.points.length; index++) {
    if (pointSegmentDistance(point, normalized.points[index - 1], normalized.points[index]) <= hitRadius) return true
  }
  return false
}

export function eraseArtboardStrokes(strokes, point, radius = 10) {
  return normalizeArtboardStrokes(strokes).filter((stroke) => !artboardStrokeHitsPoint(stroke, point, radius))
}

export function artboardExportSize(frame, requestedScale = 1, maxEdge = ARTBOARD_MAX_EXPORT_EDGE) {
  const width = Math.max(1, Math.round(finite(frame?.w, 960)))
  const height = Math.max(1, Math.round(finite(frame?.h, 640)))
  const scale = Math.max(1, Math.min(2, finite(requestedScale, 1)))
  const cap = Math.max(512, finite(maxEdge, ARTBOARD_MAX_EXPORT_EDGE))
  const fittedScale = Math.min(scale, cap / width, cap / height)
  return {
    width: Math.max(1, Math.round(width * fittedScale)),
    height: Math.max(1, Math.round(height * fittedScale)),
    scale: fittedScale,
    requestedScale: scale,
    capped: fittedScale < scale,
  }
}

export function artboardChildDrawRect(frame, card, exportSize) {
  const scaleX = finite(exportSize?.width, frame?.w || 1) / Math.max(1, finite(frame?.w, 1))
  const scaleY = finite(exportSize?.height, frame?.h || 1) / Math.max(1, finite(frame?.h, 1))
  return {
    x: (finite(card?.cx) - finite(frame?.x)) * scaleX,
    y: (finite(card?.cy) - finite(frame?.y)) * scaleY,
    w: Math.max(1, finite(card?.cw, 220)) * scaleX,
    h: Math.max(1, finite(card?.ch, 220)) * scaleY,
  }
}
