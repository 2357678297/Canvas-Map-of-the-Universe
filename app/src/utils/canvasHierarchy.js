const DEFAULT_FRAME = Object.freeze({ w: 960, h: 640 })

export function canvasNodeRect(node) {
  const x = Number.isFinite(Number(node?.cx)) ? Number(node.cx) : 0
  const y = Number.isFinite(Number(node?.cy)) ? Number(node.cy) : 0
  const w = Math.max(1, Number(node?.cw) || 220)
  const h = Math.max(1, Number(node?.ch) || 220)
  return { x, y, w, h, left: x, top: y, right: x + w, bottom: y + h }
}

export function selectionBounds(nodes, ids, padding = 0) {
  const wanted = new Set((ids || []).map(String))
  const selected = (nodes || []).filter((node) => wanted.has(String(node?.id)))
  if (!selected.length) return null
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const node of selected) {
    const rect = canvasNodeRect(node)
    left = Math.min(left, rect.left)
    top = Math.min(top, rect.top)
    right = Math.max(right, rect.right)
    bottom = Math.max(bottom, rect.bottom)
  }
  const pad = Math.max(0, Number(padding) || 0)
  return {
    x: left - pad,
    y: top - pad,
    w: right - left + pad * 2,
    h: bottom - top + pad * 2,
    left: left - pad,
    top: top - pad,
    right: right + pad,
    bottom: bottom + pad,
  }
}

export function groupIdsForNode(nodes, id) {
  const node = (nodes || []).find((item) => String(item?.id) === String(id))
  if (!node?.groupId) return node ? [node.id] : []
  return (nodes || []).filter((item) => String(item?.groupId || '') === String(node.groupId)).map((item) => item.id)
}

export function removeCanvasNodeById(nodes, id) {
  const targetId = String(id ?? '')
  const list = Array.isArray(nodes) ? nodes : []
  if (!targetId) return { nodes: list, removed: null }
  let removed = null
  const nextNodes = list.filter((node) => {
    if (String(node?.id ?? '') !== targetId) return true
    if (!removed) removed = node
    return false
  })
  return { nodes: nextNodes, removed }
}

export function removeCanvasSelectionId(ids, id) {
  const targetId = String(id ?? '')
  if (!targetId) return Array.isArray(ids) ? ids : []
  return (Array.isArray(ids) ? ids : []).filter((item) => String(item ?? '') !== targetId)
}

export function createCanvasGroup(nodes, ids, groups = []) {
  const wanted = new Set((ids || []).map(String))
  const selected = (nodes || []).filter((node) => wanted.has(String(node?.id)))
  if (selected.length < 2) return { group: null, nodes, groups }
  const frameIds = new Set(selected.map((node) => String(node.frameId || '')).filter(Boolean))
  if (frameIds.size > 1 || (frameIds.size === 1 && selected.some((node) => !node.frameId))) {
    return { group: null, nodes, groups, reason: 'cross-frame' }
  }
  const id = 'grp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8)
  const group = { id, title: `分组 ${selected.length} 个节点`, createdAt: Date.now() }
  const nextNodes = (nodes || []).map((node) => wanted.has(String(node?.id)) ? { ...node, groupId: id } : node)
  return { group, nodes: nextNodes, groups: [...(groups || []), group] }
}

export function dissolveCanvasGroup(nodes, groups, groupId) {
  const id = String(groupId || '')
  return {
    nodes: (nodes || []).map((node) => String(node?.groupId || '') === id ? { ...node, groupId: '' } : node),
    groups: (groups || []).filter((group) => String(group?.id) !== id),
  }
}

/**
 * Build a portable workflow document for one canvas group without changing the
 * existing project-document format. Node ids and internal links are preserved
 * so the document can be persisted on the group and exported as JSON.
 */
