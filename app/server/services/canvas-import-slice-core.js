/**
 * Canvas-import provider-neutral slice core.
 *
 * This module turns raw slice candidates from ANY DecompositionProvider into
 * schema-normalized canvas-import nodes/assets/warnings. It knows nothing
 * about models, providers, OSS or image codecs — that separation is what keeps
 * the bounded context independent of the legacy segmentation stack.
 *
 * The core also clamps every slice to the source image bounds and reuses the
 * strict schema so uncertain text/shape candidates degrade to images.
 */

import {
  CANVAS_IMPORT_NODE_TYPES,
  CANVAS_IMPORT_LIMITS,
  CANVAS_IMPORT_MODES,
  CANVAS_IMPORT_DEFAULT_MODE,
  createCanvasImportResult,
} from '../../shared/canvas-import-schema.js'

function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function clamp(value, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return min
  return Math.max(min, Math.min(max, number))
}

/**
 * Rectangle IoU between two [x, y, w, h] boxes.
 */
export function rectIoU(a, b) {
  const ax2 = a.x + a.w
  const ay2 = a.y + a.h
  const bx2 = b.x + b.w
  const by2 = b.y + b.h
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(ax2, bx2)
  const y2 = Math.min(ay2, by2)
  const iw = Math.max(0, x2 - x1)
  const ih = Math.max(0, y2 - y1)
  const inter = iw * ih
  const union = a.w * a.h + b.w * b.h - inter
  if (union <= 0) return 0
  return inter / union
}

function rectContainment(inner, outer) {
  const x1 = Math.max(inner.x, outer.x)
  const y1 = Math.max(inner.y, outer.y)
  const x2 = Math.min(inner.x + inner.w, outer.x + outer.w)
  const y2 = Math.min(inner.y + inner.h, outer.y + outer.h)
  const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  return intersection / Math.max(1, inner.w * inner.h)
}

function semanticRole(slice) {
  return String(slice?.semanticRole || slice?.payload?.semanticRole || '').trim().toLowerCase()
}

function reusableRegion(slice) {
  if (slice?.reusable === true || slice?.payload?.reusable === true) return true
  if (slice?.reusable === false || slice?.payload?.reusable === false) return false
  return null
}

/**
 * Filter raw decomposition candidates into clean, bounded regions.
 *
 * Rules (all configurable, sensible defaults):
 *  - geometry is clamped into the source image
 *  - regions below MIN width / height / area are dropped
 *  - regions with an extreme aspect ratio (unless they cover the source) are
 *    treated as meaningless and dropped
 *  - near-duplicate rectangles (high IoU) collapse to the best candidate
 *  - uniform/blank regions are dropped when a blankChecker is provided
 *  - the result is capped at maxRegions
 *
 * Returns { slices, warnings, dropped } with drop reasons for diagnostics.
 */
