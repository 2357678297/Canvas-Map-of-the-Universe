/* ══════════════════════════════════════════════════════════════════════════
   自定义主题数据层（纯函数，可单独测试）
   ──────────────────────────────────────────────────────────────────────────
   主题文档结构：
     {
       schemaVersion: 1,
       id, name, base, builtin?, updatedAt,
       overrides: { [tokenId]: { dark?: value, light?: value } },
       wallpaper: { id, src, opacity } | null
     }
   overrides 里只存「和默认不同」的项；未填写的模式沿用内置基线。
   ══════════════════════════════════════════════════════════════════════════ */

import { BUILTIN_THEME_ID, THEME_TOKENS, TOKEN_BY_ID } from './themeRegistry.js'

export const THEME_SCHEMA_VERSION = 1

export class ThemeError extends Error {
  constructor(message, field = '') {
    super(message)
    this.name = 'ThemeError'
    this.field = field
  }
}

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const FUNC_COLOR = /^(?:rgba?|hsla?)\(\s*[-+0-9.%\s,/a-z]*\)$/i
const GRADIENT = /^(?:linear|radial|conic)-gradient\(/i
const FORBIDDEN = /[;{}<>]|\/\*|\*\//

function fail(field, message) {
  throw new ThemeError(message, field)
}

function clean(value) {
  return String(value ?? '').trim()
}

/** 单色 / 叠加色校验：允许 hex、rgb(a)、hsl(a)、transparent。 */
export function isValidColor(value) {
  const raw = clean(value)
  if (!raw || raw.length > 64) return false
  if (FORBIDDEN.test(raw)) return false
  if (raw.toLowerCase() === 'transparent') return true
  if (HEX.test(raw)) return true
  return FUNC_COLOR.test(raw)
}

/**
 * 按 kind 归一化一个值。
 * gradient / shadow 是表达式，只做「无注入字符 + 以已知函数开头 + 长度」约束。
 */
export function normalizeTokenValue(kind, value, field = 'value') {
  const raw = clean(value)
  if (!raw) fail(field, '颜色不能为空')
  if (FORBIDDEN.test(raw)) fail(field, '颜色里不能包含 ; { } < > 或注释')
  if (kind === 'gradient') {
    if (!GRADIENT.test(raw)) fail(field, '渐变必须是 linear-gradient()/radial-gradient()/conic-gradient()')
    if (raw.length > 240) fail(field, '渐变表达式过长')
    return raw
  }
  if (kind === 'shadow') {
    if (raw.length > 240) fail(field, '阴影表达式过长')
    if (!/^(?:none|[-\d.,a-z%\s()#]+)$/i.test(raw)) fail(field, '阴影表达式只能是 none 或 box-shadow 片段')
    return raw
  }
  if (!isValidColor(raw)) fail(field, '颜色需为 #RGB/#RRGGBB/#RRGGBBAA、rgb()、hsl() 或 transparent')
  return raw
}

/** 把任意 overrides 输入规整成 { tokenId: { dark, light } }；未知 token 直接报错。 */
export function normalizeOverrides(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('overrides', '主题颜色必须是对象')
  const out = {}
  for (const [tokenId, value] of Object.entries(raw)) {
    const token = TOKEN_BY_ID[tokenId]
    if (!token) fail(`overrides.${tokenId}`, `未知颜色项：${tokenId}`)
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const entry = {}
      if (value.dark !== undefined) entry.dark = normalizeTokenValue(token.kind, value.dark, `overrides.${tokenId}.dark`)
      if (value.light !== undefined) entry.light = normalizeTokenValue(token.kind, value.light, `overrides.${tokenId}.light`)
      if (!entry.dark && !entry.light) continue
      out[tokenId] = entry
      continue
    }
    // 单值写法 = 深浅都改
    const normalized = normalizeTokenValue(token.kind, value, `overrides.${tokenId}`)
    out[tokenId] = { dark: normalized, light: normalized }
  }
  return out
}

function normalizeWallpaper(raw) {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('wallpaper', '壁纸配置必须是对象')
  const id = clean(raw.id) || 'default'
  const src = clean(raw.src)
  if (src.length > 2_000_000) fail('wallpaper.src', '壁纸过大，请压缩到约 1.5MB 以内')
  if (src && !/^(?:data:image\/|https?:\/\/|\/)/i.test(src)) fail('wallpaper.src', '壁纸地址需为 / 相对路径、https 链接或图片 data URI')
  const opacityRaw = Number(raw.opacity)
  const opacity = Number.isFinite(opacityRaw) ? Math.min(1, Math.max(0, opacityRaw)) : 0.5
  return { id, src, opacity }
}

let fallbackSeq = 0

export function makeThemeId(seed = '') {
  const suffix = Math.random().toString(36).slice(2, 7) || String((fallbackSeq += 1))
  const prefix = (clean(seed) || 'theme').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 16) || 'theme'
  return `custom-${prefix}-${Date.now().toString(36)}-${suffix}`
}

export function createThemeDocument({ id, name, base = BUILTIN_THEME_ID, overrides = {}, wallpaper = null, builtin = false, updatedAt } = {}) {
  const finalName = clean(name) || '未命名主题'
  if (finalName.length > 40) fail('name', '主题名最多 40 个字符')
  return {
    schemaVersion: THEME_SCHEMA_VERSION,
    id: clean(id) || makeThemeId(finalName),
    name: finalName,
    base: clean(base) || BUILTIN_THEME_ID,
    builtin: Boolean(builtin),
    overrides: normalizeOverrides(overrides),
    wallpaper: normalizeWallpaper(wallpaper),
    updatedAt: updatedAt || new Date().toISOString(),
  }
}

/** 读取导入的 JSON（字符串或对象）→ 校验后的主题文档。失败抛出 ThemeError。 */
export function parseThemeDocument(input) {
  let raw = input
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) fail('json', '主题内容为空')
    if (text.length > 2_000_000) fail('json', '主题文件过大')
    try {
      raw = JSON.parse(text)
    } catch {
      fail('json', '不是合法的 JSON')
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('json', '主题必须是对象')
  const version = Number(raw.schemaVersion ?? raw.version ?? THEME_SCHEMA_VERSION)
  if (!Number.isSafeInteger(version) || version < 1) fail('schemaVersion', 'schemaVersion 无效')
  if (version > THEME_SCHEMA_VERSION) fail('schemaVersion', `该主题来自更高版本（v${version}），当前仅支持 v${THEME_SCHEMA_VERSION}`)
  const overrides = raw.overrides && typeof raw.overrides === 'object'
    ? raw.overrides
    : (raw.tokens && typeof raw.tokens === 'object' ? raw.tokens : {})
  return createThemeDocument({
    id: raw.id,
    name: raw.name,
    base: raw.base,
    overrides,
    wallpaper: raw.wallpaper ?? null,
    builtin: false,
    updatedAt: raw.updatedAt,
  })
}

export function serializeThemeDocument(doc, { pretty = true } = {}) {
  const payload = {
    schemaVersion: THEME_SCHEMA_VERSION,
    id: doc.id,
    name: doc.name,
    base: doc.base,
    updatedAt: doc.updatedAt,
    overrides: doc.overrides,
    wallpaper: doc.wallpaper || null,
  }
  return JSON.stringify(payload, null, pretty ? 2 : 0)
}

/** 该主题在某模式下最终生效的 { cssVar: value }（只含被覆盖的项）。 */
export function resolveModeOverrides(doc, mode) {
  const out = {}
  const overrides = doc?.overrides || {}
  for (const token of THEME_TOKENS) {
    const entry = overrides[token.id]
    if (!entry) continue
    const value = entry[mode]
    if (!value) continue
    out[token.var] = value
    for (const alias of token.alias || []) out[alias] = value
  }
  return out
}

function declBlock(map) {
  return Object.entries(map).map(([name, value]) => `${name}:${value}`).join(';')
}

/**
 * 生成覆盖样式。selector 用双写提升权重，压过按组件懒加载进来的同名规则。
 */
export function themeCssText(doc) {
  const dark = resolveModeOverrides(doc, 'dark')
  const light = resolveModeOverrides(doc, 'light')
  const blocks = []
  if (Object.keys(dark).length) blocks.push(`:root:root[data-theme="dark"]{${declBlock(dark)}}`)
  if (Object.keys(light).length) blocks.push(`:root:root[data-theme="light"]{${declBlock(light)}}`)
  return blocks.join('\n')
}

/** 覆盖项统计（信息卡用）。 */
export function countOverrides(doc) {
  const ids = Object.keys(doc?.overrides || {})
  let darkOnly = 0
  let lightOnly = 0
  for (const id of Object.keys(doc?.overrides || {})) {
    const entry = doc.overrides[id]
    if (entry.dark && !entry.light) darkOnly += 1
    if (entry.light && !entry.dark) lightOnly += 1
  }
  return { total: ids.length, darkOnly, lightOnly }
}

export function cloneOverrides(overrides) {
  const out = {}
  for (const [tokenId, entry] of Object.entries(overrides || {})) {
    out[tokenId] = { ...entry }
  }
  return out
}
