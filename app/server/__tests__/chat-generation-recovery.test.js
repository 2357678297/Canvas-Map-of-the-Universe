import { describe, expect, it } from 'vitest'
import { recoverPersistedChatGenerations, DETACHED_GENERATION_TEXT } from '../../src/utils/chatGenerationRecovery.js'
import { restoreLalangChatMessages } from '../../src/utils/lalang-chat-run.js'

const roundTrip = value => JSON.parse(JSON.stringify(value))
const action = (status, overrides = {}) => ({
  id: 'chat_action_123', source: 'chat-image-action', type: 'ecommerce_image_generate',
  mode: 'generate', status, title: '文字生图任务', instruction: '生成一张猴子的图片',
  modelId: 'gpt-image-2.5-c', ratio: 'auto', resolution: '1K', count: 1,
  inputs: [], requestId: 'request-1', messageId: 'assistant-1', userMessageId: 'user-1',
  ...overrides,
})
const message = (status, overrides = {}) => ({
  id: 'assistant-1', role: 'assistant', c: '已根据你的描述准备好图片生成任务。',
  status: 'completed', action: action(status), ...overrides,
})

function refresh(messages, options = {}) {
  const result = recoverPersistedChatGenerations(roundTrip(messages), options)
  return { ...result, messages: roundTrip(restoreLalangChatMessages(result.messages)) }
}

describe('chat task cards survive persistence and restore', () => {
  it.each(['confirmation_required', 'submitted', 'completed', 'cancelled', 'failed', 'error', 'awaiting_details'])(
    'preserves a standalone %s action through JSON round trips and repeated restores', status => {
      const original = message(status, { action: action(status, status === 'submitted' ? { taskId: 'task-1' } : {}) })
      const first = refresh([original])
      const second = refresh(first.messages)
      expect(first.messages[0]).toEqual(original)
      expect(first.changed).toBe(false)
      expect(first.detached).toBe(0)
      expect(second.messages).toEqual(first.messages)
      expect(second.changed).toBe(false)
      expect(original.action.status).toBe(status)
    },
  )

  it('keeps the submitted task on its original message beside the final generated images', () => {
    const messages = [
      { id: 'user-1', role: 'user', c: '生成一张猴子的图片' },
      message('submitted', { action: action('submitted', { taskId: 'task-1', jobId: 'job-1', actionId: 'chat_action_123' }) }),
      { id: 'user-2', role: 'user', c: '确认' },
      {
        id: 'assistant-2', role: 'assistant', status: 'completed', c: '图片生成完成',
        generation: {
          chatOnly: true, source: 'chat-image-action', status: 'completed', actionId: 'chat_action_123',
          taskIds: ['task-1'], cardIds: [], completedCount: 1,
          results: [{ id: 'asset-1', url: '/api/canvas/images/asset-1', previewUrl: '/api/canvas/images/asset-1', name: '猴子.png' }],
        },
      },
    ]
    const restored = refresh(messages)
    expect(restored.messages).toEqual(messages)
    expect(restored.messages[1].action.status).toBe('submitted')
    expect(restored.messages[3].generation.results).toHaveLength(1)
    expect(refresh(restored.messages).messages).toEqual(messages)
  })

  it('keeps editable image tasks and asset references without restoring canvas nodes', () => {
    const original = message('confirmation_required', {
      action: action('confirmation_required', {
        type: 'ecommerce_image_edit', mode: 'edit',
        inputs: [{ assetId: 'asset-1', name: 'product.png', url: '/api/canvas/images/asset-1', previewUrl: '/api/canvas/images/asset-1' }],
        sourceNodeIds: [], workspace: { status: 'draft', sourceNodeIds: [], resultCardIds: [] },
      }),
    })
    expect(refresh([original]).messages[0]).toEqual(original)
  })

  it('preserves the task card while restoring an interrupted streamed reply', () => {
    const original = message('confirmation_required', { status: 'streaming', activity: '正在回复' })
    const result = refresh([original])
    expect(result.messages[0]).toMatchObject({ status: 'interrupted', activity: '', action: original.action })
    expect(refresh(result.messages).messages).toEqual(result.messages)
  })

  it('keeps a standalone submitted task and its pending chat-only generation', () => {
    const owner = message('submitted', { action: action('submitted', { taskId: 'task-1' }) })
    const running = {
      id: 'assistant-2', role: 'assistant', status: 'completed', c: '',
      generation: { chatOnly: true, source: 'chat-image-action', status: 'running', taskIds: ['task-1'], cardIds: [], results: [] },
    }
    const options = { pendingTasks: [{ taskId: 'task-1', chatOnly: true, chatMessageId: 'assistant-2' }] }
    const restored = refresh([owner, running], options)
    expect(restored.messages).toEqual([owner, running])
    expect(refresh(restored.messages, options).messages).toEqual(restored.messages)
  })
})

