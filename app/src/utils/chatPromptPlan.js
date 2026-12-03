const ASSIGNABLE_TAG = /主图|详情页?|海报|封面|场景图?|小红书|公众号|banner|poster|cover|story/i
const VISUAL_TERMS = /背景|光影|灯光|构图|画面|主体|产品|包装|标题|副标题|文案|排版|字体|色彩|色调|风格|氛围|镜头|景深|材质|质感|描边|留白|安全区|居中|特写|视觉/gi
const SUPPORTED_RATIOS = ['21:9', '16:9', '9:16', '5:4', '4:5', '4:3', '3:4', '3:2', '2:3', '1:1']
const PROMPT_PLAN_INTENT = /提示词|生图|生成(?:图片|图像|画面)|画布|主图|详情页?|海报|封面|场景图?|参考图|融合|镜头(?:脚本|方案)?|图生图|文生图/i

/** Only visible conversation context can authorize a prompt-plan action card. */
export function hasPromptPlanIntent(text) {
  const visible = String(text || '')
    .replace(/```walangx-prompts\s*[\s\S]*?```/gi, '')
    .trim()
  return PROMPT_PLAN_INTENT.test(visible)
}

function explicitRatio(text) {
  const normalized = String(text || '').replace(/：/g, ':').replace(/\s+/g, '')
  return SUPPORTED_RATIOS.find((ratio) => normalized.includes(ratio)) || undefined
}

function isImageFile(file) {
  if (!file) return false
  const name = String(file.name || '')
  const type = String(file.type || '')
  const url = String(file.url || '')
  return !!url && (
    type.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(name) ||
    /^data:image\//i.test(url) ||
    /^blob:/i.test(url)
  )
}

function pairedUserMessage(messages, fromMsg) {
  const list = Array.isArray(messages) ? messages : []
  const parentMessageId = String(fromMsg?.parentMessageId || '')
  if (parentMessageId) {
    const exact = list.find((message) => (
      message?.role === 'user' && String(message?.id || '') === parentMessageId
    ))
    if (exact) return exact
  }

  let start = fromMsg ? list.indexOf(fromMsg) : -1
  if (start < 0 && fromMsg) {
    const needle = String(fromMsg.c || fromMsg.content || '').slice(0, 80)
    start = list.findIndex((message) => (
      message?.role === 'assistant' &&
      String(message.c || message.content || '').slice(0, 80) === needle
    ))
  }
  if (start < 0) start = list.length
  for (let index = start - 1; index >= 0; index--) {
    if (list[index]?.role === 'user') return list[index]
  }
  return null
}

/** Return image attachments from only the user turn paired with this reply. */
export function collectNearestUserImageFiles(messages, fromMsg) {
  const message = pairedUserMessage(messages, fromMsg)
  return (message?.files || [])
    .filter(isImageFile)
    .map((file) => ({
      name: String(file.name || ''),
      type: String(file.type || ''),
      url: String(file.url || ''),
    }))
}

/** Return only the canvas references snapshotted on the paired user turn. */
export function collectNearestUserCanvasSourceIds(messages, fromMsg) {
  const message = pairedUserMessage(messages, fromMsg)
  return [...new Set((Array.isArray(message?.canvasSourceNodeIds) ? message.canvasSourceNodeIds : [])
    .map((id) => String(id || '').trim())
    .filter(Boolean))]
    .slice(0, 20)
}

/** Chat reference cards are disposable; an errored persisted one cannot recover. */
export function isStalePersistedChatRef(card) {
  if (card?._source !== 'chat-ref') return false
  const url = String(card.url || '')
  return !url || url.startsWith('blob:') || !!card.error
}

/**
 * Recover one complete image prompt from Agent replies that use a numbered
 * visual tag but omit the optional walangx-prompts machine block.
 */
