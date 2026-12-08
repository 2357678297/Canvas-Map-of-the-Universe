import stock from './soft-glass.theme.json'
import legacyStock from './soft-glass.legacy-v2.json'
import { isSoftGlassTheme, matchesSoftGlassStock } from './soft-glass-palette.js'
import {
  customThemes,
  importThemeDocument,
  setActiveTheme,
  updateCustomTheme,
} from '../../../utils/themeStore.js'

export function upgradeSoftGlassPresets() {
  for (const doc of customThemes.value) {
    if (matchesSoftGlassStock(doc, legacyStock)) updateCustomTheme(doc.id, { overrides: stock.overrides })
  }
}

export function installSoftGlassPreset({ activate = true } = {}) {
  const existing = customThemes.value.find(doc => doc.id === stock.id)
    || customThemes.value.find(isSoftGlassTheme)
  const installed = existing || importThemeDocument(stock)
  if (activate) setActiveTheme(installed.id)
  return installed
}
