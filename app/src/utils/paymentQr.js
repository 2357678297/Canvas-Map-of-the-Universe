import jsQR from 'jsqr'
import QRCode from 'qrcode'

const MAX_IMAGE_BYTES = 2 * 1024 * 1024
const MAX_IMAGE_DATA_LENGTH = 500000
const MAX_PAYLOAD_BYTES = 2331
const MAX_IMAGE_SIDE = 4096
const MAX_IMAGE_PIXELS = 8 * 1024 * 1024
const QUIET_ZONE = 4
const RASTER_DATA = /^data:image\/(png|jpeg|webp);base64,([a-z0-9+/]+={0,2})$/i

export class PaymentQrError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'PaymentQrError'
    this.code = code
  }
}

const fail = (code, message) => { throw new PaymentQrError(code, message) }
const assertActive = signal => {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
}
const assertImageDimensions = (width, height) => {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) fail('IMAGE_LIMIT', '付款码图片尺寸不受支持')
}

/** Image URLs and payment payloads are separate fields; a qrData URL is a payload. */
export function paymentQrInput(order, staticSource = '') {
  const image = typeof order?.qrImageUrl === 'string' ? order.qrImageUrl.trim() : ''
  if (image) {
    if (image.length > 2048 || !/^(?:https?:\/\/|\/(?!\/))/i.test(image)) fail('INVALID_IMAGE', '付款码图片地址无效')
    return { kind: 'image', value: image }
  }
  const data = typeof order?.qrData === 'string' ? order.qrData.trim() : ''
  if (data) {
    if (/^data:/i.test(data)) {
      if (data.length > MAX_IMAGE_DATA_LENGTH || !RASTER_DATA.test(data)) fail('INVALID_IMAGE', '付款码图片格式不受支持')
      return { kind: 'image', value: data }
    }
    if (/[\u0000-\u001f\u007f<>]/.test(data)) fail('INVALID_PAYLOAD', '付款码内容无效')
    if (new TextEncoder().encode(data).length > MAX_PAYLOAD_BYTES) fail('PAYLOAD_LIMIT', '付款码内容过长')
    return { kind: 'text', value: data }
  }
  if (order?.qrMode === 'static' && staticSource) return { kind: 'image', value: staticSource }
  return null
}

export function hasPaymentQrInput(order) {
  try { return Boolean(paymentQrInput(order)) } catch { return false }
}

