/* ══════════════════════════════════════════════════════════════════════════
   主题运行时：主题库、当前选择、CSS 注入、导入导出
   ──────────────────────────────────────────────────────────────────────────
   默认主题（vel-default）不写任何 CSS —— 完全走现有样式，保证不改外观。
   自定义主题只写「被改过」的变量，其余继续继承默认。
   ══════════════════════════════════════════════════════════════════════════ */

import { computed, ref, shallowRef } from 'vue'
import { currentTheme } from './themeManager.js'
import {
  BUILTIN_THEME,
  BUILTIN_THEME_ID,
  THEME_TOKENS,
  TOKEN_BY_ID,
  allThemeVarNames,
} from './themeRegistry.js'
import {
  ThemeError,
  cloneOverrides,
  countOverrides,
  createThemeDocument,
  makeThemeId,
  normalizeOverrides,
  parseThemeDocument,
  resolveModeOverrides,
  serializeThemeDocument,
  themeCssText,
} from './customTheme.js'

const STORAGE_THEMES = 'walangx_themes_v1'
const STORAGE_ACTIVE = 'walangx_theme_active_v1'
const STYLE_ID = 'walangx-custom-theme'

export const customThemes = ref([])
export const activeThemeId = ref(BUILTIN_THEME_ID)
const paintedDocument = shallowRef(null)
export const paintedTheme = computed(() => paintedDocument.value)
export const themeStoreError = ref('')

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function loadThemes() {
  const stored = readJson(STORAGE_THEMES, [])
  const list = []
  if (Array.isArray(stored)) {
    for (const item of stored) {
      try {
        list.push(parseThemeDocument(item))
      } catch {
        // 单条损坏不影响整个主题库
      }
    }
  }
  // 去重（同 id 保留最后一个）
  const seen = new Map()
  for (const doc of list) seen.set(doc.id, doc)
  customThemes.value = [...seen.values()]
  const storedActive = readJson(STORAGE_ACTIVE, BUILTIN_THEME_ID)
  activeThemeId.value = typeof storedActive === 'string' && (storedActive === BUILTIN_THEME_ID || seen.has(storedActive))
    ? storedActive
    : BUILTIN_THEME_ID
  return customThemes.value
}

function persistThemes() {
  const ok = writeJson(STORAGE_THEMES, customThemes.value)
  if (!ok) themeStoreError.value = '主题库保存失败：本机存储已满，请删除不用的主题或压缩壁纸'
  return ok
}

export const themeList = computed(() => [
  { ...BUILTIN_THEME, overrides: {}, wallpaper: null, updatedAt: '' },
  ...customThemes.value,
])

export const activeTheme = computed(() => (
  themeList.value.find(doc => doc.id === activeThemeId.value) || themeList.value[0]
))

export const activeIsBuiltin = computed(() => activeTheme.value?.id === BUILTIN_THEME_ID)

function ensureStyleElement() {
  let el = document.getElementById(STYLE_ID)
  if (!el) {
    el = document.createElement('style')
    el.id = STYLE_ID
    document.head.appendChild(el)
  }
  return el
}

/** 把文档写进 DOM（不落盘）。传 null 表示回到默认。 */
export function paintTheme(doc) {
  if (typeof document === 'undefined') return
  const css = doc && doc.id !== BUILTIN_THEME_ID ? themeCssText(doc) : ''
  const el = ensureStyleElement()
  el.textContent = css
  document.documentElement.dataset.customTheme = doc?.id || BUILTIN_THEME_ID
  paintedDocument.value = doc || null
}

export function setActiveTheme(id, { persist = true } = {}) {
  const exists = id === BUILTIN_THEME_ID || customThemes.value.some(doc => doc.id === id)
  const target = exists ? id : BUILTIN_THEME_ID
  activeThemeId.value = target
  if (persist) writeJson(STORAGE_ACTIVE, target)
  paintTheme(themeList.value.find(doc => doc.id === target) || null)
  return target
}

export function initCustomThemes() {
  loadThemes()
  paintTheme(themeList.value.find(doc => doc.id === activeThemeId.value) || null)
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', event => {
      if (!event || (event.key !== STORAGE_THEMES && event.key !== STORAGE_ACTIVE)) return
      const keep = activeThemeId.value
      loadThemes()
      if (keep !== activeThemeId.value) activeThemeId.value = keep
      paintTheme(themeList.value.find(doc => doc.id === activeThemeId.value) || null)
    })
  }
  return activeTheme.value
}

export function createCustomTheme({ name, overrides = {}, wallpaper = null } = {}) {
  const doc = createThemeDocument({
    id: makeThemeId(name || 'theme'),
    name,
    base: activeTheme.value?.id === BUILTIN_THEME_ID ? BUILTIN_THEME_ID : activeTheme.value?.base,
    overrides,
    wallpaper,
  })
  customThemes.value = [...customThemes.value, doc]
  if (!persistThemes()) return null
  return doc
}

