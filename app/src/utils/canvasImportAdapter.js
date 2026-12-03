/**
 * Pure adapter from the canvas-import public result to Infinite Canvas cards.
 * It does not mutate the canvas, camera, project document, or OSS assets.
 */

const PRODUCTION_ORIGINS = Object.freeze(['https://walangx.cn', 'https://www.walangx.cn'])
const DEV_ORIGINS = Object.freeze(['http://localhost:5173', 'http://127.0.0.1:5173'])
const MAX_SCALE_FIT = Object.freeze({ width: 1200, height: 1000 })
const MIN_NODE_SIZE = 8

const SPAN_MAP = { auto: 7, '1:1': 7, '16:9': 7, '9:16': 5, '4:3': 10, '3:4': 5, '3:2': 14, '2:3': 5, '5:4': 10, '4:5': 5, '21:9': 17 }

function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function positive(value, fallback = 1) {
  return Math.max(1, finite(value, fallback))
}

function safeId(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100) || 'node'
}

function batchToken() {
  const random = globalThis.crypto?.randomUUID?.().replace(/-/g, '') || Math.random().toString(36).slice(2, 14)
  return `${Date.now().toString(36)}_${random.slice(0, 12)}`
}

function uniqueId(prefix, sourceId, used) {
  const base = `${prefix}-${safeId(sourceId)}`
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) candidate = `${base}-${suffix++}`
  used.add(candidate)
  return candidate
}

export function isImportTextCard(card) {
  return Boolean(card && (card.kind === 'import-text' || card._importType === 'text'))
}

export function isImportShapeCard(card) {
  return Boolean(card && (card.kind === 'import-shape' || card._importType === 'shape'))
}

export function isCanvasImportToolCard(card) {
  return Boolean(card && (card.kind === 'canvas-import-tool' || String(card.type || '').toLowerCase() === 'canvas-import-tool'))
}

export const CANVAS_IMPORT_TOOL_LINKS = Object.freeze({
  inputKind: 'import-input',
  inputRole: 'import-input',
  resultKind: 'import-result',
  resultRole: 'import-result',
  mattingInputKind: 'matting-input',
  mattingInputRole: 'matting-input',
  mattingResultKind: 'matting-result',
  mattingResultRole: 'matting-result',
  bgBaseKind: 'bg-base',
  bgBaseRole: 'bg-base',
  bgRemoveKind: 'bg-remove',
  bgRemoveRole: 'bg-remove',
  bgResultKind: 'bg-result',
  bgResultRole: 'bg-result',
})

/**
 * Same-origin on-demand crop URL for a source-rect / sprite-sheet slice. The
 * shared atlas stays the single stored asset; rectangles are cropped at read
 * time so no per-slice OSS object is written.
 */
export function canvasImportCropUrl(atlasAssetId = '', rect = null) {
  if (!atlasAssetId || !rect) return ''
  const x = Math.max(0, Math.round(Number(rect.x) || 0))
  const y = Math.max(0, Math.round(Number(rect.y) || 0))
  const w = Math.max(1, Math.round(Number(rect.width) || 0))
  const h = Math.max(1, Math.round(Number(rect.height) || 0))
  return `/api/canvas/images/${encodeURIComponent(atlasAssetId)}/crop?x=${x}&y=${y}&w=${w}&h=${h}`
}

export function isCanvasImportSourceRectCard(card) {
  return Boolean(card && card._importType === 'image' && (card.sourceRect || card._sourceRect))
}

export function isCanvasImportMattingCard(card) {
  return Boolean(card && (card.overrideAssetId || card._importType === 'matting' || String(card._source || '') === 'matting'))
}

export function isCanvasImportBgResultCard(card) {
  return Boolean(card && (String(card._source || '') === 'bg-result' || card._importType === 'bg-result'))
}

export function canvasImportAtlasIdFor(card) {
  return String(card?.atlasAssetId || card?._atlasId || '')
}

export function canvasImportSourceRectFor(card) {
  return card?.sourceRect || card?._sourceRect || null
}

