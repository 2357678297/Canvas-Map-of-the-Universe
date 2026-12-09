/**
 * Minimal in-process rate-limited queue used to serialize expensive,
 * user-triggered operations (canvas matting) without adding a production
 * dependency. `run(fn)` resolves when fn completes; excess callers wait in a
 * FIFO chain so the active count never exceeds `concurrency`.
 */

export function createSimpleRateQueue({ concurrency = 1 } = {}) {
  const limit = Math.max(1, Math.round(Number(concurrency) || 1))
  let active = 0
  let tail = Promise.resolve()

  function run(fn) {
    const execute = tail.then(async () => {
      active += 1
      try {
        return await Promise.resolve().then(fn)
      } finally {
        active = Math.max(0, active - 1)
      }
    })
    // keep the chain alive even when the previous task rejects
    tail = execute.catch(() => {})
    return execute
  }

  return {
    run,
    get active() {
      return active
    },
    get pending() {
      return limit
    },
  }
}