/** Only numeric QR modules become SVG markup; no upstream strings enter SVG. */
export function paymentQrSvg(payload) {
  const bytes = typeof payload === 'string' ? new TextEncoder().encode(payload) : new Uint8Array(payload || [])
  if (!bytes.length || bytes.length > MAX_PAYLOAD_BYTES) fail('PAYLOAD_LIMIT', '付款码内容无效')
  let modules
  try {
    modules = QRCode.create([{ data: bytes, mode: 'byte' }], { errorCorrectionLevel: 'M' }).modules
  } catch {
    fail('ENCODE_FAILED', '付款码重绘失败')
  }
  const size = modules.size
  const extent = size + QUIET_ZONE * 2
  const runs = []
  for (let y = 0; y < size; y += 1) {
    let start = -1
    for (let x = 0; x <= size; x += 1) {
      const dark = x < size && modules.get(y, x)
      if (dark && start < 0) start = x
      if (!dark && start >= 0) {
        runs.push(`M${start + QUIET_ZONE} ${y + QUIET_ZONE}h${x - start}v1H${start + QUIET_ZONE}z`)
        start = -1
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${extent} ${extent}" width="${extent}" height="${extent}" shape-rendering="crispEdges"><rect width="${extent}" height="${extent}" fill="#fff"/><path fill="#000" d="${runs.join('')}"/></svg>`
}

export function paymentQrSvgUrl(payload) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(paymentQrSvg(payload))}`
}

export function decodePaymentQrPixels({ data, width, height }) {
  assertImageDimensions(width, height)
  if (data?.length !== width * height * 4) fail('IMAGE_LIMIT', '付款码图片尺寸不受支持')
  const result = jsQR(new Uint8ClampedArray(data), width, height, { inversionAttempts: 'attemptBoth' })
  if (!result?.binaryData?.length) fail('DECODE_FAILED', '暂未识别到有效付款码，请刷新重试')
  if (result.binaryData.length > MAX_PAYLOAD_BYTES) fail('PAYLOAD_LIMIT', '付款码内容过长')
  return new Uint8Array(result.binaryData)
}

async function readImageResponse(response, signal) {
  if (!response.ok) fail('IMAGE_UNAVAILABLE', '付款码图片暂时无法读取')
  const declaredLength = Number(response.headers.get('content-length') || 0)
  if (declaredLength > MAX_IMAGE_BYTES) fail('IMAGE_LIMIT', '付款码图片过大')
  if (!response.body?.getReader) {
    const blob = await response.blob()
    assertActive(signal)
    if (blob.size > MAX_IMAGE_BYTES) fail('IMAGE_LIMIT', '付款码图片过大')
    return blob
  }
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  try {
    while (true) {
      assertActive(signal)
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_IMAGE_BYTES) fail('IMAGE_LIMIT', '付款码图片过大')
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  assertActive(signal)
  return new Blob(chunks, { type: response.headers.get('content-type') || '' })
}

function parsePaymentSvg(svgText) {
  if (typeof DOMParser !== 'function') fail('INVALID_IMAGE', '付款码图片格式不受支持')
  const document = new DOMParser().parseFromString(svgText, 'image/svg+xml')
  if (document.querySelector('parsererror') || document.documentElement.localName !== 'svg') fail('INVALID_IMAGE', '付款码图片格式不受支持')
  return document
}

/** Legacy static SVGs may wrap one raster poster. Only its raster bytes are read. */
export function paymentQrEmbeddedRaster(svgText) {
  const document = parsePaymentSvg(svgText)
  const images = Array.from(document.querySelectorAll('image'))
  if (images.length !== 1) fail('INVALID_IMAGE', '付款码图片格式不受支持')
  const data = images[0].getAttribute('href') || images[0].getAttributeNS('http://www.w3.org/1999/xlink', 'href') || ''
  if (data.length > MAX_IMAGE_DATA_LENGTH || !RASTER_DATA.test(data)) fail('INVALID_IMAGE', '付款码图片格式不受支持')
  return data
}

/** Inspect decoded dimensions before the browser allocates a raster bitmap. */
export function paymentQrRasterDimensions(bytes) {
  const data = new Uint8Array(bytes)
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let width = 0, height = 0
  if (data.length >= 24 && data[0] === 137 && data[1] === 80 && data[2] === 78 && data[3] === 71) {
    width = view.getUint32(16)
    height = view.getUint32(20)
  } else if (data.length >= 4 && data[0] === 255 && data[1] === 216) {
    let offset = 2
    while (offset + 4 <= data.length) {
      if (data[offset] !== 255) break
      while (data[offset] === 255) offset += 1
      const marker = data[offset++]
      if (marker === 0xd9 || marker === 0xda) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
      if (offset + 2 > data.length) break
      const length = view.getUint16(offset)
      if (length < 2 || offset + length > data.length) break
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 7) {
        height = view.getUint16(offset + 3)
        width = view.getUint16(offset + 5)
        break
      }
      offset += length
    }
  } else if (data.length >= 30 && String.fromCharCode(...data.slice(0, 4)) === 'RIFF' && String.fromCharCode(...data.slice(8, 12)) === 'WEBP') {
    const format = String.fromCharCode(...data.slice(12, 16))
    if (format === 'VP8X') {
      width = 1 + data[24] + (data[25] << 8) + (data[26] << 16)
      height = 1 + data[27] + (data[28] << 8) + (data[29] << 16)
    } else if (format === 'VP8L' && data[20] === 0x2f) {
      width = 1 + data[21] + ((data[22] & 0x3f) << 8)
      height = 1 + (data[22] >> 6) + (data[23] << 2) + ((data[24] & 0x0f) << 10)
    } else if (format === 'VP8 ' && data[23] === 0x9d && data[24] === 0x01 && data[25] === 0x2a) {
      width = view.getUint16(26, true) & 0x3fff
      height = view.getUint16(28, true) & 0x3fff
    }
  }
  assertImageDimensions(width, height)
  return { width, height }
}

/** Rebuild a numeric, monochrome QR SVG before loading it as an image. */
export function paymentQrSafeSvg(svgText) {
  const root = parsePaymentSvg(svgText).documentElement
  const box = (root.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number)
  if (box.length !== 4 || box.some(number => !Number.isFinite(number)) || box[0] !== 0 || box[1] !== 0 || box[2] < 21 || box[3] < 21 || box[2] > 2048 || box[3] > 2048) fail('INVALID_IMAGE', '付款码图片格式不受支持')
  const allowedRoot = new Set(['xmlns', 'viewBox', 'width', 'height', 'shape-rendering'])
  for (const attribute of root.attributes) if (!allowedRoot.has(attribute.name)) fail('INVALID_IMAGE', '付款码图片格式不受支持')
  const color = value => /^(?:#000(?:000)?|#fff(?:fff)?|black|white|none)$/i.test(value)
  const number = value => /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) && Number(value) <= 4096
  const children = []
  if (root.children.length > 10000) fail('IMAGE_LIMIT', '付款码图片过大')
  for (const element of root.children) {
    if (!['path', 'rect'].includes(element.localName) || element.children.length) fail('INVALID_IMAGE', '付款码图片格式不受支持')
    const allowed = element.localName === 'path' ? new Set(['d', 'fill', 'stroke', 'stroke-width']) : new Set(['x', 'y', 'width', 'height', 'fill'])
    const attributes = []
    for (const attribute of element.attributes) {
      if (!allowed.has(attribute.name)) fail('INVALID_IMAGE', '付款码图片格式不受支持')
      const { name, value } = attribute
      if (name === 'fill' || name === 'stroke') {
        if (!color(value)) fail('INVALID_IMAGE', '付款码图片格式不受支持')
      } else if (name === 'd') {
        if (value.length > MAX_IMAGE_DATA_LENGTH || !/^[MmLlHhVvZz\d\s.,+\-]+$/.test(value)) fail('INVALID_IMAGE', '付款码图片格式不受支持')
        if ((value.match(/[+\-]?(?:\d+(?:\.\d+)?|\.\d+)/g) || []).some(token => Math.abs(Number(token)) > 4096)) fail('INVALID_IMAGE', '付款码图片格式不受支持')
      } else if (!number(value)) fail('INVALID_IMAGE', '付款码图片格式不受支持')
      attributes.push(`${name}="${value}"`)
    }
    children.push(`<${element.localName} ${attributes.join(' ')}/>`)
  }
  if (!children.length) fail('INVALID_IMAGE', '付款码图片格式不受支持')
  const scale = Math.min(8, 1024 / Math.max(box[2], box[3]))
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box[2]} ${box[3]}" width="${Math.round(box[2] * scale)}" height="${Math.round(box[3] * scale)}" shape-rendering="crispEdges"><rect width="${box[2]}" height="${box[3]}" fill="#fff"/>${children.join('')}</svg>`
}

async function rasterBlob(blob, signal) {
  const prefix = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
  assertActive(signal)
  const png = prefix[0] === 137 && prefix[1] === 80 && prefix[2] === 78 && prefix[3] === 71
  const jpeg = prefix[0] === 255 && prefix[1] === 216 && prefix[2] === 255
  const webp = String.fromCharCode(...prefix.slice(0, 4)) === 'RIFF' && String.fromCharCode(...prefix.slice(8, 12)) === 'WEBP'
  if (png || jpeg || webp) {
    paymentQrRasterDimensions(await blob.arrayBuffer())
    assertActive(signal)
    return new Blob([blob], { type: png ? 'image/png' : jpeg ? 'image/jpeg' : 'image/webp' })
  }
  const text = await blob.text()
  assertActive(signal)
  if (!/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) fail('INVALID_IMAGE', '付款码图片格式不受支持')
  const document = parsePaymentSvg(text)
  if (!document.querySelector('image')) return new Blob([paymentQrSafeSvg(text)], { type: 'image/svg+xml' })
  const source = paymentQrEmbeddedRaster(text)
  const response = await fetch(source, { signal })
  return rasterBlob(await readImageResponse(response, signal), signal)
}

async function loadBitmap(blob, signal) {
  assertActive(signal)
  if (typeof createImageBitmap === 'function' && blob.type !== 'image/svg+xml') {
    const bitmap = await createImageBitmap(blob)
    if (signal?.aborted) {
      bitmap.close()
      assertActive(signal)
    }
    return bitmap
  }
  const image = new Image()
  const url = URL.createObjectURL(blob)
  return new Promise((resolve, reject) => {
    const finish = (error) => {
      image.onload = null
      image.onerror = null
      signal?.removeEventListener('abort', abort)
      URL.revokeObjectURL(url)
      if (error) reject(error)
      else resolve(image)
    }
    const abort = () => {
      image.src = ''
      finish(new DOMException('Aborted', 'AbortError'))
    }
    image.onload = () => finish()
    image.onerror = () => finish(new PaymentQrError('IMAGE_UNAVAILABLE', '付款码图片暂时无法读取'))
    signal?.addEventListener('abort', abort, { once: true })
    image.src = url
    if (signal?.aborted) abort()
  })
}

export async function redrawPaymentQr(input, { signal } = {}) {
  assertActive(signal)
  if (!input) fail('MISSING_QR', '付款码暂未就绪')
  if (input.kind === 'text') return paymentQrSvgUrl(input.value)
  if (input.kind !== 'image') fail('INVALID_IMAGE', '付款码图片格式不受支持')
  let response
  try {
    response = await fetch(input.value, { signal, mode: 'cors', credentials: 'same-origin', cache: 'no-store' })
  } catch (error) {
    assertActive(signal)
    fail('IMAGE_UNAVAILABLE', '付款码图片暂时无法读取，请刷新重试')
  }
  const blob = await rasterBlob(await readImageResponse(response, signal), signal)
  const bitmap = await loadBitmap(blob, signal)
  try {
    assertActive(signal)
    const { width, height } = bitmap
    assertImageDimensions(width, height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) fail('DECODE_FAILED', '暂未识别到有效付款码，请刷新重试')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    context.drawImage(bitmap, 0, 0)
    const pixels = context.getImageData(0, 0, width, height)
    assertActive(signal)
    const payload = decodePaymentQrPixels(pixels)
    assertActive(signal)
    return paymentQrSvgUrl(payload)
  } finally {
    bitmap.close?.()
  }
}
