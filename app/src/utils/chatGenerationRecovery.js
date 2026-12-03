const ACTIVE_GENERATION_STATUSES = new Set(['submitting', 'running'])
const LEGACY_TRANSIENT_TEXTS = new Set([
  '已确认，正在生成',
  '已确认，正在生成...',
  '已确认，正在生成…',
])
const CHAT_IMAGE_ACTION_TYPES = new Set(['ecommerce_image_generate', 'ecommerce_image_edit'])
const CHAT_IMAGE_ACTION_STATUSES = new Set([
  'confirmation_required', 'awaiting_details', 'submitting', 'submitted',
  'completed', 'partial', 'cancelled', 'failed', 'error', 'expired',
])
const CANVAS_LINK_FIELDS = [
  'projectId', 'frameId', 'operationNodeId', 'sourceNodeId', 'sourceNodeIds',
  'ownedNodeIds', 'cardId', 'cardIds', 'sourceCardIds', 'resultCardIds',
]

function hasCanvasLinks(value) {
  if (!value || typeof value !== 'object') return false
  return CANVAS_LINK_FIELDS.some(key => Array.isArray(value[key])
    ? value[key].some(item => item != null && String(item).trim() !== '')
    : value[key] != null && String(value[key]).trim() !== '')
}

function isStandaloneChatImageAction(action) {
  return action && typeof action === 'object' && !Array.isArray(action)
    && action.source === 'chat-image-action'
    && typeof action.id === 'string' && action.id.trim() !== ''
    && CHAT_IMAGE_ACTION_TYPES.has(action.type)
    && CHAT_IMAGE_ACTION_STATUSES.has(action.status)
    && !hasCanvasLinks(action)
    && !hasCanvasLinks(action.workspace)
    && !(Array.isArray(action.inputs) && action.inputs.some(hasCanvasLinks))
}

export const DETACHED_GENERATION_TEXT = '已停止等待；结果如已完成，可在共享素材资产库中查看。'

function ids(values) {
  return [...new Set((Array.isArray(values) ? values : []).filter(value => value != null && value !== ''))]
}

function isLegacyTransientText(value) {
  return LEGACY_TRANSIENT_TEXTS.has(String(value || '').trim())
}

export function recoverPersistedChatGenerations(messages, options = {}) {
  const pendingTasks = Array.isArray(options.pendingTasks) ? options.pendingTasks : []
  const availableCardIds = new Set(ids(options.availableCardIds).map(String))
  const pendingByTaskId = new Map()
  const pendingCardIds = new Set()
  const pendingChatOnlyTaskIds = new Set()

  for (const item of pendingTasks) {
    if (!item || item.taskId == null) continue
    pendingByTaskId.set(String(item.taskId), item.cardId)
    if (item.chatOnly === true) pendingChatOnlyTaskIds.add(String(item.taskId))
    if (item.cardId != null) pendingCardIds.add(String(item.cardId))
  }

  let changed = false
  let recovered = 0
  let detached = 0
  const restored = (Array.isArray(messages) ? messages : []).map((original) => {
    if (!original || typeof original !== 'object') return original
    const message = { ...original }
    const generation = original.generation && typeof original.generation === 'object'
      ? { ...original.generation }
      : null

    if (!generation) {
      const hadCanvasAction = Boolean(message.canvasAction)
      if (message.canvasAction) {
        message.canvasAction = null
        changed = true
        detached += 1
      }
      if (message.role === 'assistant' && !message.canvasAction && isLegacyTransientText(message.c)) {
        message.c = DETACHED_GENERATION_TEXT
        message.expr = 'affirm'
        changed = true
        detached += 1
      }
      // 当前任务卡与生成结果分属不同消息，缺少 generation 不代表它是旧画布动作。
      // 仅清除具有明确画布关联或缺少当前任务结构的旧动作，保留独立聊天任务历史。
      if (message.action && message.action.source === 'chat-image-action'
        && (hadCanvasAction || !isStandaloneChatImageAction(message.action))) {
        message.action = null
        if (!String(message.c || '').trim() || isLegacyTransientText(message.c)) message.c = DETACHED_GENERATION_TEXT
        message.expr = 'affirm'
        changed = true
        detached += 1
        return message
      }
      return message
    }

    const linkedSources = new Set(['assistant-composer', 'canvas-agent-action', 'chat-image-action'])
    if (!generation.chatOnly && linkedSources.has(String(generation.source || ''))) {
      message.canvasAction = null
      message.generation = null
      if (message.action?.source === 'chat-image-action') message.action = null
      if (!String(message.c || '').trim() || isLegacyTransientText(message.c)) message.c = DETACHED_GENERATION_TEXT
      message.expr = 'affirm'
      changed = true
      detached += 1
      return message
    }

    if (!ACTIVE_GENERATION_STATUSES.has(generation.status)) return message

    if (generation.chatOnly) {
      const taskIds = ids(generation.taskIds)
      const hasPendingChatTask = taskIds.some(taskId => pendingChatOnlyTaskIds.has(String(taskId)))
      if (hasPendingChatTask || (generation.source === 'chat-image-action' && String(generation.actionId || '').trim())) {
        generation.taskIds = taskIds
        message.generation = generation
        if (isLegacyTransientText(message.c)) message.c = ''
        return message
      }
      message.generation = null
      if (!String(message.c || '').trim() || isLegacyTransientText(message.c)) message.c = DETACHED_GENERATION_TEXT
      message.expr = 'affirm'
      changed = true
      detached += 1
      return message
    }

    generation.taskIds = ids(generation.taskIds)
    generation.cardIds = ids(generation.cardIds)
    const recoveredCardIds = generation.taskIds
      .map(taskId => pendingByTaskId.get(String(taskId)))
      .filter(cardId => cardId != null)
    generation.cardIds = ids([...generation.cardIds, ...recoveredCardIds])

    const hasAvailableCard = generation.cardIds.some(cardId => availableCardIds.has(String(cardId)))
    const hasPendingTask = generation.taskIds.some(taskId => pendingByTaskId.has(String(taskId)))
      || generation.cardIds.some(cardId => pendingCardIds.has(String(cardId)))

    if (hasAvailableCard || hasPendingTask) {
      generation.status = 'running'
      message.generation = generation
      if (isLegacyTransientText(message.c)) message.c = ''
      changed = true
      recovered += 1
      return message
    }

    message.generation = null
    if (!String(message.c || '').trim() || isLegacyTransientText(message.c)) {
      message.c = DETACHED_GENERATION_TEXT
    }
    message.expr = 'affirm'
    changed = true
    detached += 1
    return message
  })

  return { messages: restored, changed, recovered, detached }
}
