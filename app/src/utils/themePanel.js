/* ══════════════════════════════════════════════════════════════════════════
   主题管理面板的纯逻辑：常用色联动、单项重置与按用途搜索
   ──────────────────────────────────────────────────────────────────────────
   常用色复用柔和玻璃的六个角色；改动主色时，只有当前模式下与主色相同的
   同组项才跟随，已经独立配色的细项保持原样。
   ══════════════════════════════════════════════════════════════════════════ */

import { parseColor } from './colorUtils.js'
import {
  THEME_CATEGORIES,
  THEME_QUICK_LABELS,
  TOKEN_BY_ID,
  themeTokenMatches,
  tokensOfCategory,
} from './themeRegistry.js'
import { SOFT_GLASS_SWATCHES } from '../styles/themes/soft-glass/soft-glass-palette.js'

const ROLE_TERMS = new Map()
for (const swatch of SOFT_GLASS_SWATCHES) {
  const terms = [swatch.label, swatch.usage, THEME_QUICK_LABELS[swatch.id]]
  for (const id of swatch.tokens || []) {
    const existing = ROLE_TERMS.get(id) || []
    ROLE_TERMS.set(id, existing.concat(terms))
  }
}

function canonicalColor(value) {
  const parsed = parseColor(value)
  if (!parsed) return String(value ?? '').trim().toLowerCase()
  return `${parsed.r},${parsed.g},${parsed.b},${Math.round(parsed.a * 1000) / 1000}`
}

/** 通用主题显示「浮层 / 文字」，柔和玻璃保留自身色卡标签。 */
export function quickRoleLabel(swatch, isSoftGlass = false) {
  if (!swatch) return ''
  return isSoftGlass ? swatch.label : (THEME_QUICK_LABELS[swatch.id] || swatch.label)
}

/**
 * 常用色当前要改写的细项 id：主色必改；同组其他项只有当前模式的值与主色
 * 一致时才跟随，避免覆盖用户单独调过的配色。
 */
export function quickRoleTargets(role, resolveValue) {
  const primaryId = role?.id
  if (!primaryId || !TOKEN_BY_ID[primaryId]) return []
  const primaryValue = canonicalColor(resolveValue(primaryId))
  const targets = [primaryId]
  for (const id of role.tokens || []) {
    if (id === primaryId || targets.includes(id) || !TOKEN_BY_ID[id]) continue
    if (canonicalColor(resolveValue(id)) === primaryValue) targets.push(id)
  }
  return targets
}

/** 当前模式是否覆盖了该项；只有另一模式的自定义不算。 */
export function isModeOverridden(overrides, tokenId, mode) {
  return Boolean(overrides?.[tokenId]?.[mode])
}

/** 只移除当前模式的覆盖，另一模式和其他细项保持不动。 */
export function removeModeOverride(overrides, tokenId, mode) {
  const next = { ...(overrides || {}) }
  const entry = next[tokenId]
  if (!entry || typeof entry !== 'object') {
    delete next[tokenId]
    return next
  }
  const remaining = { ...entry }
  delete remaining[mode]
  if (remaining.dark || remaining.light) next[tokenId] = remaining
  else delete next[tokenId]
  return next
}

/** 按用途分类返回匹配细项；空查询返回全部分类。 */
export function searchThemeGroups(query = '') {
  const q = String(query ?? '').trim()
  const groups = []
  for (const category of THEME_CATEGORIES) {
    const tokens = tokensOfCategory(category.id).filter(token => themeTokenMatches(token, q, ROLE_TERMS.get(token.id) || []))
    if (tokens.length) groups.push({ ...category, tokens })
  }
  return groups
}
