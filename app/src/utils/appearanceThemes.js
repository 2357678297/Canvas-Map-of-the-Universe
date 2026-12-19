/**
 * 外观主题：一卡一主题，每个主题保留自己的参数。
 *
 * - 默认：使用工作台现有配色，可调强调色、圆角、弹窗遮罩。
 * - 液态玻璃：在默认之上给主要面板加毛玻璃（可调强度与通透度）。
 *
 * 参数写在 localStorage，应用时只改根节点上的 CSS 变量，不改组件样式。
 */
import { reactive, watch } from 'vue'

const STORAGE_KEY = 'studio.appearance.v1'

export const APPEARANCE_THEMES = Object.freeze([
  { id: 'default', name: '默认', desc: '纯色面板，长时间编辑不累眼。', preview: '/theme-default.webp' },
  { id: 'glass', name: '液态玻璃', desc: '面板透光，带一层磨砂。', preview: '/theme-glass.webp' },
])

export const APPEARANCE_DEFAULTS = Object.freeze({
  default: { accent: '', radius: 12, scrim: 62 },
  glass: { accent: '', radius: 18, scrim: 55, glass: 45 },
})

export const GLASS_LEVELS = Object.freeze([
  { value: 0, label: '通透', mask: .70 },
  { value: 45, label: '柔光', mask: .76, blur: 32 },
  { value: 100, label: '实色', mask: 1 },
])

export function glassLevel(value) {
  const strength = clamp(value, 0, 100, APPEARANCE_DEFAULTS.glass.glass)
  return GLASS_LEVELS[strength < 23 ? 0 : strength < 73 ? 1 : 2]
}

function clamp(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function readStored() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch { return {} }
}

const stored = readStored()
export const appearance = reactive({
  theme: APPEARANCE_THEMES.some(item => item.id === stored.theme) ? stored.theme : 'default',
  params: Object.fromEntries(APPEARANCE_THEMES.map(item => [item.id, {
    ...APPEARANCE_DEFAULTS[item.id],
    ...(stored.params?.[item.id] && typeof stored.params[item.id] === 'object' ? stored.params[item.id] : {}),
  }])),
})

function persist() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme: appearance.theme, params: appearance.params })) } catch { /* 仅本机偏好 */ }
}

export function themeParams(theme = appearance.theme) {
  return appearance.params[theme] || APPEARANCE_DEFAULTS.default
}

export function setTheme(themeId) {
  if (!APPEARANCE_THEMES.some(item => item.id === themeId)) return
  appearance.theme = themeId
  persist()
  applyAppearance()
}

export function setThemeParam(key, value, theme = appearance.theme) {
  // A detail card can be open while the other theme is applied.
  if (!Object.hasOwn(APPEARANCE_DEFAULTS, theme) || !Object.hasOwn(APPEARANCE_DEFAULTS[theme], key)) return
  const current = themeParams(theme)
  if (key === 'accent') current.accent = String(value || '')
  else if (key === 'radius') current.radius = clamp(value, 6, 24, 12)
  else if (key === 'scrim') current.scrim = clamp(value, 20, 90, 62)
  else if (key === 'glass') current.glass = clamp(value, 0, 100, 45)
  persist()
  if (theme === appearance.theme) applyAppearance()
}

export function resetTheme(themeId = appearance.theme) {
  if (!Object.hasOwn(APPEARANCE_DEFAULTS, themeId)) return
  appearance.params[themeId] = { ...APPEARANCE_DEFAULTS[themeId] }
  persist()
  if (themeId === appearance.theme) applyAppearance()
}

/** 把当前主题落到根节点：一个主题类 + 若干 CSS 变量。 */
export function applyAppearance() {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const theme = appearance.theme
  const params = themeParams(theme)
  root.dataset.studioTheme = theme
  root.classList.toggle('theme-glass', theme === 'glass')
  const style = root.style
  if (params.accent) {
    style.setProperty('--ui-action', params.accent)
    style.setProperty('--ui-focus', params.accent)
    style.setProperty('--accent', params.accent)
  } else {
    style.removeProperty('--ui-action')
    style.removeProperty('--ui-focus')
    style.removeProperty('--accent')
  }
  style.setProperty('--studio-radius', params.radius + 'px')
  style.setProperty('--ui-radius-md', params.radius + 'px')
  style.setProperty('--wb-scrim', `rgba(4,6,10,${(params.scrim / 100).toFixed(2)})`)
  const glass = Number.isFinite(Number(params.glass)) ? Number(params.glass) : APPEARANCE_DEFAULTS.glass.glass
  const level = glassLevel(glass)
  root.dataset.studioGlassLevel = level.label
  style.setProperty('--studio-reading-glass-mask', String(level.mask))
  // 中档用扩散压下细纹，不靠加厚底色；兼容旧版保存的连续强度。
  const blur = level.blur ?? Math.round(4 + (glass / 100) * 36)
  style.setProperty('--studio-glass-blur', blur + 'px')
  // 玻璃底保留基底不透明度，避免整块浮层透成"没画完"；强度越高越实。
  style.setProperty('--studio-glass-alpha', (0.30 + (glass / 100) * 0.28).toFixed(3))
  style.setProperty('--studio-glass-border', (0.10 + (glass / 100) * 0.10).toFixed(3))
}

applyAppearance()

// 主题切到玻璃或改参数后，窗口重新打开也保持。
export function initAppearance() {
  const storedNow = readStored()
  if (storedNow.theme && APPEARANCE_THEMES.some(item => item.id === storedNow.theme)) appearance.theme = storedNow.theme
  applyAppearance()
  return appearance
}

watch(() => appearance.theme, applyAppearance)
