/**
 * Canvas image tools — pure browser processing (no iframe).
 * Used by infinite-canvas control bar "工具" menu.
 */

export const CANVAS_TOOL_DEFS = [
  { id: 'compress', label: '压缩', batch: true, params: ['quality', 'format'] },
  { id: 'format', label: '格式转换', batch: true, params: ['format', 'quality'] },
  { id: 'resize', label: '缩放', batch: true, params: ['width', 'height', 'keepRatio'] },
  { id: 'radius', label: '圆角', batch: true, params: ['radius', 'transparent'] },
  { id: 'dpi', label: 'DPI', batch: true, params: ['dpi'] },
  { id: 'watermark', label: '水印', batch: false, params: ['watermarkMode', 'text', 'fontSize', 'color', 'textOpacity', 'wmDataUrl', 'imageOpacity', 'wmWidth'] },
  { id: 'merge', label: '拼接', batch: false, multiSource: true, params: ['direction', 'gap', 'cols'] },
  { id: 'grid-split', label: '宫格切割', batch: false, params: ['rows', 'cols'] },
  // 云端：两个独立入口，语义切割≠图层分解
  { id: 'sam3-cut', label: '语义切割', batch: false, server: true, params: ['tags', 'autoSemantic'] },
  { id: 'layer-decompose', label: '图层分解', batch: false, server: true, params: ['layers'] },
]

export function defaultToolParams(toolId) {
  switch (toolId) {
    case 'compress': return { quality: 80, format: 'jpeg' }
    case 'format': return { format: 'png', quality: 92 }
    case 'resize': return { width: 1080, height: 1080, keepRatio: true }
    case 'radius': return { radius: 24, transparent: true }
    case 'dpi': return { dpi: 300 }
    case 'watermark': return {
      watermarkMode: 'text',
      text: 'WalAngX',
      fontSize: 42,
      color: '#ffffff',
      textOpacity: 40,
      wmDataUrl: '',
      imageOpacity: 50,
      wmWidth: 20,
    }
    // Compatibility for tool IDs created before the unified watermark control.
    case 'text-watermark': return { text: 'WalAngX', fontSize: 42, color: '#ffffff', opacity: 40 }
    case 'image-watermark': return { wmDataUrl: '', opacity: 50, wmWidth: 20 }
    case 'merge': return { direction: 'vertical', gap: 0, cols: 2 }
    case 'grid-split': return { rows: 2, cols: 2 }
    case 'sam3-cut': return { tags: '', autoSemantic: true, mode: 'whole' } // whole=完整个体 fine=精细零件
    case 'layer-decompose': return { layers: 4 } // Qwen 单次 max 4
    default: return {}
  }
}

export function loadImageFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片加载失败'))
    img.src = url
  })
}

export function canvasToDataUrl(canvas, format = 'png', quality = 0.92) {
  const mime = format === 'jpeg' || format === 'jpg'
    ? 'image/jpeg'
    : format === 'webp'
      ? 'image/webp'
      : 'image/png'
  const q = mime === 'image/png' ? undefined : Math.min(1, Math.max(0.05, Number(quality) || 0.92))
  return canvas.toDataURL(mime, q)
}

export function dataUrlToBlob(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/)
  if (!m) throw new Error('invalid data url')
  const bin = atob(m[2])
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: m[1] || 'image/png' })
}

export function stripDataUrl(b64) {
  const s = String(b64 || '')
  const i = s.indexOf('base64,')
  return i >= 0 ? s.slice(i + 7) : s
}

function roundRectPath(ctx, w, h, r) {
  const radius = Math.max(0, Math.min(r, Math.floor(Math.min(w, h) / 2)))
  if (ctx.roundRect) {
    ctx.beginPath()
    ctx.roundRect(0, 0, w, h, radius)
    ctx.closePath()
    return
  }
  ctx.beginPath()
  ctx.moveTo(radius, 0)
  ctx.lineTo(w - radius, 0)
  ctx.quadraticCurveTo(w, 0, w, radius)
  ctx.lineTo(w, h - radius)
  ctx.quadraticCurveTo(w, h, w - radius, h)
  ctx.lineTo(radius, h)
  ctx.quadraticCurveTo(0, h, 0, h - radius)
  ctx.lineTo(0, radius)
  ctx.quadraticCurveTo(0, 0, radius, 0)
  ctx.closePath()
}

