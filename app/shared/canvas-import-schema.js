/**
 * Versioned public contract for the independent canvas-import context.
 * The result contains metadata and stable asset references only, never bytes,
 * credentials, provider configuration, Blob URLs, or data URLs.
 */

export const CANVAS_IMPORT_SCHEMA_VERSION = 2
// Version 1 results (per-rectangle derived assets) stay readable forever;
// v2 adds the source-rect / sprite-sheet mode where result image nodes point
// back at the shared source atlas via sourceRect + atlasAssetId instead of
// writing one OSS object per rectangle.
export const CANVAS_IMPORT_SUPPORTED_SCHEMA_VERSIONS = Object.freeze([1, 2])

export const CANVAS_IMPORT_MODES = Object.freeze(['source-rect', 'individual'])
export const CANVAS_IMPORT_DEFAULT_MODE = 'source-rect'

export const CANVAS_IMPORT_LIMITS = Object.freeze({
  MAX_NODES: 200,
  MAX_ASSETS: 200,
  MAX_WARNINGS: 60,
  MAX_LABEL: 200,
  MAX_TEXT_LENGTH: 4000,
  MAX_COORD: 100000,
  MAX_SIZE: 100000,
  MAX_ASSET_BYTES: 48 * 1024 * 1024,
  // Region-level filtering defaults applied to decomposition candidates.
  MAX_REGIONS: 24,
  MIN_REGION_WIDTH: 24,
  MIN_REGION_HEIGHT: 24,
  MIN_REGION_AREA: 1200,
  MAX_REGION_ASPECT: 40,
  MIN_IMAGE_CONFIDENCE: 0.6,
  MIN_REGION_SIDE_RATIO: 0.04,
  MIN_REGION_AREA_RATIO: 0.003,
})

export const CANVAS_IMPORT_NODE_TYPES = Object.freeze(['image', 'text', 'shape', 'group'])
export const CANVAS_IMPORT_SOURCES = Object.freeze(['upload', 'screenshot', 'page-asset'])
export const CANVAS_IMPORT_SHAPE_KINDS = Object.freeze(['rect', 'ellipse', 'line'])

function cleanText(value, max = 2000) {
  return String(value || '').trim().slice(0, max)
}

function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, finite(value, min)))
}

function normalizeId(value, prefix, index) {
  const raw = String(value || '').trim()
  return /^[a-zA-Z0-9_-]{1,120}$/.test(raw) ? raw : `${prefix}_${index + 1}`
}

function uniqueIds(value, max = CANVAS_IMPORT_LIMITS.MAX_NODES) {
  return [...new Set((Array.isArray(value) ? value : []).map(item => cleanText(item, 120)).filter(Boolean))].slice(0, max)
}

function normalizeRotation(value) {
  return ((finite(value, 0) % 360) + 360) % 360
}

function normalizeStyle(input = {}, type = '') {
  const source = input && typeof input === 'object' ? input : {}
  const style = {
    opacity: clamp(source.opacity ?? 1, 0, 1),
  }
  if (type === 'text') {
    style.fontSize = clamp(source.fontSize ?? 32, 1, 1000)
    style.color = cleanText(source.color, 40)
    style.fontFamily = cleanText(source.fontFamily, 120)
    style.fontWeight = source.bold === true || Number(source.fontWeight) >= 600 ? 700 : 400
    style.fontStyle = source.italic === true || source.fontStyle === 'italic' ? 'italic' : 'normal'
    style.textAlign = ['left', 'center', 'right'].includes(source.textAlign || source.align)
      ? String(source.textAlign || source.align)
      : 'left'
  }
  if (type === 'shape') {
    style.shape = CANVAS_IMPORT_SHAPE_KINDS.includes(String(source.shape || source.kind || ''))
      ? String(source.shape || source.kind)
      : 'rect'
    style.fill = cleanText(source.fill, 40)
    style.stroke = cleanText(source.stroke, 40)
    style.strokeWidth = clamp(source.strokeWidth ?? 0, 0, 1000)
    style.borderRadius = clamp(source.borderRadius ?? source.radius ?? 0, 0, 10000)
  }
  return style
}

