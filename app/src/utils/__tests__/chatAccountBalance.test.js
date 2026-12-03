import { describe, expect, it, vi } from 'vitest'
import { normalizeChatAccountBalance, applyChatAccountBalanceEvent, canDisplayChatBalanceMessage, restoreLalangChatMessages, createLalangChatRun, buildChatAccountSafeContext } from '../lalang-chat-run.js'

const snapshot = overrides => ({ source: 'chat-account-balance', type: 'account_balance', ownerUserId: 'account-a', checkedAt: '2026-10-09T11:00:00.000Z', availableCredits: 1234.5, permanentCredits: 100, monthlyCredits: 1000, promoCredits: 134.5, ...overrides })
const assistant = overrides => ({ id: 'balance-reply', role: 'assistant', ownerUserId: 'account-a', c: '', status: 'idle', ...overrides })
const response = payload => new Response(new ReadableStream({ start(source) { source.enqueue(new TextEncoder().encode(`data:${JSON.stringify(payload)}\n\ndata:[DONE]\n\n`)); source.close() } }))

describe('authenticated chat balance snapshots', () => {
  it('keeps legitimate zero and decimal balances and only public fields', () => {
    const balance = normalizeChatAccountBalance(snapshot({ permanentCredits: 0, privateUser: 'secret', times: 999 }), 'account-a')
    expect(balance).toEqual(snapshot({ permanentCredits: 0 }))
    expect(balance.availableCredits).toBe(1234.5)
    expect(balance).not.toHaveProperty('times')
    expect(balance).not.toHaveProperty('privateUser')
  })

  it.each([-1, NaN, Infinity, -Infinity, '0', null, undefined, {}])('rejects malformed or coerced balance value %s', value => {
    expect(normalizeChatAccountBalance(snapshot({ promoCredits: value }), 'account-a')).toBeNull()
  })

  it.each([{ source: 'other' }, { type: 'subscription_recharge' }, { ownerUserId: '' }, { ownerUserId: 'account-b' }, { checkedAt: 'invalid' }, { checkedAt: 0 }])('rejects malformed identity or timestamp %j', values => {
    expect(normalizeChatAccountBalance(snapshot(values), 'account-a')).toBeNull()
  })

  it('accepts a fresh owned event but rejects changed login and mismatched event owner', () => {
    const message = assistant()
    expect(applyChatAccountBalanceEvent(message, snapshot(), 'account-a')).toEqual(snapshot())
    const before = JSON.stringify(message)
    expect(applyChatAccountBalanceEvent(message, snapshot({ availableCredits: 777 }), 'account-b')).toBeNull()
    expect(applyChatAccountBalanceEvent(message, snapshot({ ownerUserId: 'account-b' }), 'account-a')).toBeNull()
    expect(JSON.stringify(message)).toBe(before)
  })

  it('restores snapshots for historical display without making them a fresh balance event', () => {
    const saved = assistant({ c: '已读取账户积分。', status: 'completed', balance: snapshot({ permanentCredits: 0 }) })
    const [restored] = restoreLalangChatMessages(JSON.parse(JSON.stringify([saved])))
    expect(restored.balance).toEqual(snapshot({ permanentCredits: 0 }))
    expect(canDisplayChatBalanceMessage(restored, 'account-a')).toBe(true)
    expect(canDisplayChatBalanceMessage(restored, 'account-b')).toBe(false)
    expect(canDisplayChatBalanceMessage(restored, '')).toBe(false)
  })

  it('hides unowned or invalid persisted account messages while keeping ordinary chat visible', () => {
    const [invalid, unowned] = restoreLalangChatMessages([
      assistant({ c: 'private legacy balance', balance: snapshot({ permanentCredits: '100' }) }),
      assistant({ ownerUserId: '', c: 'private legacy balance', balance: snapshot({ ownerUserId: '' }) }),
    ])
    expect(invalid.balance).toBeNull()
    expect(canDisplayChatBalanceMessage(invalid, 'account-b')).toBe(false)
    expect(canDisplayChatBalanceMessage(unowned, 'account-a')).toBe(false)
    expect(canDisplayChatBalanceMessage(assistant({ c: 'ordinary reply' }), 'account-b')).toBe(true)
  })

  it('omits another account balance prose from both recent requests and older summaries', () => {
    const foreignStructured = assistant({ id: 'foreign-structured', c: 'foreign-secret-7319', balance: snapshot() })
    const foreignMarker = assistant({ id: 'foreign-marker', c: 'foreign-secret-8420', balanceOwnerUserId: 'account-a' })
    const ordinary = Array.from({ length: 12 }, (_, index) => ({ id: `ordinary-${index}`, role: index % 2 ? 'assistant' : 'user', c: `normal-${index}` }))
    const ownBalance = assistant({ ownerUserId: 'account-b', id: 'own-balance', c: 'own-visible-25', balance: snapshot({ ownerUserId: 'account-b' }) })
    const latest = { id: 'latest', role: 'user', c: 'new question' }
    const messages = [foreignStructured, ...ordinary, foreignMarker, ownBalance, latest]
    const outgoing = buildChatAccountSafeContext(messages, latest, 'account-b')
    expect(JSON.stringify(outgoing)).not.toContain('foreign-secret')
    expect(outgoing.messages).toContainEqual({ role: 'assistant', content: 'own-visible-25' })
    expect(outgoing.messages.at(-1)).toEqual({ role: 'user', content: 'new question' })
    expect(outgoing.summary).toContain('normal-0')
    const fallback = buildChatAccountSafeContext(messages, null, 'account-b')
    expect(JSON.stringify(fallback)).not.toContain('foreign-secret')
    expect(messages).toHaveLength(16)
  })

  it('preserves ordinary compact history, video-analysis omission and summary limits', () => {
    const messages = Array.from({ length: 9 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', c: `normal ${index}` }))
    const latest = messages.at(-1)
    messages[5].videoAnalysisTask = { status: 'completed' }
    const context = buildChatAccountSafeContext(messages, latest, 'account-b')
    expect(context.messages).toEqual([
      { role: 'assistant', content: 'normal 1' }, { role: 'user', content: 'normal 2' },
      { role: 'assistant', content: 'normal 3' }, { role: 'user', content: 'normal 4' },
      { role: 'user', content: 'normal 6' }, { role: 'assistant', content: 'normal 7' },
      { role: 'user', content: 'normal 8' },
    ])
    expect(context.summary).toBe('用户：normal 0\n浪浪：normal 1')
    expect(buildChatAccountSafeContext(messages, null, 'account-b').messages).toEqual(messages.slice(2).map(message => ({ role: message.role, content: message.c })))
    const longHistory = Array.from({ length: 30 }, () => ({ role: 'assistant', c: 'text '.repeat(100) }))
    expect(buildChatAccountSafeContext(longHistory, null, 'account-b').summary.length).toBeLessThanOrEqual(800)
  })

  it('completes a response containing only a structured balance and preserves permanent topbar semantics', async () => {
    const message = assistant()
    let topbarCredits = 99
    const run = createLalangChatRun({ message, ownerUserId: 'account-a', getUserId: () => 'account-a', onEvent(payload) {
      const balance = applyChatAccountBalanceEvent(message, payload._balance, 'account-a')
      if (balance) topbarCredits = balance.permanentCredits
    } })
    await run.readResponse(response({ _balance: snapshot({ permanentCredits: 0 }) }))
    expect(message.status).toBe('completed')
    expect(message.balance.availableCredits).toBe(1234.5)
    expect(topbarCredits).toBe(0)
    run.dispose()
  })

  it('blocks a delayed balance SSE at the real run boundary after account switches', async () => {
    let userId = 'account-a', streamSource
    const message = assistant()
    const onEvent = vi.fn(payload => applyChatAccountBalanceEvent(message, payload._balance, userId))
    const run = createLalangChatRun({ message, ownerUserId: 'account-a', getUserId: () => userId, onEvent })
    const streamed = new Response(new ReadableStream({ start(source) { streamSource = source } }))
    const reading = run.readResponse(streamed).catch(error => error)
    userId = 'account-b'
    streamSource.enqueue(new TextEncoder().encode(`data:${JSON.stringify({ _balance: snapshot() })}\n\ndata:[DONE]\n\n`))
    streamSource.close()
    expect(await reading).toMatchObject({ name: 'AbortError' })
    expect(onEvent).not.toHaveBeenCalled()
    expect(message).not.toHaveProperty('balance')
    run.dispose()
  })
})