export async function toolCompress(img, params = {}) {
  const quality = (Number(params.quality) || 80) / 100
  const format = params.format || 'jpeg'
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  canvas.getContext('2d').drawImage(img, 0, 0)
  const dataUrl = canvasToDataUrl(canvas, format, quality)
  return { dataUrl, mime: dataUrl.startsWith('data:image/png') ? 'image/png' : dataUrl.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg', name: `compress.${format === 'jpeg' ? 'jpg' : format}` }
}

export async function toolFormat(img, params = {}) {
  return toolCompress(img, { quality: params.quality ?? 92, format: params.format || 'png' })
}

export async function toolResize(img, params = {}) {
  let w = Math.max(1, Math.round(Number(params.width) || img.width))
  let h = Math.max(1, Math.round(Number(params.height) || img.height))
  if (params.keepRatio !== false) {
    const ratio = img.width / img.height
    if (w / h > ratio) w = Math.round(h * ratio)
    else h = Math.round(w / ratio)
  }
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, w, h)
  const format = params.format || 'png'
  const dataUrl = canvasToDataUrl(canvas, format, (Number(params.quality) || 92) / 100)
  return { dataUrl, mime: format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png', name: `resize-${w}x${h}.${format === 'jpeg' ? 'jpg' : format}` }
}

export async function toolRadius(img, params = {}) {
  const radius = Math.max(0, Number(params.radius) || 24)
  const transparent = params.transparent !== false
  const w = img.width
  const h = img.height
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!transparent) {
    ctx.fillStyle = params.bgColor || '#ffffff'
    ctx.fillRect(0, 0, w, h)
  }
  ctx.save()
  roundRectPath(ctx, w, h, radius)
  ctx.clip()
  ctx.drawImage(img, 0, 0)
  ctx.restore()
  const format = transparent ? 'png' : (params.format || 'png')
  const dataUrl = canvasToDataUrl(canvas, format, 0.92)
  return { dataUrl, mime: format === 'jpeg' ? 'image/jpeg' : 'image/png', name: `radius.${format === 'jpeg' ? 'jpg' : 'png'}` }
}

export async function toolTextWatermark(img, params = {}) {
  const text = String(params.text || 'WalAngX')
  const fontSize = Math.max(10, Number(params.fontSize) || 42)
  const color = params.color || '#ffffff'
  const alpha = Math.min(1, Math.max(0, (Number(params.opacity) || 40) / 100))
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0)
  ctx.globalAlpha = alpha
  ctx.fillStyle = color
  ctx.textBaseline = 'middle'
  let size = fontSize
  ctx.font = `bold ${size}px sans-serif`
  let tw = ctx.measureText(text).width
  const maxW = img.width * 0.85
  if (tw > maxW) {
    size = Math.floor(size * (maxW / tw))
    ctx.font = `bold ${size}px sans-serif`
    tw = ctx.measureText(text).width
  }
  const x = (img.width - tw) / 2
  const y = img.height * 0.88
  ctx.fillText(text, x, y)
  ctx.globalAlpha = 1
  const dataUrl = canvasToDataUrl(canvas, 'png')
  return { dataUrl, mime: 'image/png', name: 'text-wm.png' }
}