function normalizeSource(input = {}) {
  const source = typeof input === 'string' ? { type: input } : (input && typeof input === 'object' ? input : {})
  const type = CANVAS_IMPORT_SOURCES.includes(String(source.type || '')) ? String(source.type) : 'upload'
  return {
    type,
    width: clamp(source.width, 1, CANVAS_IMPORT_LIMITS.MAX_SIZE),
    height: clamp(source.height, 1, CANVAS_IMPORT_LIMITS.MAX_SIZE),
    mime: cleanText(source.mime, 60) || 'image/png',
    assetId: cleanText(source.assetId || source.sourceAssetId, 200),
  }
}

function normalizeMode(input = '') {
  return CANVAS_IMPORT_MODES.includes(String(input || '')) ? String(input) : CANVAS_IMPORT_DEFAULT_MODE
}

function normalizeSourceRect(input = {}, sourceWidth = 0, sourceHeight = 0) {
  if (!input || typeof input !== 'object') return null
  const width = Math.max(1, Math.round(finite(input.width, 0)))
  const height = Math.max(1, Math.round(finite(input.height, 0)))
  if (!(width > 0 && height > 0)) return null
  const sourceW = Math.max(width, Math.round(finite(sourceWidth, width)))
  const sourceH = Math.max(height, Math.round(finite(sourceHeight, height)))
  return {
    x: clamp(input.x, 0, Math.max(0, sourceW - width)),
    y: clamp(input.y, 0, Math.max(0, sourceH - height)),
    width: Math.min(width, sourceW),
    height: Math.min(height, sourceH),
  }
}

function normalizeAsset(input = {}) {
  if (!input || typeof input !== 'object') return null
  const assetId = cleanText(input.assetId || input.id, 200)
  if (!assetId) return null
  const proxyUrl = cleanText(input.proxyUrl, 500)
  const originalUrl = cleanText(input.originalUrl, 500)
  if (/^(?:data:|blob:)/i.test(proxyUrl) || /^(?:data:|blob:)/i.test(originalUrl)) return null
  return {
    assetId,
    mime: cleanText(input.mime, 60) || 'image/png',
    width: clamp(input.width, 1, CANVAS_IMPORT_LIMITS.MAX_SIZE),
    height: clamp(input.height, 1, CANVAS_IMPORT_LIMITS.MAX_SIZE),
    size: Math.round(clamp(input.size, 0, CANVAS_IMPORT_LIMITS.MAX_ASSET_BYTES)),
    proxyUrl,
    originalUrl,
  }
}

