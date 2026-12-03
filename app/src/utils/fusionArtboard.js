function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, finite(value, min)))
}

export const FUSION_ARTBOARD_RATIO_OPTIONS = ['1:1', '4:3', '3:4', '16:9', '9:16']
export const FUSION_WORKSPACE_LAYOUT_VERSION = 1
export const FUSION_WORKSPACE_LIMITS = Object.freeze({
  frameMaxWidth: 1400,
  frameMaxHeight: 1050,
  workspaceMaxWidth: 2000,
  workspaceMaxHeight: 1200,
})

export function resizeFusionArtboardFrame(frame, ratio) {
  const value = String(ratio || '')
  if (!FUSION_ARTBOARD_RATIO_OPTIONS.includes(value)) return null
  const [rawWidth, rawHeight] = value.split(':').map(Number)
  const targetRatio = rawWidth / rawHeight
  const currentWidth = Math.max(1, finite(frame?.w, 960))
  const currentHeight = Math.max(1, finite(frame?.h, 640))
  const boundsWidth = Math.max(currentWidth, finite(frame?._ratioBoundsW, currentWidth))
  const boundsHeight = Math.max(currentHeight, finite(frame?._ratioBoundsH, currentHeight))
  let width = boundsWidth
  let height = width / targetRatio
  if (height > boundsHeight) {
    height = boundsHeight
    width = height * targetRatio
  }
  const centerX = finite(frame?.x) + currentWidth / 2
  const centerY = finite(frame?.y) + currentHeight / 2
  return {
    x: centerX - width / 2,
    y: centerY - height / 2,
    w: width,
    h: height,
    ratio: value,
    _ratioBoundsW: boundsWidth,
    _ratioBoundsH: boundsHeight,
  }
}

export function fusionArtboardItemRect(frame, node) {
  const frameWidth = Math.max(1, finite(frame?.w, 960))
  const frameHeight = Math.max(1, finite(frame?.h, 640))
  return {
    x: clamp(((finite(node?.cx) - finite(frame?.x)) / frameWidth) * 100, 0, 100),
    y: clamp(((finite(node?.cy) - finite(frame?.y)) / frameHeight) * 100, 0, 100),
    w: clamp((Math.max(1, finite(node?.cw, 220)) / frameWidth) * 100, 4, 100),
    h: clamp((Math.max(1, finite(node?.ch, 220)) / frameHeight) * 100, 4, 100),
  }
}

export function patchFusionArtboardItem(frame, node, patch = {}) {
  const current = fusionArtboardItemRect(frame, node)
  const width = clamp(patch.w ?? current.w, 4, 100)
  const height = clamp(patch.h ?? current.h, 4, 100)
  const x = clamp(patch.x ?? current.x, 0, 100 - width)
  const y = clamp(patch.y ?? current.y, 0, 100 - height)
  const frameWidth = Math.max(1, finite(frame?.w, 960))
  const frameHeight = Math.max(1, finite(frame?.h, 640))
  return {
    cx: finite(frame?.x) + frameWidth * x / 100,
    cy: finite(frame?.y) + frameHeight * y / 100,
    cw: frameWidth * width / 100,
    ch: frameHeight * height / 100,
  }
}

export function initialFusionArtboardRects(frame, count) {
  const total = Math.max(1, Math.min(10, Number(count) || 1))
  const columns = total <= 2 ? total : Math.ceil(Math.sqrt(total))
  const rows = Math.ceil(total / columns)
  const gap = 3
  const cellWidth = (100 - gap * (columns + 1)) / columns
  const cellHeight = (100 - gap * (rows + 1)) / rows
  return Array.from({ length: total }, (_, index) => {
    const rect = {
      x: gap + (index % columns) * (cellWidth + gap),
      y: gap + Math.floor(index / columns) * (cellHeight + gap),
      w: cellWidth,
      h: cellHeight,
    }
    return patchFusionArtboardItem(frame, {}, rect)
  })
}

export function fusionReferenceLayout(frame, nodes = []) {
  return nodes
    .filter(node => String(node?.frameId || '') === String(frame?.id || ''))
    .slice()
    .sort((left, right) => finite(left?.z) - finite(right?.z))
    .map((node, index) => {
      const rect = fusionArtboardItemRect(frame, node)
      return {
        sourceId: node.id,
        index: index + 1,
        role: node.fusionRole === 'primary' ? '主体' : '参考',
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.w),
        height: Math.round(rect.h),
        z: Math.max(1, Math.round(finite(node?.z, index + 1))),
      }
    })
}

