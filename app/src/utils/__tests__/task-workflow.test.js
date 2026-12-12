import { describe, expect, it } from 'vitest'
import { ecommerceTaskWorkflow, normalizeTaskWorkflow, patternTaskWorkflow, workflowLink } from '../../../shared/task-workflow.js'
import { normalizeCanvasProjectDocument } from '../../../server/services/canvas-project-service.js'
import { sanitizeCanvasProjectDocument } from '../canvasProjectPersistence.js'
import { addCanvasLink } from '../canvasLinks.js'
import { canvasWorkflowRunOrder, downstreamBlankMediaCards } from '../canvasHierarchy.js'

const example = () => patternTaskWorkflow('我想提取手机壳的背面图案，你给我一个工作流')

describe('image workflow planning', () => {
  it('uses only the input, editable prompt and output for extraction', () => {
    const workflow = example()
    expect(normalizeTaskWorkflow(workflow)).toEqual(workflow)
    const [source, prompt, result] = workflow.nodes
    expect(workflow.nodes.map(node => node.kind)).toEqual(['image_input', 'image_prompt', 'image_output'])
    expect(prompt.action).toContain('手机壳背面')
    expect(prompt.action).not.toMatch(/放大|多配色|补画/)
    expect(workflowLink(source, prompt)).toEqual({ kind: 'ref', role: 'reference_image' })
    expect(workflowLink(prompt, result)).toEqual({ kind: 'result-output', role: 'result_output' })
    expect(patternTaskWorkflow('帮我提取图案')).toBeNull()
    expect(patternTaskWorkflow('提取手机壳图案，不要工作流')).toBeNull()
    expect(patternTaskWorkflow('电商主图和 SKU 详情页工作流')).toBeNull()
  })

  it('does not trust model supplied asset, billing, model or execution properties', () => {
    const plan = example()
    Object.assign(plan.nodes[0], { assetId: 'other', modelId: 'other', autoRun: true, url: '/tmp/x' })
    expect(normalizeTaskWorkflow(plan)).toEqual(example())
  })

  it('rejects invalid media wiring, missing outputs and forward references', () => {
    for (const [index, change] of [[0, { kind: 'media' }], [0, { dependsOn: ['result'] }], [1, { dependsOn: [] }], [2, { dependsOn: ['source'] }], [2, { kind: 'info' }]]) {
      const plan = example()
      Object.assign(plan.nodes[index], change)
      expect(normalizeTaskWorkflow(plan)).toBeNull()
    }
  })

  it('keeps image results and reference roles through frontend and server saves', () => {
    const plan = example()
    const nodes = plan.nodes.map(({ id, kind }) => ({ id, groupId: 'flow', workflowKind: kind,
      ...(kind === 'image_prompt' ? { kind: 'prompt', requiredImages: 1 } : { kind: 'media', mediaType: 'image' }),
      ...(id === 'source' ? { _imageId: 'qa-image' } : id === 'result' ? { loading: true, _taskId: 'qa-task' } : {}),
    }))
    let links = []
    for (const node of plan.nodes) for (const from of node.dependsOn) {
      links = addCanvasLink(links, from, node.id, workflowLink(plan.nodes.find(parent => parent.id === from), node)).links
    }
    const saved = normalizeCanvasProjectDocument(sanitizeCanvasProjectDocument({ nodes, links }))
    expect(saved.nodes.map(n => n.id)).toEqual(['source', 'extract', 'result'])
    expect(saved.links.map(l => l.role)).toEqual(['reference_image', 'result_output'])
    expect(saved.nodes[0].assetId).toBe('qa-image')
    expect(saved.nodes[1].requiredImages).toBe(1)
    expect(downstreamBlankMediaCards(saved.nodes, saved.links, 'extract').map(c => c.id)).toEqual(['result'])
    expect(canvasWorkflowRunOrder(saved.nodes, saved.links, 'flow').order).toEqual(['source', 'extract', 'result'])
  })

  it('keeps older information plans and repairs mislabeled dependency links', () => {
    const plan = ecommerceTaskWorkflow('主图 SKU 详情页工作流')
    expect(plan.nodes).toHaveLength(7)
    expect(plan.nodes.every(node => node.kind === 'info')).toBe(true)
    const link = { from: 'brief', to: 'style', kind: 'workflow', role: 'reference_image' }
    expect(normalizeCanvasProjectDocument({ links: [link] }).links[0].role).toBe('workflow_dependency')
  })
})
