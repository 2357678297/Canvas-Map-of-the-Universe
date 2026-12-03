const STANDARD_RATIOS = Object.freeze([
  ['1:1', 1],
  ['16:9', 16 / 9],
  ['9:16', 9 / 16],
  ['4:3', 4 / 3],
  ['3:4', 3 / 4],
  ['3:2', 3 / 2],
  ['2:3', 2 / 3],
  ['5:4', 5 / 4],
  ['4:5', 4 / 5],
  ['21:9', 21 / 9],
  ['9:21', 9 / 21],
])

const STANDARD_RATIO_TOLERANCE = 0.01

function standardRatioLabel(ratio) {
  const standard = STANDARD_RATIOS.find(([, value]) => Math.abs(ratio - value) / value <= STANDARD_RATIO_TOLERANCE)
  return standard?.[0] || ''
}

export function ratioLabelFromPixels(pixelWidth, pixelHeight) {
  let width = Math.max(1, Math.round(Number(pixelWidth) || 1))
  let height = Math.max(1, Math.round(Number(pixelHeight) || 1))
  const ratio = width / height
  const standard = standardRatioLabel(ratio)
  if (standard) return standard

  const gcd = (left, right) => (right ? gcd(right, left % right) : left)
  const divisor = gcd(width, height) || 1
  width = Math.round(width / divisor)
  height = Math.round(height / divisor)
  if (width <= 64 && height <= 64) return `${width}:${height}`
  if (ratio > 1) return `${Math.round(ratio * 10)}:10`
  return `10:${Math.round(10 / ratio)}`
}

export function normalizeCanvasRatioLabel(value) {
  if (value === null || value === undefined) return value
  const label = String(value).trim()
  if (!label || label.toLowerCase() === 'auto') return value

  const match = label.match(/^(\d+)\s*:\s*(\d+)$/)
  if (!match) return value
  const width = Number(match[1])
  const height = Number(match[2])
  if (!width || !height) return value

  return standardRatioLabel(width / height) || `${width}:${height}`
}
