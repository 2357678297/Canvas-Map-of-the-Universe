import { describe, expect, it } from 'vitest'
import { canvasFrameToolbarStyle, rebaseCanvasCamera } from '../../src/utils/canvasViewportRuntime.js'

describe('edge-to-edge canvas geometry', () => {
  it('preserves screen placement through a viewport-origin change and writes the original camera format', () => {
    const stored = { x: -54, y: -162, scale: 0.6 }
    const legacy = { x: 16, y: 84 }
    const windowOrigin = { x: 0, y: 0 }
    const runtime = rebaseCanvasCamera(stored, legacy, windowOrigin)
    expect(runtime).toEqual({ x: -38, y: -78, scale: 0.6 })
    expect(rebaseCanvasCamera(runtime, windowOrigin, legacy)).toEqual(stored)
    expect(legacy.y + stored.y + 240 * stored.scale).toBe(runtime.y + 240 * runtime.scale)
  })

  it('keeps a partially visible artboard toolbar reachable at 60% and below 30%', () => {
    for (const scale of [0.6, 0.25]) {
      const frame = { y: -200, h: 960 }
      const camera = { y: 20, scale }
      const style = canvasFrameToolbarStyle(frame, camera, 600, true)
      expect(style.transformOrigin).toBe('left top')
      expect(frame.y * scale + camera.y + parseFloat(style.top) * scale).toBeCloseTo(8)
    }
  })

  it('does not pin controls for an artboard that is completely off screen', () => {
    const style = canvasFrameToolbarStyle({ y: -900, h: 240 }, { y: 0, scale: 0.5 }, 600, true)
    expect(style.top).toBe('20px')
  })

  it('keeps the control scale and places the complete row inside the viewport near both edges', () => {
    const scale = 0.1
    for (const { boardX, expectedX } of [{ boardX: -20, expectedX: 12 }, { boardX: 1070, expectedX: 452 }]) {
      const style = canvasFrameToolbarStyle({ x: 0, y: 0 }, { x: boardX, y: 60, scale }, 676, true, { viewportWidth: 1104, drawing: true })
      expect(style.transform).toBe('scale(10)')
      expect(boardX + parseFloat(style.left) * scale).toBeCloseTo(expectedX)
      expect(style.bottom).toBe('')
    }
  })

  it('continues to put tools above the artboard in the interior', () => {
    const style = canvasFrameToolbarStyle({ y: 450, h: 640 }, { y: 0, scale: 1 }, 600, true)
    expect(style.bottom).toBe('calc(100% + 10px)')
  })
})
