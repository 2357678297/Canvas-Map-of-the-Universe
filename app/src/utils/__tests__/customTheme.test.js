import { describe, expect, it } from 'vitest'
import {
  ThemeError,
  countOverrides,
  createThemeDocument,
  isValidColor,
  normalizeOverrides,
  normalizeTokenValue,
  parseThemeDocument,
  resolveModeOverrides,
  serializeThemeDocument,
  themeCssText,
} from '../customTheme.js'
import { THEME_TOKENS, TOKEN_BY_ID, allThemeVarNames } from '../themeRegistry.js'
import { THEME_CATEGORIES } from '../themeRegistry.js'
import { formatColor, hasAlpha, parseColor, toHex } from '../colorUtils.js'

describe('颜色注册表', () => {
  it('每个颜色项都有唯一 id、合法变量名和深浅默认值', () => {
    const ids = new Set()
    for (const token of THEME_TOKENS) {
      expect(ids.has(token.id)).toBe(false)
      ids.add(token.id)
      expect(token.var.startsWith('--')).toBe(true)
      expect(TOKEN_BY_ID[token.id]).toBe(token)
      for (const mode of ['dark', 'light']) {
        expect(normalizeTokenValue(token.kind, token[mode], token.id)).toBe(token[mode].trim())
      }
    }
  })

  it('每个分类都有颜色项，覆盖品牌/表面/文字/边框/画布/状态/阴影/渐变', () => {
    for (const category of THEME_CATEGORIES) {
      expect(THEME_TOKENS.some(token => token.category === category.id)).toBe(true)
    }
    expect(allThemeVarNames().length).toBeGreaterThanOrEqual(THEME_TOKENS.length)
  })
})

describe('颜色校验', () => {
  it('接受 hex / rgb / hsl / transparent', () => {
    for (const value of ['#fff', '#002FA7', '#002FA780', 'rgba(24,28,30,.94)', 'hsl(210 40% 50%)', 'transparent']) {
      expect(isValidColor(value)).toBe(true)
    }
  })

  it('拒绝注入字符和非法写法', () => {
    for (const value of ['', 'blue; background:red', '#12345', 'url(x)', 'rgb(1,2,3);}']) {
      expect(isValidColor(value)).toBe(false)
    }
    expect(() => normalizeTokenValue('color', '#fff;x:y')).toThrow(ThemeError)
  })

  it('渐变必须有渐变函数，阴影不能带注入字符', () => {
    expect(normalizeTokenValue('gradient', 'linear-gradient(135deg,#000,#fff)')).toContain('linear-gradient')
    expect(() => normalizeTokenValue('gradient', '#fff')).toThrow(ThemeError)
    expect(normalizeTokenValue('shadow', '0 24px 60px rgba(0,0,0,.4)')).toContain('60px')
    expect(() => normalizeTokenValue('shadow', '0 0 0 red;}')).toThrow(ThemeError)
  })
})

describe('主题文档', () => {
  it('只保存被覆盖的颜色，未写模式沿用基线', () => {
    const doc = createThemeDocument({
      name: '深海',
      overrides: { action: { dark: '#0ea5e9' }, text: '#e2e8f0' },
    })
    expect(doc.overrides.action).toEqual({ dark: '#0ea5e9' })
    // 单值写法深浅都生效
    expect(doc.overrides.text).toEqual({ dark: '#e2e8f0', light: '#e2e8f0' })
    expect(countOverrides(doc)).toMatchObject({ total: 2 })
    expect(resolveModeOverrides(doc, 'light')).toMatchObject({ '--ui-text': '#e2e8f0' })
    // light 模式没有覆盖 action，就不写这条变量
    expect(resolveModeOverrides(doc, 'light')['--ui-action']).toBeUndefined()
  })

  it('未知颜色 id 直接报错，避免写进无效变量', () => {
    expect(() => normalizeOverrides({ 'no-such-token': '#fff' })).toThrow(/未知颜色项/)
  })

  it('别名变量跟随主变量一起写', () => {
    const doc = createThemeDocument({ name: 'x', overrides: { action: '#123456' } })
    const dark = resolveModeOverrides(doc, 'dark')
    const actionToken = TOKEN_BY_ID.action
    expect(dark['--ui-action']).toBe('#123456')
    for (const alias of actionToken.alias) expect(dark[alias]).toBe('#123456')
  })

  it('生成 CSS 时只针对有覆盖的模式，且加重权重', () => {
    const doc = createThemeDocument({ name: 'x', overrides: { action: { dark: '#123456' } } })
    const css = themeCssText(doc)
    expect(css).toContain(':root:root[data-theme="dark"]')
    expect(css).not.toContain('[data-theme="light"]')
    expect(css).toContain('--ui-action:#123456')
  })

  it('空主题不生成任何 CSS，等于完全不改外观', () => {
    expect(themeCssText(createThemeDocument({ name: 'x' }))).toBe('')
  })

  it('通用、调用方式、大图查看的遮罩互相独立，支持 0% 不透明度', () => {
    const doc = createThemeDocument({ name: '遮罩测试', overrides: {
      scrim: { dark: 'rgba(12,34,56,.3)' },
      callScrim: { dark: 'transparent', light: 'rgba(0,0,0,.2)' },
      imageViewerScrim: { light: '#12345680' },
    } })
    expect(resolveModeOverrides(doc, 'dark')).toEqual({
      '--wb-scrim': 'rgba(12,34,56,.3)', '--mo': 'rgba(12,34,56,.3)',
      '--wb-scrim-override': 'rgba(12,34,56,.3)', '--wb-call-scrim': 'transparent',
    })
    expect(resolveModeOverrides(doc, 'light')).toEqual({
      '--wb-call-scrim': 'rgba(0,0,0,.2)', '--wb-image-viewer-scrim': '#12345680',
    })
  })

  it('调用方式底色与协议卡片、脚本代码区分开保存，并可随主题导入导出', () => {
    const doc = createThemeDocument({ name: '脚本弹窗', overrides: {
      callDialogBg: { dark: '#203040', light: '#E8EFF7' }, callCardBg: { dark: '#314253' },
      callCodeBg: { dark: '#111827' }, callFilterBg: { light: '#EEEFF5' },
    } })
    const restored = parseThemeDocument(serializeThemeDocument(doc))
    expect(resolveModeOverrides(restored, 'dark')).toEqual({
      '--wb-call-dialog-bg': '#203040', '--wb-call-card-bg': '#314253', '--wb-call-code-bg': '#111827',
    })
    expect(resolveModeOverrides(restored, 'light')).toEqual({
      '--wb-call-dialog-bg': '#E8EFF7', '--wb-call-filter-bg': '#EEEFF5',
    })
  })
})