export function createCanvasGroupWorkflow(nodes, links, group, opts = {}) {
  const groupId = String(group?.id || '')
  if (!groupId) return null
  const selectedNodes = (nodes || []).filter((node) => String(node?.groupId || '') === groupId)
  if (!selectedNodes.length) return null
  const nodeIds = new Set(selectedNodes.map((node) => String(node?.id)))
  const selectedLinks = (links || []).filter((link) => nodeIds.has(String(link?.from)) && nodeIds.has(String(link?.to)))
  return {
    schema: 'walangx.canvas-workflow',
    version: 1,
    id: String(opts.id || group.workflowId || `workflow_${groupId}`),
    title: String(opts.title || group.title || '画布工作流'),
    groupId,
    createdAt: Number(opts.createdAt || group.createdAt) || Date.now(),
    updatedAt: Number(opts.updatedAt) || Date.now(),
    nodes: selectedNodes.map((node) => ({ ...node })),
    links: selectedLinks.map((link) => ({ ...link })),
  }
}

/**
 * Re-apply an exported group workflow onto the current canvas. Matching is by
 * node id: matched nodes are re-stamped with the workflow group so the group
 * can be restored after a dissolve, on another project, or after reload.
 * Unmatched workflow nodes are reported so the caller can warn the user.
 */
export function applyCanvasGroupWorkflow(nodes, groups, workflow) {
  const none = { ok: false, reason: '', nodes: nodes || [], groups: groups || [], links: [], matched: [], missing: [] }
  if (!workflow || workflow.schema !== 'walangx.canvas-workflow') return { ...none, reason: 'schema' }
  if (Number(workflow.version) !== 1) return { ...none, reason: 'version' }
  const workflowNodes = Array.isArray(workflow.nodes) ? workflow.nodes : []
  if (workflowNodes.length < 2) return { ...none, reason: 'empty' }
  const groupId = String(workflow.groupId || workflow.id || '')
  if (!groupId) return { ...none, reason: 'groupId' }
  const byId = new Map((nodes || []).map((node) => [String(node?.id), node]))
  const wanted = workflowNodes.map((node) => String(node?.id)).filter(Boolean)
  const wantedSet = new Set(wanted)
  const matched = wanted.filter((id) => byId.has(id))
  if (matched.length < 2) return { ...none, reason: 'not-found', matched, missing: [...wantedSet].filter((id) => !byId.has(id)) }
  const matchedNodes = matched.map((id) => byId.get(id))
  const frameIds = new Set(matchedNodes.map((node) => String(node?.frameId || '')).filter(Boolean))
  if (frameIds.size > 1 || (frameIds.size === 1 && matchedNodes.some((node) => !node?.frameId))) {
    return { ...none, reason: 'cross-frame', matched, missing: [...wantedSet].filter((id) => !byId.has(id)) }
  }
  const matchedSet = new Set(matched)
  const nextNodes = (nodes || []).map((node) => matchedSet.has(String(node?.id)) ? { ...node, groupId } : node)
  const title = String(workflow.title || '画布工作流')
  const existing = (groups || []).find((group) => String(group?.id) === groupId)
  const nextGroups = existing
    ? (groups || []).map((group) => String(group?.id) === groupId
      ? { ...group, title: title || group.title, workflowId: String(workflow.id || group.workflowId || '') }
      : group)
    : [...(groups || []), { id: groupId, title, createdAt: Number(workflow.createdAt) || Date.now(), workflowId: String(workflow.id || '') }]
  return {
    ok: true,
    reason: '',
    nodes: nextNodes,
    groups: nextGroups,
    links: (Array.isArray(workflow.links) ? workflow.links : []).map((link) => ({ ...link })),
    matched,
    missing: [...wantedSet].filter((id) => !byId.has(id)),
  }
}

/**
 * 运行顺序：工作流内按内部连线做稳定拓扑排序（from → to 表示 from 先执行）。
 * 无内部连线的节点保持原有顺序；检测到环时返回 ok:false 并给出原因。
 */