export function duplicateActiveTheme(name) {
  const source = activeTheme.value
  const doc = createCustomTheme({
    name: name || `${source?.name || '主题'} 副本`,
    overrides: cloneOverrides(source?.overrides || {}),
    wallpaper: source?.wallpaper || null,
  })
  if (doc) setActiveTheme(doc.id)
  return doc
}

export function updateCustomTheme(id, patch = {}) {
  if (id === BUILTIN_THEME_ID) throw new ThemeError('内置主题不能直接修改，请先复制为自定义主题')
  const index = customThemes.value.findIndex(doc => doc.id === id)
  if (index < 0) throw new ThemeError('主题不存在或已被删除')
  const current = customThemes.value[index]
  const next = createThemeDocument({
    id: current.id,
    name: patch.name ?? current.name,
    base: current.base,
    overrides: patch.overrides ? normalizeOverrides(patch.overrides) : current.overrides,
    wallpaper: patch.wallpaper === undefined ? current.wallpaper : patch.wallpaper,
  })
  const list = customThemes.value.slice()
  list[index] = next
  customThemes.value = list
  persistThemes()
  if (activeThemeId.value === id) paintTheme(next)
  return next
}

export function deleteCustomTheme(id) {
  if (id === BUILTIN_THEME_ID) throw new ThemeError('内置主题不能删除')
  const next = customThemes.value.filter(doc => doc.id !== id)
  const wasActive = activeThemeId.value === id
  customThemes.value = next
  persistThemes()
  if (wasActive) setActiveTheme(BUILTIN_THEME_ID)
  return wasActive
}

/**
 * 导入：JSON 字符串 → 主题文档并保存。
 * id 与现有主题冲突时自动换新 id，不覆盖已有主题。
 */
export function importThemeDocument(input) {
  const doc = parseThemeDocument(input)
  const taken = customThemes.value.some(item => item.id === doc.id) || doc.id === BUILTIN_THEME_ID
  const id = taken ? makeThemeId(doc.name) : doc.id
  const stored = createThemeDocument({
    id,
    name: doc.name,
    base: doc.base,
    overrides: doc.overrides,
    wallpaper: doc.wallpaper,
  })
  customThemes.value = [...customThemes.value, stored]
  if (!persistThemes()) throw new ThemeError('主题库写入失败，请清理本机存储后重试')
  return stored
}

export function exportThemeDocument(id = activeThemeId.value) {
  const doc = themeList.value.find(item => item.id === id)
  if (!doc) throw new ThemeError('主题不存在')
  return serializeThemeDocument({ ...doc, overrides: cloneOverrides(doc.overrides) })
}

export function resetAllThemes() {
  customThemes.value = []
  persistThemes()
  setActiveTheme(BUILTIN_THEME_ID)
}

export function removeAllThemeOverrides(id) {
  if (id === BUILTIN_THEME_ID) return null
  return updateCustomTheme(id, { overrides: {} })
}

/** 当前主题在指定模式下的覆盖表（信息卡展示用）。 */
export function overridesOf(doc, mode) {
  return resolveModeOverrides(doc, mode)
}

/** 读取某个 token 在某模式下的「最终生效值」：界面实时计算值优先，其次内置基线。 */
export function effectiveValue(token, mode) {
  const override = activeTheme.value?.overrides?.[token.id]?.[mode]
  if (override) return override
  if (mode === currentTheme.value && typeof document !== 'undefined') {
    const measured = getComputedStyle(document.documentElement).getPropertyValue(token.var).trim()
    if (measured) return measured
  }
  return token[mode] || token.dark
}

/** 采一份当前真实配色快照（当前模式），用于「从当前配色新建」。 */
export function snapshotCurrentOverrides() {
  if (typeof document === 'undefined') return {}
  const mode = currentTheme.value
  const styles = getComputedStyle(document.documentElement)
  const out = {}
  for (const token of THEME_TOKENS) {
    const value = styles.getPropertyValue(token.var).trim()
    if (!value) continue
    // 只采样和基线不同的项，避免把一堆默认值写死
    if (value === token[mode]) continue
    out[token.id] = { [mode]: value }
  }
  return out
}

export function themeStats(doc) {
  return countOverrides(doc || activeTheme.value)
}

export function tokenUsageCount() {
  return THEME_TOKENS.length
}

export function describeToken(token) {
  return TOKEN_BY_ID[token.id] || token
}

/** 清理 DOM 里所有主题变量（重置用）。 */
export function clearInjectedVars() {
  if (typeof document === 'undefined') return
  const el = document.getElementById(STYLE_ID)
  if (el) el.textContent = ''
  delete document.documentElement.dataset.customTheme
  for (const name of allThemeVarNames()) document.documentElement.style.removeProperty(name)
  paintedDocument.value = null
}