export async function toolImageWatermark(img, params = {}) {
  if (!params.wmDataUrl) throw new Error('请先选择水印图片')
  const wm = await loadImageFromUrl(params.wmDataUrl)
  const alpha = Math.min(1, Math.max(0, (Number(params.opacity) || 50) / 100))
  const wmW = Math.round(img.width * ((Number(params.wmWidth) || 20) / 100))
  const wmH = Math.round(wm.height * (wmW / wm.width))
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0)
  const margin = 20
  const x = img.width - margin - wmW
  const y = img.height - margin - wmH
  ctx.globalAlpha = alpha
  ctx.drawImage(wm, x, y, wmW, wmH)
  ctx.globalAlpha = 1
  const dataUrl = canvasToDataUrl(canvas, 'png')
  return { dataUrl, mime: 'image/png', name: 'img-wm.png' }
}

const GRID_SPLIT_MAX_AXIS = 5

function normalizeGridAxis(value, fallback = 2) {
  return Math.min(GRID_SPLIT_MAX_AXIS, Math.max(1, Math.round(Number(value) || fallback)))
}

export function gridSplitRects(pixelWidth, pixelHeight, rows = 2, cols = 2) {
  const width = Math.max(1, Math.round(Number(pixelWidth) || 0))
  const height = Math.max(1, Math.round(Number(pixelHeight) || 0))
  const safeRows = Math.min(height, normalizeGridAxis(rows))
  const safeCols = Math.min(width, normalizeGridAxis(cols))
  const rects = []
  for (let row = 0; row < safeRows; row++) {
    const y = Math.round(row * height / safeRows)
    const bottom = Math.round((row + 1) * height / safeRows)
    for (let col = 0; col < safeCols; col++) {
      const x = Math.round(col * width / safeCols)
      const right = Math.round((col + 1) * width / safeCols)
      rects.push({
        row,
        col,
        rows: safeRows,
        cols: safeCols,
        x,
        y,
        width: Math.max(1, right - x),
        height: Math.max(1, bottom - y),
      })
    }
  }
  return rects
}

export async function toolGridSplit(img, params = {}) {
  const rects = gridSplitRects(img?.width, img?.height, params.rows, params.cols)
  return rects.map((rect) => {
    const canvas = document.createElement('canvas')
    canvas.width = rect.width
    canvas.height = rect.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('当前浏览器无法切割图片')
    context.drawImage(
      img,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      0,
      0,
      rect.width,
      rect.height,
    )
    return {
      dataUrl: canvasToDataUrl(canvas, 'png'),
      mime: 'image/png',
      name: `grid-r${rect.row + 1}-c${rect.col + 1}.png`,
      width: rect.width,
      height: rect.height,
      gridRow: rect.row,
      gridCol: rect.col,
      gridRows: rect.rows,
      gridCols: rect.cols,
      sourceRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    }
  })
}

/** Browser canvas hard cap — only downscale when exceeding this. */
const MERGE_MAX_EDGE = 8192

function clampMergeCanvas(w, h) {
  let scale = 1
  if (w > MERGE_MAX_EDGE || h > MERGE_MAX_EDGE) {
    scale = Math.min(MERGE_MAX_EDGE / w, MERGE_MAX_EDGE / h)
  }
  return {
    scale,
    w: Math.max(1, Math.round(w * scale)),
    h: Math.max(1, Math.round(h * scale)),
  }
}

/**
 * Merge images at native resolution when possible.
 * direction: vertical | horizontal | grid
 * - vertical: unify to max source width (no 1080 force)
 * - horizontal: unify to max source height (no 1080 force → fixes blur)
 * - grid: equal cells at max source cell size, contain-fit each image
 */