/** English-only SAM3 prompt tag; returns '' when the text is not usable. */
export function importEnOnlyTag(value) {
  const t = String(value || '').replace(/\n/g, ' ').trim().slice(0, 48)
  if (!t || /[\u3400-\u9fff\u3040-\u30ff]/.test(t)) return ''
  if (!/^[a-z][a-z0-9\s-]{0,47}$/i.test(t)) return ''
  return t.replace(/\s+/g, ' ').trim()
}

/**
 * Build a media card for a SAM3 transparent-matting result. The card displays
 * the newly persisted alpha PNG (its own assetId) and records the ORIGINAL
 * result's asset as `overrideAssetId` so the source is never overwritten and
 * delete-reference protection can see the provenance.
 */
export function buildMattingCard({ id, source = {}, layer = {}, zBase = 5, x = 0, y = 0, label = '' } = {}) {
  const layerAssetId = String(layer.assetId || '')
  const width = Math.max(1, Math.round(Number(layer.width) || Number(source._pixelW) || 1))
  const height = Math.max(1, Math.round(Number(layer.height) || Number(source._pixelH) || 1))
  const ratio = ratioFor(width, height)
  const previewUrl = layerAssetId ? `/api/canvas/images/${encodeURIComponent(layerAssetId)}/preview` : ''
  const originalUrl = layerAssetId ? `/api/canvas/images/${encodeURIComponent(layerAssetId)}` : ''
  const sourceLabel = String(source.label || '').trim()
  const sourceRect = canvasImportSourceRectFor(source) || null
  return {
    id,
    kind: 'media',
    mediaType: 'image',
    r: ratio,
    sp: SPAN_MAP[ratio] || 7,
    cx: Math.round(x),
    cy: Math.round(y),
    cw: 200,
    ch: 200,
    z: Math.max(1, Math.round(Number(zBase) || 5)),
    loading: false,
    error: '',
    url: previewUrl,
    previewUrl,
    originalUrl,
    _previewUrl: previewUrl,
    _originalUrl: originalUrl,
    _publicUrl: originalUrl,
    _storage: 'oss',
    _previewStatus: 'ready',
    assetId: layerAssetId,
    _imageId: layerAssetId,
    _userBound: true,
    _source: 'matting',
    _importType: 'matting',
    overrideAssetId: String(source.atlasAssetId || source.assetId || ''),
    _mattingSourceId: String(source.id || ''),
    _pixelW: width,
    _pixelH: height,
    ...(sourceRect ? { sourceRect, atlasAssetId: String(source.atlasAssetId || source.assetId || '') } : {}),
    label: String(label || `抠图结果${sourceLabel ? ` · ${sourceLabel}` : ''}${String(layer.name || '') ? ` · ${String(layer.name).slice(0, 20)}` : ''}`).slice(0, 60) || '抠图结果',
  }
}

/**
 * Delete-reference protection: returns a Chinese message when deleting `card`
 * would orphan nodes that still reference it (source-rect atlas results, matting
 * results), otherwise null. Tool cards with live results are also guarded.
 */
export function canvasImportDeleteReferenceCheck(card, cards = [], deletingIds = []) {
  if (!card) return null
  const cardId = String(card.id || '')
  const assetId = String(card.assetId || card.atlasAssetId || '')
  const deleting = new Set((Array.isArray(deletingIds) || deletingIds instanceof Set ? [...deletingIds] : []).map(String))
  if (!assetId) return null
  const refs = []
  for (const other of Array.isArray(cards) ? cards : []) {
    if (!other || String(other.id) === cardId) continue
    if (deleting.has(String(other.id))) continue
    const otherAsset = String(other.assetId || '')
    const otherAtlas = String(other.atlasAssetId || '')
    const otherOverride = String(other.overrideAssetId || '')
    // Source-rect siblings intentionally share one atlas asset. Sharing that
    // storage object is not a node dependency and must never block deletion.
    const exactSourceRef = String(other._mattingSourceId || other._sourceCardId || '') === cardId
    const assetOnlyMattingRef = !card.sourceRect && !card._sourceRect
      && String(other._source || '') === 'matting'
      && ((otherOverride && otherOverride === assetId) || (otherAsset === assetId))
    const referencesThis = exactSourceRef || assetOnlyMattingRef
    if (referencesThis) refs.push(String(other.label || other._importType || '结果'))
  }
  if (!refs.length) return null
  const shown = [...new Set(refs)].slice(0, 3)
  return `该图片被 ${refs.length} 个节点引用（${shown.join('、')}${refs.length > 3 ? ' 等' : ''}），请先删除引用节点`
}