export function canvasWorkflowRunOrder(nodes, links, groupId) {
  const id = String(groupId || '')
  const members = (nodes || []).filter((node) => String(node?.groupId || '') === id)
  if (members.length < 2) return { ok: false, reason: 'empty', order: [] }
  const memberIds = new Set(members.map((node) => String(node?.id)))
  const internal = (links || []).filter((link) => memberIds.has(String(link?.from)) && memberIds.has(String(link?.to)))
  const baseIndex = new Map(members.map((node, index) => [String(node?.id), index]))
  const indegree = new Map(members.map((node) => [String(node?.id), 0]))
  const adjacency = new Map(members.map((node) => [String(node?.id), []]))
  const edgeSeen = new Set()
  for (const link of internal) {
    const from = String(link?.from)
    const to = String(link?.to)
    if (from === to) continue
    const key = from + '→' + to
    if (edgeSeen.has(key)) continue
    edgeSeen.add(key)
    adjacency.get(from).push(to)
    indegree.set(to, (indegree.get(to) || 0) + 1)
  }
  const order = []
  const ready = members.map((node) => String(node?.id)).filter((nodeId) => (indegree.get(nodeId) || 0) === 0)
  while (ready.length) {
    ready.sort((left, right) => (baseIndex.get(left) || 0) - (baseIndex.get(right) || 0))
    const current = ready.shift()
    order.push(current)
    for (const next of adjacency.get(current) || []) {
      const left = (indegree.get(next) || 0) - 1
      indegree.set(next, left)
      if (left === 0) ready.push(next)
    }
  }
  if (order.length !== members.length) return { ok: false, reason: 'cycle', order }
  return { ok: true, reason: '', order }
}

/** Return downstream blank media cards in stable link order for result reuse. */
export function downstreamBlankMediaCards(nodes, links, promptId, isBlankMedia) {
  const byId = new Map((nodes || []).map((node) => [String(node?.id), node]))
  const predicate = typeof isBlankMedia === 'function'
    ? isBlankMedia
    : (node) => Boolean(node?._blankUpload)
  return (links || [])
    .filter((link) => String(link?.from) === String(promptId || ''))
    .map((link, index) => ({ link, node: byId.get(String(link?.to)), index }))
    .filter((item) => item.node && predicate(item.node))
    .sort((left, right) => {
      const leftOrder = Number(left.link?.order)
      const rightOrder = Number(right.link?.order)
      if (Number.isFinite(leftOrder) && Number.isFinite(rightOrder) && leftOrder !== rightOrder) return leftOrder - rightOrder
      return left.index - right.index
    })
    .map((item) => item.node)
}

/**
 * Resolve the card under a world-space pointer during link dragging. The input
 * handle may sit outside the card body, so its hit area is extended separately
 * on the left without making the entire canvas excessively sticky.
 */
export function canvasLinkTargetAtWorldPoint(nodes, wx, wy, opts = {}) {
  const exceptId = opts.exceptId == null ? '' : String(opts.exceptId)
  const bodyPad = Math.max(0, Number(opts.bodyPad) || 0)
  const inputReach = Math.max(bodyPad, Number(opts.inputReach) || 0)
  const inputRadius = Math.max(0, Number(opts.inputRadius) || 0)
  const isPreferred = typeof opts.isPreferred === 'function' ? opts.isPreferred : () => false
  const rectFor = typeof opts.rectFor === 'function' ? opts.rectFor : canvasNodeRect
  let hit = null
  let bestScore = -Infinity

  for (const node of nodes || []) {
    if (!node || (exceptId && String(node.id) === exceptId)) continue
    const rect = rectFor(node)
    if (!rect) continue
    const midY = Number.isFinite(Number(rect.midY)) ? Number(rect.midY) : (Number(rect.top) + Number(rect.bottom)) / 2
    const inBody = wx >= Number(rect.left) - bodyPad
      && wx <= Number(rect.right) + bodyPad
      && wy >= Number(rect.top) - bodyPad
      && wy <= Number(rect.bottom) + bodyPad
    const inInputLane = wx >= Number(rect.left) - inputReach
      && wx <= Number(rect.left) + bodyPad
      && wy >= midY - inputRadius
      && wy <= midY + inputRadius
    if (!inBody && !inInputLane) continue

    const score = (isPreferred(node) ? 1000000 : 0)
      + (inInputLane ? 100000 : 0)
      + (Number(node.o) || 0)
    if (score >= bestScore) {
      bestScore = score
      hit = node
    }
  }
  return hit
}