export async function toolMerge(images, params = {}) {
  if (!images?.length || images.length < 2) throw new Error('拼接至少需要 2 张图')
  const gap = Math.max(0, Number(params.gap) || 0)
  const mode = String(params.direction || params.mode || 'vertical')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  if (mode === 'grid') {
    const cols = Math.min(images.length, Math.max(1, Number(params.cols) || Math.ceil(Math.sqrt(images.length))))
    const rows = Math.ceil(images.length / cols)
    const cellW = Math.max(...images.map((img) => img.width || 1))
    const cellH = Math.max(...images.map((img) => img.height || 1))
    const rawW = cols * cellW + gap * Math.max(0, cols - 1)
    const rawH = rows * cellH + gap * Math.max(0, rows - 1)
    const clamped = clampMergeCanvas(rawW, rawH)
    canvas.width = clamped.w
    canvas.height = clamped.h
    const sc = clamped.scale
    const cW = Math.max(1, Math.round(cellW * sc))
    const cH = Math.max(1, Math.round(cellH * sc))
    const g = Math.round(gap * sc)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    for (let i = 0; i < images.length; i++) {
      const img = images[i]
      const col = i % cols
      const row = Math.floor(i / cols)
      const x0 = col * (cW + g)
      const y0 = row * (cH + g)
      const fit = Math.min(cW / Math.max(1, img.width), cH / Math.max(1, img.height))
      const dw = Math.max(1, Math.round(img.width * fit))
      const dh = Math.max(1, Math.round(img.height * fit))
      const dx = x0 + Math.round((cW - dw) / 2)
      const dy = y0 + Math.round((cH - dh) / 2)
      ctx.drawImage(img, dx, dy, dw, dh)
    }
  } else if (mode === 'horizontal') {
    // Match tallest height at native px — do NOT squash to 1080.
    const targetH = Math.max(...images.map((img) => img.height || 1))
    const scaled = images.map((img) => {
      const r = targetH / Math.max(1, img.height)
      return { img, w: Math.max(1, Math.round(img.width * r)), h: targetH }
    })
    const rawW = scaled.reduce((s, c) => s + c.w, 0) + gap * (images.length - 1)
    const rawH = targetH
    const clamped = clampMergeCanvas(rawW, rawH)
    canvas.width = clamped.w
    canvas.height = clamped.h
    const sc = clamped.scale
    const g = Math.round(gap * sc)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    let offset = 0
    for (const s of scaled) {
      const dw = Math.max(1, Math.round(s.w * sc))
      const dh = Math.max(1, Math.round(s.h * sc))
      ctx.drawImage(s.img, offset, Math.round((canvas.height - dh) / 2), dw, dh)
      offset += dw + g
    }
  } else {
    // vertical: match widest width at native px
    const targetW = Math.max(...images.map((img) => img.width || 1))
    const scaled = images.map((img) => {
      const r = targetW / Math.max(1, img.width)
      return { img, w: targetW, h: Math.max(1, Math.round(img.height * r)) }
    })
    const rawW = targetW
    const rawH = scaled.reduce((s, c) => s + c.h, 0) + gap * (images.length - 1)
    const clamped = clampMergeCanvas(rawW, rawH)
    canvas.width = clamped.w
    canvas.height = clamped.h
    const sc = clamped.scale
    const g = Math.round(gap * sc)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    let offset = 0
    for (const s of scaled) {
      const dw = Math.max(1, Math.round(s.w * sc))
      const dh = Math.max(1, Math.round(s.h * sc))
      ctx.drawImage(s.img, Math.round((canvas.width - dw) / 2), offset, dw, dh)
      offset += dh + g
    }
  }

  const dataUrl = canvasToDataUrl(canvas, 'png')
  return {
    dataUrl,
    mime: 'image/png',
    name: mode === 'grid' ? 'merge-grid.png' : mode === 'horizontal' ? 'merge-h.png' : 'merge-v.png',
    width: canvas.width,
    height: canvas.height,
  }
}

