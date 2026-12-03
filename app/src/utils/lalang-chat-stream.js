// Adapted from DEEIX Chat (Copyright 2026 DEEIX), Apache-2.0.
// https://github.com/DEEIX-AI/DEEIX-Chat/blob/d4724833447e36f073b833d36acf783f44c60fb3/frontend/shared/api/conversation.ts
// Changes: Lalang SSE payloads, strict [DONE], synchronous callbacks and cancellable idle reads.
const FRAME_SEPARATOR = /\r?\n\r?\n/

function streamError(message, code, cause) {
  const error = new Error(message)
  error.code = code
  if (cause !== undefined) error.cause = cause
  return error
}

/**
 * onEvent is synchronous and receives each original JSON object unchanged,
 * including content, _thinking, _cost, _action, _skill and _videoScript.
 * Completion and message identity remain the caller's responsibility.
 */
export async function readLalangChatStream(response, { signal, onEvent, idleTimeoutMs = 200000 } = {}) {
  if (!response?.body) {
    throw streamError('\u804a\u5929\u54cd\u5e94\u6d41\u4e3a\u7a7a\uff0c\u8bf7\u91cd\u8bd5', 'LALANG_STREAM_EMPTY')
  }
  if (!Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0) {
    throw new TypeError('idleTimeoutMs must be a positive finite number')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let doneObserved = false
  let reachedEof = false
  let readerCancelled = false
  let idleTimer = null
  let interruption = null
  let rejectInterrupted
  const interrupted = new Promise((_, reject) => { rejectInterrupted = reject })
  // Abort may happen inside a synchronous onEvent, between awaited reads.
  void interrupted.catch(() => {})

  function cancelReader(reason) {
    if (readerCancelled || reachedEof) return
    readerCancelled = true
    try {
      // Do not let a slow/rejected source cancel delay closeout or leak a rejection.
      void Promise.resolve(reader.cancel(reason)).catch(() => {})
    } catch {
      // Preserve the original stream/consumer error if cancellation itself fails.
    }
  }

  function interrupt(error) {
    if (interruption) return
    interruption = error
    rejectInterrupted(error)
    cancelReader(error)
  }

  function onAbort() {
    const error = streamError('\u804a\u5929\u8bf7\u6c42\u5df2\u4e2d\u6b62', 'ABORT_ERR', signal?.reason)
    error.name = 'AbortError'
    interrupt(error)
  }

  function checkInterrupted() {
    if (interruption) throw interruption
  }

  function resetIdleTimer() {
    if (idleTimer !== null) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => interrupt(streamError(
      '\u804a\u5929\u54cd\u5e94\u7b49\u5f85\u8d85\u65f6\uff0c\u8bf7\u91cd\u8bd5',
      'LALANG_STREAM_IDLE_TIMEOUT',
    )), idleTimeoutMs)
  }

  function consumeFrame(frame) {
    checkInterrupted()
    const dataLines = []
    let eventType = ''
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith(':')) continue
      const colon = line.indexOf(':')
      const field = colon < 0 ? line : line.slice(0, colon)
      let value = colon < 0 ? '' : line.slice(colon + 1)
      if (value.startsWith(' ')) value = value.slice(1)
      if (field === 'data') dataLines.push(value)
      else if (field === 'event') eventType = value
    }
    if (dataLines.length === 0) return
    const data = dataLines.join('\n')
    if (data.trim() === '[DONE]') {
      doneObserved = true
      return
    }
    let payload
    try {
      payload = JSON.parse(data)
    } catch (cause) {
      throw streamError('\u804a\u5929\u54cd\u5e94\u5305\u683c\u5f0f\u9519\u8bef\uff08JSON\uff09', 'LALANG_STREAM_INVALID_JSON', cause)
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw streamError('\u804a\u5929\u54cd\u5e94\u5305\u5e94\u4e3a JSON \u5bf9\u8c61', 'LALANG_STREAM_INVALID_EVENT')
    }
    // Keep callback exceptions outside the JSON parse catch, including SyntaxError.
    onEvent?.(payload)
    checkInterrupted()
    if (payload.error || payload.type === 'error' || eventType === 'error') {
      const message = payload.error?.message || payload.error || payload.message
        || '\u804a\u5929\u670d\u52a1\u8fd4\u56de\u9519\u8bef'
      const error = streamError(String(message), payload.error?.code || payload.code || 'LALANG_STREAM_SERVER_ERROR')
      error.payload = payload
      throw error
    }
  }

  function consumeFrames(flush = false) {
    let separator
    while (!doneObserved && (separator = FRAME_SEPARATOR.exec(buffer))) {
      const frame = buffer.slice(0, separator.index)
      buffer = buffer.slice(separator.index + separator[0].length)
      consumeFrame(frame)
    }
    if (flush && !doneObserved && buffer) {
      consumeFrame(buffer)
      buffer = ''
    }
  }

  try {
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) onAbort()
    checkInterrupted()
    resetIdleTimer()
    while (!doneObserved) {
      const { done, value } = await Promise.race([reader.read(), interrupted])
      checkInterrupted()
      if (done) {
        reachedEof = true
        buffer += decoder.decode()
        consumeFrames(true)
        if (!doneObserved) {
          throw streamError('\u804a\u5929\u54cd\u5e94\u4e2d\u65ad\uff1a\u672a\u6536\u5230 [DONE] \u7ed3\u675f\u6807\u8bb0\uff0c\u8bf7\u91cd\u8bd5', 'LALANG_STREAM_INTERRUPTED')
        }
        break
      }
      if (value?.byteLength) resetIdleTimer()
      buffer += decoder.decode(value, { stream: true })
      consumeFrames()
    }
    return { done: true }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    if (idleTimer !== null) clearTimeout(idleTimer)
    cancelReader()
    reader.releaseLock()
  }
}
