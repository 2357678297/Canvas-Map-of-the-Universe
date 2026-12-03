import { authenticatedFetch, hasStoredSession } from './authSession.js'

const STYLE_ID = 'walangx-ui-theme'
const DRAFT_STYLE_ID = 'walangx-ui-theme-draft'
const THEME_SYNC_INTERVAL = 30_000
const THEME_LOAD_TIMEOUT = 4_000

const DRAFT_ALIAS = [
  ['--ui-draft-brand', '--ui-brand'],
  ['--ui-draft-action', '--ui-action'],
  ['--ui-draft-on-action', '--ui-on-action'],
  ['--ui-draft-link', '--ui-link'],
  ['--ui-draft-background', '--ui-background'],
  ['--ui-draft-surface', '--ui-surface'],
  ['--ui-draft-surface-raised', '--ui-surface-raised'],
  ['--ui-draft-surface-sunken', '--ui-surface-sunken'],
  ['--ui-draft-text', '--ui-text'],
  ['--ui-draft-muted', '--ui-muted'],
  ['--ui-draft-subtle', '--ui-subtle'],
  ['--ui-draft-border', '--ui-border'],
  ['--ui-draft-border-strong', '--ui-border-strong'],
  ['--ui-draft-focus', '--ui-focus'],
  ['--ui-draft-danger', '--ui-danger'],
  ['--ui-draft-on-danger', '--ui-on-danger'],
  ['--ui-draft-success', '--ui-success'],
  ['--ui-draft-on-success', '--ui-on-success'],
  ['--ui-draft-warning', '--ui-warning'],
  ['--ui-draft-on-warning', '--ui-on-warning'],
  ['--ui-draft-info', '--ui-info'],
  ['--ui-draft-on-info', '--ui-on-info'],
  ['--ui-draft-radius-sm', '--ui-radius-sm'],
  ['--ui-draft-radius-md', '--ui-radius-md'],
  ['--ui-draft-radius-lg', '--ui-radius-lg'],
  ['--ui-draft-font-family', '--ui-font-family'],
  ['--ui-draft-font-color', '--ui-font-color'],
  ['--ui-draft-font-size', '--ui-font-size'],
  ['--ui-draft-font-body', '--ui-font-body'],
  ['--ui-draft-font-label', '--ui-font-label'],
  ['--ui-draft-font-title', '--ui-font-title'],
  ['--ui-draft-font-small', '--ui-font-small'],
  ['--ui-draft-font-note', '--ui-font-note'],
  ['--ui-draft-font-notice', '--ui-font-notice'],
  ['--ui-draft-font-micro', '--ui-font-micro'],
  ['--ui-draft-line-body', '--ui-line-body'],
  ['--ui-draft-line-compact', '--ui-line-compact'],
  ['--card-draft-compact-type', '--card-compact-type'],
  ['--card-draft-compact-leading', '--card-compact-leading'],
  ['--card-draft-compact-pad', '--card-compact-pad'],
  ['--card-draft-compact-media', '--card-compact-media'],
  ['--card-draft-compact-thumb', '--card-compact-thumb'],
  ['--card-draft-roomy-type', '--card-roomy-type'],
  ['--card-draft-roomy-leading', '--card-roomy-leading'],
  ['--card-draft-roomy-pad', '--card-roomy-pad'],
  ['--card-draft-roomy-media', '--card-roomy-media'],
  ['--card-draft-roomy-thumb', '--card-roomy-thumb'],
]

let publishedVersion = 0
let publishedLoadPromise = null
let publishedLoadForce = false
let forcedLoadPromise = null
let syncTimer = null
let syncHandler = null

function setThemeCssState(state) {
  document.documentElement.dataset.themeCssState = state
}

function loadReplacementStylesheet(href) {
  const candidate = document.createElement('link')
  candidate.rel = 'stylesheet'
  candidate.href = href
  return new Promise(resolve => {
    let settled = false
    const finish = loaded => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      candidate.onload = null
      candidate.onerror = null
      if (loaded) {
        const previous = document.getElementById(STYLE_ID)
        candidate.id = STYLE_ID
        candidate.dataset.loadedHref = href
        const draft = document.getElementById(DRAFT_STYLE_ID)
        if (draft?.parentNode === document.head) document.head.insertBefore(candidate, draft)
        else document.head.appendChild(candidate)
        previous?.remove()
      } else {
        candidate.remove()
      }
      resolve(loaded)
    }
    const timer = window.setTimeout(() => finish(false), THEME_LOAD_TIMEOUT)
    candidate.onload = () => finish(true)
    candidate.onerror = () => finish(false)
    document.head.appendChild(candidate)
  })
}

