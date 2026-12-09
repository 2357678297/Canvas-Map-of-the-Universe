import fs from 'node:fs'
import crypto from 'node:crypto'
import { dirname, join } from 'node:path'
import { buildRouteTopology, isPubliclySelectableModel, publicModelLabel, RETIRED_MODEL_LABEL } from '../../shared/model-catalog.js'

const ACTION_TTL_MS = 30 * 60 * 1000
const MAX_CONTEXT_NODES = 80
const MAX_CONTEXT_LINKS = 160
const ACTION_TYPES = new Set(['prompt', 'storyboard', 'fusion', 'ai_edit', 'node_layout', 'save_memory', 'import'])

function atomicWrite(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(temp, file)
}

function userFileName(userId) {
  return crypto.createHash('sha256').update(String(userId || '')).digest('hex').slice(0, 32) + '.json'
}

function safeText(value, max = 1000) {
  return String(value || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max)
}

function nodeKind(node = {}) {
  const kind = safeText(node.kind || node.type, 60).toLowerCase()
  if (kind) return kind
  if (node._mime?.startsWith?.('video/')) return 'video'
  if (node._mime?.startsWith?.('image/') || node.assetId || node._imageId) return 'image'
  return 'node'
}

function sanitizeParams(value = {}) {
  const allowed = ['ratio', 'resolution', 'quality', 'count', 'cnt', 'duration', 'generateAudio', 'operation', 'editMode', 'outputKind']
  return Object.fromEntries(allowed
    .filter(key => value?.[key] !== undefined)
    .map(key => [key, typeof value[key] === 'string' ? safeText(value[key], 80) : value[key]]))
}

function normalizeActionOutputCount(value) {
  return Math.max(1, Math.min(4, Number(value) || 1))
}

function publicNode(node = {}) {
  const request = node._req && typeof node._req === 'object' ? node._req : {}
  const provenance = node.provenance && typeof node.provenance === 'object' ? node.provenance : {}
  return {
    id: String(node.id || ''),
    kind: nodeKind(node),
    title: safeText(node.title || node.name || node._filename || node.promptTitle, 120),
    prompt: safeText(node.promptText || request.prompt, 1800),
    modelLabel: '',
    params: sanitizeParams({ ...request, ...node, ...(provenance.params || {}) }),
    status: node.loading ? 'running' : node.error ? 'failed' : safeText(node.status || (node.url ? 'completed' : 'idle'), 40),
    error: safeText(node.error, 500),
    taskId: safeText(node._taskId || provenance.taskId, 160),
    groupId: safeText(node.groupId, 120),
    frameId: safeText(node.frameId, 120),
    assetId: safeText(node.assetId || node._imageId, 120),
    geometry: {
      x: Number(node.cx ?? node.x) || 0,
      y: Number(node.cy ?? node.y) || 0,
      width: Number(node.cw ?? node.w) || 0,
      height: Number(node.ch ?? node.h) || 0,
    },
    provenance: {
      sourceNodeIds: Array.isArray(provenance.sourceNodeIds) ? provenance.sourceNodeIds.map(String).slice(0, 20) : [],
      promptVersion: Number(provenance.promptVersion || 0) || 0,
      actualCredits: Number.isFinite(Number(provenance.actualCredits)) ? Number(provenance.actualCredits) : null,
      taskId: safeText(provenance.taskId || node._taskId, 160),
    },
  }
}

