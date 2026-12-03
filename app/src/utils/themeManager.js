import { ref } from 'vue'
import { ensureAccessToken, getAccessToken, hasStoredSession } from './authSession.js'

const STORAGE_KEY_ANON = 'theme'
const STORAGE_KEY_PREFIX = 'theme_user_'

let userId = null
let syncQueue = Promise.resolve()
let serverInitDone = false

export const currentTheme = ref('dark')

function storageKeyFor(uid) {
  return uid ? STORAGE_KEY_PREFIX + uid : STORAGE_KEY_ANON
}

function storageKey() {
  return storageKeyFor(userId)
}

function readLocalThemeFor(uid) {
  try {
    const val = localStorage.getItem(storageKeyFor(uid))
    if (val === 'dark' || val === 'light') return val
  } catch {}
  return null
}

function readLocalTheme() {
  return readLocalThemeFor(userId) || 'dark'
}

function writeLocalTheme(theme) {
  try {
    localStorage.setItem(storageKey(), theme)
  } catch {}
}

function writeLocalThemeFor(uid, theme) {
  try {
    localStorage.setItem(storageKeyFor(uid), theme)
  } catch {}
}

function applyDomTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme)
}

function getUserCache() {
  try { return JSON.parse(localStorage.getItem('_user_cache') || 'null') } catch { return null }
}

function setUserCache(user) {
  try {
    if (user) localStorage.setItem('_user_cache', JSON.stringify(user))
    else localStorage.removeItem('_user_cache')
  } catch {}
}

export function initTheme() {
  if (hasStoredSession()) {
    const cache = getUserCache()
    if (cache?.id) {
      userId = cache.id
      const theme = readLocalThemeFor(userId)
      if (theme) {
        currentTheme.value = theme
        applyDomTheme(theme)
        return
      }
      userId = null
    }
  }
  const theme = readLocalTheme()
  currentTheme.value = theme
  applyDomTheme(theme)
}

export function setThemeUserId(id) {
  if (userId === id) return
  const prevTheme = currentTheme.value
  userId = id
  serverInitDone = false
  const saved = readLocalThemeFor(id)
  if (saved) {
    currentTheme.value = saved
    applyDomTheme(saved)
    return
  }
  writeLocalTheme(prevTheme)
  currentTheme.value = prevTheme
  applyDomTheme(prevTheme)
}

export function clearThemeUserId() {
  if (userId === null) return
  const prevTheme = currentTheme.value
  userId = null
  serverInitDone = false
  const saved = readLocalThemeFor(null)
  if (saved) {
    currentTheme.value = saved
    applyDomTheme(saved)
    return
  }
  writeLocalTheme(prevTheme)
  currentTheme.value = prevTheme
  applyDomTheme(prevTheme)
}

export function applyServerPreferences(preferences, uid) {
  if (uid) setThemeUserId(uid)

  const serverTheme = preferences?.theme
  if (serverTheme === 'dark' || serverTheme === 'light') {
    currentTheme.value = serverTheme
    applyDomTheme(serverTheme)
    writeLocalTheme(serverTheme)
    serverInitDone = true
    return
  }

  if (!serverInitDone) {
    const local = readLocalTheme()
    currentTheme.value = local
    applyDomTheme(local)
    writeLocalTheme(local)
    syncToServer(local)
    serverInitDone = true
  }
}

export function toggleTheme() {
  const next = currentTheme.value === 'dark' ? 'light' : 'dark'
  currentTheme.value = next
  applyDomTheme(next)
  writeLocalTheme(next)
  syncToServer(next)
}

function syncToServer(theme) {
  const targetUserId = userId
  syncQueue = syncQueue.then(() => doSyncToServer(theme, targetUserId)).catch(() => {})
}

async function doSyncToServer(theme, targetUserId) {
  if (!targetUserId || userId !== targetUserId) return

  try {
    await ensureAccessToken()
  } catch {
    return
  }

  if (userId !== targetUserId) return

  const token = getAccessToken()
  if (!token) return

  try {
    const response = await fetch('/auth/preferences', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify({ theme }),
    })

    if (!response.ok) return

    const data = await response.json().catch(() => null)
    if (!data?.preferences?.theme) return

    const cache = getUserCache()
    if (cache && cache.id === targetUserId) {
      setUserCache({ ...cache, preferences: { ...cache.preferences, theme: data.preferences.theme } })
    }
  } catch {}
}