function ensureLink(id) {
  let el = document.getElementById(id)
  if (!el) {
    el = document.createElement('link')
    el.id = id
    el.rel = 'stylesheet'
    document.head.appendChild(el)
  }
  return el
}

function ensureInline(id) {
  let el = document.getElementById(id)
  if (!el) {
    el = document.createElement('style')
    el.id = id
    document.head.appendChild(el)
  }
  return el
}

function aliasDraftCss(css) {
  const mapped = DRAFT_ALIAS.map(([from, to]) => `${to}:var(${from})`).join(';')
  return `${css}:root:not([data-theme="light"]),[data-theme="dark"]{${mapped};}[data-theme="light"]{${mapped};}`
}

async function fetchPublishedTheme() {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 1_800)
  try {
    const response = await fetch('/api/ui-theme', { cache: 'no-store', signal: controller.signal })
    if (!response.ok) throw new Error(`主题版本读取失败 (${response.status})`)
    const data = await response.json()
    const version = Number(data?.theme?.version)
    if (!Number.isSafeInteger(version) || version < 1) throw new Error('主题版本响应无效')
    return version
  } finally {
    window.clearTimeout(timeout)
  }
}

export async function loadPublishedUiTheme({ force = false } = {}) {
  if (forcedLoadPromise) return forcedLoadPromise
  if (publishedLoadPromise) {
    if (!force || publishedLoadForce) return publishedLoadPromise
    const previousLoad = publishedLoadPromise
    forcedLoadPromise = previousLoad.then(
      () => {
        forcedLoadPromise = null
        return loadPublishedUiTheme({ force: true })
      },
      () => {
        forcedLoadPromise = null
        return loadPublishedUiTheme({ force: true })
      },
    )
    return forcedLoadPromise
  }
  publishedLoadForce = force
  publishedLoadPromise = (async () => {
    try {
      const version = await fetchPublishedTheme()
      const link = document.getElementById(STYLE_ID)
      if (!force && version === publishedVersion && link?.dataset.loadedHref) {
        setThemeCssState('ready')
        return true
      }
      const loaded = await loadReplacementStylesheet(`/api/ui-theme.css?v=${version}`)
      if (!loaded) {
        setThemeCssState('fallback')
        return false
      }
      publishedVersion = version
      setThemeCssState('ready')
      return true
    } catch {
      setThemeCssState('fallback')
      return false
    }
  })().finally(() => {
    publishedLoadPromise = null
    publishedLoadForce = false
  })
  return publishedLoadPromise
}

export function startPublishedUiThemeSync() {
  stopPublishedUiThemeSync()
  let checking = false
  syncHandler = async () => {
    if (checking || document.visibilityState === 'hidden') return
    checking = true
    try { await loadPublishedUiTheme() } finally { checking = false }
  }
  syncTimer = window.setInterval(syncHandler, THEME_SYNC_INTERVAL)
  window.addEventListener('focus', syncHandler)
  document.addEventListener('visibilitychange', syncHandler)
  return stopPublishedUiThemeSync
}

export function stopPublishedUiThemeSync() {
  if (syncTimer !== null) window.clearInterval(syncTimer)
  syncTimer = null
  if (syncHandler) {
    window.removeEventListener('focus', syncHandler)
    document.removeEventListener('visibilitychange', syncHandler)
  }
  syncHandler = null
}

export async function loadDraftUiTheme() {
  if (!hasStoredSession()) {
    clearDraftUiTheme()
    return false
  }
  try {
    const response = await authenticatedFetch('/api/admin/ui-theme.css', { cache: 'no-store' })
    if (!response.ok) {
      clearDraftUiTheme()
      return false
    }
    const css = await response.text()
    ensureInline(DRAFT_STYLE_ID).textContent = aliasDraftCss(css)
    return true
  } catch {
    clearDraftUiTheme()
    return false
  }
}

export function clearDraftUiTheme() {
  document.getElementById(DRAFT_STYLE_ID)?.remove()
}

export async function applyDraftQueryPreview() {
  try {
    const draft = new URLSearchParams(window.location.search).get('uiDraft') === '1'
    if (draft) return loadDraftUiTheme()
    clearDraftUiTheme()
    return false
  } catch {
    return false
  }
}
