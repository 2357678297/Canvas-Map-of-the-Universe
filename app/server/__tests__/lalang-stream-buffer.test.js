import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLalangStreamBuffer } from '../../src/composables/useLalangStreamBuffer.js'

let frames
let nextFrame

function paint() {
  const callbacks = [...frames.values()]
  frames.clear()
  callbacks.forEach((callback) => callback(Date.now()))
}

function advanceAndPaint(ms) {
  vi.advanceTimersByTime(ms)
  paint()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  frames = new Map()
  nextFrame = 0
  vi.stubGlobal('performance', { now: () => Date.now() })
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback) => {
    frames.set(++nextFrame, callback)
    return nextFrame
  }))
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id) => frames.delete(id)))
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('single-run Lalang stream buffer', () => {
  it('coalesces text at 50ms and waits for RAF without delaying each new delta', () => {
    const onText = vi.fn()
    const buffer = createLalangStreamBuffer({ onText })
    buffer.enqueueText('a')
    vi.advanceTimersByTime(30)
    buffer.enqueueText('b')
    advanceAndPaint(19)
    expect(onText).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onText).not.toHaveBeenCalled()
    paint()
    expect(onText).toHaveBeenLastCalledWith('ab')
    vi.advanceTimersByTime(10)
    buffer.enqueueText('c')
    advanceAndPaint(39)
    expect(onText).toHaveBeenCalledTimes(1)
    advanceAndPaint(1)
    expect(onText).toHaveBeenLastCalledWith('c')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses the next frame immediately when the last flush is already 50ms old', () => {
    vi.setSystemTime(500)
    const onText = vi.fn()
    const buffer = createLalangStreamBuffer({ onText })
    buffer.enqueueText('first')
    expect(frames.size).toBe(1)
    paint()
    expect(onText).toHaveBeenCalledWith('first')
    advanceAndPaint(100)
    buffer.enqueueText('later')
    expect(frames.size).toBe(1)
    paint()
    expect(onText).toHaveBeenLastCalledWith('later')
  })

  it('drains thinking in 48-character steps every 40ms', () => {
    const onThinking = vi.fn()
    const buffer = createLalangStreamBuffer({ onThinking })
    buffer.enqueueThinking('x'.repeat(120))
    advanceAndPaint(39)
    expect(onThinking).not.toHaveBeenCalled()
    advanceAndPaint(1)
    expect(onThinking.mock.calls.map(([delta]) => delta.length)).toEqual([48])
    advanceAndPaint(40)
    advanceAndPaint(40)
    expect(onThinking.mock.calls.map(([delta]) => delta.length)).toEqual([48, 48, 24])
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([[1024, 48], [1025, 256], [2000, 256]])('uses the upstream catch-up boundary for %i pending characters', (length, expected) => {
    const onThinking = vi.fn()
    const buffer = createLalangStreamBuffer({ onThinking })
    buffer.enqueueThinking('x'.repeat(length))
    advanceAndPaint(40)
    expect(onThinking.mock.calls[0][0]).toHaveLength(expected)
    buffer.flushNow()
    expect(onThinking.mock.calls.map(([delta]) => delta).join('')).toBe('x'.repeat(length))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('returns to 48-character steps once the backlog is below the catch-up threshold', () => {
    const onThinking = vi.fn()
    const buffer = createLalangStreamBuffer({ onThinking })
    buffer.enqueueThinking('x'.repeat(1100))
    advanceAndPaint(40)
    advanceAndPaint(40)
    expect(onThinking.mock.calls.map(([delta]) => delta.length)).toEqual([256, 48])
    buffer.reset()
  })

  it('keeps surrogate pairs intact across both normal and catch-up thinking slices', () => {
    for (const prefixLength of [47, 255]) {
      const onThinking = vi.fn()
      const buffer = createLalangStreamBuffer({ onThinking })
      const source = 'a'.repeat(prefixLength) + '\ud83d\ude00' + 'b'.repeat(prefixLength === 255 ? 900 : 5)
      buffer.enqueueThinking(source)
      advanceAndPaint(40)
      expect(onThinking.mock.calls[0][0]).toBe('a'.repeat(prefixLength))
      buffer.flushNow()
      expect(onThinking.mock.calls.map(([delta]) => delta).join('')).toBe(source)
      expect(onThinking.mock.calls[1][0].startsWith('\ud83d\ude00')).toBe(true)
      buffer.reset()
    }
  })

  it('holds a trailing high surrogate until the next text or thinking delta arrives', () => {
    const onText = vi.fn()
    const onThinking = vi.fn()
    const buffer = createLalangStreamBuffer({ onText, onThinking })
    buffer.enqueueText('a\ud83d')
    buffer.enqueueThinking('b\ud83d')
    advanceAndPaint(50)
    expect(onText).toHaveBeenCalledWith('a')
    expect(onThinking).toHaveBeenCalledWith('b')
    expect(vi.getTimerCount()).toBe(0)
    buffer.enqueueText('\ude00c')
    buffer.enqueueThinking('\ude00d')
    buffer.flushNow()
    expect(onText.mock.calls.map(([delta]) => delta).join('')).toBe('a\ud83d\ude00c')
    expect(onThinking.mock.calls.map(([delta]) => delta).join('')).toBe('b\ud83d\ude00d')
  })

  it('flushes every pending tail synchronously and invalidates cancelled RAF callbacks', () => {
    const onText = vi.fn()
    const onThinking = vi.fn()
    const buffer = createLalangStreamBuffer({ onText, onThinking })
    buffer.enqueueText('body\ud83d')
    buffer.enqueueText('\ude00')
    const thinking = '\ud83d\ude80'.repeat(1000)
    buffer.enqueueThinking(thinking)
    vi.advanceTimersByTime(50)
    const staleFrames = [...frames.values()]
    buffer.flushNow()
    expect(onText).toHaveBeenCalledExactlyOnceWith('body\ud83d\ude00')
    expect(onThinking).toHaveBeenCalledExactlyOnceWith(thinking)
    expect(vi.getTimerCount()).toBe(0)
    expect(frames.size).toBe(0)
    staleFrames.forEach((callback) => callback())
    advanceAndPaint(1000)
    expect(onText).toHaveBeenCalledTimes(1)
    expect(onThinking).toHaveBeenCalledTimes(1)
  })

  it('preserves even an unmatched trailing code unit during force flush', () => {
    const onText = vi.fn()
    const onThinking = vi.fn()
    const buffer = createLalangStreamBuffer({ onText, onThinking })
    buffer.enqueueText('\ud83d')
    buffer.enqueueThinking('\ud83d')
    expect(vi.getTimerCount()).toBe(0)
    buffer.flushNow()
    expect(onText).toHaveBeenCalledExactlyOnceWith('\ud83d')
    expect(onThinking).toHaveBeenCalledExactlyOnceWith('\ud83d')
  })

  it('drains text and thinking when a background tab never executes RAF', () => {
    const onText = vi.fn()
    const onThinking = vi.fn()
    const buffer = createLalangStreamBuffer({ onText, onThinking })
    buffer.enqueueText('background')
    buffer.enqueueThinking('x'.repeat(60))
    vi.advanceTimersByTime(139)
    expect(onText).not.toHaveBeenCalled()
    expect(onThinking).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onThinking).toHaveBeenCalledWith('x'.repeat(48))
    vi.advanceTimersByTime(10)
    expect(onText).toHaveBeenCalledExactlyOnceWith('background')
    vi.advanceTimersByTime(130)
    expect(onThinking.mock.calls.map(([delta]) => delta.length)).toEqual([48, 12])
    expect(frames.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([10, 50])('permanently disposes timers, frames and future enqueues after reset at %ims', (time) => {
    const onText = vi.fn()
    const onThinking = vi.fn()
    const onTextSnapshot = vi.fn()
    const buffer = createLalangStreamBuffer({ onText, onThinking, onTextSnapshot })
    buffer.enqueueText('old')
    buffer.enqueueThinking('old')
    vi.advanceTimersByTime(time)
    const staleFrames = [...frames.values()]
    buffer.reset()
    buffer.enqueueText('late')
    buffer.enqueueThinking('late')
    buffer.setTextSnapshot('late')
    buffer.flushNow()
    staleFrames.forEach((callback) => callback())
    advanceAndPaint(1000)
    expect(onText).not.toHaveBeenCalled()
    expect(onThinking).not.toHaveBeenCalled()
    expect(onTextSnapshot).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    expect(frames.size).toBe(0)
  })

  it('isolates one run from the next run and from old captured callbacks', () => {
    const firstText = vi.fn()
    const nextText = vi.fn()
    const first = createLalangStreamBuffer({ onText: firstText })
    first.enqueueText('first')
    vi.advanceTimersByTime(50)
    const staleFrames = [...frames.values()]
    first.reset()
    const next = createLalangStreamBuffer({ onText: nextText })
    next.enqueueText('next')
    staleFrames.forEach((callback) => callback())
    paint()
    expect(firstText).not.toHaveBeenCalled()
    expect(nextText).toHaveBeenCalledExactlyOnceWith('next')
  })

  it('replaces text synchronously with a snapshot, discarding only pending text', () => {
    const onText = vi.fn()
    const onThinking = vi.fn()
    const onTextSnapshot = vi.fn()
    const buffer = createLalangStreamBuffer({ onText, onThinking, onTextSnapshot })
    buffer.enqueueText('obsolete')
    buffer.enqueueThinking('still valid')
    vi.advanceTimersByTime(50)
    const staleFrames = [...frames.values()]
    buffer.setTextSnapshot('canonical')
    expect(onTextSnapshot).toHaveBeenCalledExactlyOnceWith('canonical')
    staleFrames.forEach((callback) => callback())
    expect(onText).not.toHaveBeenCalled()
    expect(onThinking).toHaveBeenCalledExactlyOnceWith('still valid')
    buffer.enqueueText(' suffix')
    advanceAndPaint(49)
    expect(onText).not.toHaveBeenCalled()
    advanceAndPaint(1)
    expect(onText).toHaveBeenCalledExactlyOnceWith(' suffix')
  })

  it('reports a missing snapshot callback without silently dropping buffered text', () => {
    const onText = vi.fn()
    const buffer = createLalangStreamBuffer({ onText })
    buffer.enqueueText('kept')
    expect(() => buffer.setTextSnapshot('snapshot')).toThrow('onTextSnapshot')
    buffer.flushNow()
    expect(onText).toHaveBeenCalledExactlyOnceWith('kept')
  })

  it('stops the other channel if a synchronous callback resets the run', () => {
    const onThinking = vi.fn()
    const buffer = createLalangStreamBuffer({ onText: () => buffer.reset(), onThinking })
    buffer.enqueueText('reset now')
    buffer.enqueueThinking('discard')
    buffer.flushNow()
    expect(onThinking).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('works without browser RAF using cancellable timeout scheduling', () => {
    vi.stubGlobal('requestAnimationFrame', undefined)
    vi.stubGlobal('cancelAnimationFrame', undefined)
    const onText = vi.fn()
    const buffer = createLalangStreamBuffer({ onText })
    buffer.enqueueText('node')
    vi.advanceTimersByTime(51)
    expect(onText).toHaveBeenCalledExactlyOnceWith('node')
    expect(vi.getTimerCount()).toBe(0)
  })
})
