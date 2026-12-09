import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLalangChatRun, isLalangReplyActive, restoreLalangChatMessages } from '../../src/utils/lalang-chat-run.js'

const encoder = new TextEncoder()
const doneFrame = 'data:[DONE]\n\n'
let frames
let frameId

function assistant(id = 'assistant-a', overrides = {}) {
  return { id, role: 'assistant', c: '', thinking: '', thinkingStatus: 'pending', status: 'idle', activity: '', error: '', ...overrides }
}

function event(payload) {
  return `data:${JSON.stringify(payload)}\n\n`
}

function stream(chunks = [], { keepOpen = false } = {}) {
  let controller
  const cancel = vi.fn()
  const body = new ReadableStream({
    start(source) {
      controller = source
      chunks.forEach((chunk) => source.enqueue(encoder.encode(chunk)))
      if (!keepOpen) source.close()
    },
    cancel,
  })
  return { response: new Response(body), body, controller, cancel }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((accept, fail) => { resolve = accept; reject = fail })
  return { promise, resolve, reject }
}

describe('局部编辑长请求连接', () => {
  it('超过旧的 190 秒仍等待同一请求，收到结果后清除连接超时', async () => {
    const run=createLalangChatRun({message:assistant()}),connection=deferred(),send=vi.fn(()=>connection.promise);
    const pending=run.request(send);
    await vi.advanceTimersByTimeAsync(250000);
    expect(run.signal.aborted).toBe(false);expect(send).toHaveBeenCalledTimes(1);
    const response=new Response('done');connection.resolve(response);expect(await pending).toBe(response);
    await vi.advanceTimersByTimeAsync(100000);expect(run.signal.aborted).toBe(false);run.dispose();
  });
});

function paint() {
  const callbacks = [...frames.values()]
  frames.clear()
  callbacks.forEach((callback) => callback(Date.now()))
}

async function deliver(controller, payload) {
  controller.enqueue(encoder.encode(event(payload)))
  await vi.advanceTimersByTimeAsync(0)
}

async function failResponse(run, response) {
  const error = await run.readResponse(response).then(() => undefined, (failure) => failure)
  expect(error).toBeInstanceOf(Error)
  run.fail(error)
  return error
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  frames = new Map()
  frameId = 0
  vi.stubGlobal('performance', { now: () => Date.now() })
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback) => {
    frames.set(++frameId, callback)
    return frameId
  }))
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id) => frames.delete(id)))
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('per-run Lalang message ownership', () => {
  it('starts preparing with a fixed message reference and clears its previous error', () => {
    const message = assistant('fixed', { error: 'old error' })
    const run = createLalangChatRun({ message })
    expect(run.id).toBe('fixed')
    expect(run.message).toBe(message)
    expect(message.status).toBe('preparing')
    expect(message.activity).not.toBe('')
    expect(message.error).toBe('')
    expect(run.signal.aborted).toBe(false)
    expect(run.stopped).toBe(false)
    run.dispose()
  })

  it('writes to its original assistant even after another message becomes last in the chat list', async () => {
    const original = assistant('original')
    const messages = [{ role: 'user', c: 'question' }, original]
    const onEvent = vi.fn()
    const run = createLalangChatRun({ message: original, onEvent })
    const { response, controller } = stream([], { keepOpen: true })
    const reading = run.readResponse(response)
    const newer = assistant('newer', { c: 'untouched', status: 'completed' })
    messages.push(newer)
    const newerSnapshot = { ...newer }
    controller.enqueue(encoder.encode(event({ content: 'owned reply' }) + doneFrame))
    await reading
    expect(messages.at(-1)).toBe(newer)
    expect(newer).toEqual(newerSnapshot)
    expect(original.c).toBe('owned reply')
    expect(original.status).toBe('completed')
    expect(onEvent.mock.calls[0][1]).toBe(original)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps concurrent runs independent when one is stopped and the other completes', async () => {
    const firstMessage = assistant('first')
    const secondMessage = assistant('second')
    const first = createLalangChatRun({ message: firstMessage })
    const second = createLalangChatRun({ message: secondMessage })
    const firstStream = stream([], { keepOpen: true })
    const secondStream = stream([], { keepOpen: true })
    const firstReading = first.readResponse(firstStream.response).catch((error) => error)
    const secondReading = second.readResponse(secondStream.response)
    await deliver(firstStream.controller, { content: 'first partial' })
    await deliver(secondStream.controller, { content: 'second answer' })
    expect(first.stop()).toBe(true)
    secondStream.controller.enqueue(encoder.encode(doneFrame))
    expect(await firstReading).toMatchObject({ name: 'AbortError' })
    await secondReading
    expect(firstMessage).toMatchObject({ c: 'first partial', status: 'cancelled' })
    expect(secondMessage).toMatchObject({ c: 'second answer', status: 'completed' })
    expect(second.signal.aborted).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects late events when the parent marks a run non-current', async () => {
    let current = true
    const message = assistant()
    const onEvent = vi.fn()
    const run = createLalangChatRun({ message, isCurrent: () => current, onEvent })
    const { response, controller, body } = stream([], { keepOpen: true })
    const reading = run.readResponse(response).catch((error) => error)
    await deliver(controller, { content: 'visible' })
    await vi.advanceTimersByTimeAsync(50)
    paint()
    const snapshot = { ...message }
    current = false
    controller.enqueue(encoder.encode(event({ content: 'stale' }) + doneFrame))
    const error = await reading
    expect(error).toMatchObject({ name: 'AbortError' })
    run.fail(error)
    run.setActivity('stale activity')
    expect(message).toEqual(snapshot)
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(body.locked).toBe(false)
    run.dispose()
  })
})

