import { ref } from 'vue'
import {
  authenticatedFetch,
  clearSessionTokens,
  ensureAccessToken,
  getAccessToken,
  getRefreshToken,
  hasStoredSession,
  logoutSession,
  refreshAccessToken,
  setSessionTokens,
} from '../utils/authSession.js'
import { clearFirstTouchReferral, getFirstTouchReferral } from '../utils/referralAttribution.js'

const API_BASE = ''
const PUBLIC_AUTH_PATHS = new Set(['/auth/refresh', '/auth/login', '/auth/register'])

class ApiClient {
  get token() { return getAccessToken() }
  get refreshToken() { return getRefreshToken() }

  setTokens(accessToken, refreshToken) {
    setSessionTokens(accessToken, refreshToken)
  }

  clearTokens() {
    clearSessionTokens()
  }

  async tryRefresh() {
    try {
      await refreshAccessToken({ force: true })
      return true
    } catch {
      return false
    }
  }

  async request(method, path, body) {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 360000)
    const options = {
      method,
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
    }
    if (body !== undefined) options.body = JSON.stringify(body)

    try {
      const response = PUBLIC_AUTH_PATHS.has(path)
        ? await fetch(API_BASE + path, options)
        : await authenticatedFetch(API_BASE + path, options)
      const raw = await response.text()
      let data = {}
      if (raw) {
        try { data = JSON.parse(raw) } catch {
          throw Object.assign(new Error('Invalid JSON response'), {
            status: response.status || 502,
            error: 'Invalid JSON response: ' + raw.substring(0, 200),
          })
        }
      }
      if (!response.ok) throw Object.assign({ status: response.status }, data)
      return data
    } catch (error) {
      if (error?.name === 'AbortError') throw { status: 0, error: 'Request timed out' }
      throw error
    } finally {
      clearTimeout(timeoutId)
    }
  }

  async requestForm(path, formData) {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 360000)
    try {
      const response = await authenticatedFetch(API_BASE + path, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      })
      const data = await response.json().catch(() => ({ error: 'Invalid JSON response' }))
      if (!response.ok) throw Object.assign({ status: response.status }, data)
      return data
    } catch (error) {
      if (error?.name === 'AbortError') throw { status: 0, error: 'Request timed out' }
      throw error
    } finally {
      clearTimeout(timeoutId)
    }
  }

  async register(email, password, name, verificationCode, inviteCode = '') {
    const referralCode = inviteCode || getFirstTouchReferral()
    const data = await this.request('POST', '/auth/register', { email, password, name, verificationCode, inviteCode: referralCode || undefined })
    if (referralCode) clearFirstTouchReferral()
    this.setTokens(data.accessToken, data.refreshToken)
    isLoggedIn.value = true
    user.value = data.user || await this.me().catch(() => null)
    return data
  }

  async login(email, password) {
    const data = await this.request('POST', '/auth/login', { email, password })
    this.setTokens(data.accessToken, data.refreshToken)
    isLoggedIn.value = true
    user.value = data.user || await this.me().catch(() => null)
    return data
  }

  async me() { return this.request('GET', '/auth/me') }

  async refresh() {
    await refreshAccessToken({ force: true })
    return { accessToken: this.token, refreshToken: this.refreshToken }
  }

  async logout() {
    await logoutSession()
    isLoggedIn.value = false
    user.value = null
  }

  async encrypt(plaintext) { return this.request('POST', '/crypto/encrypt', { plaintext }) }
  async encryptJSON(data) { return this.request('POST', '/crypto/encrypt-json', { data }) }
  async sign(data) { return this.request('POST', '/crypto/sign', { data }) }
  async createApiKey(name, scopes) { return this.request('POST', '/api-keys', { name, scopes }) }
  async listApiKeys() { return this.request('GET', '/api-keys') }
  async revokeApiKey(id) { return this.request('DELETE', '/api-keys/' + id) }
  async verifyKey(apiKey) {
    const response = await fetch(API_BASE + '/api/verify-key', { method: 'GET', headers: { 'X-API-KEY': apiKey } })
    return response.json()
  }
  isLoggedIn() { return hasStoredSession() }
}

const api = new ApiClient()
const user = ref(null)
const isLoggedIn = ref(hasStoredSession())

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (['preview_token', 'token', 'refreshToken'].includes(event.key)) {
      isLoggedIn.value = hasStoredSession()
    }
  })
}

function loadCachedUser() {
  try { return JSON.parse(localStorage.getItem('_user_cache') || 'null') } catch { return null }
}

export function useApi() {
  const checkAuth = async () => {
    if (!hasStoredSession()) {
      isLoggedIn.value = false
      user.value = null
      return
    }

    try {
      await ensureAccessToken()
      user.value = await api.me()
      localStorage.setItem('_user_cache', JSON.stringify(user.value))
      isLoggedIn.value = true
    } catch (error) {
      if (error?.code === 'AUTH_EXPIRED') {
        isLoggedIn.value = false
        user.value = null
        localStorage.removeItem('_user_cache')
        return
      }
      user.value = user.value || loadCachedUser()
      isLoggedIn.value = hasStoredSession()
    }
  }
  return { api, user, isLoggedIn, checkAuth }
}
