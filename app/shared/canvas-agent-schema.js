export const CANVAS_PROJECT_SCHEMA_VERSION = 2

function text(value, max = 2000) {
  return String(value || '').trim().slice(0, max)
}

function list(value, max = 40) {
  return [...new Set((Array.isArray(value) ? value : []).map(String).filter(Boolean))].slice(0, max)
}

export function normalizeCanvasExecution(node = {}) {
  const source = node.execution && typeof node.execution === 'object' ? node.execution : {}
  const request = node._req && typeof node._req === 'object' ? node._req : {}
  const status = node.loading ? 'running' : node.error ? 'failed' : text(source.status || node.status || (node.url ? 'completed' : 'idle'), 40)
  return {
    inputSummary: text(source.inputSummary, 500),
    promptPreview: text(source.promptPreview || node.promptText || request.prompt, 1200),
    modelId: text(source.modelId || node.modelId || request.modelId, 120),
    params: source.params && typeof source.params === 'object' ? source.params : {},
    estimatedCredits: Math.max(0, Number(source.estimatedCredits || 0) || 0),
    status,
    promptVersion: Math.max(1, Number(source.promptVersion || node.provenance?.promptVersion || 1) || 1),
  }
}

export function normalizeCanvasProvenance(node = {}) {
  const source = node.provenance && typeof node.provenance === 'object' ? node.provenance : {}
  return {
    sourceNodeIds: list(source.sourceNodeIds, 40),
    assetIds: list(source.assetIds, 40),
    promptNodeId: text(source.promptNodeId, 160),
    promptVersion: Math.max(1, Number(source.promptVersion || node.execution?.promptVersion || 1) || 1),
    modelId: text(source.modelId || node.modelId || node._req?.modelId, 120),
    params: source.params && typeof source.params === 'object' ? source.params : {},
    taskId: text(source.taskId || node._taskId, 180),
    actionId: text(source.actionId, 160),
    estimatedCredits: Math.max(0, Number(source.estimatedCredits || node.execution?.estimatedCredits || 0) || 0),
    actualCredits: Number.isFinite(Number(source.actualCredits)) ? Number(source.actualCredits) : null,
    createdAt: Number(source.createdAt || 0) || null,
  }
}

export function normalizeCanvasNodeMetadata(node = {}) {
  if (!node || typeof node !== 'object') return node
  const kind = text(node.kind || node.type, 80).toLowerCase()
  const isExecutable = ['prompt', 'seedream-operation', 'canvas-import-tool'].includes(kind)
  const isResult = Boolean(node.url || node._taskId || node.provenance)
  return {
    ...node,
    ...(isExecutable ? { execution: normalizeCanvasExecution(node) } : {}),
    ...(isResult ? { provenance: normalizeCanvasProvenance(node) } : {}),
  }
}

export function normalizeCanvasProjectMemory(value) {
  return (Array.isArray(value) ? value : []).slice(0, 60).flatMap((item, index) => {
    if (!item || typeof item !== 'object') return []
    const memoryValue = text(item.value, 1000)
    if (!memoryValue) return []
    return [{
      id: text(item.id, 120) || `memory_${index + 1}`,
      key: text(item.key || item.type || '项目设定', 80),
      value: memoryValue,
      createdAt: Number(item.createdAt || 0) || null,
    }]
  })
}

export function normalizeCanvasAgentScope(item = {}) {
  return { ...item, agentScope: item.agentScope !== false }
}
