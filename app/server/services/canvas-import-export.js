/**
 * Canvas-import slice-pack export core (provider- and router-neutral).
 *
 * Produces the manifest + PNG entries for the on-demand ZIP archive. The ZIP is
 * only ever a download artifact — never a canvas assetUrl. source-rect slices
 * are cropped from the shared atlas at export time; individual slices reuse the
 * already-persisted derived assets. No new production dependency: the ZIP bytes
 * are assembled by the caller with the existing archiver.
 */

function safeText(value, max = 300) {
  return String(value || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max)
}

function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function safeName(value, fallback = 'slice') {
  const rawName = String(value || fallback).trim()
  const safe = rawName
    .replace(/[\/:*?"<>|\\]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/[^\w\u4e00-\u9fa5.-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
  return safe || fallback
}

function clampRect(rect, sourceWidth, sourceHeight) {
  if (!rect || typeof rect !== 'object') return null
  const width = Math.max(1, Math.round(finite(rect.width ?? rect.w, 0)))
  const height = Math.max(1, Math.round(finite(rect.height ?? rect.h, 0)))
  if (!(width > 0 && height > 0)) return null
  const sw = Math.max(1, Math.round(finite(sourceWidth, 1)))
  const sh = Math.max(1, Math.round(finite(sourceHeight, 1)))
  const x = Math.max(0, Math.min(Math.round(finite(rect.x, 0)), sw - 1))
  const y = Math.max(0, Math.min(Math.round(finite(rect.y, 0)), sh - 1))
  return {
    x,
    y,
    width: Math.max(1, Math.min(width, sw - x)),
    height: Math.max(1, Math.min(height, sh - y)),
  }
}

/**
 * Build the normalized export manifest. Pure and deterministic so the ZIP can
 * be byte-stable for a given input (exportedAt is injectable).
 */
export function buildImportExportManifest({
  mode = 'source-rect',
  importTaskId = '',
  canvasId = '',
  toolNodeId = '',
  sourceAssetId = '',
  atlasAssetId = '',
  sourceWidth = 0,
  sourceHeight = 0,
  sourceMime = 'image/png',
  provenance = null,
  nodes = [],
  exportedAt = null,
  withFileNames = false,
} = {}) {
  const manifestNodes = (Array.isArray(nodes) ? nodes : []).slice(0, 200).map((node, index) => {
    const rawRect = node.sourceRect && typeof node.sourceRect === 'object' ? node.sourceRect : null
    const sourceRect = clampRect(rawRect, sourceWidth, sourceHeight)
    const width = Math.max(1, Math.round(finite(node.width, sourceRect?.width || 1)))
    const height = Math.max(1, Math.round(finite(node.height, sourceRect?.height || 1)))
    const fileName = withFileNames
      ? `slice_${String(index + 1).padStart(3, '0')}_${safeName(node.label || `region_${index + 1}`)}.png`
      : null
    return {
      id: safeText(node.id, 120) || `slice_${index + 1}`,
      type: safeText(node.type, 40) || 'image',
      label: safeText(node.label, 120),
      text: safeText(node.text, 4000),
      groupId: safeText(node.groupId, 120),
      x: Math.round(finite(node.x, 0)),
      y: Math.round(finite(node.y, 0)),
      width,
      height,
      zIndex: Math.max(0, Math.round(finite(node.zIndex, 0))),
      sourceRect,
      assetId: sourceRect ? null : safeText(node.assetId, 200),
      atlasAssetId: safeText(atlasAssetId || node.atlasAssetId, 200),
      fileName,
    }
  })
  return {
    schemaVersion: 2,
    kind: 'canvas-import-export',
    mode: mode === 'individual' ? 'individual' : 'source-rect',
    importTaskId: safeText(importTaskId, 200),
    canvasId: safeText(canvasId, 200),
    toolNodeId: safeText(toolNodeId, 200),
    provenance: provenance && typeof provenance === 'object' ? provenance : null,
    exportedAt: exportedAt || new Date().toISOString(),
    source: {
      assetId: safeText(sourceAssetId, 200),
      atlasAssetId: safeText(atlasAssetId || sourceAssetId, 200),
      width: Math.max(1, Math.round(finite(sourceWidth, 1))),
      height: Math.max(1, Math.round(finite(sourceHeight, 1))),
      mime: safeText(sourceMime, 60) || 'image/png',
    },
    nodes: manifestNodes,
  }
}

/**
 * Resolve each image node's PNG bytes for the archive. `readAssetBytes(assetId)`
 * must return the original bytes of a user-owned canvas asset (or null).
 * Returns { entries, manifest, failures }.
 */
export async function resolveExportEntries({
  manifest,
  nodes = [],
  cropAtlas = null,
  readAssetBytes = null,
} = {}) {
  const entries = []
  const failures = []
  for (let index = 0; index < manifest.nodes.length; index += 1) {
    const manifestNode = manifest.nodes[index]
    const node = nodes[index] || {}
    let png = null
    if (manifestNode.sourceRect) {
      if (typeof cropAtlas === 'function') {
        try {
          png = await cropAtlas(manifestNode.sourceRect)
        } catch (error) {
          failures.push({ id: manifestNode.id, error: error?.message || 'crop failed' })
        }
      }
    } else if (manifestNode.assetId) {
      if (typeof readAssetBytes === 'function') {
        try {
          png = await readAssetBytes(manifestNode.assetId)
        } catch (error) {
          failures.push({ id: manifestNode.id, error: error?.message || 'read failed' })
        }
      }
    }
    if (png && Buffer.isBuffer(png) && png.length) {
      entries.push({ buf: png, name: manifestNode.fileName || `slice_${String(index + 1).padStart(3, '0')}.png` })
    } else if (manifestNode.type === 'image' || manifestNode.sourceRect) {
      failures.push({ id: manifestNode.id, error: 'missing image bytes' })
    }
  }
  return { entries, failures }
}

export { clampRect, safeName }