export function filterImportSlices(slices = [], {
  sourceWidth = 0,
  sourceHeight = 0,
  maxRegions = CANVAS_IMPORT_LIMITS.MAX_REGIONS,
  minWidth = null,
  minHeight = null,
  minArea = null,
  maxAspect = CANVAS_IMPORT_LIMITS.MAX_REGION_ASPECT,
  minConfidence = CANVAS_IMPORT_LIMITS.MIN_IMAGE_CONFIDENCE,
  minSideRatio = CANVAS_IMPORT_LIMITS.MIN_REGION_SIDE_RATIO,
  minAreaRatio = CANVAS_IMPORT_LIMITS.MIN_REGION_AREA_RATIO,
  blankChecker = null,
  warnings = [],
} = {}) {
  const width = Math.max(0, Number(sourceWidth) || 0)
  const height = Math.max(0, Number(sourceHeight) || 0)
  const sourceArea = Math.max(1, width * height)
  const limit = Math.max(1, Math.round(Number(maxRegions) || CANVAS_IMPORT_LIMITS.MAX_REGIONS))
  const shortestSide = Math.max(1, Math.min(width || 1, height || 1))
  const minW = minWidth != null ? Math.max(1, Math.round(Number(minWidth) || 1)) : Math.max(CANVAS_IMPORT_LIMITS.MIN_REGION_WIDTH, Math.round(shortestSide * minSideRatio))
  const minH = minHeight != null ? Math.max(1, Math.round(Number(minHeight) || 1)) : Math.max(CANVAS_IMPORT_LIMITS.MIN_REGION_HEIGHT, Math.round(shortestSide * minSideRatio))
  const minA = minArea != null ? Math.max(1, Math.round(Number(minArea) || 1)) : Math.max(CANVAS_IMPORT_LIMITS.MIN_REGION_AREA, Math.round(sourceArea * minAreaRatio))
  const aspect = Math.max(1, Number(maxAspect) || CANVAS_IMPORT_LIMITS.MAX_REGION_ASPECT)
  const confidenceFloor = Math.max(0, Math.min(1, Number(minConfidence) || 0))
  const dropped = { tooSmall: 0, meaningless: 0, lowConfidence: 0, redundant: 0, duplicate: 0, blank: 0, cap: 0 }

  const isFullSource = (s) => {
    const g = clampSliceGeometry(s, width, height)
    return width > 0 && height > 0
      && Math.abs(g.x - 0) <= width * 0.02
      && Math.abs(g.y - 0) <= height * 0.02
      && Math.abs(g.w - width) <= width * 0.02
      && Math.abs(g.h - height) <= height * 0.02
  }

  const passed = []
  const seen = new Set()
  for (const raw of Array.isArray(slices) ? slices : []) {
    if (!raw || typeof raw !== 'object') continue
    const geometry = clampSliceGeometry(raw, width, height)
    if (geometry.w < minW || geometry.h < minH || geometry.w * geometry.h < minA) {
      dropped.tooSmall += 1
      continue
    }
    if (!isFullSource(raw) && (geometry.w / geometry.h > aspect || geometry.h / geometry.w > aspect)) {
      dropped.meaningless += 1
      continue
    }
    if (raw.type === 'image' && raw.confidence != null && Number(raw.confidence) < confidenceFloor) {
      dropped.lowConfidence += 1
      continue
    }
    const role = semanticRole(raw)
    if (!isFullSource(raw) && (reusableRegion(raw) === false || role === 'background')) {
      dropped.redundant += 1
      continue
    }
    const wRatio = width ? geometry.w / width : 0
    const hRatio = height ? geometry.h / height : 0
    if (wRatio > 0.98 && hRatio > 0.98) {
      // a near full-source region is meaningful; keep exactly one
      if (seen.has('full')) continue
      seen.add('full')
      passed.push({ ...raw, ...geometry, _fullSource: true })
      continue
    }
    if (typeof blankChecker === 'function' && blankChecker(geometry)) {
      dropped.blank += 1
      continue
    }
    passed.push({ ...raw, ...geometry })
  }

  // collapse near-duplicate rectangles (high IoU) to the best candidate
  const unique = []
  for (const s of passed) {
    let merged = false
    for (const existing of unique) {
      if (rectIoU(existing, s) >= 0.92) {
        const existingConf = Number(existing.confidence ?? 0)
        const newConf = Number(s.confidence ?? 0)
        if (newConf > existingConf || (newConf === existingConf && (existing._fullSource || !s._fullSource))) {
          existing.x = s.x
          existing.y = s.y
          existing.w = s.w
          existing.h = s.h
          existing.id = s.id
          existing.label = s.label
          existing.confidence = s.confidence
        }
        merged = true
        break
      }
    }
    if (!merged) unique.push(s)
  }

  // Drop context crops contained by another region when they have no explicit
  // independent semantic identity. Explicit subjects/supporting objects and
  // reusable regions survive even when naturally nested in the full scene.
  const withoutContained = unique.filter((candidate, index) => {
    if (candidate._fullSource) return true
    const role = semanticRole(candidate)
    const independent = reusableRegion(candidate) === true
      || role === 'subject'
      || role === 'supporting-object'
      || Boolean(String(candidate.groupId || '').trim())
    if (independent) return true
    const candidateArea = candidate.w * candidate.h
    const parent = unique.find((other, otherIndex) => otherIndex !== index
      && other.w * other.h > candidateArea * 1.8
      && rectContainment(candidate, other) >= 0.92
      && !other._fullSource)
    if (!parent) return true
    dropped.redundant += 1
    return false
  })
  const duplicates = passed.length - unique.length
  if (duplicates > 0) {
    dropped.duplicate += duplicates
    if (warnings && typeof warnings.push === 'function') {
      warnings.push({ code: 'duplicate_region_dropped', message: `已合并 ${duplicates} 个重复区域` })
    }
  }

  // cap region count
  if (withoutContained.length > limit) {
    dropped.cap = withoutContained.length - limit
    if (warnings && typeof warnings.push === 'function') {
      warnings.push({ code: 'region_limit_capped', message: `区域过多，仅保留前 ${limit} 个` })
    }
  }
  const kept = withoutContained.slice(0, limit)

  // deterministic z-order: sort by y then x for predictable canvas layout
  const roleRank = slice => slice._fullSource ? 0 : semanticRole(slice) === 'subject' ? 1 : semanticRole(slice) === 'supporting-object' ? 2 : 3
  kept.sort((a, b) => (roleRank(a) - roleRank(b)) || String(a.groupId || '').localeCompare(String(b.groupId || '')) || (a.y - b.y) || (a.x - b.x))
  kept.forEach((slice, index) => {
    if (!slice.id) slice.id = `s${index + 1}`
  })

  return { slices: kept, warnings, dropped }
}

