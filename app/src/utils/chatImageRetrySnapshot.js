export function storedCanvasImageId(value) {
  const source = String(value || '')
  const match = source.match(/\/api\/canvas\/images\/([a-zA-Z0-9_-]+)/i)
  return match ? match[1] : ''
}

export function resolveRetryAction(messages, generation, ownerIndex) {
  const list = Array.isArray(messages) ? messages : []
  const actionId = String(generation?.actionId || '')
  const exact = list.find(message => String(message?.action?.id || message?.action?.actionId || '') === actionId)
  if (exact?.action) return exact.action
  const before = list.slice(0, ownerIndex >= 0 ? ownerIndex : list.length)
  return [...before].reverse().find(message => message?.action?.source === 'chat-image-action' && Array.isArray(message.action.inputs) && message.action.inputs.length)?.action || null
}

export function retryActionAssetIds(action) {
  return [...new Set((Array.isArray(action?.inputs) ? action.inputs : [])
    .map(input => storedCanvasImageId(input?.previewUrl || input?.url || ''))
    .filter(Boolean))]
}

export function prioritizeRetryAssetIds(action, fallbackAssetIds = []) {
  const actionAssetIds = retryActionAssetIds(action)
  if (actionAssetIds.length) return actionAssetIds
  return [...new Set((Array.isArray(fallbackAssetIds) ? fallbackAssetIds : [])
    .map(value => String(value || ''))
    .filter(Boolean))]
}

const chatActionId = action => String(action?.id || action?.actionId || '')
const isTaskPlaceholder = message => message?.role === 'assistant'
  && !message.action && !message.generation && !message.canvasAction
  && /(?:准备|确认).*(?:生成|图片|编辑).*任务|(?:生成|图片|编辑).*任务.*(?:确认|卡片)/s.test(String(message.c || ''))

function matchesActionRequest(request, action) {
  const instruction = String(action?.instruction || '').trim()
  const text = String(request || '').trim()
  return Boolean(text && (instruction === text || instruction.startsWith(`${text}\n`)))
}

function placeholderMatchesAction(messages, index, action) {
  const retainedId = String(messages[index]?.chatImageActionId || '')
  if (retainedId && retainedId !== chatActionId(action)) return false
  const user = [...messages.slice(0, index)].reverse().find(message => message?.role === 'user')
  return matchesActionRequest(user?.c, action)
}

export function missingChatImageActionIds(messages) {
  const list = Array.isArray(messages) ? messages : []
  const present = new Set(list.map(message => chatActionId(message?.action)).filter(Boolean))
  return [...new Set(list.flatMap(message => [
    message?.chatImageActionId,
    message?.generation?.chatOnly && message.generation.source === 'chat-image-action' ? message.generation.actionId : '',
  ]).map(value => String(value || '')).filter(id => id && !present.has(id)))].slice(-50)
}

export function hasMissingChatTaskPlaceholder(messages) {
  return (Array.isArray(messages) ? messages : []).some(isTaskPlaceholder)
}

// Recover only a card whose server identity or preceding user request matches.
// Reading metadata never replays confirmation or creates a generation.
export function restoreMissingChatImageActionCards(messages, actions = []) {
  const list = (Array.isArray(messages) ? messages : []).slice()
  const restoredIds = []
  for (const action of actions) {
    const id = chatActionId(action)
    if (!id || action?.source !== 'chat-image-action'
      || !['ecommerce_image_generate', 'ecommerce_image_edit'].includes(action.type)
      || list.some(message => chatActionId(message?.action) === id)) continue
    let target = list.findIndex(message => message?.role === 'assistant' && !message.action
      && !message.generation && !message.canvasAction && String(message.chatImageActionId || '') === id)
    if (target < 0) {
      const generationIndex = list.findIndex(message => message?.generation?.chatOnly
        && message.generation.source === 'chat-image-action' && String(message.generation.actionId || '') === id)
      if (generationIndex >= 0) {
        for (let index = generationIndex - 1; index >= 0; index--) {
          if (list[index]?.generation?.chatOnly) break
          if (isTaskPlaceholder(list[index]) && placeholderMatchesAction(list, index, action)) { target = index; break }
          // Do not pass the creation request and attach to an older same-prompt task.
          if (list[index]?.role === 'user' && matchesActionRequest(list[index].c, action)) break
        }
      } else {
        const instruction = String(action.instruction || '').trim()
        if (!instruction) continue
        for (let index = list.length - 1; index >= 0; index--) {
          if (list[index]?.generation?.chatOnly) break
          if (isTaskPlaceholder(list[index]) && placeholderMatchesAction(list, index, action)) { target = index; break }
          if (list[index]?.role === 'user' && matchesActionRequest(list[index].c, action)) break
        }
      }
    }
    if (target < 0) continue
    list[target] = { ...list[target], action: { ...action }, chatImageActionId: id }
    restoredIds.push(id)
  }
  return { messages: list, restoredIds }
}

export function canApplyRecoveredChatImageAction(messages, original, restored) {
  const id = chatActionId(restored?.action)
  return Boolean(id && messages.includes(original) && !original.action
    && !original.generation && !original.canvasAction
    && (!original.chatImageActionId || String(original.chatImageActionId) === id)
    && !messages.some(message => chatActionId(message?.action) === id))
}
