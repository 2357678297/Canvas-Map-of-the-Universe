export function resolveCanvasToolbarPosition({
  viewportRect,
  anchorRect,
  toolbarWidth = 360,
  toolbarHeight = 46,
  gap = 12,
  edgePadding = 16,
  bottomInset = 100,
  preferTop = false,
} = {}) {
  const viewportWidth = Math.max(1, Number(viewportRect?.width) || 1)
  const viewportHeight = Math.max(1, Number(viewportRect?.height) || 1)
  const viewportLeft = Number(viewportRect?.left) || 0
  const viewportTop = Number(viewportRect?.top) || 0
  const width = Math.min(Math.max(1, Number(toolbarWidth) || 360), Math.max(1, viewportWidth - edgePadding * 2))
  const height = Math.max(1, Number(toolbarHeight) || 46)
  const safeBottom = Math.max(edgePadding, viewportHeight - Math.max(0, Number(bottomInset) || 0))

  const anchorLeft = Number(anchorRect?.left) || viewportLeft
  const anchorTop = Number(anchorRect?.top) || viewportTop
  const anchorRight = Number(anchorRect?.right) || anchorLeft
  const anchorBottom = Number(anchorRect?.bottom) || anchorTop

  const minLeft = edgePadding + width / 2
  const maxLeft = Math.max(minLeft, viewportWidth - edgePadding - width / 2)
  const centeredLeft = (anchorLeft + anchorRight) / 2 - viewportLeft
  const left = Math.min(Math.max(centeredLeft, minLeft), maxLeft)

  const belowTop = anchorBottom - viewportTop + gap
  const aboveTop = anchorTop - viewportTop - gap - height
  const clampedPreferredTop = Math.max(edgePadding, aboveTop)
  const preferredTopFits = clampedPreferredTop + height <= anchorTop - viewportTop
  let top
  let placement
  if (preferTop && preferredTopFits) {
    top = clampedPreferredTop
    placement = 'top'
  } else if (belowTop + height <= safeBottom) {
    top = belowTop
    placement = 'bottom'
  } else if (aboveTop >= edgePadding) {
    top = aboveTop
    placement = 'top'
  } else {
    top = Math.min(Math.max(belowTop, edgePadding), Math.max(edgePadding, safeBottom - height))
    placement = 'viewport'
  }

  return { left, top, placement }
}

export function canvasWorldRectToViewportRect(worldRect, camera = {}, viewportWidth = 1, viewportHeight = 1) {
  const scale = Math.max(0.01, Number(camera?.scale) || 1)
  const x = Number(camera?.x) || 0
  const y = Number(camera?.y) || 0
  const left = x + (Number(worldRect?.left) || 0) * scale
  const top = y + (Number(worldRect?.top) || 0) * scale
  const width = Math.max(0, Number(worldRect?.w) || 0) * scale
  const height = Math.max(0, Number(worldRect?.h) || 0) * scale
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    viewportWidth: Math.max(1, Number(viewportWidth) || 1),
    viewportHeight: Math.max(1, Number(viewportHeight) || 1),
  }
}
