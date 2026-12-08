/* ══════════════════════════════════════════════════════════════════════════
   颜色解析/合成（面板取色器用）
   ──────────────────────────────────────────────────────────────────────────
   parseColor 支持：#rgb #rgba #rrggbb #rrggbbaa、rgb()/rgba()、transparent
   以及浏览器算出来的 rgb(1, 2, 3) 形式。渐变/阴影表达式返回 null。
   ══════════════════════════════════════════════════════════════════════════ */

const NAMED = { transparent: { r: 0, g: 0, b: 0, a: 0 }, white: { r: 255, g: 255, b: 255, a: 1 }, black: { r: 0, g: 0, b: 0, a: 1 } }

function clampChannel(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.min(255, Math.max(0, Math.round(n)))
}

function clampAlpha(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 1
  return Math.min(1, Math.max(0, n))
}

function expandHex(hex) {
  const raw = hex.replace('#', '')
  if (raw.length === 3 || raw.length === 4) {
    return raw.split('').map(ch => ch + ch).join('')
  }
  return raw
}

/** 解析任意 CSS 颜色 → { r, g, b, a }，无法解析（渐变等）返回 null。 */
export function parseColor(value) {
  const raw = String(value ?? '').trim().toLowerCase()
  if (!raw) return null
  if (NAMED[raw]) return { ...NAMED[raw] }
  if (raw.startsWith('#')) {
    const hex = expandHex(raw)
    if (hex.length !== 6 && hex.length !== 8) return null
    if (!/^[0-9a-f]+$/.test(hex)) return null
    const r = Number.parseInt(hex.slice(0, 2), 16)
    const g = Number.parseInt(hex.slice(2, 4), 16)
    const b = Number.parseInt(hex.slice(4, 6), 16)
    const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1
    return { r, g, b, a: clampAlpha(Number(a.toFixed(3))) }
  }
  const fn = raw.match(/^rgba?\(([^)]+)\)$/)
  if (fn) {
    const parts = fn[1].split(/[,\s/]+/).filter(Boolean)
    if (parts.length < 3) return null
    const channel = part => (part.endsWith('%') ? (Number.parseFloat(part) / 100) * 255 : Number.parseFloat(part))
    const alphaPart = parts[3]
    const a = alphaPart === undefined
      ? 1
      : (alphaPart.endsWith('%') ? Number.parseFloat(alphaPart) / 100 : Number.parseFloat(alphaPart))
    return {
      r: clampChannel(channel(parts[0])),
      g: clampChannel(channel(parts[1])),
      b: clampChannel(channel(parts[2])),
      a: clampAlpha(Number(a.toFixed(3))),
    }
  }
  return null
}

export function toHex({ r, g, b }) {
  const hex = value => clampChannel(value).toString(16).padStart(2, '0').toUpperCase()
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

function formatAlpha(a) {
  const rounded = Math.round(clampAlpha(a) * 100) / 100
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
}

/**
 * 合成颜色字符串。
 * keepAlpha=false 时输出 #rrggbb（不透明），true 时输出 rgba(r,g,b,a)。
 */
export function formatColor({ r, g, b, a = 1 }, { keepAlpha = false } = {}) {
  const alpha = clampAlpha(a)
  if (!keepAlpha && alpha >= 0.999) return toHex({ r, g, b })
  if (alpha >= 0.999) return toHex({ r, g, b })
  return `rgba(${clampChannel(r)}, ${clampChannel(g)}, ${clampChannel(b)}, ${formatAlpha(alpha)})`
}

/** 该值是否需要在取色器里露出透明度滑杆。 */
export function hasAlpha(value, kind = 'color') {
  if (kind === 'gradient' || kind === 'shadow') return false
  const parsed = parseColor(value)
  if (!parsed) return false
  return parsed.a < 0.999 || kind === 'alpha'
}
