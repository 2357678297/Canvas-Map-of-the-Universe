// Adapted from DEEIX Chat (Copyright 2026 DEEIX), Apache-2.0.
// https://github.com/DEEIX-AI/DEEIX-Chat/blob/d4724833447e36f073b833d36acf783f44c60fb3/frontend/features/chat/hooks/use-chat-stream-buffer.ts
// Changes: one run per instance, Vue-neutral callbacks, RAF fallback and surrogate-safe slices.
const THINK_BASE_CHARS = 48
const THINK_CATCHUP_THRESHOLD = 1024
const THINK_CATCHUP_CHARS = 256
const FRAME_FALLBACK_MS = 100

const isHighSurrogate = (code) => code >= 0xd800 && code <= 0xdbff

/** Callbacks belong to one run; reset permanently disposes that run's buffer. */
export function createLalangStreamBuffer({ onText, onThinking, onTextSnapshot, textInterval = 50, thinkingInterval = 40 } = {}) {
  const now = () => globalThis.performance?.now() ?? Date.now()
  const hasRaf = typeof globalThis.requestAnimationFrame === 'function'
    && typeof globalThis.cancelAnimationFrame === 'function'
  const raf = hasRaf ? globalThis.requestAnimationFrame.bind(globalThis) : (callback) => setTimeout(callback, 0)
  const cancelRaf = hasRaf ? globalThis.cancelAnimationFrame.bind(globalThis) : clearTimeout
  let disposed = false

  function createChannel(interval, onDelta) {
    if (!Number.isFinite(interval) || interval < 0) throw new TypeError('Stream flush interval must be a non-negative number')
    return { pending: '', interval, onDelta, lastFlushAt: 0, timer: null, frame: null, fallback: null, version: 0 }
  }

  const text = createChannel(textInterval, onText)
  const thinking = createChannel(thinkingInterval, onThinking)

  function cancelSchedule(channel) {
    channel.version += 1
    if (channel.timer !== null) clearTimeout(channel.timer)
    if (channel.frame !== null) cancelRaf(channel.frame)
    if (channel.fallback !== null) clearTimeout(channel.fallback)
    channel.timer = channel.frame = channel.fallback = null
  }

  function hasFlushableText(channel) {
    return channel.pending.length > 1
      || (channel.pending.length === 1 && !isHighSurrogate(channel.pending.charCodeAt(0)))
  }

  function flush(channel, force = false) {
    cancelSchedule(channel)
    if (disposed || !channel.pending) return
    channel.lastFlushAt = now()
    const budget = !force && channel === thinking
      ? (channel.pending.length > THINK_CATCHUP_THRESHOLD ? THINK_CATCHUP_CHARS : THINK_BASE_CHARS)
      : channel.pending.length
    let end = Math.min(budget, channel.pending.length)
    // Keep a high surrogate with its next delta, even at a 48/256-character boundary.
    if (!force && isHighSurrogate(channel.pending.charCodeAt(end - 1))) end -= 1
    const delta = channel.pending.slice(0, end)
    channel.pending = channel.pending.slice(end)
    if (delta) channel.onDelta?.(delta)
    if (!force) schedule(channel)
  }

  function schedule(channel) {
    if (disposed || !hasFlushableText(channel) || channel.timer !== null || channel.frame !== null) return
    const version = ++channel.version
    const isCurrent = () => !disposed && channel.version === version
    const commit = () => {
      if (isCurrent()) flush(channel)
    }
    const queueFrame = () => {
      if (!isCurrent()) return
      channel.timer = null
      channel.frame = raf(commit)
      // A hidden tab may suspend RAF; a timeout still drains its pending text.
      channel.fallback = setTimeout(commit, FRAME_FALLBACK_MS)
    }
    const wait = Math.max(0, channel.interval - (now() - channel.lastFlushAt))
    if (wait === 0) queueFrame()
    else channel.timer = setTimeout(queueFrame, wait)
  }

  function enqueue(channel, delta) {
    if (disposed || !delta) return
    channel.pending += String(delta)
    schedule(channel)
  }

  return {
    enqueueText(delta) { enqueue(text, delta) },
    enqueueThinking(delta) { enqueue(thinking, delta) },
    setTextSnapshot(content) {
      if (disposed) return
      if (typeof onTextSnapshot !== 'function') throw new TypeError('setTextSnapshot requires an onTextSnapshot callback')
      cancelSchedule(text)
      text.pending = ''
      text.lastFlushAt = now()
      onTextSnapshot(String(content ?? ''))
    },
    flushNow() {
      cancelSchedule(text)
      cancelSchedule(thinking)
      flush(text, true)
      flush(thinking, true)
    },
    reset() {
      disposed = true
      cancelSchedule(text)
      cancelSchedule(thinking)
      text.pending = thinking.pending = ''
    },
  }
}
