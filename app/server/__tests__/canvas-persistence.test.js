import { describe, expect, it } from 'vitest'
import { sanitizeCanvasProjectDocument } from '../../src/utils/canvasProjectPersistence.js'

describe('canvas project persistence normalization', () => {
  it('preserves result-output semantics and keeps blank upload shells', () => {
    const document = sanitizeCanvasProjectDocument({
      nodes: [
        { id: 'prompt-1', kind: 'prompt', promptText: '生成产品图' },
        { id: 'blank-1', kind: 'media', mediaType: '', _blankUpload: true, url: '' },
      ],
      links: [{ id: 'link-1', from: 'prompt-1', to: 'blank-1', kind: 'result-output', role: 'result_output' }],
    })

    expect(document.nodes.map((node) => node.id)).toEqual(['prompt-1', 'blank-1'])
    expect(document.links[0]).toMatchObject({ kind: 'result-output', role: 'result_output' })
  })

  it('drops unsaved inline media while retaining structural nodes and links', () => {
    const document = sanitizeCanvasProjectDocument({
      nodes: [
        { id: 'prompt-1', kind: 'prompt', promptText: '保留提示词' },
        { id: 'inline-1', kind: 'image', url: 'data:image/png;base64,not-persisted' },
      ],
      links: [{ from: 'prompt-1', to: 'inline-1', kind: 'result-output', role: 'result_output' }],
    })

    expect(document.nodes.map((node) => node.id)).toEqual(['prompt-1'])
    expect(document.links).toHaveLength(1)
    expect(document.links[0].role).toBe('result_output')
  })
})