export function moveCanvasNodes(nodes, ids, dx, dy) {
  const wanted = new Set((ids || []).map(String))
  const deltaX = Number(dx) || 0
  const deltaY = Number(dy) || 0
  return (nodes || []).map((node) => wanted.has(String(node?.id))
    ? { ...node, cx: (Number(node.cx) || 0) + deltaX, cy: (Number(node.cy) || 0) + deltaY }
    : node)
}

export function sharedSnappedDelta(anchor, dx, dy, snapper) {
  const originX = Number(anchor?.x) || 0
  const originY = Number(anchor?.y) || 0
  const deltaX = Number(dx) || 0
  const deltaY = Number(dy) || 0
  const snap = typeof snapper === 'function' ? snapper : (value) => value
  return {
    dx: snap(originX + deltaX) - originX,
    dy: snap(originY + deltaY) - originY,
  }
}

export function createCanvasFrame(nodes, ids = [], opts = {}) {
  const padding = Math.max(24, Number(opts.padding) || 56)
  const bounds = selectionBounds(nodes, ids, padding)
  const x = Number.isFinite(Number(opts.x)) ? Number(opts.x) : (bounds?.x ?? 0)
  const y = Number.isFinite(Number(opts.y)) ? Number(opts.y) : (bounds?.y ?? 0)
  const w = Math.max(320, Number(opts.w) || bounds?.w || DEFAULT_FRAME.w)
  const h = Math.max(240, Number(opts.h) || bounds?.h || DEFAULT_FRAME.h)
  const id = 'frm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8)
  const frame = {
    id,
    title: String(opts.title || '新画板'),
    x,
    y,
    w,
    h,
    ratio: String(opts.ratio || 'free'),
    background: String(opts.background || 'transparent'),
    drawingTool: opts.drawingTool === 'eraser' ? 'eraser' : 'brush',
    drawingColor: /^#[\da-f]{6}$/i.test(String(opts.drawingColor || '')) ? String(opts.drawingColor) : '#ff8a3d',
    drawingWidth: Math.max(1, Math.min(48, Number(opts.drawingWidth) || 8)),
    exportScale: Number(opts.exportScale) === 2 ? 2 : 1,
    strokes: Array.isArray(opts.strokes) ? opts.strokes : [],
    createdAt: Date.now(),
  }
  const wanted = new Set((ids || []).map(String))
  const nextNodes = (nodes || []).map((node) => wanted.has(String(node?.id)) ? { ...node, frameId: id } : node)
  return { frame, nodes: nextNodes }
}

export function frameChildIds(nodes, frameId) {
  const id = String(frameId || '')
  return (nodes || []).filter((node) => String(node?.frameId || '') === id).map((node) => node.id)
}

export function detachFrame(nodes, frameId) {
  const id = String(frameId || '')
  return (nodes || []).map((node) => String(node?.frameId || '') === id ? { ...node, frameId: '' } : node)
}

export function frameContainingPoint(frames, x, y, excludeId = '') {
  return [...(frames || [])].reverse().find((frame) => {
    if (String(frame?.id) === String(excludeId || '')) return false
    const left = Number(frame?.x) || 0
    const top = Number(frame?.y) || 0
    const right = left + Math.max(1, Number(frame?.w) || 1)
    const bottom = top + Math.max(1, Number(frame?.h) || 1)
    return x >= left && x <= right && y >= top && y <= bottom
  }) || null
}

export function cleanCanvasHierarchy(nodes, groups, frames) {
  const frameIds = new Set((frames || []).map((frame) => String(frame?.id)))
  const groupCounts = new Map()
  for (const node of nodes || []) {
    if (node?.groupId) groupCounts.set(String(node.groupId), (groupCounts.get(String(node.groupId)) || 0) + 1)
  }
  const validGroups = new Set([...groupCounts.entries()].filter(([, count]) => count >= 2).map(([id]) => id))
  const nextNodes = (nodes || []).map((node) => ({
    ...node,
    groupId: node?.groupId && validGroups.has(String(node.groupId)) ? node.groupId : '',
    frameId: node?.frameId && frameIds.has(String(node.frameId)) ? node.frameId : '',
  }))
  return {
    nodes: nextNodes,
    groups: (groups || []).filter((group) => validGroups.has(String(group?.id))),
    frames: frames || [],
  }
}
