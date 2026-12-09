import { describe, expect, it } from 'vitest'
import { applyCanvasGroupWorkflow, canvasLinkTargetAtWorldPoint, canvasWorkflowRunOrder, createCanvasGroupWorkflow, dissolveCanvasGroup, downstreamBlankMediaCards } from '../../src/utils/canvasHierarchy.js'
import { normalizeLink } from '../../src/utils/canvasLinks.js'

describe('prompt output link role normalization', () => {
  it('keeps result_output role through normalization instead of degrading to reference_image', () => {
    const normalized = normalizeLink({ from: 'prompt-1', to: 'blank-1', kind: 'result-output', role: 'result_output' })
    expect(normalized).toBeTruthy()
    expect(normalized.kind).toBe('result-output')
    expect(normalized.role).toBe('result_output')
    expect(normalized.label).toBe('生成输出')
  })
})

describe('canvas group workflow', () => {
  it('creates a portable workflow using group nodes and internal links only', () => {
    const group = { id: 'group-1', title: '商品图流程', createdAt: 100 }
    const nodes = [
      { id: 'prompt-1', groupId: 'group-1', kind: 'prompt', cx: 10, cy: 20 },
      { id: 'media-1', groupId: 'group-1', kind: 'media', _blankUpload: true, cx: 300, cy: 20 },
      { id: 'outside', groupId: '', kind: 'image' },
    ]
    const links = [
      { id: 'internal', from: 'prompt-1', to: 'media-1', order: 1 },
      { id: 'external', from: 'outside', to: 'prompt-1', order: 2 },
    ]

    const workflow = createCanvasGroupWorkflow(nodes, links, group, { updatedAt: 200 })

    expect(workflow).toMatchObject({
      schema: 'walangx.canvas-workflow',
      version: 1,
      id: 'workflow_group-1',
      title: '商品图流程',
      groupId: 'group-1',
      createdAt: 100,
      updatedAt: 200,
    })
    expect(workflow.nodes.map((node) => node.id)).toEqual(['prompt-1', 'media-1'])
    expect(workflow.links.map((link) => link.id)).toEqual(['internal'])
  })

  it('restores a dissolved group from an exported workflow (round trip)', () => {
    const group = { id: 'group-9', title: '发布流程', createdAt: 100 }
    const nodes = [
      { id: 'prompt-1', groupId: 'group-9', kind: 'prompt', cx: 10, cy: 20 },
      { id: 'media-1', groupId: 'group-9', kind: 'media', _blankUpload: true, cx: 300, cy: 20 },
    ]
    const links = [{ id: 'internal', from: 'prompt-1', to: 'media-1', order: 1 }]
    const workflow = createCanvasGroupWorkflow(nodes, links, group)

    const dissolved = dissolveCanvasGroup(nodes, [group], 'group-9')
    expect(dissolved.groups).toEqual([])
    expect(dissolved.nodes.every((node) => !node.groupId)).toBe(true)

    const restored = applyCanvasGroupWorkflow(dissolved.nodes, dissolved.groups, workflow)

    expect(restored.ok).toBe(true)
    expect(restored.nodes.map((node) => node.groupId)).toEqual(['group-9', 'group-9'])
    expect(restored.groups).toMatchObject([{ id: 'group-9', title: '发布流程' }])
    expect(restored.links.map((link) => link.id)).toEqual(['internal'])
    expect(restored.missing).toEqual([])
  })

  it('rejects invalid schema, empty members, missing nodes and cross-frame spreads', () => {
    const nodes = [
      { id: 'prompt-1', groupId: '', kind: 'prompt', frameId: 'frame-1' },
      { id: 'media-1', groupId: '', kind: 'media' },
    ]
    expect(applyCanvasGroupWorkflow(nodes, [], null).reason).toBe('schema')
    expect(applyCanvasGroupWorkflow(nodes, [], { schema: 'walangx.canvas-workflow', version: 2, groupId: 'g', nodes: nodes }).reason).toBe('version')
    expect(applyCanvasGroupWorkflow(nodes, [], { schema: 'walangx.canvas-workflow', version: 1, groupId: 'g', nodes: [] }).reason).toBe('empty')
    const missing = applyCanvasGroupWorkflow(nodes, [], { schema: 'walangx.canvas-workflow', version: 1, groupId: 'g', nodes: [{ id: 'gone-1' }, { id: 'gone-2' }] })
    expect(missing.reason).toBe('not-found')
    const crossFrame = applyCanvasGroupWorkflow(nodes, [], { schema: 'walangx.canvas-workflow', version: 1, groupId: 'g', nodes })
    expect(crossFrame.reason).toBe('cross-frame')
  })

  it('re-groups an existing group entry without duplicating it', () => {
    const workflow = {
      schema: 'walangx.canvas-workflow', version: 1, id: 'wf-1', title: '新标题', groupId: 'group-1', createdAt: 100,
      nodes: [{ id: 'a' }, { id: 'b' }],
    }
    const nodes = [
      { id: 'a', groupId: '', cx: 0, cy: 0 },
      { id: 'b', groupId: '', cx: 10, cy: 0 },
    ]
    const groups = [{ id: 'group-1', title: '旧标题', createdAt: 50 }]
    const result = applyCanvasGroupWorkflow(nodes, groups, workflow)
    expect(result.ok).toBe(true)
    expect(result.groups).toHaveLength(1)
    expect(result.groups[0]).toMatchObject({ id: 'group-1', title: '新标题', workflowId: 'wf-1', createdAt: 50 })
  })
})