export function shiftFusionArtboardLayer(nodes = [], nodeId, delta) {
  if (!Array.isArray(nodes) || !nodes.length) return false
  const direction = Math.sign(finite(delta))
  const ordered = nodes
    .map((node, index) => ({ node, index }))
    .sort((left, right) => finite(left.node?.z) - finite(right.node?.z) || left.index - right.index)
  const currentIndex = ordered.findIndex(({ node }) => String(node?.id || '') === String(nodeId || ''))
  if (currentIndex < 0) return false
  const targetIndex = currentIndex + direction
  const canMove = direction !== 0 && targetIndex >= 0 && targetIndex < ordered.length
  if (canMove) [ordered[currentIndex], ordered[targetIndex]] = [ordered[targetIndex], ordered[currentIndex]]
  let changed = canMove
  ordered.forEach(({ node }, index) => {
    const nextZ = index + 1
    if (finite(node?.z) !== nextZ) changed = true
    node.z = nextZ
  })
  return changed
}

export function isFusionWorkspaceFrame(frame, actionId = '') {
  if (!frame || frame.purpose !== 'multi-image-fusion') return false
  return !actionId || String(frame.actionId || '') === String(actionId)
}

function isUnsubmittedFusionDraft(frame) {
  if (!isFusionWorkspaceFrame(frame)) return false
  const status = String(frame?.status || 'draft')
  if (status !== 'draft') return false
  if (frame?.taskId || (Array.isArray(frame?.taskIds) && frame.taskIds.length)) return false
  if (Array.isArray(frame?.resultCardIds) && frame.resultCardIds.length) return false
  return true
}

export function normalizeFusionWorkspaceFrame(frame, options = {}) {
  if (!isUnsubmittedFusionDraft(frame)) return { frame, changed: false }
  if (Number(frame?._fusionLayoutVersion) >= FUSION_WORKSPACE_LAYOUT_VERSION) return { frame, changed: false }
  const limits = { ...FUSION_WORKSPACE_LIMITS, ...(options.limits || {}) }
  const currentWidth = Math.max(1, finite(frame?.w, 960))
  const currentHeight = Math.max(1, finite(frame?.h, 640))
  const scale = Math.min(1, limits.frameMaxWidth / currentWidth, limits.frameMaxHeight / currentHeight)
  const width = currentWidth * scale
  const height = currentHeight * scale
  const centerX = finite(frame?.x) + currentWidth / 2
  const centerY = finite(frame?.y) + currentHeight / 2
  return {
    changed: true,
    geometryChanged: scale < 1,
    frame: {
      ...frame,
      x: centerX - width / 2,
      y: centerY - height / 2,
      w: width,
      h: height,
      _fusionLayoutVersion: FUSION_WORKSPACE_LAYOUT_VERSION,
    },
  }
}

export function normalizeFusionWorkspaceCollection(frames = [], nodes = [], options = {}) {
  let nextNodes = Array.isArray(nodes) ? nodes.slice() : []
  const nextFrames = (Array.isArray(frames) ? frames : []).map((frame) => {
    const result = normalizeFusionWorkspaceFrame(frame, options)
    if (!result.changed) return result.frame
    const previous = frame
    const next = result.frame
    if (!result.geometryChanged) return next
    const itemRects = nextNodes
      .map((node, index) => ({ node, index }))
      .filter(({ node }) => String(node?.frameId || '') === String(previous?.id || ''))
      .map(({ node, index }) => ({ node, index, rect: fusionArtboardItemRect(previous, node) }))
    for (const item of itemRects) {
      nextNodes[item.index] = { ...item.node, ...patchFusionArtboardItem(next, item.node, item.rect) }
    }
    const operationIndex = nextNodes.findIndex((node) => String(node?.id || '') === String(previous?.operationNodeId || ''))
    if (operationIndex >= 0) {
      const operation = nextNodes[operationIndex]
      const operationWidth = Math.max(1, finite(operation?.cw, 480))
      const operationHeight = Math.max(1, finite(operation?.ch, 180))
      const gap = Math.max(12, finite(options.gap, 32))
      const wasRight = finite(operation?.cx) >= finite(previous?.x) + finite(previous?.w) / 2
      nextNodes[operationIndex] = {
        ...operation,
        cx: wasRight ? next.x + next.w + gap : next.x + Math.max(0, (next.w - operationWidth) / 2),
        cy: wasRight ? next.y + Math.max(0, (next.h - operationHeight) / 2) : next.y + next.h + gap,
      }
    }
    const scaleX = next.w / Math.max(1, finite(previous?.w, next.w))
    const scaleY = next.h / Math.max(1, finite(previous?.h, next.h))
    next.strokes = (Array.isArray(previous?.strokes) ? previous.strokes : []).map((stroke) => ({
      ...stroke,
      points: (Array.isArray(stroke?.points) ? stroke.points : []).map((point) => ({
        ...point,
        x: finite(point?.x) * scaleX,
        y: finite(point?.y) * scaleY,
      })),
    }))
    return next
  })
  return { frames: nextFrames, nodes: nextNodes }
}