const PAGE_ASSET_MAX_COUNT = 30
const PAGE_ASSET_MAX_URL = 4000
const PAGE_ASSET_URL_RE = /^https?:\/\//i

/** Normalize + dedupe raw extension-extracted page assets. */
export function normalizePageAssets(rawAssets = []) {
  const seen = new Set()
  const out = []
  for (const raw of (Array.isArray(rawAssets) ? rawAssets : [])) {
    if (!raw || typeof raw !== 'object') continue
    const url = String(raw.url || '').trim().slice(0, PAGE_ASSET_MAX_URL)
    if (!url || !PAGE_ASSET_URL_RE.test(url)) continue
    if (/^(?:data:|blob:)/i.test(url) || /\/api\/canvas\/images\//i.test(url)) continue
    let normalized = url
    try {
      const parsed = new URL(url)
      parsed.hash = ''
      normalized = parsed.toString()
    } catch { continue }
    if (seen.has(normalized)) continue
    seen.add(normalized)
    out.push({
      url: normalized,
      width: Math.max(0, Math.round(Number(raw.width) || 0)),
      height: Math.max(0, Math.round(Number(raw.height) || 0)),
      alt: String(raw.alt || '').trim().slice(0, 240),
      index: Number(raw.index) || 0,
    })
    if (out.length >= PAGE_ASSET_MAX_COUNT) break
  }
  return out
}

export function buildPageAssetsPayload({ canvasId = '', toolNodeId = '', assets = [] }) {
  const normalized = normalizePageAssets(assets)
  if (!normalized.length) return null
  return {
    canvasId: String(canvasId || '').trim().slice(0, 200),
    toolNodeId: String(toolNodeId || '').trim().slice(0, 200),
    assets: normalized,
  }
}

export function importLayoutScale(sourceWidth = 0, sourceHeight = 0) {
  const width = positive(sourceWidth)
  const height = positive(sourceHeight)
  return Math.min(1, MAX_SCALE_FIT.width / width, MAX_SCALE_FIT.height / height)
}

function ratioFor(width, height) {
  const w = Math.max(1, Math.round(finite(width, 1)))
  const h = Math.max(1, Math.round(finite(height, 1)))
  const gcd = (a, b) => (b ? gcd(b, a % b) : a)
  const divisor = Math.max(1, gcd(w, h))
  return `${Math.round(w / divisor)}:${Math.round(h / divisor)}`
}

function assetFor(result, node) {
  return (result?.assets || []).find(asset => String(asset?.assetId) === String(node?.assetId)) || null
}

function sourceExtent(result) {
  const sourceWidth = finite(result?.source?.width, 0)
  const sourceHeight = finite(result?.source?.height, 0)
  if (sourceWidth > 0 && sourceHeight > 0) return { width: sourceWidth, height: sourceHeight }
  const visibleNodes = (result?.nodes || []).filter(node => node?.type !== 'group')
  const minX = Math.min(0, ...visibleNodes.map(node => finite(node?.x, 0)))
  const minY = Math.min(0, ...visibleNodes.map(node => finite(node?.y, 0)))
  const maxX = Math.max(1, ...visibleNodes.map(node => finite(node?.x, 0) + positive(node?.width)))
  const maxY = Math.max(1, ...visibleNodes.map(node => finite(node?.y, 0) + positive(node?.height)))
  return { width: maxX - minX, height: maxY - minY }
}

function cardGeometry(node, originX, originY, scale) {
  return {
    cx: Math.round(originX + finite(node?.x, 0) * scale),
    cy: Math.round(originY + finite(node?.y, 0) * scale),
    cw: Math.max(MIN_NODE_SIZE, Math.round(positive(node?.width) * scale)),
    ch: Math.max(MIN_NODE_SIZE, Math.round(positive(node?.height) * scale)),
    _importRotation: finite(node?.rotation, 0),
  }
}

function importMeta(node, result, batchId) {
  return {
    schemaVersion: result?.schemaVersion,
    importTaskId: String(result?.importTaskId || ''),
    source: String(result?.source?.type || 'upload'),
    sourceNodeId: String(node?.id || ''),
    batchId,
  }
}

function buildImageCard(node, result, common) {
  const asset = assetFor(result, node)
  const rect = node.sourceRect || null
  const atlasId = String(node.atlasAssetId || node.assetId || result?.source?.assetId || '')
  const cropUrl = rect ? canvasImportCropUrl(atlasId, rect) : ''
  const previewUrl = cropUrl || String(node?.assetUrl || asset?.proxyUrl || asset?.originalUrl || '')
  const originalUrl = cropUrl || String(asset?.originalUrl || previewUrl)
  const ratio = ratioFor(node?.width, node?.height)
  const pixelW = Math.round(rect ? positive(rect.width) : positive(node?.width))
  const pixelH = Math.round(rect ? positive(rect.height) : positive(node?.height))
  return {
    ...common,
    kind: 'media',
    mediaType: 'image',
    r: ratio,
    sp: SPAN_MAP[ratio] || 7,
    loading: false,
    error: '',
    url: previewUrl,
    previewUrl,
    originalUrl,
    _previewUrl: previewUrl,
    _originalUrl: originalUrl,
    _publicUrl: originalUrl,
    _storage: 'oss',
    _previewStatus: 'ready',
    assetId: String(rect ? atlasId : (node?.assetId || '')),
    _imageId: String(rect ? atlasId : (node?.assetId || '')),
    _userBound: true,
    _source: 'canvas-import',
    _importType: 'image',
    _pixelW: pixelW,
    _pixelH: pixelH,
    ...(rect ? {
      importMode: 'source-rect',
      atlasAssetId: atlasId,
      sourceRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      sourceWidth: Math.max(rect.width, Math.round(positive(node.sourceWidth || result?.source?.width || rect.width))),
      sourceHeight: Math.max(rect.height, Math.round(positive(node.sourceHeight || result?.source?.height || rect.height))),
    } : {}),
  }
}

function buildTextCard(node, common) {
  const style = node?.style || {}
  return {
    ...common,
    kind: 'import-text',
    _importType: 'text',
    _importPayload: {
      text: String(node?.text || ''),
      fontSize: positive(style.fontSize, 32),
      color: String(style.color || ''),
      fontFamily: String(style.fontFamily || ''),
      fontWeight: Number(style.fontWeight) || 400,
      fontStyle: style.fontStyle === 'italic' ? 'italic' : 'normal',
      textAlign: ['left', 'center', 'right'].includes(style.textAlign) ? style.textAlign : 'left',
      opacity: Math.max(0, Math.min(1, finite(style.opacity, 1))),
    },
  }
}

function buildShapeCard(node, common) {
  const style = node?.style || {}
  return {
    ...common,
    kind: 'import-shape',
    _importType: 'shape',
    _importPayload: {
      shape: ['rect', 'ellipse', 'line'].includes(style.shape) ? style.shape : 'rect',
      fill: String(style.fill || 'transparent'),
      stroke: String(style.stroke || 'transparent'),
      strokeWidth: Math.max(0, finite(style.strokeWidth, 0)),
      borderRadius: Math.max(0, finite(style.borderRadius, 0)),
      opacity: Math.max(0, Math.min(1, finite(style.opacity, 1))),
    },
  }
}

/** Convert one immutable result into one collision-safe insertion batch. */
export function resultToCanvasNodes(result, {
  centerX = 0,
  centerY = 0,
  scale = 0,
  existingIds = [],
  zBase = 5,
  batchId = `ci_${batchToken()}`,
  layoutMode = 'source',
} = {}) {
  const nodes = Array.isArray(result?.nodes) ? result.nodes : []
  const { width, height } = sourceExtent(result)
  const effectiveScale = scale > 0 ? scale : importLayoutScale(width, height)
  const originX = finite(centerX, 0) - width * effectiveScale / 2
  const originY = finite(centerY, 0) - height * effectiveScale / 2
  const used = new Set((existingIds || []).map(String))
  const prefix = `ci-${safeId(batchId)}`
  const nodeIds = new Map()
  const groupIds = new Map()

  for (const node of nodes) {
    if (node?.type === 'group') groupIds.set(String(node.id), uniqueId(`${prefix}-grp`, node.id, used))
    else nodeIds.set(String(node?.id || ''), uniqueId(prefix, node?.id, used))
  }

  const groups = nodes
    .filter(node => node?.type === 'group')
    .map((node, index) => ({
      id: groupIds.get(String(node.id)),
      title: String(node?.label || `导入分组 ${index + 1}`).slice(0, 60),
      createdAt: Date.now(),
      agentScope: false,
      _importBatchId: batchId,
    }))

  const cards = []
  let order = 0
  for (const node of nodes) {
    if (!node || node.type === 'group') continue
    const sourceGroupId = String(node.groupId || '')
    const common = {
      id: nodeIds.get(String(node.id)),
      o: ++order,
      ...cardGeometry(node, originX, originY, effectiveScale),
      _importScale: effectiveScale,
      z: Math.max(1, Math.round(finite(zBase, 5) + finite(node.zIndex, 0))),
      groupId: groupIds.get(sourceGroupId) || '',
      label: String(node.label || ''),
      _importMeta: importMeta(node, result, batchId),
    }
    if (node.type === 'image') cards.push(buildImageCard(node, result, common))
    else if (node.type === 'text') cards.push(buildTextCard(node, common))
    else if (node.type === 'shape') cards.push(buildShapeCard(node, common))
  }

  if (layoutMode === 'grid' && cards.length) {
    const columns = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(cards.length))))
    const gap = 28
    const cellWidth = 220
    const cellHeight = 190
    const rows = Math.ceil(cards.length / columns)
    const gridWidth = columns * cellWidth + (columns - 1) * gap
    const gridHeight = rows * cellHeight + (rows - 1) * gap
    cards.forEach((card, index) => {
      const ratio = positive(card._pixelW || card.cw) / positive(card._pixelH || card.ch)
      let width = cellWidth
      let height = Math.round(width / ratio)
      if (height > cellHeight) {
        height = cellHeight
        width = Math.round(height * ratio)
      }
      card.cw = Math.max(72, width)
      card.ch = Math.max(72, height)
      card.cx = Math.round(finite(centerX) - gridWidth / 2 + (index % columns) * (cellWidth + gap) + (cellWidth - card.cw) / 2)
      card.cy = Math.round(finite(centerY) - gridHeight / 2 + Math.floor(index / columns) * (cellHeight + gap) + (cellHeight - card.ch) / 2)
    })
  }

  return {
    batchId,
    cards,
    groups,
    warnings: Array.isArray(result?.warnings) ? result.warnings : [],
    scale: effectiveScale,
    extent: { width, height },
  }
}