describe('legacy canvas task migration remains detached', () => {
  it('retains a bound standalone running task for server recovery when browser pending storage is missing', () => {
    const original = {
      id: 'bound-task', role: 'assistant', c: '',
      generation: { chatOnly: true, source: 'chat-image-action', status: 'running', actionId: 'chat_action_existing', taskIds: ['task-existing'], cardIds: [], results: [] },
    }
    const result = refresh([original]);
    expect(result.messages[0]).toEqual(original);
    expect(result.detached).toBe(0);
    expect(refresh(result.messages).messages).toEqual(result.messages);
  })
  it.each([
    { workspace: { projectId: 'project-1', frameId: 'frame-1', operationNodeId: 'node-1', sourceNodeIds: ['node-2'], resultCardIds: ['card-1'] } },
    { sourceNodeIds: ['node-1'] },
    { cardIds: ['card-1'] },
    { inputs: [{ assetId: 'asset-1', sourceNodeId: 'node-1' }] },
  ])('removes actions with explicit canvas provenance: %j', legacyFields => {
    const original = message('submitted', { action: action('submitted', { type: 'ecommerce_image_edit', mode: 'fusion', ...legacyFields }) })
    const result = refresh([original], { availableCardIds: ['card-1'], pendingTasks: [{ taskId: 'task-1', cardId: 'card-1' }] })
    expect(result.messages[0].action).toBeNull()
    expect(result.messages[0].c).toBe(original.c)
    expect(result.detached).toBe(1)
    expect(refresh(result.messages).messages).toEqual(result.messages)
    expect(original.action).not.toBeNull()
  })

  it('still removes incomplete old action-only records and legacy transient text', () => {
    const original = { role: 'assistant', c: '已确认，正在生成', action: { id: 'old-action', source: 'chat-image-action' } }
    const result = recoverPersistedChatGenerations([original])
    expect(result.messages[0]).toMatchObject({ action: null, c: DETACHED_GENERATION_TEXT })
    expect(original.action.id).toBe('old-action')
  })

  it('detaches old canvasAction records even if their action resembles a current card', () => {
    const original = message('submitted', { canvasAction: { id: 'canvas-action-1' } })
    const result = refresh([original])
    expect(result.messages[0]).toMatchObject({ canvasAction: null, action: null })
    expect(refresh(result.messages).messages).toEqual(result.messages)
  })

  it('clears linked generations and actions together without reattaching on the next refresh', () => {
    const original = message('submitted', {
      generation: { source: 'chat-image-action', status: 'running', taskIds: ['task-1'], cardIds: ['card-1'] },
    })
    const options = { pendingTasks: [{ taskId: 'task-1', cardId: 'card-1' }], availableCardIds: ['card-1'] }
    const result = refresh([original], options)
    expect(result.messages[0]).toMatchObject({ generation: null, action: null, canvasAction: null })
    expect(refresh(result.messages, options).messages).toEqual(result.messages)
  })

  it('keeps the existing detached outcome for a chat-only task with no pending registration', () => {
    const original = {
      id: 'assistant-2', role: 'assistant', c: '',
      generation: { chatOnly: true, source: 'chat-image-action', status: 'running', taskIds: ['task-1'], cardIds: [] },
    }
    const result = refresh([original])
    expect(result.messages[0]).toMatchObject({ generation: null, c: DETACHED_GENERATION_TEXT })
    expect(refresh(result.messages).messages).toEqual(result.messages)
  })
})