export function layoutFusionWorkspace(viewport, ratio = 4 / 3, options = {}) {
  const inset = Math.max(0, finite(options.inset, 24))
  const gap = Math.max(12, finite(options.gap, 32))
  const limits = { ...FUSION_WORKSPACE_LIMITS, ...(options.limits || {}) }
  const viewportWidth = Math.max(1, finite(viewport?.width, 1280))
  const viewportHeight = Math.max(1, finite(viewport?.height, 720))
  const rawAvailableWidth = Math.max(1, viewportWidth - inset * 2)
  const rawAvailableHeight = Math.max(1, viewportHeight - inset * 2)
  const workspaceWidth = Math.min(rawAvailableWidth, Math.max(1, finite(limits.workspaceMaxWidth, 2000)))
  const workspaceHeight = Math.min(rawAvailableHeight, Math.max(1, finite(limits.workspaceMaxHeight, 1200)))
  const left = finite(viewport?.left) + (viewportWidth - workspaceWidth) / 2
  const top = finite(viewport?.top) + (viewportHeight - workspaceHeight) / 2
  const availableWidth = workspaceWidth
  const availableHeight = workspaceHeight
  const safeRatio = clamp(ratio, 0.35, 3)
  const horizontal = availableWidth >= 920
  const operationWidth = Math.min(560, availableWidth, horizontal ? Math.max(320, availableWidth * 0.34) : availableWidth)
  const operationHeight = Math.min(220, availableHeight, Math.max(80, availableHeight * 0.28))
  let frameWidth
  let frameHeight
  let frameX
  let frameY
  let operationX
  let operationY

  if (horizontal) {
    frameWidth = Math.max(1, availableWidth - operationWidth - gap)
    frameWidth = Math.min(frameWidth, Math.max(1, finite(limits.frameMaxWidth, 1400)))
    frameHeight = Math.min(availableHeight, Math.max(1, finite(limits.frameMaxHeight, 1050)), frameWidth / safeRatio)
    frameWidth = Math.min(frameWidth, frameHeight * safeRatio)
    frameX = left
    frameY = top + Math.max(0, (availableHeight - frameHeight) / 2)
    operationX = left + frameWidth + gap
    operationY = top + Math.max(0, (availableHeight - operationHeight) / 2)
  } else {
    frameHeight = Math.max(1, availableHeight - operationHeight - gap)
    frameHeight = Math.min(frameHeight, Math.max(1, finite(limits.frameMaxHeight, 1050)))
    frameWidth = Math.min(availableWidth, Math.max(1, finite(limits.frameMaxWidth, 1400)), frameHeight * safeRatio)
    frameHeight = Math.min(frameHeight, frameWidth / safeRatio)
    frameX = left + Math.max(0, (availableWidth - frameWidth) / 2)
    frameY = top
    operationX = left + Math.max(0, (availableWidth - operationWidth) / 2)
    operationY = top + frameHeight + gap
  }

  return {
    frame: { x: frameX, y: frameY, w: frameWidth, h: frameHeight },
    operation: { cx: operationX, cy: operationY, cw: operationWidth, ch: operationHeight },
  }
}