// ── DPI (JPEG JFIF / PNG pHYs) ──
function readUint16BE(dv, off) { return (dv[off] << 8) | dv[off + 1] }
function writeUint16BE(dv, off, val) { dv[off] = (val >> 8) & 0xFF; dv[off + 1] = val & 0xFF }
function readUint32BE(dv, off) { return ((dv[off] << 24) | (dv[off + 1] << 16) | (dv[off + 2] << 8) | dv[off + 3]) >>> 0 }
function writeUint32BE(dv, off, val) {
  dv[off] = (val >>> 24) & 0xFF; dv[off + 1] = (val >>> 16) & 0xFF
  dv[off + 2] = (val >>> 8) & 0xFF; dv[off + 3] = val & 0xFF
}
const crcTable = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    t[i] = c
  }
  return t
})()
function crc32(bytes) {
  let crc = 0xFFFFFFFF
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8)
  return (crc ^ 0xFFFFFFFF) >>> 0
}
function detectFormat(data) {
  const dv = new Uint8Array(data, 0, 4)
  if (dv[0] === 0xFF && dv[1] === 0xD8) return 'jpeg'
  if (dv[0] === 0x89 && dv[1] === 0x50) return 'png'
  return null
}
function parseJpegDpi(data) {
  const dv = new Uint8Array(data)
  let pos = 2
  while (pos + 4 <= dv.length) {
    if (dv[pos] !== 0xFF) break
    const marker = dv[pos + 1]
    if (marker === 0xDA || marker === 0xD9) break
    const segLen = readUint16BE(dv, pos + 2)
    if (segLen < 2) break
    if (marker === 0xE0 && segLen >= 16) {
      const id = String.fromCharCode(dv[pos + 4], dv[pos + 5], dv[pos + 6], dv[pos + 7], dv[pos + 8])
      if (id === 'JFIF\0') return { offset: pos }
    }
    pos += 2 + segLen
  }
  return null
}
function setJpegDpi(data, dpi) {
  const orig = new Uint8Array(data)
  const density = Math.min(Math.max(Math.round(dpi), 1), 65535)
  const parsed = parseJpegDpi(orig)
  if (parsed) {
    const mod = new Uint8Array(orig)
    mod[parsed.offset + 11] = 1
    writeUint16BE(mod, parsed.offset + 12, density)
    writeUint16BE(mod, parsed.offset + 14, density)
    return mod.buffer
  }
  const app0 = new Uint8Array([
    0xFF, 0xE0, 0x00, 0x10,
    0x4A, 0x46, 0x49, 0x46, 0x00,
    0x01, 0x02, 0x01,
    (density >> 8) & 0xFF, density & 0xFF,
    (density >> 8) & 0xFF, density & 0xFF,
    0x00, 0x00,
  ])
  const out = new Uint8Array(2 + 18 + (orig.length - 2))
  out[0] = 0xFF; out[1] = 0xD8
  out.set(app0, 2)
  out.set(orig.subarray(2), 20)
  return out.buffer
}
function parsePngDpi(data) {
  const dv = new Uint8Array(data)
  let pos = 8
  while (pos + 12 <= dv.length) {
    const len = readUint32BE(dv, pos)
    const type = String.fromCharCode(dv[pos + 4], dv[pos + 5], dv[pos + 6], dv[pos + 7])
    if (type === 'IEND') break
    if (type === 'pHYs' && len >= 9) return { offset: pos, len }
    pos += 12 + len
  }
  return null
}
function setPngDpi(data, dpi) {
  const orig = new Uint8Array(data)
  const ppu = Math.round(dpi * 39.3701)
  const parsed = parsePngDpi(orig)
  if (parsed) {
    const mod = new Uint8Array(orig)
    writeUint32BE(mod, parsed.offset + 8, ppu)
    writeUint32BE(mod, parsed.offset + 12, ppu)
    mod[parsed.offset + 16] = 1
    const crcInput = mod.slice(parsed.offset + 4, parsed.offset + 4 + 4 + 9)
    writeUint32BE(mod, parsed.offset + 4 + 4 + 9, crc32(crcInput))
    return mod.buffer
  }
  let pos = 8
  let ihdrEnd = 8
  while (pos + 12 <= orig.length) {
    const len = readUint32BE(orig, pos)
    const type = String.fromCharCode(orig[pos + 4], orig[pos + 5], orig[pos + 6], orig[pos + 7])
    if (type === 'IHDR') { ihdrEnd = pos + 12 + len; break }
    pos += 12 + len
  }
  const phys = new Uint8Array(4 + 4 + 9 + 4)
  writeUint32BE(phys, 0, 9)
  phys[4] = 0x70; phys[5] = 0x48; phys[6] = 0x59; phys[7] = 0x73
  writeUint32BE(phys, 8, ppu)
  writeUint32BE(phys, 12, ppu)
  phys[16] = 1
  writeUint32BE(phys, 17, crc32(phys.slice(4, 17)))
  const out = new Uint8Array(orig.length + phys.length)
  out.set(orig.subarray(0, ihdrEnd), 0)
  out.set(phys, ihdrEnd)
  out.set(orig.subarray(ihdrEnd), ihdrEnd + phys.length)
  return out.buffer
}
function bufferToDataUrl(buffer, mime) {
  const bytes = new Uint8Array(buffer)
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return `data:${mime};base64,${btoa(bin)}`
}