/**
 * Build a blank-region checker from a downscaled raw RGBA sample of the source
 * image. A region is considered blank when its color variance is negligible and
 * it contains no meaningful alpha content. `rawSample` has shape
 * { width, height, data: Buffer } with channels RGB(A); `sampleChannels` says
 * whether alpha is present.
 */
export function createBlankRegionChecker(rawSample, { varianceThreshold = 3.5 } = {}) {
  if (!rawSample || !rawSample.data || !rawSample.width || !rawSample.height) return null
  const sw = Math.max(1, Math.round(rawSample.width))
  const sh = Math.max(1, Math.round(rawSample.height))
  const channels = rawSample.channels || 4
  const data = rawSample.data
  const threshold = Math.max(0, Number(varianceThreshold) || 3.5)
  return (region) => {
    if (!region || typeof region !== 'object') return false
    // region x/y/w/h are in source-image pixel coordinates; scale to the sample.
    const sx = Math.max(1, Math.round(Number(region.sourceWidth) || Math.round(Number(region.sw) || 0)) || sw)
    const sy = Math.max(1, Math.round(Number(region.sourceHeight) || Math.round(Number(region.sh) || 0)) || sh)
    const scaleX = sw / sx
    const scaleY = sh / sy
    const rx0 = Math.max(0, Math.min(sw - 1, Math.round(Number(region.x) * scaleX)))
    const ry0 = Math.max(0, Math.min(sh - 1, Math.round(Number(region.y) * scaleY)))
    const rw = Math.max(1, Math.min(sw - rx0, Math.round(Number(region.w || region.width) * scaleX)))
    const rh = Math.max(1, Math.min(sh - ry0, Math.round(Number(region.h || region.height) * scaleY)))
    let sum = 0, sumSq = 0, count = 0
    for (let yy = ry0; yy < ry0 + rh; yy += 1) {
      for (let xx = rx0; xx < rx0 + rw; xx += 1) {
        const idx = (yy * sw + xx) * channels
        const r = data[idx], gg = data[idx + 1], b = data[idx + 2]
        const lum = 0.299 * r + 0.587 * gg + 0.114 * b
        sum += lum
        sumSq += lum * lum
        count += 1
      }
    }
    if (!count) return false
    const mean = sum / count
    const variance = Math.max(0, sumSq / count - mean * mean)
    const stddev = Math.sqrt(variance)
    // blank = uniform color across the region (meaningless fragment)
    return stddev <= threshold
  }
}

/**
 * Clamp slice geometry into the source image rectangle. Coordinate origin is
 * the top-left corner of the source; x/y/w/h are normalized source pixels.
 */
export function clampSliceGeometry(slice, sourceWidth = 0, sourceHeight = 0) {
  const width = Math.max(0, Number(sourceWidth) || 0)
  const height = Math.max(0, Number(sourceHeight) || 0)
  const x = clamp(finite(slice?.x), 0, width)
  const y = clamp(finite(slice?.y), 0, height)
  const maxW = Math.max(0, width - x)
  const maxH = Math.max(0, height - y)
  const w = clamp(finite(slice?.w), 1, maxW || 1)
  const h = clamp(finite(slice?.h), 1, maxH || 1)
  let rotation = finite(slice?.rotation, 0)
  if (!Number.isFinite(rotation)) rotation = 0
  rotation = ((rotation % 360) + 360) % 360
  return { x, y, w, h, rotation }
}

/**
 * Normalize one slice candidate into a schema node input (pre-normalization).
 * `sourceAssetId` is attached to image payloads unless the candidate already
 * carries one. In source-rect mode the node keeps the shared atlas reference
 * plus its rectangle instead of a dedicated derived asset.
 */
