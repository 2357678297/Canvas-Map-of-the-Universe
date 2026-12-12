export const executionTitles = Object.freeze({
  canvas: '读取画布', input: '准备输入', model: '查看模型', textModel: '查看文本模型',
  imageModel: '查看图像模型', videoModel: '查看视频模型', reply: '生成回复',
  plan: '创建工作流', draft: '创建生成流程', submit: '提交生成', audio: '生成音频',
})
const states = new Map([
  ['confirmation_required', 'confirmation_required'], ['awaiting_details', 'confirmation_required'],
  ['pending', 'queued'], ['queued', 'queued'], ['submitting', 'running'], ['processing', 'running'],
  ['running', 'running'], ['submitted', 'running'], ['completed', 'completed'], ['partial', 'partial'],
  ['failed', 'failed'], ['error', 'failed'], ['cancelled', 'cancelled'], ['canceled', 'cancelled'], ['interrupted', 'interrupted'],
])
const text = value => typeof value === 'string' ? value.trim().slice(0, 400) : ''

export function setExecutionStep(message, id, status, detail = '') {
  if (!Object.hasOwn(executionTitles, id) || !states.has(status)) return
  const step = { id, title: executionTitles[id], status, detail: text(detail) }
  const steps = (message.executionSteps ||= [])
  const index = steps.findIndex(item => item.id === id)
  if (index >= 0) steps[index] = step
  else {
    const beforeReply = ['model', 'textModel', 'imageModel', 'videoModel'].includes(id)
    const replyIndex = beforeReply ? steps.findIndex(item => item.id === 'reply') : -1
    if (replyIndex >= 0) steps.splice(replyIndex, 0, step)
    else steps.push(step)
  }
}

export function settleExecutionSteps(message, status, detail = '') {
  for (const step of message.executionSteps || []) {
    if (step.status === 'running') setExecutionStep(message, step.id, status, detail)
  }
}

function taskRows(task, key) {
  const status = states.get(task.status)
  if (!status) return []
  const kind = ({ image: '图片', video: '视频', audio: '音频' })[task.kind] || '素材'
  const details = [kind, text(task.model || task.modelId)].filter(Boolean).join(' · ')
  const progress = Number(task.progress)
  const waiting = status === 'confirmation_required'
  return [
    { id: `${key}:draft`, title: '创建生成流程', status: 'completed', detail: details },
    { id: `${key}:run`, title: waiting ? '确认生成' : '查看生成进度', status,
      detail: text(task.error?.message || task.error || task.pollError) || (waiting ? '任务已准备，等待确认。' : status === 'running' && progress > 0 && progress <= 100 ? `进度 ${Math.round(progress)}%` : status === 'completed' && task.outputs?.length ? `${task.outputs.length} 项素材已保存` : details) },
  ]
}

export function taskExecutionRows(message) {
  const steps = (Array.isArray(message?.executionSteps) ? message.executionSteps : []).slice(0, 12)
  const tasks = Array.isArray(message?.customApiTasks) ? message.customApiTasks : []
  const activeTasks = tasks.filter(task => task && states.has(task.status))
  if (activeTasks.length) {
    const modelSteps = { image: 'imageModel', video: 'videoModel' }
    const taskRowsWithModel = activeTasks.flatMap(task => {
      const modelStep = modelSteps[task.kind]
      const model = text(task.model || task.modelId)
      const route = modelStep && model ? [{ id: `${task.id}:model`, title: executionTitles[modelStep], status: 'completed', detail: model }] : []
      return [...route, ...taskRows(task, String(task.id))]
    })
    const routedModels = new Set(activeTasks.filter(task => text(task.model || task.modelId)).map(task => modelSteps[task.kind]))
    const earlier = steps.filter(step => {
      if (step.status === 'completed' && (step.id === 'reply' || routedModels.has(step.id))) return false
      if (step.id === 'model' && activeTasks.some(task => [task.model, task.modelId].includes(step.detail))) return false
      return step.id !== 'draft' && (step.id !== 'submit' || step.status === 'failed')
    })
    return [...earlier, ...taskRowsWithModel]
  }
  const gen = message?.generation
  if (gen && !gen.submissionPending) {
    const status = states.get(gen.status)
    if (status) return [...steps, { id: 'generation', title: '查看生成进度', status,
      detail: text(gen.error?.message || gen.error) || (Number(gen.progress) > 0 ? `进度 ${Math.min(100, Math.round(gen.progress))}%` : '') }]
  }
  if (message?.videoAnalysisTask && states.has(message.videoAnalysisTask.status)) {
    const task = message.videoAnalysisTask
    return [...steps, { id: 'video-analysis', title: '分析视频', status: states.get(task.status), detail: text(task.error) }]
  }
  const action = message?.action || message?.canvasAction
  if (action && ['confirmation_required', 'awaiting_details', 'cancelled'].includes(action.status)) return [...steps, ...taskRows(action, 'action')]
  return steps
}
