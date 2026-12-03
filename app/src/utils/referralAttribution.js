const STORAGE_KEY = 'walangx_first_touch_ref'
const TTL_MS = 30 * 24 * 60 * 60 * 1000

export function normalizeReferralCode(value) {
  const code = String(value || '').trim().toUpperCase()
  return /^[A-Z2-9]{6}$/.test(code) ? code : ''
}

export function captureFirstTouchReferral(value, now = Date.now()) {
  if (typeof localStorage === 'undefined') return ''
  const code = normalizeReferralCode(value)
  if (!code) return getFirstTouchReferral(now)
  const existing = getFirstTouchReferral(now)
  if (existing) return existing
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ code, capturedAt: now, expiresAt: now + TTL_MS }))
  return code
}

export function getFirstTouchReferral(now = Date.now()) {
  if (typeof localStorage === 'undefined') return ''
  try {
    const record = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    const code = normalizeReferralCode(record?.code)
    if (!code || Number(record?.expiresAt || 0) <= now) {
      localStorage.removeItem(STORAGE_KEY)
      return ''
    }
    return code
  } catch {
    localStorage.removeItem(STORAGE_KEY)
    return ''
  }
}

export function clearFirstTouchReferral() {
  if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY)
}
