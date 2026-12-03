const ACCESS_TOKEN_KEYS = ['preview_token', 'token']
const REFRESH_TOKEN_KEY = 'refreshToken'
const REFRESH_LOCK_NAME = 'walangx-auth-refresh'
const REFRESH_TIMEOUT_MS = 15_000
const MIN_ACCESS_TTL_SECONDS = 45

let refreshPromise = null

export class AuthExpiredError extends Error {
  constructor(message = '登录已过期，请重新登录') {
    super(message)
    this.name = 'AuthExpiredError'
    this.code = 'AUTH_EXPIRED'
  }
}

export class AuthUnavailableError extends Error {
  constructor(message = '网络暂时不可用，已保留登录状态') {
    super(message)
    this.name = 'AuthUnavailableError'
    this.code = 'AUTH_UNAVAILABLE'
  }
}

function storage() {
  return typeof localStorage === 'undefined' ? null : localStorage
}

function decodeJwtPayload(token) {
  try {
    const encoded = String(token || '').split('.')[1]
    if (!encoded) return null
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
    const json = typeof atob === 'function'
      ? decodeURIComponent(Array.from(atob(padded), char => `%${char.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''))
      : Buffer.from(padded, 'base64').toString('utf8')
    return JSON.parse(json)
  } catch {
    return null
  }
}

export function getAccessToken() {
  const target = storage()
  if (!target) return ''
  for (const key of ACCESS_TOKEN_KEYS) {
    const token = target.getItem(key)
    if (token) return token
  }
  return ''
}

export function getRefreshToken() {
  return storage()?.getItem(REFRESH_TOKEN_KEY) || ''
}

export function hasStoredSession() {
  return Boolean(getAccessToken() || getRefreshToken())
}

export function setAccessToken(accessToken) {
  const target = storage()
  if (!target) return
  if (accessToken) {
    for (const key of ACCESS_TOKEN_KEYS) target.setItem(key, accessToken)
  } else {
    for (const key of ACCESS_TOKEN_KEYS) target.removeItem(key)
  }
}

export function setSessionTokens(accessToken, refreshToken) {
  const target = storage()
  if (!target) return
  setAccessToken(accessToken)
  if (refreshToken) target.setItem(REFRESH_TOKEN_KEY, refreshToken)
}

export function clearSessionTokens({ expectedRefreshToken } = {}) {
  const target = storage()
  if (!target) return false
  if (expectedRefreshToken && getRefreshToken() !== expectedRefreshToken) return false
  for (const key of ACCESS_TOKEN_KEYS) target.removeItem(key)
  target.removeItem(REFRESH_TOKEN_KEY)
  return true
}

export function isAccessTokenFresh(token = getAccessToken(), minTtlSeconds = MIN_ACCESS_TTL_SECONDS) {
  const payload = decodeJwtPayload(token)
  if (!payload?.exp) return false
  return payload.exp - Math.floor(Date.now() / 1000) > minTtlSeconds
}

async function withRefreshLock(task) {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : null
  if (locks?.request) return locks.request(REFRESH_LOCK_NAME, task)
  return task()
}

async function postRefresh(fetchImpl, refreshToken) {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS)
  try {
    return await fetchImpl('/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      signal: controller.signal,
    })
  } catch (error) {
    throw new AuthUnavailableError(error?.name === 'AbortError'
      ? '登录续期超时，已保留登录状态'
      : '网络暂时不可用，已保留登录状态')
  } finally {
    clearTimeout(timeoutId)
  }
}

export async function refreshAccessToken({ force = false, staleAccessToken = '', fetchImpl = fetch } = {}) {
  if (refreshPromise) return refreshPromise

  refreshPromise = withRefreshLock(async () => {
    const currentAccessToken = getAccessToken()
    if (staleAccessToken && currentAccessToken && currentAccessToken !== staleAccessToken && isAccessTokenFresh(currentAccessToken)) {
      return currentAccessToken
    }
    if (!force && isAccessTokenFresh(currentAccessToken)) return currentAccessToken

    const refreshToken = getRefreshToken()
    if (!refreshToken) {
      setAccessToken('')
      throw new AuthExpiredError()
    }

    const response = await postRefresh(fetchImpl, refreshToken)
    if (!response.ok) {
      if (response.status === 400 || response.status === 401) {
        const newerAccessToken = getAccessToken()
        if (getRefreshToken() !== refreshToken && isAccessTokenFresh(newerAccessToken)) return newerAccessToken
        clearSessionTokens({ expectedRefreshToken: refreshToken })
        throw new AuthExpiredError()
      }
      throw new AuthUnavailableError(`登录续期服务暂时不可用（${response.status}）`)
    }

    let data
    try {
      data = await response.json()
    } catch {
      throw new AuthUnavailableError('登录续期响应异常，已保留登录状态')
    }
    if (!data?.accessToken) throw new AuthUnavailableError('登录续期响应缺少访问令牌')
    setSessionTokens(data.accessToken, data.refreshToken || refreshToken)
    return data.accessToken
  })

  try {
    return await refreshPromise
  } finally {
    refreshPromise = null
  }
}

export async function ensureAccessToken(options = {}) {
  const token = getAccessToken()
  if (isAccessTokenFresh(token, options.minTtlSeconds ?? MIN_ACCESS_TTL_SECONDS)) return token
  return refreshAccessToken({ ...options, staleAccessToken: token })
}

export async function authenticatedFetch(input, init = {}, { retry401 = true, fetchImpl = fetch } = {}) {
  const token = await ensureAccessToken({ fetchImpl })
  const headers = new Headers(init.headers || {})
  headers.set('Authorization', `Bearer ${token}`)
  let response = await fetchImpl(input, { ...init, headers })

  if (response.status === 401 && retry401) {
    const refreshedToken = await refreshAccessToken({ force: true, staleAccessToken: token, fetchImpl })
    const retryHeaders = new Headers(init.headers || {})
    retryHeaders.set('Authorization', `Bearer ${refreshedToken}`)
    response = await fetchImpl(input, { ...init, headers: retryHeaders })
  }
  return response
}

export async function logoutSession({ fetchImpl = fetch } = {}) {
  try {
    const accessToken = await ensureAccessToken({ fetchImpl })
    const refreshToken = getRefreshToken()
    await fetchImpl('/auth/logout', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refreshToken }),
    })
  } catch {
    // Local logout must always complete, including while offline.
  } finally {
    clearSessionTokens()
  }
}

export function createAuthRequestId(prefix = 'request') {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return `${prefix}_${uuid}`
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`
}
