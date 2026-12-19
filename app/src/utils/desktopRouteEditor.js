import { supportsRouteFallback } from '../../shared/desktop-model-config.js'

export const routeKey = row => `${row.source}:${row.modelId}`
const normalize = text => String(text || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')

// Keep only public display fields. A model with the same name in two Key groups is two different routes.
export function routeModels(state, platform, feature) {
  const channels = new Map(state.channels.map(c => [c.id, c.name]))
  const result = new Map()
  function add(source, model, channelId, channel, groupId, group) {
    const row = { source, modelId:model.id, name:model.label || model.name || model.model || model.id,
      channelId, channel, groupId, group }
    row.key = routeKey(row)
    if (result.has(row.key)) return
    row.origin = [...new Set([channel,group].filter(Boolean))].join(' · ')
    const actual = model.model && model.model !== row.name ? model.model : ''
    row.full = [row.name, actual, row.origin].filter(Boolean).join(' · ')
    row.search = [row.name, actual, channel, group].map(normalize).join(' ')
    result.set(row.key, row)
  }
  for (const group of state.connections) {
    for (const model of group.models) {
      if (!model.capabilities.includes(feature)) continue
      add('custom', model, group.channelId || group.id, channels.get(group.channelId) || group.name, group.id, group.name)
    }
  }
  for (const model of platform) {
    if (model.source === 'platform' && model.desktopFeatures?.includes(feature)) {
      add('platform', model, 'platform:points', '平台积分', 'platform:points', '平台积分')
    }
  }
  return result
}

export function routeSelection(saved, models, feature) {
  const fallback = saved?.fallbacks ?? (saved?.fallback ? [saved.fallback] : [])
  return reconcileSelection({
    candidates: saved ? saved.candidates.map(routeKey) : [...models.keys()],
    primary: saved?.default ? routeKey(saved.default) : '',
    backups: fallback.map(routeKey),
  }, models, feature)
}

export function reconcileSelection({ candidates, primary, backups }, models, feature) {
  const allowed = new Set(candidates.filter(key => models.has(key)))
  const first = allowed.has(primary) ? primary : allowed.values().next().value || ''
  const queue = supportsRouteFallback(feature) && models.get(first)?.source === 'custom'
    ? [...new Set(backups)].filter(key => allowed.has(key) && key !== first && models.get(key).source === 'custom') : []
  return { candidates:[...allowed], primary:first, backups:queue }
}

export function routePayload(selection, models) {
  function reference(key) {
    const { source, modelId } = models.get(key)
    return { source, modelId }
  }
  return { candidates:selection.candidates.map(reference), default:selection.primary ? reference(selection.primary) : null,
    fallbacks:selection.backups.map(reference) }
}

export function filterModels(rows, query, channel, group, selected) {
  const words = query.trim().split(/\s+/).map(normalize).filter(Boolean)
  return rows.filter(row => (!channel || row.channelId === channel) && (!group || row.groupId === group)
    && (!selected || selected.has(row.key)) && words.every(word => row.search.includes(word)))
}

export function groupedModels(rows) {
  const channels = new Map()
  for (const row of rows) {
    if (!channels.has(row.channelId)) channels.set(row.channelId, { id:row.channelId, name:row.channel, count:0, groups:new Map() })
    const channel = channels.get(row.channelId)
    if (!channel.groups.has(row.groupId)) channel.groups.set(row.groupId, { id:row.groupId, name:row.group, rows:[] })
    channel.groups.get(row.groupId).rows.push(row)
    channel.count++
  }
  return [...channels.values()].map(c => ({ ...c, groups:[...c.groups.values()] }))
}

// Bulk operations affect only matching rows and never reset selection in another filter.
export function updateMatches(keys, matches, action) {
  const selection = new Set(keys)
  for (const {key} of matches) {
    if (action === 'clear' || (action === 'invert' && selection.has(key))) selection.delete(key)
    else selection.add(key)
  }
  return [...selection]
}

export function moveBackup(keys, from, to) {
  if (from === to || from < 0 || to < 0 || from >= keys.length || to >= keys.length) return keys
  const next = keys.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
