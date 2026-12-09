import { describe, expect, it } from 'vitest'
import { shortModelLabel } from '../../src/utils/model-short-label.js'

describe('shortModelLabel', () => {
  it('maps user-defined families to compact prefixes with major version', () => {
    expect(shortModelLabel('Seedance 2.0')).toBe('SD-2')
    expect(shortModelLabel('seedance2.0')).toBe('SD-2')
    expect(shortModelLabel('GPT Image 2')).toBe('GPT-2')
    expect(shortModelLabel('gptimage2')).toBe('GPT-2')
  })

  it('keeps minor versions and handles missing versions', () => {
    expect(shortModelLabel('Seedream 4.5')).toBe('SR-4.5')
    expect(shortModelLabel('Nano Banana')).toBe('NB')
    expect(shortModelLabel('Flux 1.1 Pro')).toBe('FL-1.1')
  })

  it('falls back to word initials or leading characters', () => {
    expect(shortModelLabel('Stable Diffusion XL')).toBe('SD')
    expect(shortModelLabel('通用文生图模型')).toBe('通用')
    expect(shortModelLabel('')).toBe('')
  })
})
