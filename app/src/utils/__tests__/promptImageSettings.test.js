import { describe, expect, it } from 'vitest'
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
    expect(imagePanelPixels('16:9', '1K', { fixed: true })).toBeNull()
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
