import { describe, expect, it } from 'vitest'
import QRCode from 'qrcode'
import {
  decodePaymentQrPixels, hasPaymentQrInput, paymentQrInput,
  paymentQrRasterDimensions, paymentQrSvg, paymentQrSvgUrl, redrawPaymentQr,
} from '../paymentQr.js'

function posterPixels(payload) {
  const { modules } = QRCode.create([{ data: payload, mode: 'byte' }], { errorCorrectionLevel: 'H' })
  const scale = 6, border = 54
  const width = modules.size * scale + border * 2
  const height = width + 60
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4
      const paper = x >= 22 && x < width - 22 && y >= 22 && y < width - 22
      data.set(paper ? [255, 255, 255, 255] : [22, 119, 255, 255], index)
    }
  }
  for (let y = 0; y < modules.size; y += 1) for (let x = 0; x < modules.size; x += 1) {
    if (!modules.get(y, x)) continue
    for (let dy = 0; dy < scale; dy += 1) for (let dx = 0; dx < scale; dx += 1) {
      data.set([0, 0, 0, 255], ((border + y * scale + dy) * width + border + x * scale + dx) * 4)
    }
  }
  // A small centre logo exercises decoding a branded payment poster.
  const centre = Math.floor(width / 2)
  for (let y = centre - 7; y < centre + 7; y += 1) for (let x = centre - 7; x < centre + 7; x += 1) data.set([22, 119, 255, 255], (y * width + x) * 4)
  return { data, width, height }
}

function svgPixels(svg) {
  const extent = Number(svg.match(/viewBox="0 0 (\d+) \d+"/)[1])
  const scale = 6, width = extent * scale
  const data = new Uint8ClampedArray(width * width * 4).fill(255)
  const commands = svg.match(/d="([^"]*)"/)[1]
  for (const match of commands.matchAll(/M(\d+) (\d+)h(\d+)v1H\d+z/g)) {
    const [, startX, startY, length] = match.map(Number)
    for (let y = startY * scale; y < (startY + 1) * scale; y += 1) for (let x = startX * scale; x < (startX + length) * scale; x += 1) data.set([0, 0, 0, 255], (y * width + x) * 4)
  }
  return { data, width, height: width }
}

