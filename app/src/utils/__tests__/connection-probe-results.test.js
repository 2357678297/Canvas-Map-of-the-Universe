import { describe, expect, it } from 'vitest'
import { mergeConnectionProbeResults, retryFailedProbeOperations } from '../connection-probe-results.js'

const completeResult = {
  ok: false,
  items: [
    { operation: 'chat', label: '文本对话', ok: true, latencyMs: 100 },
    { operation: 'image-understanding', label: '图片理解', ok: true, latencyMs: 200 },
    { operation: 'ocr', label: 'OCR 文字识别', ok: false, latencyMs: 30001 },
  ],
}

describe('connection probe partial retry', () => {
  it('retries only failed items after other declared items passed', () => {
    expect(retryFailedProbeOperations(completeResult)).toEqual(['ocr'])
  })

  it('uses a complete retry when there is no successful result to preserve', () => {
    expect(retryFailedProbeOperations({ items: [{ operation: 'chat', ok: false }] })).toEqual([])
    expect(retryFailedProbeOperations(null)).toEqual([])
  })

  it('replaces retried items and computes the gate from the complete merged plan', () => {
    const merged = mergeConnectionProbeResults(completeResult, {
      ok: true,
      ranAt: '2026-12-02T00:00:00.000Z',
      items: [{ operation: 'ocr', label: 'OCR 文字识别', ok: true, latencyMs: 4500 }],
    })
    expect(merged.ok).toBe(true)
    expect(merged.items.map(item => [item.operation, item.ok, item.latencyMs])).toEqual([
      ['chat', true, 100],
      ['image-understanding', true, 200],
      ['ocr', true, 4500],
    ])
  })

  it('does not unlock publication while another merged item still fails', () => {
    const merged = mergeConnectionProbeResults(completeResult, {
      ok: false,
      items: [{ operation: 'ocr', ok: false, detail: '仍然超时' }],
    })
    expect(merged.ok).toBe(false)
  })
})
