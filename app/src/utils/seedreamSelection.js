export function containImageRect(boardWidth, boardHeight, naturalWidth, naturalHeight) {
  const bw = Math.max(0, Number(boardWidth) || 0)
  const bh = Math.max(0, Number(boardHeight) || 0)
  const nw = Math.max(0, Number(naturalWidth) || 0)
  const nh = Math.max(0, Number(naturalHeight) || 0)
  if (!bw || !bh || !nw || !nh) return { left: 0, top: 0, width: 0, height: 0 }
  const scale = Math.min(bw / nw, bh / nh)
  const width = nw * scale
  const height = nh * scale
  return { left: (bw - width) / 2, top: (bh - height) / 2, width, height }
}

function clamp999(value) {
  return Math.max(0, Math.min(999, Math.round(Number(value) || 0)))
}

/**
 * Letterbox the natural image inside an anchor rect (any rect expressed in
 * viewport coordinates) and return the *content* rect, still in viewport
 * coordinates. Used as a fallback when the measured <img> element is
 * unavailable; the anchor is normally the board's getBoundingClientRect().
 */
export function letterboxRectInViewport(anchorRect, naturalWidth, naturalHeight) {
  const r = anchorRect || {}
  const w = Math.max(0, Number(r.width) || 0)
  const h = Math.max(0, Number(r.height) || 0)
  const nw = Math.max(0, Number(naturalWidth) || 0)
  const nh = Math.max(0, Number(naturalHeight) || 0)
  if (!w || !h || !nw || !nh) return { left: Number(r.left) || 0, top: Number(r.top) || 0, width: 0, height: 0 }
  const letter = containImageRect(w, h, nw, nh)
  return { left: (Number(r.left) || 0) + letter.left, top: (Number(r.top) || 0) + letter.top, width: letter.width, height: letter.height }
}

/**
 * Best-effort viewport content rect measured from the real <img> element.
 * object-fit:contain letterboxes inside the img element itself, so the img's
 * own getBoundingClientRect() (already border / padding / transform aware) is
 * the anchor. The layout size (offsetWidth/offsetHeight, unaffected by CSS
 * transform/zoom) is used to derive the scale factor so the letterbox stays
 * correct under ancestor scaling. Returns `fallbackRect` when the image cannot
 * be measured (not loaded, hidden, missing natural size).
 */
export function imageContentRectFromElement(img, fallbackRect = null) {
  if (!img || typeof img.getBoundingClientRect !== 'function') return fallbackRect
  const br = img.getBoundingClientRect()
  const layoutW = Number(img.offsetWidth) || Number(br.width) || 0
  const layoutH = Number(img.offsetHeight) || Number(br.height) || 0
  const nw = Number(img.naturalWidth) || 0
  const nh = Number(img.naturalHeight) || 0
  if (!br.width || !br.height || !layoutW || !layoutH || !nw || !nh) return fallbackRect
  const letter = containImageRect(layoutW, layoutH, nw, nh)
  return {
    left: br.left + letter.left * (br.width / layoutW),
    top: br.top + letter.top * (br.height / layoutH),
    width: letter.width * (br.width / layoutW),
    height: letter.height * (br.height / layoutH),
  }
}

/**
 * Map a viewport (client) point into the 0-999 Seedream bbox protocol using the
 * same viewport-space image content rect used for echo and submission.
 * When `clamp` is false a click outside the image returns null.
 */
export function clientPointToSeedream(clientX, clientY, imageRect, { clamp = false } = {}) {
  if (!imageRect?.width || !imageRect?.height) return null
  let x = Number(clientX) - Number(imageRect.left)
  let y = Number(clientY) - Number(imageRect.top)
  const outside = x < 0 || y < 0 || x > imageRect.width || y > imageRect.height
  if (outside && !clamp) return null
  x = Math.max(0, Math.min(imageRect.width, x))
  y = Math.max(0, Math.min(imageRect.height, y))
  return {
    x: clamp999((x / imageRect.width) * 999),
    y: clamp999((y / imageRect.height) * 999),
  }
}

export function normalizeSeedreamBox(start, end, minSpan = 5) {
  if (!start || !end) return null
  const box = {
    imageIndex: 0,
    x1: Math.min(clamp999(start.x), clamp999(end.x)),
    y1: Math.min(clamp999(start.y), clamp999(end.y)),
    x2: Math.max(clamp999(start.x), clamp999(end.x)),
    y2: Math.max(clamp999(start.y), clamp999(end.y)),
  }
  if (box.x2 - box.x1 < minSpan || box.y2 - box.y1 < minSpan) return null
  return box
}

/**
 * Inverse of clientPointToSeedream: echo a 0-999 bbox back into viewport
 * coordinates using the same viewport-space image content rect. Returns null
 * when the box or rect is invalid.
 */
export function seedreamBoxStyle(box, imageRect) {
  if (!box || !imageRect?.width || !imageRect?.height) return null
  return {
    left: imageRect.left + (box.x1 / 999) * imageRect.width,
    top: imageRect.top + (box.y1 / 999) * imageRect.height,
    width: ((box.x2 - box.x1) / 999) * imageRect.width,
    height: ((box.y2 - box.y1) / 999) * imageRect.height,
  }
}

/**
 * Convert a viewport-space rect (e.g. from seedreamBoxStyle) into CSS px inside
 * the board-local coordinate system anchored by `anchorRect` (the <img>
 * element, whose unscaled layout size is `layoutSize`). Dividing by the anchor
 * scale factor keeps the echo aligned with the rendered image even when an
 * ancestor transform/zoom scales the board.
 */
export function localizeViewportStyle(viewportRect, anchorRect, layoutSize) {
  if (!viewportRect) return { display: 'none' }
  const kx = layoutSize?.width && anchorRect?.width ? anchorRect.width / layoutSize.width : 1
  const ky = layoutSize?.height && anchorRect?.height ? anchorRect.height / layoutSize.height : 1
  const left = (viewportRect.left - (anchorRect?.left || 0)) / kx
  const top = (viewportRect.top - (anchorRect?.top || 0)) / ky
  return {
    left: `${left}px`,
    top: `${top}px`,
    width: `${viewportRect.width / kx}px`,
    height: `${viewportRect.height / ky}px`,
  }
}

/**
 * Convert a canvas backing-store point and brush diameter into CSS geometry
 * inside the canvas offset parent. This keeps the visual cursor on the exact
 * stroke point even when an ancestor scales the editor with CSS transforms.
 */
export function localBrushCursorGeometry(point, canvasMetrics, brushSize) {
  const canvasWidth = Math.max(1, Number(canvasMetrics?.canvasWidth) || 0)
  const canvasHeight = Math.max(1, Number(canvasMetrics?.canvasHeight) || 0)
  const layoutWidth = Math.max(1, Number(canvasMetrics?.layoutWidth) || canvasWidth)
  const layoutHeight = Math.max(1, Number(canvasMetrics?.layoutHeight) || canvasHeight)
  const diameter = Math.max(4, Number(brushSize) || 28)
  const scaleX = layoutWidth / canvasWidth
  const scaleY = layoutHeight / canvasHeight
  return {
    x: (Number(canvasMetrics?.layoutLeft) || 0) + (Number(point?.x) || 0) * scaleX,
    y: (Number(canvasMetrics?.layoutTop) || 0) + (Number(point?.y) || 0) * scaleY,
    width: diameter * scaleX,
    height: diameter * scaleY,
  }
}