export function sliceToNodeInput(slice = {}, { index = 0, sourceAssetId = '', mode = CANVAS_IMPORT_DEFAULT_MODE } = {}) {
  const type = CANVAS_IMPORT_NODE_TYPES.includes(String(slice.type || '')) ? String(slice.type) : 'image'
  const sourceWidth = Math.max(0, Math.round(finite(slice.sourceWidth, 0)))
  const sourceHeight = Math.max(0, Math.round(finite(slice.sourceHeight, 0)))
  const geometry = clampSliceGeometry(slice, sourceWidth, sourceHeight)
  const payload = slice.payload && typeof slice.payload === 'object' ? slice.payload : {}
  const uncertain = slice.uncertain === true || (slice.confidence != null && Number(slice.confidence) < 0.5)
  const node = {
    id: String(slice.id || `slice_${index + 1}`),
    type,
    x: geometry.x,
    y: geometry.y,
    width: geometry.w,
    height: geometry.h,
    rotation: geometry.rotation,
    zIndex: Math.max(0, Math.round(clamp(finite(slice.zIndex), 0, CANVAS_IMPORT_LIMITS.MAX_COORD))),
    groupId: String(slice.groupId || '').trim().slice(0, 120),
    label: String(slice.label || '').trim().slice(0, CANVAS_IMPORT_LIMITS.MAX_LABEL),
    uncertain,
    confidence: slice.confidence != null ? Number(slice.confidence) : null,
    semanticRole: semanticRole(slice),
    reusable: reusableRegion(slice),
    style: slice.style && typeof slice.style === 'object' ? slice.style : payload,
    assetId: payload.assetId || slice.assetId || ((type === 'image' || uncertain) ? sourceAssetId : ''),
    assetUrl: payload.assetUrl || slice.assetUrl || '',
    text: slice.text || payload.text || '',
    children: slice.children || payload.children || [],
  }
  if (type === 'image' && mode === 'source-rect') {
    node.sourceRect = { x: geometry.x, y: geometry.y, width: geometry.w, height: geometry.h }
    node.sourceWidth = sourceWidth || geometry.w
    node.sourceHeight = sourceHeight || geometry.h
    node.atlasAssetId = slice.atlasAssetId || payload.atlasAssetId || sourceAssetId
    node.assetId = node.atlasAssetId
  }
  return node
}

/**
 * Build a single full-image slice covering the whole source. Used when no
 * decomposition provider is available or the provider call fails, so uploads
 * still land on the canvas as one image node.
 */
export function fullImageSlice(sourceMeta = {}) {
  return {
    id: 'slice_full',
    type: 'image',
    x: 0,
    y: 0,
    w: Math.max(1, Number(sourceMeta.width) || 1),
    h: Math.max(1, Number(sourceMeta.height) || 1),
    zIndex: 0,
    groupId: '',
    label: sourceMeta.label || '导入图片',
    assetId: sourceMeta.sourceAssetId || '',
  }
}

/**
 * Convert raw slice candidates into a normalized import result via the strict
 * schema. Returns { result } when at least one node survives normalization.
 * `mode` selects source-rect (shared atlas, default) vs individual (one derived
 * OSS asset per rectangle). Old individual results stay readable: they simply
 * lack the sourceRect fields.
 */
export function slicesToImportResult(slices = [], { canvasId = '', importTaskId = '', source = 'upload', sourceAssetId = '', sourceMeta = {}, warnings = [], extraAssets = [], mode = CANVAS_IMPORT_DEFAULT_MODE } = {}) {
  const normalizedMode = CANVAS_IMPORT_MODES.includes(mode) ? mode : CANVAS_IMPORT_DEFAULT_MODE
  const candidates = (Array.isArray(slices) ? slices : []).map((slice, index) => (
    sliceToNodeInput({
      ...slice,
      sourceWidth: sourceMeta.width,
      sourceHeight: sourceMeta.height,
    }, { index, sourceAssetId, mode: normalizedMode })
  ))
  if (!candidates.length) {
    candidates.push(sliceToNodeInput(fullImageSlice(sourceMeta), { index: 0, sourceAssetId, mode: normalizedMode }))
  }
  const assetInputs = []
  if (sourceAssetId) {
    assetInputs.push({
      assetId: sourceAssetId,
      mime: sourceMeta.mime || 'image/png',
      width: sourceMeta.width || 0,
      height: sourceMeta.height || 0,
      size: sourceMeta.size || 0,
      proxyUrl: sourceMeta.proxyUrl || '',
      originalUrl: sourceMeta.originalUrl || '',
    })
  }
  if (normalizedMode !== 'source-rect') {
    for (const extra of Array.isArray(extraAssets) ? extraAssets : []) {
      assetInputs.push(extra)
    }
  }
  const result = createCanvasImportResult({
    canvasId,
    importTaskId,
    mode: normalizedMode,
    source: {
      type: source,
      width: sourceMeta.width,
      height: sourceMeta.height,
      mime: sourceMeta.mime,
      assetId: sourceAssetId,
    },
    nodes: candidates,
    assets: assetInputs,
    warnings,
  })
  return { result }
}
