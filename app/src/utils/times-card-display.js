import { resolveModelLabel } from './model-catalog.js'

function availableUses(lot = {}) {
  if (Number.isFinite(Number(lot.available))) return Math.max(0, Number(lot.available))
  return Math.max(0, Number(lot.remaining || 0) - Number(lot.reserved || 0))
}

function formatExpiry(value) {
  const date = new Date(value)
  if (!value || !Number.isFinite(date.getTime())) return '长期有效'
  return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')} 到期`
}

export function buildTimesCardDisplayGroups(timesCards = {}, models = [], now = Date.now()) {
  const groups = new Map()
  for (const lot of Array.isArray(timesCards?.lots) ? timesCards.lots : []) {
    const expiresAt = String(lot?.expiresAt || '')
    const expired = lot?.expired === true || (expiresAt && new Date(expiresAt).getTime() <= now)
    const uses = availableUses(lot)
    if (lot?.status !== 'active' || expired || uses <= 0) continue

    const modelIds = [...new Set((Array.isArray(lot.modelIds) ? lot.modelIds : []).map(String).filter(Boolean))]
    const resolutions = [...new Set((Array.isArray(lot.resolutionKeys) ? lot.resolutionKeys : []).map(String).filter(Boolean))]
    const maxDurationSeconds = Math.max(0, Number(lot.maxDurationSeconds || 0))
    const key = JSON.stringify([modelIds.sort(), resolutions.sort(), maxDurationSeconds, expiresAt])
    const existing = groups.get(key)
    if (existing) {
      existing.remaining += uses
      continue
    }

    const modelLabel = modelIds.length
      ? modelIds.map(id => resolveModelLabel(id, models)).join('、')
      : '通用次数卡'
    const constraints = []
    if (resolutions.length) constraints.push(resolutions.join('/'))
    if (maxDurationSeconds > 0) constraints.push(`最长 ${maxDurationSeconds} 秒`)
    constraints.push(formatExpiry(expiresAt))
    groups.set(key, {
      key,
      modelLabel,
      remaining: uses,
      constraints: constraints.join(' · '),
    })
  }
  return [...groups.values()]
}