export function computeInsertCenter(viewportRect, camera) {
  const rect = viewportRect || { left: 0, top: 0, width: 800, height: 600 }
  const cam = camera || { x: 0, y: 0, scale: 1 }
  const scale = Number(cam.scale) > 0 ? Number(cam.scale) : 1
  return {
    x: (Number(rect.width) / 2 - finite(cam.x, 0)) / scale,
    y: (Number(rect.height) / 2 - finite(cam.y, 0)) / scale,
  }
}

export function mapImportErrorToChinese(error) {
  const code = String(error?.code || error?.error || '')
  const message = String(error?.message || error || '')
  if (/尚未配置显性用户收费/.test(message)) return '抠图模型还没有设置用户收费，暂时无法使用。请联系管理员在「资源管理 → 定价模板 → 用户收费」为该模型定价'
  if (code === 'MATTING_FAILED' && /[一-龥]/.test(message)) return message
  if (code === 'TASK_NOT_FOUND') return '导入任务不存在或已过期'
  if (code === 'TASK_FORBIDDEN') return '没有权限访问该导入任务'
  if (code === 'TASK_CAP_REACHED') return '导入任务过多，请等待当前任务完成后再试'
  if (code === 'CANVAS_REQUIRED') return '请先打开一个画布项目'
  if (code === 'CANVAS_NOT_FOUND') return '当前画布项目不存在或无权访问'
  if (code === 'SOURCE_MISSING') return '源图片不存在或已过期，请重新选择'
  if (code === 'SOURCE_MIME_UNSUPPORTED') return '导入仅支持 PNG、JPEG、WebP、GIF 或 BMP 图片'
  if (code === 'SOURCE_MAGIC_MISMATCH') return '图片内容与格式声明不一致，已拒绝导入'
  if (code === 'SOURCE_PIXEL_INVALID' || code === 'SOURCE_DIMENSIONS_INVALID') return '图片已损坏，无法读取像素内容'
  if (code === 'SOURCE_TOO_LARGE' || code === 'SOURCE_PIXEL_LIMIT') return '图片大小或分辨率超过导入限制'
  if (code === 'SCREENSHOT_NONCE_INVALID') return '截图凭证无效或已过期，请重新截图'
  if (code === 'TOOL_NODE_REQUIRED') return '缺少图片拆解节点，请先添加工具节点'
  if (code === 'PAGE_ASSETS_REQUIRED') return '缺少网页素材列表'
  if (code === 'PAGE_ASSETS_EMPTY') return '没有可导入的网页素材'
  if (code === 'PAGE_ASSETS_ALL_FAILED') return '所有网页素材均导入失败，请检查页面或换用截图'
  if (code === 'PAGE_ASSET_SSRF_BLOCKED') return '网页素材指向私网或内部地址，已拒绝导入'
  if (code === 'PAGE_ASSET_REDIRECT_LIMIT') return '网页素材重定向过多，已拒绝'
  if (code === 'PAGE_ASSET_TOO_LARGE') return '网页素材超过大小限制，已跳过'
  if (code === 'PAGE_ASSET_MIME_UNSUPPORTED') return '网页素材不是支持的图片格式，已跳过'
  if (code === 'PAGE_ASSET_DIMENSIONS_INVALID') return '网页素材无法读取尺寸，已跳过'
  if (code === 'PAGE_ASSET_PIXEL_LIMIT') return '网页素材尺寸或像素超过限制，已跳过'
  if (code === 'CANCELLED') return '导入已取消'
  if (code === 'MATTING_ASSET_MISSING') return '画布图片不存在或已过期，无法抠图'
  if (code === 'MATTING_ASSET_FORBIDDEN') return '没有权限对该图片抠图'
  if (code === 'MATTING_ASSET_READ_FAILED') return '无法读取画布图片，无法抠图'
  if (code === 'MATTING_QUEUE_ERROR' || /抠图/i.test(message)) return '抠图任务异常，请稍后重试'
  if (code === 'EXPORT_SOURCE_REQUIRED' || code === 'EXPORT_NODES_REQUIRED') return '缺少可导出的拆解结果'
  if (code === 'EXPORT_ATLAS_MISSING' || code === 'EXPORT_ATLAS_READ_FAILED') return '源图集不存在或已过期，无法导出'
  if (code === 'EXPORT_FORBIDDEN') return '没有权限导出该图集'
  if (code === 'EXPORT_EMPTY') return '没有可导出的图片区域'
  if (/源图片为空|无法读取/.test(message)) return message
  if (/网络|timeout|timed out|fetch|abort/i.test(message)) return '网络异常，请稍后重试'
  return '导入失败，请稍后重试'
}

export function isSupportedExtensionOrigin(origin) {
  return PRODUCTION_ORIGINS.includes(String(origin || '')) || DEV_ORIGINS.includes(String(origin || ''))
}

export function checkExtensionAvailability({ documentRef = null, locationRef = null } = {}) {
  const doc = documentRef || (typeof document !== 'undefined' ? document : null)
  const loc = locationRef || (typeof location !== 'undefined' ? location : null)
  const origin = loc?.origin || ''
  const installed = Boolean(doc?.documentElement?.dataset?.walangxCanvasImport === 'ready')
  return { installed, originSupported: isSupportedExtensionOrigin(origin), ready: installed && isSupportedExtensionOrigin(origin) }
}

export const canvasImportAdapterConstants = Object.freeze({
  PRODUCTION_ORIGINS,
  DEV_ORIGINS,
  MAX_SCALE_FIT,
})