describe('Lalang streaming transitions and closeout', () => {
  it('moves from sending through thinking to text without regressing on later thinking deltas', async () => {
    const message = assistant()
    const statuses = []
    const run = createLalangChatRun({ message, onChange: () => statuses.push(message.status) })
    const { response, controller } = stream([], { keepOpen: true })
    const reading = run.readResponse(response)
    expect(message.status).toBe('sending')
    await deliver(controller, { _thinking: { text: 'first thought' } })
    await vi.advanceTimersByTimeAsync(40)
    paint()
    expect(message).toMatchObject({ thinking: 'first thought', status: 'thinking', thinkingStatus: 'streaming' })
    await deliver(controller, { content: 'answer', _thinking: { text: ' plus thought' } })
    await vi.advanceTimersByTimeAsync(10)
    paint()
    expect(message).toMatchObject({ c: 'answer', status: 'streaming', thinkingStatus: 'completed', activity: '' })
    await vi.advanceTimersByTimeAsync(30)
    paint()
    expect(message).toMatchObject({ c: 'answer', thinking: 'first thought plus thought', status: 'streaming', thinkingStatus: 'completed' })
    const firstText = statuses.indexOf('streaming')
    expect(firstText).toBeGreaterThan(-1)
    expect(statuses.slice(firstText)).not.toContain('thinking')
    controller.enqueue(encoder.encode(doneFrame))
    await reading
    expect(message).toMatchObject({ status: 'completed', error: '', activity: '', thinkingStatus: 'completed' })
  })

  it('flushes coalesced text and reasoning before marking a normal DONE as completed', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const { response } = stream([
      event({ _thinking: { text: 'thought\ud83d\ude80' } }) + event({ content: 'body\ud83d\ude00' }) + doneFrame,
    ])
    await run.readResponse(response)
    expect(message).toMatchObject({ c: 'body\ud83d\ude00', thinking: 'thought\ud83d\ude80', status: 'completed', thinkingStatus: 'completed', error: '' })
    expect(vi.getTimerCount()).toBe(0)
    expect(frames.size).toBe(0)
  })

  it('preserves pending partial text and reasoning when EOF arrives without DONE', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const { response, body } = stream([event({ content: 'partial body', _thinking: { text: 'partial thought' } })])
    const error = await failResponse(run, response)
    expect(error).toMatchObject({ code: 'LALANG_STREAM_INTERRUPTED' })
    expect(message).toMatchObject({ c: 'partial body', thinking: 'partial thought', status: 'error', activity: '', thinkingStatus: 'completed' })
    expect(message.error).toContain('[DONE]')
    expect(body.locked).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('preserves partial output when a business error arrives before DONE', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const { response } = stream([
      event({ content: 'useful partial', _thinking: { text: 'kept reasoning' } })
      + event({ error: { message: 'backend overloaded', code: 'OVERLOADED' } }) + doneFrame,
    ])
    const error = await failResponse(run, response)
    expect(error).toMatchObject({ message: 'backend overloaded', code: 'OVERLOADED' })
    expect(message).toMatchObject({ c: 'useful partial', thinking: 'kept reasoning', status: 'error', error: 'backend overloaded', thinkingStatus: 'completed' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('preserves partial output and the actual callback SyntaxError when event processing fails', async () => {
    const expected = new SyntaxError('business callback failed')
    const message = assistant()
    const run = createLalangChatRun({ message, onEvent: (payload) => { if (payload._action) throw expected } })
    const { response } = stream([event({ content: 'kept' }) + event({ _action: { type: 'image' } }) + doneFrame])
    expect(await failResponse(run, response)).toBe(expected)
    expect(message).toMatchObject({ c: 'kept', status: 'error', error: expected.message })
  })

  it('flushes on stop and cannot regress cancelled status after abort, fail, late RAF or a second stop', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const { response, body, cancel } = stream([event({ content: 'tail', _thinking: { text: 'thought tail' } })], { keepOpen: true })
    const reading = run.readResponse(response).catch((error) => error)
    await vi.advanceTimersByTimeAsync(50)
    const staleFrames = [...frames.values()]
    expect(message.c).toBe('')
    expect(run.stop()).toBe(true)
    expect(run.stopped).toBe(true)
    expect(run.signal.aborted).toBe(true)
    expect(message).toMatchObject({ c: 'tail', thinking: 'thought tail', status: 'cancelled', activity: '', error: '', thinkingStatus: 'completed' })
    const error = await reading
    expect(error).toMatchObject({ name: 'AbortError' })
    run.fail(error)
    staleFrames.forEach((callback) => callback())
    await vi.advanceTimersByTimeAsync(1000)
    expect(run.stop()).toBe(false)
    expect(message.status).toBe('cancelled')
    expect(message.error).toBe('')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(body.locked).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('discards queued frames on dispose and ignores later status writes', async () => {
    const message = assistant()
    const onChange = vi.fn()
    const run = createLalangChatRun({ message, onChange })
    const { response, body } = stream([event({ content: 'discard', _thinking: { text: 'discard' } })], { keepOpen: true })
    const reading = run.readResponse(response).catch((error) => error)
    await vi.advanceTimersByTimeAsync(50)
    const staleFrames = [...frames.values()]
    const before = { ...message }
    const previousChanges = onChange.mock.calls.length
    run.dispose()
    expect(await reading).toMatchObject({ name: 'AbortError' })
    run.fail(new Error('late error'))
    run.setActivity('late activity')
    staleFrames.forEach((callback) => callback())
    await vi.advanceTimersByTimeAsync(1000)
    run.dispose()
    expect(run.stop()).toBe(false)
    expect(message).toEqual(before)
    expect(onChange).toHaveBeenCalledTimes(previousChanges)
    expect(body.locked).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ignores a late read resolution and its business events after disposal', async () => {
    const pendingRead = deferred()
    const reader = { read: vi.fn(() => pendingRead.promise), cancel: vi.fn(), releaseLock: vi.fn() }
    const response = { ok: true, body: { getReader: () => reader } }
    const message = assistant()
    const onEvent = vi.fn()
    const onChange = vi.fn()
    const run = createLalangChatRun({ message, onEvent, onChange })
    const reading = run.readResponse(response).catch((error) => error)
    const before = { ...message }
    const previousChanges = onChange.mock.calls.length
    run.dispose()
    expect(await reading).toMatchObject({ name: 'AbortError' })
    pendingRead.resolve({ done: false, value: encoder.encode(event({ content: 'late', _action: { type: 'image' } }) + doneFrame) })
    await vi.advanceTimersByTimeAsync(0)
    expect(message).toEqual(before)
    expect(onEvent).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledTimes(previousChanges)
    expect(reader.releaseLock).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['_action', 'action', { type: 'image', prompt: 'sample' }],
    ['_videoScript', 'videoScriptResult', { scenes: ['scene'] }],
    ['_generation', 'generation', { taskId: 'job-a' }],
  ])('accepts a metadata-only %s result at DONE after synchronous business mapping', async (field, target, value) => {
    const message = assistant()
    const received = []
    const run = createLalangChatRun({ message, onEvent: (payload, ownedMessage) => {
      received.push([payload, ownedMessage])
      if (payload[field]) ownedMessage[target] = payload[field]
    } })
    const { response } = stream([event({ [field]: value }) + doneFrame])
    await run.readResponse(response)
    expect(received).toHaveLength(1)
    expect(received[0][1]).toBe(message)
    expect(message[target]).toEqual(value)
    expect(message.c).toBe('')
    expect(message.status).toBe('completed')
    expect(message.error).toBe('')
  })

  it('reports DONE with only cost/skill metadata as an empty reply rather than silent success', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const { response } = stream([event({ _cost: { remaining: 8 }, _skill: { id: 'skill-a' } }) + doneFrame])
    const error = await failResponse(run, response)
    expect(error).toBeInstanceOf(Error)
    expect(message).toMatchObject({ c: '', status: 'error', thinkingStatus: 'completed' })
    expect(message.error).toBe(error.message)
    expect(message.error).not.toBe('')
  })

  it('does not allow later stop/fail/activity calls to overwrite a completed message', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const { response } = stream([event({ content: 'complete' }) + doneFrame])
    await run.readResponse(response)
    const completed = { ...message }
    expect(run.stop()).toBe(false)
    run.fail(new Error('late'))
    run.setActivity('late')
    run.dispose()
    expect(message).toEqual(completed)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('request headers and structured result validation', () => {
  it('reports the default header timeout as an error rather than user cancellation', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const headers = deferred()
    const afterHeaders = vi.fn()
    const transportAborted = vi.fn()
    run.signal.addEventListener('abort', transportAborted, { once: true })
    const send = vi.fn(() => headers.promise)
    const request = run.request(send).then(afterHeaders).catch((error) => error)
    expect(message.status).toBe('sending')
    await vi.advanceTimersByTimeAsync(309999)
    expect(send).toHaveBeenCalledTimes(1)
    expect(run.signal.aborted).toBe(false)
    expect(transportAborted).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    const error = await request
    expect(error).toBeInstanceOf(Error)
    expect(error.name).not.toBe('AbortError')
    expect(run.signal.reason).toBe(error)
    expect(transportAborted).toHaveBeenCalledTimes(1)
    expect(run.stopped).toBe(false)
    run.fail(error)
    expect(message).toMatchObject({ status: 'error', error: error.message, activity: '', thinkingStatus: 'completed' })
    expect(message.error).not.toBe('')
    headers.resolve(new Response('late headers'))
    await vi.advanceTimersByTimeAsync(0)
    expect(afterHeaders).not.toHaveBeenCalled()
    expect(message.status).toBe('error')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops while waiting for headers and ignores both late headers and the cleared timeout', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const headers = deferred()
    const afterHeaders = vi.fn()
    const send = vi.fn(() => headers.promise)
    const request = run.request(send, 1000).then(afterHeaders).catch((error) => error)
    await vi.advanceTimersByTimeAsync(50)
    expect(send).toHaveBeenCalledTimes(1)
    expect(message.status).toBe('sending')
    expect(run.stop()).toBe(true)
    const error = await request
    expect(error).toMatchObject({ name: 'AbortError' })
    expect(run.signal.reason).toBe(error)
    expect(run.stopped).toBe(true)
    run.fail(error)
    headers.resolve(new Response('late headers'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(afterHeaders).not.toHaveBeenCalled()
    expect(message).toMatchObject({ status: 'cancelled', c: '', error: '', activity: '', thinkingStatus: 'completed' })
    expect(run.signal.reason).toBe(error)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('validates the flushed message before completion and preserves content on a missing structured result', async () => {
    const message = assistant()
    const statuses = []
    const run = createLalangChatRun({ message, onChange: () => statuses.push(message.status) })
    const expected = new Error('Missing structured video script')
    let validatedSnapshot
    const validate = vi.fn((ownedMessage) => {
      validatedSnapshot = { ...ownedMessage }
      if (!ownedMessage.videoScriptResult) throw expected
    })
    const { response, body } = stream([
      event({ content: 'retained script explanation', _thinking: { text: 'retained reasoning' } }) + doneFrame,
    ])
    await expect(run.readResponse(response, { validate })).rejects.toBe(expected)
    expect(validate).toHaveBeenCalledExactlyOnceWith(message)
    expect(validatedSnapshot).toMatchObject({
      c: 'retained script explanation', thinking: 'retained reasoning', status: 'streaming', thinkingStatus: 'completed',
    })
    expect(statuses).not.toContain('completed')
    run.fail(expected)
    expect(message).toMatchObject({
      c: 'retained script explanation', thinking: 'retained reasoning', status: 'error', error: expected.message,
      activity: '', thinkingStatus: 'completed',
    })
    expect(body.locked).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('preparing work cancellation', () => {
  it('stops waiting immediately and never continues when attachment work resolves after stop', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const preparation = deferred()
    const startWork = vi.fn(() => preparation.promise)
    const continueRequest = vi.fn()
    const waiting = run.waitFor(startWork).then(continueRequest).catch((error) => error)
    await vi.advanceTimersByTimeAsync(0)
    expect(startWork).toHaveBeenCalledTimes(1)
    expect(message.status).toBe('preparing')
    expect(run.stop()).toBe(true)
    expect(await waiting).toMatchObject({ name: 'AbortError' })
    preparation.resolve('late attachment')
    await vi.advanceTimersByTimeAsync(0)
    expect(continueRequest).not.toHaveBeenCalled()
    expect(message).toMatchObject({ status: 'cancelled', c: '', error: '', activity: '' })
  })

  it('does not start a scheduled work factory if stop happens in the same tick', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const work = vi.fn(() => 'should not start')
    const waiting = run.waitFor(work).catch((error) => error)
    run.stop()
    expect(await waiting).toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(0)
    expect(work).not.toHaveBeenCalled()
    expect(message.status).toBe('cancelled')
  })

  it.each(['stop', 'dispose'])('rejects new preparation immediately after %s without running its factory', async (method) => {
    const run = createLalangChatRun({ message: assistant() })
    run[method]()
    const work = vi.fn()
    await expect(run.waitFor(work)).rejects.toMatchObject({ name: 'AbortError' })
    expect(work).not.toHaveBeenCalled()
  })

  it('returns completed preparation results and cleans the abort listener', async () => {
    const run = createLalangChatRun({ message: assistant() })
    const add = vi.spyOn(run.signal, 'addEventListener')
    const remove = vi.spyOn(run.signal, 'removeEventListener')
    const value = { attachment: 'ready' }
    await expect(run.waitFor(() => value)).resolves.toBe(value)
    await vi.advanceTimersByTimeAsync(0)
    expect(add).toHaveBeenCalledWith('abort', expect.any(Function), { once: true })
    expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0][1])
    run.dispose()
  })

  it('propagates preparation rejection without a second unhandled promise rejection', async () => {
    const message = assistant()
    const run = createLalangChatRun({ message })
    const expected = new Error('attachment failed')
    const failure = await run.waitFor(() => Promise.reject(expected)).catch((error) => error)
    expect(failure).toBe(expected)
    run.fail(failure)
    await vi.advanceTimersByTimeAsync(0)
    expect(message).toMatchObject({ status: 'error', error: expected.message })
  })
})

describe('restored message identity and transient state', () => {
  it.each(['preparing', 'sending', 'thinking', 'streaming'])('marks restored %s assistants interrupted while preserving their partial content', (status) => {
    const source = assistant('history-a', {
      status, c: 'partial body', thinking: 'partial thought', thinkingStatus: 'streaming',
      activity: 'in flight', requestId: 'request-a', action: { type: 'image' },
    })
    const snapshot = { ...source }
    const [restored] = restoreLalangChatMessages([source])
    expect(restored).not.toBe(source)
    expect(source).toEqual(snapshot)
    expect(restored).toMatchObject({
      id: 'history-a', requestId: 'request-a', status: 'interrupted', c: 'partial body', thinking: 'partial thought',
      thinkingStatus: 'completed', activity: '', action: { type: 'image' },
    })
    expect(restored.error).not.toBe('')
    expect(isLalangReplyActive(restored)).toBe(false)
  })

  it('keeps terminal assistant states and non-assistant messages unchanged', () => {
    const sources = [
      assistant('completed', { status: 'completed', c: 'answer', thinkingStatus: 'completed' }),
      assistant('cancelled', { status: 'cancelled', c: 'partial', thinkingStatus: 'completed' }),
      assistant('error', { status: 'error', error: 'previous failure', thinkingStatus: 'completed' }),
      { id: 'user', role: 'user', c: 'question', status: 'sending' },
    ]
    expect(restoreLalangChatMessages(sources)).toEqual(sources)
    sources.forEach((message) => expect(isLalangReplyActive(message)).toBe(false))
  })

  it('assigns stable nonempty unique IDs for legacy messages and duplicate IDs', () => {
    const sources = [
      { role: 'user', c: 'question' },
      { role: 'assistant', requestId: 'request-a', c: 'answer' },
      { id: 'duplicate', role: 'user', c: 'next question' },
      { id: 'duplicate', role: 'assistant', c: 'next answer' },
    ]
    const restored = restoreLalangChatMessages(sources)
    const ids = restored.map((message) => message.id)
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true)
    expect(new Set(ids).size).toBe(sources.length)
    expect(restoreLalangChatMessages(sources).map((message) => message.id)).toEqual(ids)
    expect(sources[0]).not.toHaveProperty('id')
    expect(sources[3].id).toBe('duplicate')
  })

  it('avoids collisions when the generated duplicate suffix is already an existing ID', () => {
    const sources = [
      assistant('same_2', { status: 'completed' }),
      assistant('same', { status: 'completed' }),
      assistant('same', { status: 'completed' }),
    ]
    const restored = restoreLalangChatMessages(sources)
    expect(new Set(restored.map((message) => message.id)).size).toBe(sources.length)
    expect(restored[0].id).toBe('same_2')
    expect(restored[1].id).toBe('same')
  })

  it('accepts empty history and only treats active assistant states as active', () => {
    expect(restoreLalangChatMessages()).toEqual([])
    expect(restoreLalangChatMessages([])).toEqual([])
    expect(isLalangReplyActive()).toBe(false)
    for (const status of ['preparing', 'sending', 'thinking', 'streaming']) {
      expect(isLalangReplyActive({ role: 'assistant', status })).toBe(true)
      expect(isLalangReplyActive({ role: 'user', status })).toBe(false)
    }
  })
})