describe('payment QR redraw', () => {
  it.each([
    'https://qr.alipay.com/test-payment-target',
    'weixin://wxpay/bizpayurl?pr=test_target',
    'https://example.invalid/pay?description=充值',
  ])('decodes a coloured poster and preserves the payment target in pure SVG', (target) => {
    const original = new TextEncoder().encode(target)
    const decoded = decodePaymentQrPixels(posterPixels(original))
    expect(Array.from(decoded)).toEqual(Array.from(original))
    const svg = paymentQrSvg(decoded)
    expect(svg).not.toMatch(/<image|<text|<script|href=|foreignObject|#1677ff/)
    expect(svg).not.toContain(target)
    expect(svg.match(/fill="[^"]+"/g)).toEqual(['fill="#fff"', 'fill="#000"'])
    expect(Array.from(decodePaymentQrPixels(svgPixels(svg)))).toEqual(Array.from(original))
  })

  it('preserves opaque QR bytes instead of silently altering a decoder string', () => {
    const bytes = new Uint8Array([0, 255, 128, 65, 66, 67, 10])
    expect(Array.from(decodePaymentQrPixels(svgPixels(paymentQrSvg(bytes))))).toEqual(Array.from(bytes))
  })

  it('provides a four module white quiet zone on every side', () => {
    const svg = paymentQrSvg('https://example.invalid/payment')
    const extent = Number(svg.match(/viewBox="0 0 (\d+)/)[1])
    for (const match of svg.matchAll(/M(\d+) (\d+)h(\d+)v1H\d+z/g)) {
      expect(Number(match[1])).toBeGreaterThanOrEqual(4)
      expect(Number(match[2])).toBeGreaterThanOrEqual(4)
      expect(Number(match[1]) + Number(match[3])).toBeLessThanOrEqual(extent - 4)
      expect(Number(match[2])).toBeLessThan(extent - 4)
    }
  })

  it('distinguishes the payload URI from an image URL and uses the supplied channel static image only explicitly', () => {
    expect(paymentQrInput({ qrData: 'https://qr.alipay.com/test-target' })).toEqual({ kind: 'text', value: 'https://qr.alipay.com/test-target' })
    expect(paymentQrInput({ qrImageUrl: 'https://example.invalid/qr.png', qrData: 'another payload' })).toEqual({ kind: 'image', value: 'https://example.invalid/qr.png' })
    expect(paymentQrInput({ qrMode: 'static' })).toBeNull()
    expect(paymentQrInput({ qrMode: 'static' }, '/qrcodes/alipay-qr.svg')).toEqual({ kind: 'image', value: '/qrcodes/alipay-qr.svg' })
    expect(paymentQrInput({ qrMode: 'dynamic' }, '/qrcodes/alipay-qr.svg')).toBeNull()
  })

  it.each([
    { qrData: 'data:image/svg+xml,<svg onload="alert(1)" />' },
    { qrData: 'data:text/html;base64,PGgxPjwvaDE+' },
    { qrData: '<svg>not a payment payload</svg>' },
    { qrData: 'a'.repeat(2332) },
    { qrData: '充'.repeat(778) },
    { qrData: 'data:image/png;base64,' + 'a'.repeat(500001) },
    { qrImageUrl: 'javascript:alert(1)' },
    { qrImageUrl: '//other.invalid/image.png' },
  ])('rejects unsafe or oversized inputs', (order) => {
    expect(() => paymentQrInput(order)).toThrow()
    expect(hasPaymentQrInput(order)).toBe(false)
  })

  it('does not invent a payment code for blank or decorative image pixels', () => {
    expect(() => decodePaymentQrPixels({ width: 128, height: 128, data: new Uint8ClampedArray(128 * 128 * 4).fill(255) })).toThrow(/有效付款码/)
    expect(() => decodePaymentQrPixels({ width: 10000, height: 10000, data: new Uint8ClampedArray(0) })).toThrow(/尺寸/)
  })

  it('rejects image dimension bombs before raster decoding', () => {
    const header = new Uint8Array(24)
    header.set([137, 80, 78, 71])
    const view = new DataView(header.buffer)
    view.setUint32(16, 579)
    view.setUint32(20, 651)
    expect(paymentQrRasterDimensions(header)).toEqual({ width: 579, height: 651 })
    view.setUint32(16, 100000)
    expect(() => paymentQrRasterDimensions(header)).toThrow(/尺寸/)
  })

  it.each(['VP8X', 'VP8L', 'VP8 '])('reads the bounded dimensions of %s WebP images', format => {
    const header = new Uint8Array(30)
    header.set(new TextEncoder().encode('RIFF'), 0)
    header.set(new TextEncoder().encode('WEBP'), 8)
    header.set(new TextEncoder().encode(format), 12)
    const view = new DataView(header.buffer)
    if (format === 'VP8X') { header[24] = 99; header[27] = 119 }
    if (format === 'VP8L') { header[20] = 0x2f; header[21] = 99; header[22] = (119 & 3) << 6; header[23] = 119 >> 2 }
    if (format === 'VP8 ') { header.set([0x9d, 0x01, 0x2a], 23); view.setUint16(26, 100, true); view.setUint16(28, 120, true) }
    expect(paymentQrRasterDimensions(header)).toEqual({ width: 100, height: 120 })
  })

  it('finds JPEG dimensions after the metadata segment', () => {
    const header = new Uint8Array([255, 216, 255, 224, 0, 4, 0, 0, 255, 192, 0, 7, 8, 0, 120, 0, 100])
    expect(paymentQrRasterDimensions(header)).toEqual({ width: 100, height: 120 })
  })

  it('encodes raw text without an image network request and respects cancellation', async () => {
    const target = 'weixin://wxpay/bizpayurl?pr=test'
    expect(await redrawPaymentQr({ kind: 'text', value: target })).toBe(paymentQrSvgUrl(target))
    const controller = new AbortController()
    controller.abort()
    await expect(redrawPaymentQr({ kind: 'image', value: '/not-requested.png' }, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })
})
