const DAY_SECONDS = 24 * 60 * 60

function twoDigits(value) {
  return String(Math.max(0, Math.floor(Number(value) || 0))).padStart(2, '0')
}

export function splitCountdown(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  const days = Math.floor(safe / DAY_SECONDS)
  const hours = Math.floor((safe % DAY_SECONDS) / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  return {
    days: twoDigits(days),
    hours: twoDigits(hours),
    minutes: twoDigits(minutes),
    seconds: twoDigits(seconds),
  }
}

export function buildTrialCountdown(expiresAt, now = Date.now(), durationDays = 3) {
  const expiresTimestamp = new Date(expiresAt || 0).getTime()
  const hasExpiry = Number.isFinite(expiresTimestamp) && expiresTimestamp > 0
  const remaining = hasExpiry
    ? Math.max(0, Math.ceil((expiresTimestamp - Number(now || 0)) / 1000))
    : Math.max(1, Math.floor(Number(durationDays) || 3)) * DAY_SECONDS
  return {
    ...splitCountdown(remaining),
    active: hasExpiry && remaining > 0,
    expired: hasExpiry && remaining === 0,
    label: hasExpiry ? (remaining > 0 ? '体验权益剩余' : '体验权益已结束') : '开通后权益时长',
  }
}

export function buildTrialOfferCountdown(availability = {}, now = Date.now()) {
  const state = String(availability?.state || 'available')
  const expiresTimestamp = new Date(availability?.countdownExpiresAt || 0).getTime()
  const hasExpiry = Number.isFinite(expiresTimestamp) && expiresTimestamp > 0
  const remaining = hasExpiry ? Math.max(0, Math.ceil((expiresTimestamp - Number(now || 0)) / 1000)) : 0
  const label = state === 'cooldown'
    ? '再次可购买剩余'
    : state === 'paused'
      ? '下一轮开放剩余'
      : hasExpiry
        ? '本轮体验窗口剩余'
        : '体验资格已恢复'
  return {
    ...splitCountdown(remaining),
    active: hasExpiry && remaining > 0,
    expired: hasExpiry && remaining === 0,
    available: state === 'available',
    state,
    label,
  }
}