export function extractSingleTaggedVisualPrompt(text) {
  const raw = String(text || '').replace(/\r\n?/g, '\n').trim()
  if (!raw) return null

  const tagRe = /(?:^|\n)\s*((?:【[^\n】]{1,40}】|\[[^\n\]]{1,60}\])(?:\s*(?:【[^\n】]{1,24}】|\[[^\n\]]{1,24}\])){0,3})\s*(?=\n|$)/g
  const tags = []
  let match
  while ((match = tagRe.exec(raw)) !== null) {
    const title = String(match[1] || '').trim()
    if (!ASSIGNABLE_TAG.test(title) || !/[\[【]\s*0*[1-9]\d?\s*[\]】]/.test(title)) continue
    tags.push({ index: match.index + (match[0].startsWith('\n') ? 1 : 0), title })
  }
  if (tags.length !== 1) return null

  let prompt = raw.slice(tags[0].index).trim()
  const footer = prompt.search(/\n\s*(?:你可以直接|如果需要|若需|接下来|下一步|请点击|点下方|分配到画布|以上为)/)
  if (footer > 0) prompt = prompt.slice(0, footer).trim()

  const body = prompt.replace(/^\s*(?:【[^\n】]{1,40}】|\[[^\n\]]{1,60}\])(?:\s*(?:【[^\n】]{1,24}】|\[[^\n\]]{1,24}\])){0,3}\s*/, '').trim()
  const visualHits = body.match(VISUAL_TERMS)?.length || 0
  if (body.length < 80 || visualHits < 2) return null

  return {
    text: prompt,
    // Replies often state the requested ratio in the intro/footer rather than
    // repeating it inside the numbered prompt body.
    ratio: explicitRatio(prompt) || explicitRatio(raw),
  }
}

const CANVAS_CONFIRM_COMMANDS = new Set(['确认', '确认执行', '执行任务', '开始生成'])
const CANVAS_CANCEL_COMMANDS = new Set(['取消', '取消任务', '不要了', '停止执行'])
const CANVAS_CONFIRMATION_REQUEST = /是否|要不要|确认|可以吗|好吗|同意吗/
const CANVAS_ACTION_TERM = /创建|生成|执行/
const CANVAS_DEFAULT_SUBMIT = /创建并执行|确认并生成|开始生成|执行任务/
const CANVAS_PENDING_STATUS = 'confirmation_required'

/** Exact user command routing for a pending canvas action card. */
export function classifyCanvasActionCommand(text) {
  const trimmed = String(text || '').trim()
  if (CANVAS_CONFIRM_COMMANDS.has(trimmed)) return 'confirm'
  if (CANVAS_CANCEL_COMMANDS.has(trimmed)) return 'cancel'
  return null
}

/** True only when a reply asks for confirmation and names a canvas action. */
export function assistantReplyRequestsCanvasConfirmation(reply) {
  const text = String(reply || '')
  return CANVAS_CONFIRMATION_REQUEST.test(text) && CANVAS_ACTION_TERM.test(text)
}

/** True when a reply phrases the action as a combined one-step submission. */
export function inferCanvasActionDefaultSubmit(reply) {
  return CANVAS_DEFAULT_SUBMIT.test(String(reply || ''))
}

/** Resolve the newest still-pending canvas confirmation, current action first. */
export function resolvePendingCanvasAction(currentAction, messages, now = Date.now()) {
  if (currentAction?.status === CANVAS_PENDING_STATUS) {
    const currentExpiry = currentAction.expiresAt
    if (currentExpiry == null || currentExpiry > now) return currentAction
  }
  const list = Array.isArray(messages) ? messages : []
  for (let index = list.length - 1; index >= 0; index--) {
    const action = list[index]?.canvasAction
    if (action?.status !== CANVAS_PENDING_STATUS) continue
    const expiresAt = action.expiresAt
    if (expiresAt == null || expiresAt > now) return action
  }
  return null
}

/** Locate only the chat message that owns this action; never guess by position. */
export function findCanvasActionMessage(messages, action) {
  if (!action) return null
  const list = Array.isArray(messages) ? messages : []
  const messageId = String(action.messageId || '')
  if (messageId) {
    const exact = list.find(message => String(message?.id || '') === messageId)
    if (exact && (!exact.canvasAction?.id || String(exact.canvasAction.id) === String(action.id || ''))) return exact
  }
  const actionId = String(action.id || '')
  if (!actionId) return null
  return list.find(message => String(message?.canvasAction?.id || '') === actionId) || null
}
