import { describe, expect, it } from 'vitest'
import { missingChatImageActionIds, hasMissingChatTaskPlaceholder, restoreMissingChatImageActionCards, canApplyRecoveredChatImageAction } from '../../src/utils/chatImageRetrySnapshot.js'
import { recoverPersistedChatGenerations } from '../../src/utils/chatGenerationRecovery.js'

const action = { id: 'task-action', source: 'chat-image-action', type: 'ecommerce_image_generate', status: 'submitted', instruction: '生成一张猴子的图片', modelId: 'image-model', ratio: '1:1', resolution: '1K', count: 1 }
const placeholder = { id: 'draft-message', role: 'assistant', c: '已根据你的描述准备好图片生成任务，点击卡片「确认生成」。', action: null }
const completed = { id: 'result-message', role: 'assistant', c: '', generation: { chatOnly: true, source: 'chat-image-action', status: 'completed', actionId: action.id, taskIds: ['job-1'], results: [{ id: 'image-1', url: '/image-1.png' }] } }

describe('previously deleted chat task card history', () => {
  it('restores the card before its completed generation from the exact server action', () => {
    const messages = [{ role: 'user', c: action.instruction }, placeholder, { role: 'user', c: '确认' }, completed]
    expect(missingChatImageActionIds(messages)).toEqual([action.id])
    const restored = restoreMissingChatImageActionCards(messages, [action])
    expect(restored.messages[1].action).toEqual(action)
    expect(restored.messages[3]).toBe(completed)
    expect(messages[1].action).toBeNull()
    const persisted = JSON.parse(JSON.stringify(restored.messages))
    expect(recoverPersistedChatGenerations(persisted).messages[1].action).toEqual(action)
    expect(restoreMissingChatImageActionCards(persisted, [action]).restoredIds).toEqual([])
  })

  it('recovers a lost current draft only when its preceding user request matches', () => {
    const draft = { ...action, status: 'confirmation_required' }
    const messages = [{ role: 'user', c: action.instruction }, placeholder]
    expect(hasMissingChatTaskPlaceholder(messages)).toBe(true)
    expect(restoreMissingChatImageActionCards(messages, [draft]).messages[1].action).toEqual(draft)
    expect(restoreMissingChatImageActionCards([{ role: 'user', c: '画一只猫' }, placeholder], [draft]).restoredIds).toEqual([])
  })

  it('keeps a card belonging to a later generation out of an earlier conversation', () => {
    const messages = [placeholder, { ...completed, generation: { ...completed.generation, actionId: 'another-action' } }, { ...completed, id: 'latest' }]
    expect(restoreMissingChatImageActionCards(messages, [action]).restoredIds).toEqual([])
  })

  it('uses a retained owner ID without attaching another card to the image result', () => {
    const messages = [{ ...placeholder, c: '自定义任务说明', chatImageActionId: action.id }, completed]
    expect(restoreMissingChatImageActionCards(messages, [action]).messages[0].action).toEqual(action)
    expect(restoreMissingChatImageActionCards(messages, [action]).messages[1].action).toBeUndefined()
  })

  it('never replaces an existing task card or invents one without server metadata', () => {
    const messages = [{ ...placeholder, action }, completed]
    expect(missingChatImageActionIds(messages)).toEqual([])
    expect(restoreMissingChatImageActionCards(messages, [action]).restoredIds).toEqual([])
    expect(restoreMissingChatImageActionCards([placeholder], []).messages[0]).toBe(placeholder)
  })

  it('does not attach a dog task to an earlier cancelled cat request', () => {
    const dog = { ...action, id: 'dog-action', instruction: '生成一张狗的图片' }
    const messages = [
      { role: 'user', c: '生成一张猫的图片' }, placeholder,
      { role: 'user', c: '取消' }, { role: 'assistant', c: '已取消。' },
      { role: 'user', c: dog.instruction }, { role: 'assistant', c: '方案已准备。' },
      { role: 'user', c: '确认' }, { ...completed, generation: { ...completed.generation, actionId: dog.id } },
    ]
    expect(restoreMissingChatImageActionCards(messages, [dog]).restoredIds).toEqual([])
  })

  it('stops at a newer creation request even when the earlier prompt is identical', () => {
    const messages = [
      { role: 'user', c: action.instruction }, placeholder,
      { role: 'user', c: '取消' }, { role: 'assistant', c: '已取消。' },
      { role: 'user', c: action.instruction }, { role: 'assistant', c: '方案已准备。' },
      { role: 'user', c: '确认' }, completed,
    ]
    expect(restoreMissingChatImageActionCards(messages, [action]).restoredIds).toEqual([])
  })

  it('does not restore a current draft onto an earlier cancelled task with the same prompt', () => {
    const draft = { ...action, id: 'new-current-draft', status: 'confirmation_required' }
    const messages = [
      { role: 'user', c: action.instruction }, { ...placeholder, id: 'cancelled-draft-message' },
      { role: 'user', c: '取消' }, { role: 'assistant', c: '已取消。' },
      { role: 'user', c: action.instruction }, { role: 'assistant', c: '方案已准备。' },
    ]
    const result = restoreMissingChatImageActionCards(messages, [draft])
    expect(result.restoredIds).toEqual([])
    expect(result.messages[1].action).toBeNull()
    expect(result.messages[5].action).toBeUndefined()
    expect(result.messages).toEqual(messages)
  })

  it('never crosses another known generation when restoring the current draft', () => {
    const messages = [{ role: 'user', c: action.instruction }, placeholder,
      { ...completed, generation: { ...completed.generation, actionId: 'other-action' } }]
    expect(restoreMissingChatImageActionCards(messages, [action]).restoredIds).toEqual([])
  })

  it('never uses text matching to replace a different retained task identity', () => {
    const messages = [{ role: 'user', c: action.instruction }, { ...placeholder, chatImageActionId: 'different-action' }, completed]
    expect(restoreMissingChatImageActionCards(messages, [action]).restoredIds).toEqual([])
  })

  it('rejects a stale ready response when the live stream has already submitted the task', () => {
    const original = { ...placeholder }
    const ready = { ...action, status: 'confirmation_required' }
    const recovered = { ...original, action: ready, chatImageActionId: action.id }
    expect(canApplyRecoveredChatImageAction([original], original, recovered)).toBe(true)
    const live = [original, { ...completed, action }]
    expect(canApplyRecoveredChatImageAction(live, original, recovered)).toBe(false)
    expect(canApplyRecoveredChatImageAction([], original, recovered)).toBe(false)
    original.generation = completed.generation
    expect(canApplyRecoveredChatImageAction([original], original, recovered)).toBe(false)
  })
})
