import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const flushTasks = () => new Promise(resolve => setImmediate(resolve))

function createDocument() {
  const nodes = []
  return {
    nodes,
    document: {
      documentElement: { dataset: {} },
      visibilityState: 'visible',
      head: {
        appendChild(node) {
          node.parentNode = this
          const index = nodes.indexOf(node)
          if (index >= 0) nodes.splice(index, 1)
          nodes.push(node)
        },
        insertBefore(node, reference) {
          node.parentNode = this
          const currentIndex = nodes.indexOf(node)
          if (currentIndex >= 0) nodes.splice(currentIndex, 1)
          const index = nodes.indexOf(reference)
          if (index < 0) nodes.push(node)
          else nodes.splice(index, 0, node)
        },
      },
      createElement(tagName) {
        return {
          tagName: tagName.toUpperCase(),
          dataset: {},
          remove() {
            const index = nodes.indexOf(this)
            if (index >= 0) nodes.splice(index, 1)
          },
        }
      },
      getElementById(id) {
        return nodes.find(node => node.id === id) || null
      },
      addEventListener() {},
      removeEventListener() {},
    },
  }
}

function themeResponse(version) {
  return { ok: true, json: async () => ({ theme: { version } }) }
}

describe('published UI theme synchronization', () => {
  let originalDocument
  let originalWindow
  let originalFetch

  beforeEach(() => {
    originalDocument = globalThis.document
    originalWindow = globalThis.window
    originalFetch = globalThis.fetch
    const dom = createDocument()
    globalThis.document = dom.document
    globalThis.__themeTestNodes = dom.nodes
    globalThis.window = {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      addEventListener() {},
      removeEventListener() {},
    }
  })

  afterEach(() => {
    globalThis.document = originalDocument
    globalThis.window = originalWindow
    globalThis.fetch = originalFetch
    delete globalThis.__themeTestNodes
    vi.resetModules()
  })

  it('deduplicates concurrent forced refreshes after stale synchronization settles', async () => {
    let resolveStaleResponse
    const staleResponse = new Promise(resolve => {
      resolveStaleResponse = resolve
    })
    let fetchCalls = 0
    globalThis.fetch = vi.fn(() => {
      fetchCalls += 1
      if (fetchCalls === 1) return Promise.resolve(themeResponse(1))
      if (fetchCalls === 2) return staleResponse
      return Promise.resolve(themeResponse(3))
    })

    const { loadPublishedUiTheme } = await import('../uiThemeClient.js')
    const initialLoad = loadPublishedUiTheme()
    await flushTasks()
    await flushTasks()
    const initialCandidate = globalThis.__themeTestNodes.find(node => node.tagName === 'LINK' && !node.id)
    initialCandidate.onload()
    await expect(initialLoad).resolves.toBe(true)

    const syncLoad = loadPublishedUiTheme()
    await flushTasks()
    const forcedLoadA = loadPublishedUiTheme({ force: true })
    const forcedLoadB = loadPublishedUiTheme({ force: true })
    expect(forcedLoadB).not.toBe(forcedLoadA)

    resolveStaleResponse(themeResponse(1))
    await flushTasks()
    await flushTasks()
    await flushTasks()

    expect(fetchCalls).toBe(3)
    const forcedCandidate = globalThis.__themeTestNodes.find(node => node.tagName === 'LINK' && !node.id)
    expect(forcedCandidate?.href).toBe('/api/ui-theme.css?v=3')
    forcedCandidate.onload()

    await expect(syncLoad).resolves.toBe(true)
    await expect(forcedLoadA).resolves.toBe(true)
    await expect(forcedLoadB).resolves.toBe(true)
    expect(document.getElementById('walangx-ui-theme')?.href).toBe('/api/ui-theme.css?v=3')
  })

  it('recovers with a forced refresh when the stale synchronization request fails', async () => {
    let rejectStaleResponse
    const staleResponse = new Promise((resolve, reject) => {
      rejectStaleResponse = reject
    })
    let fetchCalls = 0
    globalThis.fetch = vi.fn(() => {
      fetchCalls += 1
      if (fetchCalls === 1) return Promise.resolve(themeResponse(1))
      if (fetchCalls === 2) return staleResponse
      return Promise.resolve(themeResponse(4))
    })

    const { loadPublishedUiTheme } = await import('../uiThemeClient.js')
    const initialLoad = loadPublishedUiTheme()
    await flushTasks()
    await flushTasks()
    const initialCandidate = globalThis.__themeTestNodes.find(node => node.tagName === 'LINK' && !node.id)
    initialCandidate.onload()
    await expect(initialLoad).resolves.toBe(true)

    const syncLoad = loadPublishedUiTheme()
    await flushTasks()
    const forcedLoad = loadPublishedUiTheme({ force: true })
    rejectStaleResponse(new Error('stale sync failed'))
    await flushTasks()
    await flushTasks()
    await flushTasks()

    expect(fetchCalls).toBe(3)
    const forcedCandidate = globalThis.__themeTestNodes.find(node => node.tagName === 'LINK' && !node.id)
    expect(forcedCandidate?.href).toBe('/api/ui-theme.css?v=4')
    forcedCandidate.onload()

    await expect(syncLoad).resolves.toBe(false)
    await expect(forcedLoad).resolves.toBe(true)
    expect(document.getElementById('walangx-ui-theme')?.href).toBe('/api/ui-theme.css?v=4')
  })

  it('keeps the published stylesheet before the draft aliases after a forced refresh', async () => {
    let fetchCalls = 0
    globalThis.fetch = vi.fn(() => {
      fetchCalls += 1
      return Promise.resolve(themeResponse(fetchCalls))
    })

    const { loadPublishedUiTheme } = await import('../uiThemeClient.js')
    const initialLoad = loadPublishedUiTheme()
    await flushTasks()
    await flushTasks()
    const initialCandidate = globalThis.__themeTestNodes.find(node => node.tagName === 'LINK' && !node.id)
    initialCandidate.onload()
    await expect(initialLoad).resolves.toBe(true)

    const draft = document.createElement('style')
    draft.id = 'walangx-ui-theme-draft'
    document.head.appendChild(draft)
    expect(globalThis.__themeTestNodes.map(node => node.id)).toEqual(['walangx-ui-theme', 'walangx-ui-theme-draft'])

    const forcedLoad = loadPublishedUiTheme({ force: true })
    await flushTasks()
    await flushTasks()
    const forcedCandidate = globalThis.__themeTestNodes.find(node => node.tagName === 'LINK' && !node.id)
    forcedCandidate.onload()

    await expect(forcedLoad).resolves.toBe(true)
    expect(globalThis.__themeTestNodes.map(node => node.id)).toEqual(['walangx-ui-theme', 'walangx-ui-theme-draft'])
    expect(document.getElementById('walangx-ui-theme')?.href).toBe('/api/ui-theme.css?v=2')
  })
})
