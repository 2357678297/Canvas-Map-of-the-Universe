import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APPEARANCE_DEFAULTS, appearance, resetTheme, setTheme, setThemeParam, themeParams } from '../appearanceThemes.js'

describe('desktop appearance detail cards', () => {
  let saved
  beforeEach(() => {
    vi.stubGlobal('localStorage', { setItem: (_, raw) => { saved = JSON.parse(raw) } })
    resetTheme('default')
    resetTheme('glass')
    setTheme('default')
  })
  afterEach(() => {
    resetTheme('default')
    resetTheme('glass')
    setTheme('default')
    vi.unstubAllGlobals()
  })

  it('edits and resets the expanded glass card without changing the applied default', () => {
    setThemeParam('radius', 16)
    setThemeParam('glass', 0, 'glass')
    setThemeParam('accent', '#1744b0', 'glass')
    expect(saved.theme).toBe('default')
    expect(saved.params.default).toEqual({ ...APPEARANCE_DEFAULTS.default, radius: 16 })
    expect(saved.params.glass).toMatchObject({ glass: 0, accent: '#1744b0' })
    resetTheme('glass')
    expect(saved.params.glass).toEqual(APPEARANCE_DEFAULTS.glass)
    expect(themeParams().radius).toBe(16)
  })

  it('preserves solid glass when the inactive default is edited or restored', () => {
    setTheme('glass')
    setThemeParam('glass', 100)
    setThemeParam('scrim', 40, 'default')
    expect(saved.params.default.scrim).toBe(40)
    expect(themeParams().scrim).toBe(APPEARANCE_DEFAULTS.glass.scrim)
    resetTheme('default')
    expect(saved.params.glass.glass).toBe(100)
    expect(appearance.theme).toBe('glass')
  })

  it('keeps legacy midpoint strengths on the same frosted preset without changing their saved values', () => {
    const vars = new Map()
    const root = { dataset: {}, classList: { toggle() {} }, style: { setProperty: (k, v) => vars.set(k, v), removeProperty: k => vars.delete(k) } }
    vi.stubGlobal('document', { documentElement: root })
    setTheme('glass')
    for (const value of [23, 45, 50, 72]) {
      setThemeParam('glass', value)
      expect(saved.params.glass.glass).toBe(value)
      expect(root.dataset.studioGlassLevel).toBe('柔光')
      expect(vars.get('--studio-glass-blur')).toBe('32px')
      expect(vars.get('--studio-reading-glass-mask')).toBe('0.76')
    }
    setThemeParam('glass', 0)
    expect(vars.get('--studio-reading-glass-mask')).toBe('0.7')
    expect(vars.get('--studio-glass-blur')).toBe('4px')
    setThemeParam('glass', 100)
    expect(root.dataset.studioGlassLevel).toBe('实色')
    expect(vars.get('--studio-reading-glass-mask')).toBe('1')
  })

  it('ignores unknown cards and fields that belong to another material', () => {
    setThemeParam('glass', 45, 'default')
    setThemeParam('radius', 20, 'missing')
    resetTheme('missing')
    expect(appearance.params).toEqual(APPEARANCE_DEFAULTS)
  })
})