/** Accepts the public flat shape and the pre-release geometry/payload shape. */
export function normalizeCanvasImportNode(input = {}, { index = 0, sourceAssetId = '', warnings = [] } = {}) {
  if (!input || typeof input !== 'object') return null
  const geometry = input.geometry && typeof input.geometry === 'object' ? input.geometry : input
  const payload = input.payload && typeof input.payload === 'object' ? input.payload : {}
  const requestedType = String(input.type || input.kind || '').toLowerCase().trim()
  if (!CANVAS_IMPORT_NODE_TYPES.includes(requestedType)) return null

  const id = normalizeId(input.id, 'node', index)
  let type = requestedType
  const confidence = input.confidence == null ? null : finite(input.confidence, 0)
  if ((type === 'text' || type === 'shape') && (input.uncertain === true || confidence == null || confidence < 0.5)) {
    type = 'image'
    warnings.push({
      code: 'type_fallback_to_image',
      message: `节点 ${id} 的类型不确定，已按图片处理`,
      nodeId: id,
    })
  }

  const assetId = cleanText(input.assetId || payload.assetId || (type === 'image' ? sourceAssetId : ''), 200)
  const assetUrl = cleanText(input.assetUrl || payload.assetUrl, 500)
  if (/^(?:data:|blob:)/i.test(assetUrl)) return null
  if (type === 'image' && !assetId) return null

  const node = {
    id,
    type,
    x: clamp(geometry.x, -CANVAS_IMPORT_LIMITS.MAX_COORD, CANVAS_IMPORT_LIMITS.MAX_COORD),
    y: clamp(geometry.y, -CANVAS_IMPORT_LIMITS.MAX_COORD, CANVAS_IMPORT_LIMITS.MAX_COORD),
    width: clamp(geometry.width ?? geometry.w, 1, CANVAS_IMPORT_LIMITS.MAX_SIZE),
    height: clamp(geometry.height ?? geometry.h, 1, CANVAS_IMPORT_LIMITS.MAX_SIZE),
    rotation: normalizeRotation(geometry.rotation),
    zIndex: Math.max(0, Math.round(clamp(input.zIndex, 0, 1000000))),
    style: normalizeStyle(input.style || payload, type),
    assetId: type === 'image' ? assetId : '',
    assetUrl: type === 'image' ? assetUrl : '',
    text: type === 'text' ? cleanText(input.text || payload.text, CANVAS_IMPORT_LIMITS.MAX_TEXT_LENGTH) : '',
    groupId: cleanText(input.groupId, 120),
    children: type === 'group' ? uniqueIds(input.children || payload.children) : [],
    label: cleanText(input.label, CANVAS_IMPORT_LIMITS.MAX_LABEL),
  }
  if (type === 'image') {
    // source-rect / sprite-sheet: the node references a rectangle inside a
    // shared atlas instead of a dedicated derived OSS object. Only attach when
    // explicitly provided (the decomposition slice core does this); ordinary
    // image nodes keep the individual assetId contract.
    const rawRect = input.sourceRect || payload.sourceRect || geometry.sourceRect
    const sourceWidth = Math.round(finite(input.sourceWidth || geometry.sourceWidth, 0))
    const sourceHeight = Math.round(finite(input.sourceHeight || geometry.sourceHeight, 0))
    const sourceRect = rawRect && typeof rawRect === 'object' ? normalizeSourceRect(rawRect, sourceWidth, sourceHeight) : null
    if (sourceRect) {
      node.sourceRect = sourceRect
      node.sourceWidth = sourceWidth || sourceRect.width
      node.sourceHeight = sourceHeight || sourceRect.height
      node.atlasAssetId = cleanText(input.atlasAssetId || payload.atlasAssetId, 200)
    }
  }
  if (type === 'text' && !node.text) return null
  return node
}

function normalizeWarning(input = {}) {
  const message = cleanText(input?.message, 500)
  if (!message) return null
  return {
    code: cleanText(input.code, 80) || 'warning',
    message,
    nodeId: cleanText(input.nodeId, 120),
  }
}

