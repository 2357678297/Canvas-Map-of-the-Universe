import { describe, expect, it } from 'vitest'
import { IMAGE_RATIO_CHOICES, desktopGptImageProfile, imageSizeForRatio } from '../../../shared/image-size-presets.js'
import { IMAGE_PANEL_RATIOS, findImagePanelPreset, imagePanelPixels, imagePanelPosition, ratioTileRect } from '../promptImageSettings.js'

const settings = { ratio: '1:1', resolution: '1K', align: true, ratios: IMAGE_PANEL_RATIOS, resolutions: ['1K', '2K', '4K'] }

describe('canvas image settings', () => {
  it('preserves the reference tile order and proportional outlines', () => {
    expect(IMAGE_PANEL_RATIOS).toEqual(['1:1', '2:3', '3:2', '4:3', '3:4', '16:9', '9:16', '21:9', '9:21', 'auto'])
    expect(ratioTileRect('1:1')).toEqual({ x: 1, y: 1, width: 22, height: 22 })
    expect(ratioTileRect('21:9').width).toBe(ratioTileRect('9:21').height)
  })
  it('computes aligned preview sizes and preserves native fixed dimensions', () => {
    expect(imagePanelPixels('3:2', '1K')).toEqual({ width: 1024, height: 688 })
    expect(imagePanelPixels('3:2', '1K', { align: false })).toEqual({ width: 1024, height: 683 })
    expect(imagePanelPixels('3:2', '1K', { fixed: true })).toEqual({ width: 1536, height: 1024 })
    expect(imagePanelPixels('auto', '1K')).toBeNull()
    expect(imagePanelPixels('16:9', '1K', { fixed: true })).toEqual({ width: 1536, height: 864 })
    expect(imagePanelPixels('16:9', '2K', { fixed: true })).toEqual({ width: 2048, height: 1152 })
    expect(imagePanelPixels('16:9', '4K', { fixed: true })).toEqual({ width: 3840, height: 2160 })
    expect(imagePanelPixels('9:16', '4K', { fixed: true })).toEqual({ width: 2160, height: 3840 })
    expect(imagePanelPixels('auto', '1K', { fixed: true })).toBeNull()
    expect(imagePanelPixels('auto', '2K', { fixed: true })).toEqual({ width: 2048, height: 2048 })
  })
  it('keeps every high resolution preset aligned, within bounds and identical to the wire size', () => {
    for (const ratio of IMAGE_RATIO_CHOICES) for (const resolution of ['2K', '4K']) {
      const [w, h] = ratio.split(':').map(Number)
      const { width, height } = imagePanelPixels(ratio, resolution, { fixed: true })
      expect(width % 16 + height % 16).toBe(0)
      expect(width * h).toBe(height * w)
      expect(width * height).toBeLessThanOrEqual(3840 * 2160)
      expect(Math.max(width, height)).toBeLessThanOrEqual(resolution === '4K' ? 3840 : 2048)
      expect(imageSizeForRatio(ratio, resolution)).toBe(`${width}x${height}`)
      expect(findImagePanelPreset(width, height, { ...settings, ratios: IMAGE_RATIO_CHOICES, fixed: true })).toEqual({ ratio, resolution })
    }
  })
  it('inherits parameters from a complete known model prefix without rewriting the model', () => {
    const profile = model => desktopGptImageProfile({ adapter: 'openai-images', model })
    for (const base of ['gpt-image-1', 'gpt-image-1-mini', 'gpt-image-1.5', 'gpt-image-2', 'gpt-image-2.5', 'gpt-image-2.6', 'chatgpt-image-latest']) {
      expect(profile(base)?.prefix).toBe(base)
      for (const suffix of ['-c', '-abc-c', '_prod', ':channel', '@node', '-2026-09-08-c']) {
        expect(profile(base.toUpperCase() + suffix)).toEqual(profile(base))
      }
    }
    expect(profile('gpt-image-2.5-sunburst-2026-09-08-c')).toEqual(profile('gpt-image-2.5'))
    expect(profile('gpt-image-2.6-flare-cn')).toEqual(profile('gpt-image-2.6'))
    expect(profile('gpt-image-2.5-c').qualities).toEqual(['auto', 'low', 'medium', 'high', 'xhigh', 'max'])
    expect(profile('gpt-image-2.5-c').resolutions).toEqual(['1K', '2K', '4K'])
    for (const other of ['gpt-image-2.50-c', 'gpt-image-20', 'gpt-image-2.7', 'abc-gpt-image-2.5', 'gpt-image-2.5xyz']) expect(profile(other)).toBeNull()
    expect(desktopGptImageProfile({ adapter: 'gemini-image', model: 'gpt-image-2.5-c' })).toBeNull()
  })
  it('only accepts editable pixel values mapped to a supported preset', () => {
    expect(findImagePanelPreset('1023', '1026', settings)).toEqual({ ratio: '1:1', resolution: '1K' })
    expect(findImagePanelPreset('2048', '1152', settings)).toEqual({ ratio: '16:9', resolution: '2K' })
    expect(findImagePanelPreset('1536', '1024', { ...settings, fixed: true })).toEqual({ ratio: '3:2', resolution: '1K' })
    expect(findImagePanelPreset('1536', '1024', { ...settings, fixed: true, ratios: ['1:1'] })).toBeNull()
    expect(findImagePanelPreset('1500', '1950', settings)).toBeNull()
    expect(findImagePanelPreset('-1024', '1e3', settings)).toBeNull()
  })
  it('keeps a tall unscaled panel accessible above, below, to the side or tightly clamped', () => {
    const bounds = { left: 426, top: 92, right: 1590, bottom: 1020 }
    expect(imagePanelPosition({ left: 600, right: 760, top: 880, bottom: 916 }, bounds, 520, 621)).toEqual({ left: 600, top: 251 })
    expect(imagePanelPosition({ left: 600, right: 760, top: 160, bottom: 196 }, bounds, 520, 621)).toEqual({ left: 600, top: 204 })
    expect(imagePanelPosition({ left: 600, right: 760, top: 580, bottom: 616 }, bounds, 520, 621)).toEqual({ left: 768, top: 269.5 })
    expect(imagePanelPosition({ left: 990, right: 1190, top: 575, bottom: 610 }, { ...bounds, right: 1120, bottom: 660 }, 520, 568)).toEqual({ left: 462, top: 92 })
    expect(imagePanelPosition({ left: 900, right: 1100, top: 575, bottom: 610 }, { ...bounds, right: 1120, bottom: 660 }, 520, 568)).toEqual({ left: 600, top: 92 })
  })
})