export async function toolDpi(sourceUrl, params = {}) {
  const dpi = Math.min(1200, Math.max(72, Number(params.dpi) || 300))
  const resp = await fetch(sourceUrl)
  if (!resp.ok) throw new Error('读取图片失败')
  const buf = await resp.arrayBuffer()
  const fmt = detectFormat(buf)
  if (!fmt) {
    // re-encode as png then set dpi
    const img = await loadImageFromUrl(sourceUrl)
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    canvas.getContext('2d').drawImage(img, 0, 0)
    const pngData = canvasToDataUrl(canvas, 'png')
    const blob = dataUrlToBlob(pngData)
    const pngBuf = await blob.arrayBuffer()
    const out = setPngDpi(pngBuf, dpi)
    return { dataUrl: bufferToDataUrl(out, 'image/png'), mime: 'image/png', name: `dpi-${dpi}.png` }
  }
  if (fmt === 'jpeg') {
    const out = setJpegDpi(buf, dpi)
    return { dataUrl: bufferToDataUrl(out, 'image/jpeg'), mime: 'image/jpeg', name: `dpi-${dpi}.jpg` }
  }
  const out = setPngDpi(buf, dpi)
  return { dataUrl: bufferToDataUrl(out, 'image/png'), mime: 'image/png', name: `dpi-${dpi}.png` }
}

/**
 * Run a local canvas tool.
 * @returns {Promise<Array<{dataUrl:string,mime:string,name:string}>>}
 */
export async function runLocalTool(toolId, sourceUrls = [], params = {}) {
  if (toolId === 'merge') {
    const imgs = []
    for (const u of sourceUrls) imgs.push(await loadImageFromUrl(u))
    const one = await toolMerge(imgs, params)
    return [one]
  }
  if (toolId === 'dpi') {
    const out = []
    for (const u of sourceUrls) out.push(await toolDpi(u, params))
    return out
  }
  if (toolId === 'grid-split') {
    if (sourceUrls.length !== 1) throw new Error('宫格切割一次只处理一张图片')
    return toolGridSplit(await loadImageFromUrl(sourceUrls[0]), params)
  }
  const out = []
  for (const u of sourceUrls) {
    const img = await loadImageFromUrl(u)
    let result
    switch (toolId) {
      case 'compress': result = await toolCompress(img, params); break
      case 'format': result = await toolFormat(img, params); break
      case 'resize': result = await toolResize(img, params); break
      case 'radius': result = await toolRadius(img, params); break
      case 'watermark': {
        const imageMode = params.watermarkMode === 'image'
        const watermarkParams = {
          ...params,
          opacity: imageMode
            ? (params.imageOpacity ?? params.opacity ?? 50)
            : (params.textOpacity ?? params.opacity ?? 40),
        }
        result = imageMode
          ? await toolImageWatermark(img, watermarkParams)
          : await toolTextWatermark(img, watermarkParams)
        break
      }
      case 'text-watermark': result = await toolTextWatermark(img, params); break
      case 'image-watermark': result = await toolImageWatermark(img, params); break
      default: throw new Error('未知工具: ' + toolId)
    }
    out.push(result)
  }
  return out
}