export function createCanvasImportResult({ canvasId, importTaskId, source = {}, nodes = [], assets = [], warnings = [], mode = CANVAS_IMPORT_DEFAULT_MODE } = {}) {
  const normalizedSource = normalizeSource(source)
  const normalizedMode = normalizeMode(mode)
  const generatedWarnings = []
  const normalizedAssets = (Array.isArray(assets) ? assets : [])
    .slice(0, CANVAS_IMPORT_LIMITS.MAX_ASSETS)
    .map(normalizeAsset)
    .filter(Boolean)
  const assetsById = new Map(normalizedAssets.map(asset => [asset.assetId, asset]))

  let normalizedNodes = (Array.isArray(nodes) ? nodes : [])
    .slice(0, CANVAS_IMPORT_LIMITS.MAX_NODES)
    .map((node, index) => normalizeCanvasImportNode(node, {
      index,
      sourceAssetId: normalizedSource.assetId,
      warnings: generatedWarnings,
    }))
    .filter(Boolean)

  const groupIds = new Set(normalizedNodes.filter(node => node.type === 'group').map(node => node.id))
  const groups = new Map(normalizedNodes.filter(node => node.type === 'group').map(node => [node.id, node]))
  normalizedNodes = normalizedNodes.flatMap(node => {
    if (node.type === 'image') {
      // source-rect nodes point at the shared atlas (explicit atlasAssetId,
      // else the source asset). individual nodes point at a derived asset.
      const referencedId = node.sourceRect
        ? (node.atlasAssetId || normalizedSource.assetId || node.assetId)
        : node.assetId
      if (node.sourceRect) {
        node.assetId = referencedId || ''
        node.atlasAssetId = referencedId || ''
      }
      const asset = assetsById.get(referencedId)
      if (!asset && !node.sourceRect) {
        generatedWarnings.push({ code: 'missing_asset', message: `节点 ${node.id} 引用了不存在的资源`, nodeId: node.id })
        return []
      }
      node.assetUrl = node.assetUrl || asset?.proxyUrl || asset?.originalUrl || ''
    }
    if (node.groupId && !groupIds.has(node.groupId)) node.groupId = ''
    return [node]
  })
  for (const group of groups.values()) {
    const children = new Set(group.children)
    for (const node of normalizedNodes) {
      if (node.type !== 'group' && children.has(node.id) && !node.groupId) node.groupId = group.id
    }
  }

  const result = {
    schemaVersion: CANVAS_IMPORT_SCHEMA_VERSION,
    mode: normalizedMode,
    canvasId: cleanText(canvasId, 200),
    importTaskId: cleanText(importTaskId, 200),
    source: normalizedSource,
    nodes: normalizedNodes,
    assets: normalizedAssets,
    warnings: generatedWarnings
      .concat((Array.isArray(warnings) ? warnings : []).map(normalizeWarning).filter(Boolean))
      .slice(0, CANVAS_IMPORT_LIMITS.MAX_WARNINGS),
  }
  return deepFreeze(result)
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

export function validateCanvasImportResult(value) {
  if (!value || typeof value !== 'object') throw new Error('canvas-import 结果必须是对象')
  if (!CANVAS_IMPORT_SUPPORTED_SCHEMA_VERSIONS.includes(value.schemaVersion)) {
    throw new Error(`不支持的 canvas-import 结果版本：${String(value.schemaVersion)}`)
  }
  if (!value.source || typeof value.source !== 'object') throw new Error('canvas-import 结果缺少 source')
  if (!CANVAS_IMPORT_SOURCES.includes(value.source.type)) throw new Error('canvas-import source.type 无效')
  if (value.mode != null && !CANVAS_IMPORT_MODES.includes(value.mode)) throw new Error('canvas-import mode 无效')
  if (!Array.isArray(value.nodes) || !Array.isArray(value.assets) || !Array.isArray(value.warnings)) throw new Error('canvas-import 结果数组结构无效')
  for (const node of value.nodes) {
    if (!node || !CANVAS_IMPORT_NODE_TYPES.includes(node.type)) throw new Error(`不支持的节点类型：${String(node?.type)}`)
    for (const key of ['x', 'y', 'width', 'height', 'rotation', 'zIndex']) {
      if (!Number.isFinite(Number(node[key]))) throw new Error(`节点 ${key} 必须是有限数值`)
    }
    if (node.type === 'image' && !node.assetId) throw new Error('图片节点缺少 assetId')
    if (node.type === 'image' && node.sourceRect) {
      for (const key of ['x', 'y']) {
        if (!Number.isFinite(Number(node.sourceRect[key])) || Number(node.sourceRect[key]) < 0) throw new Error(`sourceRect.${key} 必须是有限非负数`)
      }
      for (const key of ['width', 'height']) {
        if (!Number.isFinite(Number(node.sourceRect[key])) || Number(node.sourceRect[key]) <= 0) throw new Error(`sourceRect.${key} 必须是有限数值`)
      }
      if (!node.atlasAssetId) throw new Error('sourceRect 节点缺少 atlasAssetId')
    }
    if (node.type === 'text' && !node.text) throw new Error('文本节点缺少 text')
    if (node.type === 'group' && !Array.isArray(node.children)) throw new Error('分组节点缺少 children')
  }
  return true
}

export function isCanvasImportResult(value) {
  try {
    return validateCanvasImportResult(value)
  } catch {
    return false
  }
}
