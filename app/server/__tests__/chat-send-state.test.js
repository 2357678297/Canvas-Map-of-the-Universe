import { describe, expect, it } from 'vitest'
import { applyChatErrorMessage } from '../../src/utils/chat-send-state.js'

describe('chat send state closeout', () => {
  it('shows upstream errors in the current assistant context message', () => {
    const messages = [{ role: 'user', c: '测试消息' }, { role: 'assistant', c: '', expr: 'thinking' }]
    const message = applyChatErrorMessage(messages, new Error('AI 服务暂不可用，请稍后重试'))
    expect(message).toMatchObject({ role: 'assistant', expr: 'worry', c: '出错：AI 服务暂不可用，请稍后重试' })
    expect(messages).toHaveLength(2)
  })

  it('adds an assistant status message when failure happens before the stream placeholder', () => {
    const messages = [{ role: 'user', c: '测试消息' }]
    const message = applyChatErrorMessage(messages, '')
    expect(message).toMatchObject({ role: 'assistant', expr: 'worry', c: '出错：AI 服务暂不可用，请稍后重试' })
    expect(messages).toHaveLength(2)
  })
})
