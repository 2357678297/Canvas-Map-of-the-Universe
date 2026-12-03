export function createAdminSurfaceLoader(loaders = {}, onStateChange = () => {}) {
  const loaded = new Set()
  const pending = new Map()

  function notify(key, status, details = {}) {
    onStateChange(key, { status, ...details })
  }

  function load(key, { force = false } = {}) {
    const tasks = Array.isArray(loaders[key]) ? loaders[key] : []
    if (!tasks.length) {
      notify(key, 'ready', { taskCount: 0 })
      loaded.add(key)
      return Promise.resolve({ key, status: 'ready', taskCount: 0, failures: [] })
    }
    if (pending.has(key)) return pending.get(key)
    if (!force && loaded.has(key)) {
      return Promise.resolve({ key, status: 'cached', taskCount: tasks.length, failures: [] })
    }

    notify(key, 'loading', { taskCount: tasks.length })
    const request = Promise.allSettled(tasks.map(task => Promise.resolve().then(task)))
      .then(results => {
        const failures = results.filter(result => result.status === 'rejected')
        if (!failures.length) loaded.add(key)
        notify(key, failures.length ? 'error' : 'ready', {
          taskCount: tasks.length,
          failureCount: failures.length,
        })
        return {
          key,
          status: failures.length ? 'error' : 'ready',
          taskCount: tasks.length,
          failures,
        }
      })
      .finally(() => pending.delete(key))

    pending.set(key, request)
    return request
  }

  function register(key, tasks = []) {
    loaders[key] = Array.isArray(tasks) ? tasks : []
    loaded.delete(key)
    return loaders[key].length
  }

  return {
    load,
    register,
    isLoaded: key => loaded.has(key),
    isLoading: key => pending.has(key),
    reset: key => loaded.delete(key),
  }
}