describe('取色板颜色换算', () => {
  it('解析 hex / rgba / 浏览器计算值', () => {
    expect(parseColor('#002FA7')).toEqual({ r: 0, g: 47, b: 167, a: 1 })
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor('#002FA780')).toMatchObject({ r: 0, g: 47, b: 167 })
    expect(parseColor('rgba(24, 28, 30, 0.94)')).toEqual({ r: 24, g: 28, b: 30, a: 0.94 })
    expect(parseColor('rgb(1 2 3)')).toEqual({ r: 1, g: 2, b: 3, a: 1 })
    expect(parseColor('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 })
  })

  it('渐变/阴影这类表达式解析为 null，取色器自动禁用', () => {
    expect(parseColor('linear-gradient(135deg,#000,#fff)')).toBeNull()
    expect(parseColor('0 24px 60px rgba(0,0,0,.4)')).toBeNull()
    expect(parseColor('')).toBeNull()
  })

  it('合成时保留透明度，不透明时输出 hex', () => {
    expect(formatColor({ r: 0, g: 47, b: 167, a: 1 })).toBe('#002FA7')
    expect(formatColor({ r: 0, g: 47, b: 167, a: 1 }, { keepAlpha: true })).toBe('#002FA7')
    expect(formatColor({ r: 24, g: 28, b: 30, a: 0.94 }, { keepAlpha: true })).toBe('rgba(24, 28, 30, 0.94)')
    expect(formatColor({ r: 255, g: 255, b: 255, a: 0.5 })).toBe('rgba(255, 255, 255, 0.5)')
  })

  it('换算后的值仍能通过主题校验（往返一致）', () => {
    for (const token of THEME_TOKENS) {
      if (token.kind === 'gradient' || token.kind === 'shadow') continue
      const parsed = parseColor(token.dark)
      expect(parsed).not.toBeNull()
      expect(toHex(parsed)).toMatch(/^#[0-9A-F]{6}$/)
      const round = formatColor(parsed, { keepAlpha: hasAlpha(token.dark, token.kind) })
      expect(normalizeTokenValue(token.kind, round, token.id).length).toBeGreaterThan(3)
    }
  })

  it('透明度感知：alpha 类与半透明色才露出滑杆', () => {
    expect(hasAlpha('rgba(255,255,255,.14)', 'color')).toBe(true)
    expect(hasAlpha('#FFFFFF', 'color')).toBe(false)
    expect(hasAlpha('#FFFFFF', 'alpha')).toBe(true)
    expect(hasAlpha('linear-gradient(#000,#fff)', 'gradient')).toBe(false)
  })
})

describe('导入导出', () => {
  it('导出再导入得到一致配色', () => {
    const doc = createThemeDocument({ name: '可复现', overrides: { surface: { dark: '#101010' }, border: '#333333' } })
    const json = serializeThemeDocument(doc)
    const back = parseThemeDocument(json)
    expect(back.overrides).toEqual(doc.overrides)
    expect(themeCssText(back)).toBe(themeCssText(doc))
  })

  it('兼容 tokens 字段与 version 字段的旧写法', () => {
    const doc = parseThemeDocument(JSON.stringify({ version: 1, name: '旧格式', tokens: { action: '#123456' } }))
    expect(doc.overrides.action).toEqual({ dark: '#123456', light: '#123456' })
  })

  it('非法 JSON / 更高版本 / 非法颜色都给出可读错误', () => {
    expect(() => parseThemeDocument('{oops')).toThrow(/不是合法的 JSON/)
    expect(() => parseThemeDocument('')).toThrow(/为空/)
    expect(() => parseThemeDocument(JSON.stringify({ schemaVersion: 99, name: 'future', overrides: {} }))).toThrow(/更高版本/)
    expect(() => parseThemeDocument(JSON.stringify({ name: 'bad', overrides: { action: 'blue;} ' } }))).toThrow(ThemeError)
  })

  it('壁纸配置超限或路径非法时报错', () => {
    expect(() => createThemeDocument({ name: 'w', wallpaper: { src: 'javascript:alert(1)' } })).toThrow(/壁纸地址/)
    expect(() => createThemeDocument({ name: 'w', wallpaper: { src: `data:image/png;base64,${'a'.repeat(2_000_001)}` } })).toThrow(/壁纸过大/)
    expect(createThemeDocument({ name: 'w', wallpaper: { id: 'a', src: '/bj.png', opacity: 3 } }).wallpaper.opacity).toBe(1)
  })
})
