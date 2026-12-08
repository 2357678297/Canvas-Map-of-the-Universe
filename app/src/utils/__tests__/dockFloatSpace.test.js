import { describe, expect, it } from 'vitest'
import { measureDockFloatSpace } from '../dockFloatSpace.js'

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })

describe('dock float positioning', () => {
  it('leaves the entire vertical tool rail exposed with the assistant expanded', () => {
    const result = measureDockFloatSpace({ width: 1280, height: 720, top: 100, dock: rect(448, 176, 56, 180), orb: rect(444, 100, 64, 64), assistant: rect(32, 100, 400, 588) })
    expect(result).toEqual({ left: 524, top: 100, width: 744, height: 608 })
  })
  it('works with a narrow viewport and an off-screen rail', () => {
    const result = measureDockFloatSpace({ width: 375, height: 600, top: 64, dock: rect(383, 176, 56, 192), assistant: rect(0, 64, 375, 536) })
    expect(result).toEqual({ left: 12, top: 64, width: 351, height: 524 })
  })
  it('uses the available vertical clearance if the right side is too tight', () => {
    const result = measureDockFloatSpace({ width: 350, height: 720, top: 80, dock: rect(187, 140, 56, 180) })
    expect(result).toEqual({ left: 12, top: 336, width: 326, height: 372 })
  })
})
