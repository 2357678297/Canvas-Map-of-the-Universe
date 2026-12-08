// Each quick swatch updates its semantic family in the selected mode only.
export const SOFT_GLASS_NAME = '柔和玻璃'
export const SOFT_GLASS_ID = 'custom-soft-glass'
export const SOFT_GLASS_MODES = ['dark', 'light']
export const GLASS_ALPHA_RANGE = { min: 70, max: 88 }

export const SOFT_GLASS_SWATCHES = [
  { id: 'canvasBg', label: '画布', usage: '工作台画布、组件库画布', tokens: ['canvasBg', 'lnCanvas'] },
  { id: 'surface', label: '内容', usage: '内容卡片、助手面板和组件库填充', tokens: ['surface', 'canvasSurface', 'panel', 'lnFill'] },
  { id: 'float', label: '中透', usage: '顶栏、工具坞、浮条、弹层', tokens: ['float', 'topbar', 'dock', 'lnGlass'] },
  { id: 'text', label: '正文', usage: '主文字及组件库正文', tokens: ['text', 'lnInk'] },
  { id: 'action', label: '强调', usage: '主按钮和组件库强调色', tokens: ['action', 'lnBlue'] },
  { id: 'focus', label: '焦点', usage: '键盘焦点环和选中卡片的描边', tokens: ['focus', 'cardSelected'] },
]

export function isSoftGlassTheme(doc) {
  return doc?.id === SOFT_GLASS_ID || doc?.name === SOFT_GLASS_NAME
}

// Match the factory document exactly, apart from normalized ordering and metadata.
// Any missing entry/mode or user color change leaves the document untouched.
export function matchesSoftGlassStock(doc, stock) {
  if (!isSoftGlassTheme(doc) || doc.name !== stock.name || doc.base !== stock.base || doc.wallpaper) return false
  const before = doc.overrides || {}
  return Object.keys(before).length === Object.keys(stock.overrides).length
    && Object.entries(stock.overrides).every(([id, pair]) =>
      SOFT_GLASS_MODES.every(mode => before[id]?.[mode] === pair[mode]))
}