function publicLink(link = {}) {
  return {
    id: String(link.id || ''),
    from: String(link.from || ''),
    to: String(link.to || ''),
    role: safeText(link.role || link.kind || 'reference_image', 60),
    order: Number(link.order || 0) || 0,
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function sanitizeRouteAttempt(attempt = {}, provider = '') {
  return {
    provider: safeText(provider, 100),
    status: safeText(attempt.status || (attempt.ok ? 'success' : 'failed'), 40),
    error: safeText(attempt.errorMessage || attempt.error || attempt.message, 300),
  }
}

export function createCanvasAgentService({ dataDir, projectService, now = () => Date.now() }) {
  const actionRoot = join(dataDir, 'canvas-agent-actions')
  const jobsFile = join(dataDir, 'jobs.json')
  const modelsFile = join(dataDir, 'models.json')
  const connectionsFile = join(dataDir, 'provider-connections.json')
  const routesFile = join(dataDir, 'route-groups.json')

  // 当前公开模型目录（用户可见名称唯一权威）。历史/删除/停用/隐藏模型统一映射为"已下线模型"。
  function currentModelCatalog() {
    const models = readJson(modelsFile, {})
    const connections = readJson(connectionsFile, { schemaVersion: 1, connections: {} })
    const routes = readJson(routesFile, { schemaVersion: 1, bindings: {}, groups: {} })
    const topology = buildRouteTopology(routes.bindings || {}, routes.groups || {})
    const catalog = {}
    for (const [id, model] of Object.entries(models)) {
      if (isPubliclySelectableModel(id, model, topology)) catalog[id] = publicModelLabel(id, model)
    }
    return catalog
  }

  function modelDisplayLabel(modelId) {
    const key = safeText(modelId, 100)
    if (!key) return ''
    const catalog = currentModelCatalog()
    return catalog[key] || RETIRED_MODEL_LABEL
  }

  // 路由候选的供应商展示名：优先 providerLabel；否则把 providerId 映射到公开目录名称，
  // 目录不存在的供应商标识仅作脱敏文本保留，绝不回退到内部模型 ID。
  function routeProviderLabel(attempt = {}) {
    const explicit = safeText(attempt.providerLabel, 100)
    if (explicit) return explicit
    const raw = safeText(attempt.providerId || attempt.provider, 100)
    if (!raw) return ''
    const catalog = currentModelCatalog()
    return catalog[raw] || raw
  }

  function annotateNode(node) {
    const pub = publicNode(node)
    const request = node._req && typeof node._req === 'object' ? node._req : {}
    const provenance = node.provenance && typeof node.provenance === 'object' ? node.provenance : {}
    const modelId = safeText(node.modelId || request.modelId || provenance.modelId, 100)
    return { ...pub, modelLabel: modelId ? modelDisplayLabel(modelId) : '' }
  }

  function actionFile(userId) {
    return join(actionRoot, userFileName(userId))
  }

  function readActions(userId) {
    const data = readJson(actionFile(userId), { actions: [] })
    return (Array.isArray(data.actions) ? data.actions : []).filter(action => Number(action.expiresAt || 0) > now())
  }

  function writeActions(userId, actions) {
    atomicWrite(actionFile(userId), { version: 1, actions: actions.slice(-40) })
  }

  async function readContext(userId, request = {}) {
    const projectId = safeText(request.projectId, 160)
    if (!projectId) return null
    const project = await projectService.get(userId, projectId)
    if (!project) {
      const error = new Error('当前画布项目不存在或无权访问')
      error.statusCode = 404
      throw error
    }
    const document = project.document || {}
    const nodes = Array.isArray(document.nodes) ? document.nodes : []
    const nodeById = new Map(nodes.map(node => [String(node?.id), node]))
    const requestedIds = [...new Set((request.nodeIds || []).map(String))]
    let scopedIds = requestedIds.filter(id => nodeById.has(id))
    const frameId = safeText(request.frameId, 160)
    const groupId = safeText(request.groupId, 160)
    const frame = (document.frames || []).find(item => String(item?.id || '') === frameId)
    const group = (document.groups || []).find(item => String(item?.id || '') === groupId)
    if (frameId && frame?.agentScope !== false) scopedIds = nodes.filter(node => String(node?.frameId || '') === frameId).map(node => String(node.id))
    else if (groupId && group?.agentScope !== false) scopedIds = nodes.filter(node => String(node?.groupId || '') === groupId).map(node => String(node.id))
    else if (request.scope === 'project' && !scopedIds.length) scopedIds = nodes.map(node => String(node.id))
    if (!scopedIds.length && nodes.length === 1) scopedIds = [String(nodes[0].id)]
    scopedIds = scopedIds.slice(0, MAX_CONTEXT_NODES)
    const scopedSet = new Set(scopedIds)
    const links = (Array.isArray(document.links) ? document.links : [])
      .filter(link => scopedSet.has(String(link?.from)) || scopedSet.has(String(link?.to)))
      .slice(0, MAX_CONTEXT_LINKS)
    const relatedIds = new Set(scopedIds)
    for (const link of links) {
      relatedIds.add(String(link.from))
      relatedIds.add(String(link.to))
    }
    const contextNodes = nodes.filter(node => relatedIds.has(String(node?.id))).slice(0, MAX_CONTEXT_NODES)
    const taskIds = new Set(contextNodes.map(node => safeText(node?._taskId || node?.provenance?.taskId, 160)).filter(Boolean))
    const rawJobs = readJson(jobsFile, [])
    const jobs = (Array.isArray(rawJobs) ? rawJobs : rawJobs.jobs || [])
      .filter(job => String(job?.userId || job?.user_id || '') === String(userId) && taskIds.has(String(job?.id || job?.taskId || job?.jobId || '')))
      .slice(-12)
      .map(job => ({
        taskId: safeText(job.id || job.taskId || job.jobId, 160),
        status: safeText(job.status, 40),
        error: safeText(job.errorZh || job.errorMessage || job.error, 500),
        routeCandidates: (job.routeAttempts || job.attempts || []).map(attempt => sanitizeRouteAttempt(attempt, routeProviderLabel(attempt))).slice(0, 12),
      }))
    const projectMemory = Array.isArray(document.projectMemory)
      ? document.projectMemory.map(item => ({ id: safeText(item.id, 100), key: safeText(item.key || item.type, 80), value: safeText(item.value, 500) })).slice(0, 40)
      : []
    return {
      project: { id: project.id, name: safeText(project.name, 120), revision: Number(project.revision || 1) },
      scope: frameId ? 'frame' : groupId ? 'group' : scopedIds.length ? 'selection' : 'project',
      scopeId: frameId || groupId || '',
      nodes: contextNodes.map(annotateNode),
      links: links.map(publicLink),
      groups: (Array.isArray(document.groups) ? document.groups : []).filter(item => !groupId || String(item?.id) === groupId).slice(0, 20).map(item => ({ id: safeText(item.id, 160), title: safeText(item.title, 120), agentScope: item.agentScope !== false })),
      frames: (Array.isArray(document.frames) ? document.frames : []).filter(item => !frameId || String(item?.id) === frameId).slice(0, 20).map(item => ({ id: safeText(item.id, 160), title: safeText(item.title, 120), agentScope: item.agentScope !== false, width: Number(item.w) || 0, height: Number(item.h) || 0 })),
      projectMemory,
      tasks: jobs,
    }
  }

  function formatContextForPrompt(context) {
    if (!context) return ''
    const catalog = currentModelCatalog()
    const catalogLine = Object.keys(catalog).length
      ? `当前可用的公开模型名称（只允许使用这里的模型名，不得从内部 ID、历史对话或知识库猜供应商或模型名）：${Object.entries(catalog).map(([id, label]) => `${id}（${label}）`).join('、')}`
      : '当前未配置可用模型，不得编造任何模型名称。'
    return [
      '你现在是当前画布的副驾驶，只能依据以下经过权限裁剪的当前用户项目上下文回答。',
      '不要声称读取了其他用户、后台日志、密钥、供应商配置、发布记录或维修能力。',
      '不要向用户输出内部思考过程、推理草稿或工具调用过程，只给结论、必要说明和可执行建议。',
      '任何修改画布、删除、批量改线或创建费用任务都必须先给出变更预览，等待用户确认；不要描述为已经执行。',
      '优先围绕当前选区给出一条可执行建议。',
      catalogLine,
      JSON.stringify(context),
    ].join('\n')
  }

  function suggest(context) {
    const nodes = context?.nodes || []
    const images = nodes.filter(node => node.kind === 'image')
    const videos = nodes.filter(node => node.kind === 'video')
    const prompts = nodes.filter(node => node.kind === 'prompt')
    const failed = nodes.find(node => node.status === 'failed')
    if (failed) return { type: 'trace', title: '解释失败并检查输入', detail: `${failed.title || '当前任务'}存在失败状态，可查看输入、模型、参数和脱敏候选路由。`, automatic: true }
    if (images.length >= 2) return { type: 'fusion', title: '创建多图融合编排', detail: `已选 ${images.length} 张图片，可先明确主体、场景、角色与风格，再创建融合节点。`, automatic: true }
    if (videos.length) return { type: 'storyboard', title: '补充首帧与镜头描述', detail: '当前包含视频素材，建议建立首帧、尾帧或镜头脚本关系后再生成。', automatic: true }
    if (images.length === 1) return { type: 'prompt', title: '从选中图片生成提示词卡', detail: '可读取图片作为参考图，创建可编辑提示词与生成配置。', automatic: true }
    if (prompts.length && !context.links.some(link => link.to === prompts[0].id)) return { type: 'prompt', title: '为提示词补充参考素材', detail: '当前提示词没有具名输入，可连接参考图、角色或风格素材。', automatic: true }
    return { type: 'prompt', title: '先选择节点或组框', detail: '选择素材后，浪浪会只读取该范围并给出一条可执行建议。', automatic: true }
  }

  function activeModelId(requested) {
    const models = readJson(modelsFile, {})
    const id = safeText(requested, 100)
    const model = Array.isArray(models)
      ? models.find(item => String(item?.id || '') === id)
      : models?.[id]
    if (!id || !model) return ''
    const connections = readJson(connectionsFile, { schemaVersion: 1, connections: {} })
    const routes = readJson(routesFile, { schemaVersion: 1, bindings: {}, groups: {} })
    const topology = buildRouteTopology(routes.bindings || {}, routes.groups || {})
    if (!isPubliclySelectableModel(id, model, topology)) return ''
    if (!['generate', 'cross-border', 'domestic'].includes(String(model.role || 'generate').trim().toLowerCase())) return ''
    return id
  }

  async function updateAction(userId, actionId, input = {}) {
    const actions = readActions(userId)
    const index = actions.findIndex(action => action.id === String(actionId || ''))
    if (index < 0) throw new Error('画布动作不存在或已过期')
    const action = actions[index]
    if (action.status !== 'confirmation_required') throw new Error('只有待确认任务可以修改')
    const project = await projectService.get(userId, action.projectId)
    if (!project) throw new Error('当前画布项目不存在或无权访问')
    if (Number(project.revision) !== Number(action.baseRevision)) {
      const error = new Error('画布已发生变化，请重新生成建议后修改')
      error.code = 'REVISION_CONFLICT'
      error.statusCode = 409
      throw error
    }

    if (input.modelId !== undefined) {
      const modelId = activeModelId(input.modelId)
      if (!modelId) throw new Error('所选图片生成模型不可用，请重新选择')
      action.modelId = modelId
      action.preview = { ...(action.preview || {}), modelId }
    }

    if (input.sourceNodeIds !== undefined) {
      const available = new Set((project.document?.nodes || []).map(node => String(node?.id || '')).filter(Boolean))
      const sourceNodeIds = [...new Set((Array.isArray(input.sourceNodeIds) ? input.sourceNodeIds : []).map(String))]
        .filter(id => available.has(id))
        .slice(0, 20)
      if (!sourceNodeIds.length && !['prompt', 'storyboard', 'save_memory'].includes(action.type)) {
        throw new Error('当前任务至少需要一个上下文素材')
      }
      action.sourceNodeIds = sourceNodeIds
      action.preview = {
        ...(action.preview || {}),
        sourceCount: sourceNodeIds.length,
        createLinkCount: sourceNodeIds.length * action.targetNodeIds.length,
      }
    }

    if (input.params && typeof input.params === 'object') {
      const nextParams = sanitizeParams(input.params)
      action.params = { ...(action.params || {}), ...nextParams }
      if (input.params.ratio !== undefined) {
        const ratio = safeText(input.params.ratio, 20)
        action.params.ratio = ratio
        action.prompts = action.prompts.map(prompt => ({ ...prompt, ratio }))
      }
      if (input.params.resolution !== undefined) {
        const resolution = safeText(input.params.resolution, 20)
        action.params.resolution = resolution
        action.prompts = action.prompts.map(prompt => ({ ...prompt, resolution }))
      }
      if (input.params.quality !== undefined) action.params.quality = safeText(input.params.quality, 20)
      if (input.params.cnt !== undefined) {
        const cnt = normalizeActionOutputCount(input.params.cnt)
        action.params.cnt = cnt
        action.prompts = action.prompts.map(prompt => ({ ...prompt, count: cnt }))
      }
      if (action.prompts.length) {
        action.params.count = action.prompts.length
        action.params.cnt = normalizeActionOutputCount(action.params.cnt ?? action.prompts[0]?.count)
      }
      action.preview = {
        ...(action.preview || {}),
        createNodeCount: action.targetNodeIds.length,
        outputCount: action.prompts.length
          ? action.prompts.reduce((total, prompt) => total + normalizeActionOutputCount(prompt.count), 0)
          : normalizeActionOutputCount(action.params.cnt ?? action.params.count),
      }
    }
    if (input.estimatedCredits !== undefined) {
      action.estimatedCredits = Math.max(0, Number(input.estimatedCredits || 0) || 0)
      action.preview = { ...(action.preview || {}), estimatedCredits: action.estimatedCredits }
    }
    action.updatedAt = now()
    actions[index] = action
    writeActions(userId, actions)
    return { ...action, userId: undefined }
  }

  async function draftAction(userId, input = {}) {
    const context = await readContext(userId, input)
    if (input.revision != null && Number(input.revision) !== Number(context.project.revision)) {
      const error = new Error('画布已发生变化，请重新读取后再创建动作')
      error.code = 'REVISION_CONFLICT'
      error.statusCode = 409
      throw error
    }
    const type = safeText(input.type, 40)
    if (!ACTION_TYPES.has(type)) throw new Error('不支持的画布动作')
    const available = new Set(context.nodes.map(node => node.id))
    const sourceNodeIds = [...new Set((input.sourceNodeIds || input.nodeIds || []).map(String))].filter(id => available.has(id)).slice(0, 20)
    if (!sourceNodeIds.length && !['prompt', 'storyboard', 'save_memory'].includes(type)) throw new Error('当前作用域没有可用素材')
    const prompts = (Array.isArray(input.prompts) ? input.prompts : [])
      .slice(0, 20)
      .map((prompt, index) => ({
        nodeId: `agent_node_${crypto.randomUUID()}`,
        text: safeText(prompt?.text || prompt, 4000),
        ratio: safeText(prompt?.ratio || input.ratio || '1:1', 20),
        resolution: safeText(prompt?.resolution || input.resolution || '1K', 20),
        count: Math.max(1, Math.min(4, Number(prompt?.count || input.count || 1) || 1)),
        index,
      }))
      .filter(prompt => prompt.text)
    const targetNodeIds = type === 'save_memory'
      ? []
      : prompts.length
      ? prompts.map(prompt => prompt.nodeId)
      : [`agent_node_${crypto.randomUUID()}`]
    const modelId = activeModelId(input.modelId)
    const params = sanitizeParams(input.params || input)
    if (prompts.length) {
      params.count = prompts.length
      params.cnt = normalizeActionOutputCount(params.cnt ?? prompts[0]?.count)
    }
    const action = {
      id: `canvas_action_${crypto.randomUUID()}`,
      userId: String(userId),
      projectId: context.project.id,
      baseRevision: context.project.revision,
      type,
      source: input.source === 'canvas' ? 'canvas' : 'lalang',
      requestId: safeText(input.requestId, 160),
      messageId: safeText(input.messageId, 160),
      userMessageId: safeText(input.userMessageId, 160),
      status: 'confirmation_required',
      defaultSubmit: input.defaultSubmit === true,
      sourceNodeIds,
      targetNodeIds,
      prompts,
      instruction: safeText(input.instruction, 3000),
      modelId,
      params,
      estimatedCredits: Math.max(0, Number(input.estimatedCredits || 0) || 0),
      linkRole: safeText(input.linkRole || (type === 'storyboard' ? 'shot_script' : type === 'ai_edit' ? 'edit_source' : type === 'import' ? 'import-input' : 'reference_image'), 60),
      memory: type === 'save_memory' ? { id: `memory_${crypto.randomUUID()}`, key: safeText(input.memory?.key, 80), value: safeText(input.memory?.value, 500) } : null,
      preview: {
        title: type === 'fusion' ? '创建多图融合节点' : type === 'ai_edit' ? '创建 AI 编辑节点' : type === 'storyboard' ? '创建分镜提示词节点' : type === 'save_memory' ? '保存项目设定' : type === 'import' ? '创建图片拆解节点' : '创建提示词节点',
        createNodeCount: targetNodeIds.length,
        createLinkCount: sourceNodeIds.length * targetNodeIds.length,
        sourceCount: sourceNodeIds.length,
        modelId,
        estimatedCredits: Math.max(0, Number(input.estimatedCredits || 0) || 0),
        outputCount: prompts.length
          ? prompts.reduce((total, prompt) => total + normalizeActionOutputCount(prompt.count), 0)
          : normalizeActionOutputCount(params.cnt ?? params.count),
      },
      createdAt: now(),
      updatedAt: now(),
      expiresAt: now() + ACTION_TTL_MS,
    }
    if (['prompt', 'storyboard'].includes(type) && !action.prompts.length) throw new Error('没有可创建的提示词内容')
    const actions = readActions(userId)
    actions.push(action)
    writeActions(userId, actions)
    return { ...action, userId: undefined }
  }

  async function confirmAction(userId, actionId, input = {}) {
    const actions = readActions(userId)
    const index = actions.findIndex(action => action.id === String(actionId || ''))
    if (index < 0) throw new Error('画布动作不存在或已过期')
    const action = actions[index]
    if (action.status === 'cancelled') throw new Error('画布动作已取消')
    if (action.status === 'confirmed') {
      return { action: { ...action, userId: undefined }, reused: true }
    }
    const project = await projectService.get(userId, action.projectId)
    if (!project) throw new Error('当前画布项目不存在或无权访问')
    if (Number(project.revision) !== Number(action.baseRevision)) {
      const error = new Error('画布已发生变化，请重新生成建议后确认')
      error.code = 'REVISION_CONFLICT'
      error.statusCode = 409
      throw error
    }
    action.status = 'confirmed'
    action.submitAuthorized = input.submit === true
    action.updatedAt = now()
    actions[index] = action
    writeActions(userId, actions)
    return { action: { ...action, userId: undefined }, reused: false }
  }

  function cancelAction(userId, actionId) {
    const actions = readActions(userId)
    const index = actions.findIndex(action => action.id === String(actionId || ''))
    if (index < 0) throw new Error('画布动作不存在或已过期')
    actions[index] = { ...actions[index], status: 'cancelled', updatedAt: now() }
    writeActions(userId, actions)
    return { id: actions[index].id, status: actions[index].status }
  }

  return { readContext, formatContextForPrompt, suggest, draftAction, updateAction, confirmAction, cancelAction }
}
