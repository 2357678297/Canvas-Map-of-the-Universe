import { afterEach, describe, expect, it, vi } from 'vitest'
import { readLalangChatStream } from '../../src/utils/lalang-chat-stream.js'

const encoder = new TextEncoder()

function makeStream(chunks = [], { keepOpen = false, cancel = vi.fn() } = {}) {
  let controller
  const body = new ReadableStream({
    start(source) {
      controller = source
      for (const chunk of chunks) source.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk)
      if (!keepOpen) source.close()
    },
    cancel,
  })
  return { response: new Response(body), body, controller, cancel }
}

function event(payload, ending = '\n\n') {
  return `data: ${JSON.stringify(payload)}${ending}`
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Lalang SSE reader', () => {
  it('preserves all original backend fields and callback order', async () => {
    const payloads = [
      { _skill: { id: 'skill-a', label: 'Writer' } },
      { _thinking: { text: 'reasoning', round: 2 } },
      { content: 'answer', extension: { untouched: [1, 2] } },
      { _action: { type: 'create_image', args: { prompt: 'sample' } } },
      { _videoScript: { scenes: [{ text: 'scene' }] } },
      { _cost: { deducted: 2, remaining: 8, freeUsed: 1, freeTotal: 3 } },
      { _debug: { opaque: true } },
    ]
    const { response, body } = makeStream([payloads.map((payload) => event(payload)).join('') + 'data: [DONE]\n\n'])
    const onEvent = vi.fn()
    await expect(readLalangChatStream(response, { onEvent })).resolves.toEqual({ done: true })
    expect(onEvent.mock.calls.map(([payload]) => payload)).toEqual(payloads)
    expect(body.locked).toBe(false)
  })

  it('decodes one-byte UTF-8 chunks, split CRLF delimiters and data without a space', async () => {
    const payload = { content: '\u4e2d\u6587\ud83d\ude00\ud83d\ude80', _thinking: { text: '\u601d\u8003' } }
    const bytes = encoder.encode(`: heartbeat\r\n\r\ndata:${JSON.stringify(payload)}\r\n\r\ndata:[DONE]\r\n\r\n`)
    const { response, body } = makeStream(Array.from(bytes, (byte) => Uint8Array.of(byte)))
    const onEvent = vi.fn()
    await expect(readLalangChatStream(response, { onEvent })).resolves.toEqual({ done: true })
    expect(onEvent).toHaveBeenCalledExactlyOnceWith(payload)
    expect(body.locked).toBe(false)
  })

  it('joins multiple data lines and accepts LF, CRLF and mixed frame delimiters', async () => {
    const source = ': comment\r\n\r\nevent: message\r\nid: 1\r\nretry: 1000\r\n'
      + 'data:{\r\ndata: "content": "multi",\r\ndata: "_cost": {"remaining": 4}\r\ndata:}\r\n\n'
      + 'data: {"content":"next"}\n\r\ndata:[DONE]\n\n'
    const { response } = makeStream([source])
    const onEvent = vi.fn()
    await expect(readLalangChatStream(response, { onEvent })).resolves.toEqual({ done: true })
    expect(onEvent.mock.calls.map(([payload]) => payload)).toEqual([
      { content: 'multi', _cost: { remaining: 4 } },
      { content: 'next' },
    ])
  })

  it('does not emit a partial SSE frame before its empty-line boundary arrives', async () => {
    const { response, controller } = makeStream(['data:{"content":"held"}\n'], { keepOpen: true })
    const onEvent = vi.fn()
    const result = readLalangChatStream(response, { onEvent })
    await Promise.resolve()
    await Promise.resolve()
    expect(onEvent).not.toHaveBeenCalled()
    controller.enqueue(encoder.encode('\ndata:[DONE]\n\n'))
    await expect(result).resolves.toEqual({ done: true })
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ content: 'held' })
  })

  it('observes a terminal tail at EOF even without a final blank line', async () => {
    const { response } = makeStream([event({ content: 'tail' }), 'data:[DONE]'])
    const onEvent = vi.fn()
    await expect(readLalangChatStream(response, { onEvent })).resolves.toEqual({ done: true })
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ content: 'tail' })
  })

  it('stops immediately at DONE, cancels an open source and ignores following frames', async () => {
    const { response, body, cancel } = makeStream([
      event({ content: 'kept' }) + 'data:[DONE]\n\n' + event({ content: 'late' }) + 'data:broken\n\n',
    ], { keepOpen: true })
    const onEvent = vi.fn()
    await expect(readLalangChatStream(response, { onEvent })).resolves.toEqual({ done: true })
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ content: 'kept' })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(body.locked).toBe(false)
  })

  it.each(['', ': heartbeat\n\n', 'data:{"content":"partial"}\n\n', 'data:{"content":"tail"}'])('reports interrupted EOF without DONE for %j', async (source) => {
    const { response, body } = makeStream([source])
    await expect(readLalangChatStream(response, { onEvent: vi.fn() })).rejects.toMatchObject({
      code: 'LALANG_STREAM_INTERRUPTED',
      message: expect.stringContaining('[DONE]'),
    })
    expect(body.locked).toBe(false)
  })

  it('requires a terminal frame instead of treating literal DONE inside content as completion', async () => {
    const { response } = makeStream([event({ content: '[DONE]' })])
    const onEvent = vi.fn()
    await expect(readLalangChatStream(response, { onEvent })).rejects.toMatchObject({ code: 'LALANG_STREAM_INTERRUPTED' })
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ content: '[DONE]' })
  })

  it.each(['data:{broken}\n\n', 'data:\n\n', 'data:{"content":', 'data:{"content":"a"}{"content":"b"}\n\n'])('surfaces malformed JSON instead of dropping it: %j', async (source) => {
    const { response, body } = makeStream([source])
    const onEvent = vi.fn()
    await expect(readLalangChatStream(response, { onEvent })).rejects.toMatchObject({
      code: 'LALANG_STREAM_INVALID_JSON',
      cause: expect.any(SyntaxError),
    })
    expect(onEvent).not.toHaveBeenCalled()
    expect(body.locked).toBe(false)
  })

  it.each(['null', '[]', '"text"', '1'])('reports non-object payloads: %s', async (payload) => {
    const { response } = makeStream([`data:${payload}\n\ndata:[DONE]\n\n`])
    await expect(readLalangChatStream(response)).rejects.toMatchObject({ code: 'LALANG_STREAM_INVALID_EVENT' })
  })

  it.each([
    [{ error: 'upstream failed' }, 'upstream failed', 'LALANG_STREAM_SERVER_ERROR'],
    [{ error: { message: 'overloaded', code: 'OVERLOADED' } }, 'overloaded', 'OVERLOADED'],
    [{ type: 'error', message: 'model failed', code: 'MODEL_ERROR' }, 'model failed', 'MODEL_ERROR'],
  ])('forwards backend error payloads unchanged and then propagates their messages', async (payload, message, code) => {
    const { response, body, cancel } = makeStream([event(payload) + 'data:[DONE]\n\n'], { keepOpen: true })
    const onEvent = vi.fn()
    await expect(readLalangChatStream(response, { onEvent })).rejects.toMatchObject({ message, code, payload })
    expect(onEvent).toHaveBeenCalledExactlyOnceWith(payload)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(body.locked).toBe(false)
  })

  it('handles named SSE error events even when the JSON has no error field', async () => {
    const payload = { message: 'stream failed' }
    const { response } = makeStream([`event:error\ndata:${JSON.stringify(payload)}\n\n`])
    const onEvent = vi.fn()
    await expect(readLalangChatStream(response, { onEvent })).rejects.toMatchObject({
      message: 'stream failed', code: 'LALANG_STREAM_SERVER_ERROR',
    })
    expect(onEvent).toHaveBeenCalledExactlyOnceWith(payload)
  })

  it('never catches a consumer SyntaxError as if it were malformed transport JSON', async () => {
    const expected = new SyntaxError('consumer error handling failed')
    const payload = { error: 'upstream error' }
    const { response, body, cancel } = makeStream([event(payload) + 'data:[DONE]\n\n'], { keepOpen: true })
    await expect(readLalangChatStream(response, { onEvent: () => { throw expected } })).rejects.toBe(expected)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(body.locked).toBe(false)
  })

  it('keeps synchronous callbacks in wire order and preserves callback exceptions', async () => {
    const expected = new Error('consumer stopped')
    const { response } = makeStream([event({ content: 'first' }) + event({ content: 'second' }) + 'data:[DONE]\n\n'])
    const onEvent = vi.fn(() => { throw expected })
    await expect(readLalangChatStream(response, { onEvent })).rejects.toBe(expected)
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ content: 'first' })
  })

  it('cancels and releases the reader for an already-aborted signal without delivering buffered events', async () => {
    const abort = new AbortController()
    abort.abort('already stopped')
    const { response, body, cancel } = makeStream([event({ content: 'stale' })], { keepOpen: true })
    const onEvent = vi.fn()
    const remove = vi.spyOn(abort.signal, 'removeEventListener')
    await expect(readLalangChatStream(response, { signal: abort.signal, onEvent })).rejects.toMatchObject({ name: 'AbortError', code: 'ABORT_ERR' })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(onEvent).not.toHaveBeenCalled()
    expect(body.locked).toBe(false)
  })

  it('interrupts a pending read immediately on abort and clears all resource hooks', async () => {
    vi.useFakeTimers()
    const abort = new AbortController()
    const { response, body, cancel } = makeStream([], { keepOpen: true })
    const remove = vi.spyOn(abort.signal, 'removeEventListener')
    const result = readLalangChatStream(response, { signal: abort.signal })
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' })
    abort.abort()
    await rejected
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(body.locked).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops within the same chunk if an event callback aborts the run', async () => {
    const abort = new AbortController()
    const { response, body } = makeStream([event({ content: 'first' }) + event({ content: 'stale' }) + 'data:[DONE]\n\n'])
    const onEvent = vi.fn(() => abort.abort())
    await expect(readLalangChatStream(response, { signal: abort.signal, onEvent })).rejects.toMatchObject({ name: 'AbortError' })
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ content: 'first' })
    expect(body.locked).toBe(false)
  })

  it('times out an idle pending read at the 200000ms default', async () => {
    vi.useFakeTimers()
    const { response, body, cancel } = makeStream([], { keepOpen: true })
    const result = readLalangChatStream(response)
    const rejected = expect(result).rejects.toMatchObject({ code: 'LALANG_STREAM_IDLE_TIMEOUT' })
    await vi.advanceTimersByTimeAsync(199999)
    expect(cancel).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await rejected
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(body.locked).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('resets the idle deadline for heartbeat or incomplete-frame bytes, but not empty chunks', async () => {
    vi.useFakeTimers()
    const { response, body, controller, cancel } = makeStream([], { keepOpen: true })
    const result = readLalangChatStream(response, { idleTimeoutMs: 100 })
    const rejected = expect(result).rejects.toMatchObject({ code: 'LALANG_STREAM_IDLE_TIMEOUT' })
    await vi.advanceTimersByTimeAsync(90)
    controller.enqueue(encoder.encode(': heartbeat'))
    await vi.advanceTimersByTimeAsync(90)
    expect(cancel).not.toHaveBeenCalled()
    controller.enqueue(new Uint8Array())
    await vi.advanceTimersByTimeAsync(9)
    expect(cancel).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await rejected
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(body.locked).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('removes abort listeners and idle timers after normal completion', async () => {
    vi.useFakeTimers()
    const abort = new AbortController()
    const { response, body, cancel } = makeStream(['data:[DONE]\n\n'], { keepOpen: true })
    const remove = vi.spyOn(abort.signal, 'removeEventListener')
    await expect(readLalangChatStream(response, { signal: abort.signal })).resolves.toEqual({ done: true })
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
    expect(body.locked).toBe(false)
    abort.abort()
    await vi.advanceTimersByTimeAsync(300000)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('cleans up hooks after JSON failure as well as completion', async () => {
    vi.useFakeTimers()
    const abort = new AbortController()
    const { response, body } = makeStream(['data:bad\n\n'], { keepOpen: true })
    const remove = vi.spyOn(abort.signal, 'removeEventListener')
    await expect(readLalangChatStream(response, { signal: abort.signal })).rejects.toMatchObject({ code: 'LALANG_STREAM_INVALID_JSON' })
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
    expect(body.locked).toBe(false)
  })

  it('propagates read errors and releases the stream lock', async () => {
    const expected = new Error('socket closed')
    const { response, body, controller } = makeStream([], { keepOpen: true })
    const result = readLalangChatStream(response)
    const rejected = expect(result).rejects.toBe(expected)
    controller.error(expected)
    await rejected
    expect(body.locked).toBe(false)
  })

  it('absorbs rejected cancellation without masking successful DONE', async () => {
    const cancel = vi.fn(() => Promise.reject(new Error('source cancel failed')))
    const { response, body } = makeStream(['data:[DONE]\n\n'], { keepOpen: true, cancel })
    await expect(readLalangChatStream(response)).resolves.toEqual({ done: true })
    await new Promise((resolve) => setImmediate(resolve))
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(body.locked).toBe(false)
  })

  it('does not wait for a never-settling source cancellation', async () => {
    const cancel = vi.fn(() => new Promise(() => {}))
    const { response, body } = makeStream(['data:[DONE]\n\n'], { keepOpen: true, cancel })
    await expect(readLalangChatStream(response)).resolves.toEqual({ done: true })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(body.locked).toBe(false)
  })

  it('handles cancellation and late read rejection even for a reader whose cancel does not unblock read', async () => {
    const abort = new AbortController()
    let rejectRead
    const reader = {
      read: vi.fn(() => new Promise((_, reject) => { rejectRead = reject })),
      cancel: vi.fn(() => Promise.reject(new Error('cancel failed'))),
      releaseLock: vi.fn(),
    }
    const response = { body: { getReader: () => reader } }
    const result = readLalangChatStream(response, { signal: abort.signal })
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' })
    abort.abort()
    await rejected
    rejectRead(new Error('late read failure'))
    await new Promise((resolve) => setImmediate(resolve))
    expect(reader.cancel).toHaveBeenCalledTimes(1)
    expect(reader.releaseLock).toHaveBeenCalledTimes(1)
  })

  it('reports missing response bodies and invalid idle intervals', async () => {
    await expect(readLalangChatStream(new Response(null))).rejects.toMatchObject({ code: 'LALANG_STREAM_EMPTY' })
    const { response, body } = makeStream([])
    await expect(readLalangChatStream(response, { idleTimeoutMs: 0 })).rejects.toThrow('idleTimeoutMs')
    expect(body.locked).toBe(false)
  })
})