describe('canvas workflow run order', () => {
  const group = 'group-run'
  const member = (id, extra = {}) => ({ id, groupId: group, ...extra })

  it('orders a linear chain upstream-first regardless of node order', () => {
    const nodes = [member('b'), member('c'), member('a')]
    const links = [
      { id: 'l1', from: 'a', to: 'b' },
      { id: 'l2', from: 'b', to: 'c' },
    ]
    const plan = canvasWorkflowRunOrder(nodes, links, group)
    expect(plan.ok).toBe(true)
    expect(plan.order).toEqual(['a', 'b', 'c'])
  })

  it('keeps unrelated members in original order and ignores external links', () => {
    const nodes = [member('x', { cx: 1 }), member('y', { cx: 2 })]
    const links = [
      { id: 'ext', from: 'outside', to: 'x' },
      { id: 'ext2', from: 'y', to: 'outside' },
    ]
    const plan = canvasWorkflowRunOrder(nodes, links, group)
    expect(plan.ok).toBe(true)
    expect(plan.order).toEqual(['x', 'y'])
  })

  it('breaks ties by original order for parallel branches', () => {
    const nodes = [member('root'), member('z-branch'), member('a-branch')]
    const links = [
      { id: 'l1', from: 'root', to: 'z-branch' },
      { id: 'l2', from: 'root', to: 'a-branch' },
    ]
    const plan = canvasWorkflowRunOrder(nodes, links, group)
    expect(plan.ok).toBe(true)
    expect(plan.order).toEqual(['root', 'z-branch', 'a-branch'])
  })

  it('reports a cycle instead of running', () => {
    const nodes = [member('a'), member('b'), member('c')]
    const links = [
      { id: 'l1', from: 'a', to: 'b' },
      { id: 'l2', from: 'b', to: 'c' },
      { id: 'l3', from: 'c', to: 'a' },
    ]
    const plan = canvasWorkflowRunOrder(nodes, links, group)
    expect(plan.ok).toBe(false)
    expect(plan.reason).toBe('cycle')
  })

  it('rejects groups with fewer than two members', () => {
    const plan = canvasWorkflowRunOrder([member('only')], [], group)
    expect(plan.ok).toBe(false)
    expect(plan.reason).toBe('empty')
  })
})

describe('downstream blank media reuse', () => {
  it('returns only downstream blank media cards in link order', () => {
    const prompt = { id: 'prompt-1', kind: 'prompt' }
    const first = { id: 'blank-1', kind: 'media', _blankUpload: true, cx: 100, groupId: 'group-1' }
    const second = { id: 'blank-2', kind: 'media', _blankUpload: true, cx: 200, frameId: 'frame-1' }
    const filled = { id: 'filled', kind: 'media', _blankUpload: false }
    const nodes = [prompt, first, second, filled]
    const links = [
      { id: 'link-2', from: 'prompt-1', to: 'blank-2', order: 2 },
      { id: 'link-filled', from: 'prompt-1', to: 'filled', order: 0 },
      { id: 'link-1', from: 'prompt-1', to: 'blank-1', order: 1 },
    ]

    const result = downstreamBlankMediaCards(nodes, links, prompt.id)

    expect(result).toEqual([first, second])
  })
})

describe('canvas link target hit testing', () => {
  const prompt = { id: 'prompt-1', kind: 'prompt', cx: 0, cy: 0, cw: 220, ch: 160 }
  const blank = { id: 'blank-1', kind: 'media', mediaType: 'image', _blankUpload: true, cx: 300, cy: 40, cw: 220, ch: 220, o: 1 }
  const filled = { id: 'filled-1', kind: 'media', mediaType: 'image', _blankUpload: false, url: '/filled.png', cx: 300, cy: 40, cw: 220, ch: 220, o: 2 }

  it('hits a blank media card when released on its body', () => {
    const result = canvasLinkTargetAtWorldPoint([prompt, blank], 410, 150, {
      exceptId: prompt.id,
      bodyPad: 10,
      inputReach: 26,
      inputRadius: 24,
      isPreferred: (card) => Boolean(card._blankUpload),
    })

    expect(result).toBe(blank)
  })

  it('hits the media input handle positioned outside the left card edge', () => {
    const result = canvasLinkTargetAtWorldPoint([prompt, blank], 288, 150, {
      exceptId: prompt.id,
      bodyPad: 10,
      inputReach: 26,
      inputRadius: 24,
      isPreferred: (card) => Boolean(card._blankUpload),
    })

    expect(result).toBe(blank)
  })

  it('prefers the safe blank shell over an overlapping filled media card', () => {
    const result = canvasLinkTargetAtWorldPoint([prompt, blank, filled], 288, 150, {
      exceptId: prompt.id,
      bodyPad: 10,
      inputReach: 26,
      inputRadius: 24,
      isPreferred: (card) => Boolean(card._blankUpload) && !card.url,
    })

    expect(result).toBe(blank)
  })

  it('returns null when an outside input handle is beyond the dedicated lane', () => {
    const result = canvasLinkTargetAtWorldPoint([prompt, blank], 270, 150, {
      exceptId: prompt.id,
      bodyPad: 10,
      inputReach: 26,
      inputRadius: 24,
      isPreferred: (card) => Boolean(card._blankUpload),
    })

    expect(result).toBeNull()
  })
})
