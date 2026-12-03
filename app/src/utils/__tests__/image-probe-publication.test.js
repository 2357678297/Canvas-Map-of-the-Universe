import { describe, expect, it } from 'vitest'
import { imageProbeAllowsPublication } from '../image-probe-publication.js'

const operations = ['text-to-image', 'image-to-image', 'masked-edit']

describe('image publication probe gate', () => {
  it.each(operations)('allows publication when only %s passes', operation => {
    expect(imageProbeAllowsPublication(operations, [{ operation, ok: true }])).toBe(true)
  })

  it('allows a passing operation alongside failures', () => {
    expect(imageProbeAllowsPublication(operations, operations.map((operation, index) => ({ operation, ok: index === 1 })))).toBe(true)
  })

  it('requires a passing declared operation', () => {
    expect(imageProbeAllowsPublication(operations, [])).toBe(false)
    expect(imageProbeAllowsPublication(operations, operations.map(operation => ({ operation, ok: false, requestOk: true })))).toBe(false)
    expect(imageProbeAllowsPublication(['text-to-image'], [{ operation: 'masked-edit', ok: true }])).toBe(false)
    expect(imageProbeAllowsPublication([], [{ operation: 'text-to-image', ok: true }])).toBe(false)
  })
})
