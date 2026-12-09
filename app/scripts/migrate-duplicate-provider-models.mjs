import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LEGACY_PUBLIC_MODEL_IDS = new Set([
  'happyhorse-1.1-i2v',
  'happyhorse-1.1-t2v',
  'happyhorse-1.1-r2v',
])

const RETIRED_PUBLIC_MODEL_IDS = new Set([
  'seedance-2',
  'seedance-2-fast',
])

function canonicalModelId(value) {
  const id = String(value || '').trim()
  const normalized = id.toLowerCase()
  if (normalized.includes('happy-horse-1.1') || normalized.includes('happyhorse-1.1')) return 'happy-horse-1.1'
  if (normalized.includes('minimax-h3')) return 'minimax-h3'
  return ''
}

function isDuplicatePublicModelId(id) {
  const key = String(id || '').trim()
  return LEGACY_PUBLIC_MODEL_IDS.has(key) || (key.startsWith('velapi-') && Boolean(canonicalModelId(key)))
}

function isRetiredPublicModelId(id) {
  return RETIRED_PUBLIC_MODEL_IDS.has(String(id || '').trim())
}

function resolutionAliases(resolution) {
  const value = String(resolution || '').trim()
  return [...new Set([value, value.toLowerCase(), value.toUpperCase()])]
}

function containsResolution(node, resolution) {
  if (!node || typeof node !== 'object') return false
  if (node.type === 'literal') {
    const values = Array.isArray(node.value) ? node.value : [node.value]
    return values.some(value => String(value || '').trim().toLowerCase() === String(resolution).trim().toLowerCase())
  }
  return Object.values(node).some(value => containsResolution(value, resolution))
}

function fallbackExpression(node) {
  let current = node
  while (current?.op === 'if' && current.else) current = current.else
  return current
}

function routedChannelModels(connections, routes, publicModelId) {
  const binding = routes.bindings?.[publicModelId]
  const ids = binding?.mode === 'group'
    ? (routes.groups?.[binding.routeGroupId]?.members || []).map(member => String(member?.channelModelId || '').trim())
    : [String(binding?.channelModelId || '').trim()]
  return ids.map(id => connections.channelModels?.[id]).filter(Boolean)
}

function normalizeVideoResolutionPricing(models, connections, routes) {
  const normalizedModelIds = []
  for (const [publicModelId, model] of Object.entries(models)) {
    if (publicModelId.startsWith('_') || model?.resourcePricing?.category !== 'video') continue
    const channelModel = routedChannelModels(connections, routes, publicModelId)
      .find(candidate => Array.isArray(candidate?.videoCapabilities?.resolutions)
        && candidate.videoCapabilities.resolutions.length > 0)
    const resolution = channelModel?.videoCapabilities?.resolutions?.[0]
    if (!resolution) continue

    const expression = model.resourcePricing.expression
    const durationExpression = expression?.op === 'multiply'
      ? expression.args?.find(argument => argument?.op === 'multiply'
        && argument.args?.[0]?.type === 'variable'
        && argument.args[0].name === 'duration')
      : null
    const rateExpression = durationExpression?.args?.[1]
    if (!durationExpression || !rateExpression || containsResolution(rateExpression, resolution)) continue

    durationExpression.args[1] = {
      op: 'if',
      condition: {
        op: 'in',
        args: [
          { type: 'variable', name: 'resolution' },
          { type: 'literal', value: resolutionAliases(resolution) },
        ],
      },
      then: structuredClone(fallbackExpression(rateExpression)),
      else: rateExpression,
    }
    normalizedModelIds.push(publicModelId)
  }
  return normalizedModelIds
}

function writeJsonAtomic(file, value) {
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(temporary, file)
}

function channelModelCanonicalId(id, channelModel) {
  return canonicalModelId(
    channelModel?.logicalModelId
      || channelModel?.upstreamModel
      || channelModel?.label
      || id,
  )
}

function chooseChannelModelId(connections, publicModelId) {
  const entries = Object.entries(connections.channelModels || {})
    .filter(([id, model]) => channelModelCanonicalId(id, model) === publicModelId
      && !LEGACY_PUBLIC_MODEL_IDS.has(id))
  const exact = entries.find(([id]) => id === publicModelId)
  const mapped = entries.find(([, model]) => model?.logicalModelId === publicModelId)
  return (exact || mapped || entries[0] || [])[0] || ''
}

export function cleanupDuplicateProviderModels(input = {}) {
  const models = input.models && typeof input.models === 'object' ? input.models : {}
  const connections = input.connections && typeof input.connections === 'object' ? input.connections : {}
  const routes = input.routes && typeof input.routes === 'object' ? input.routes : {}
  connections.schemaVersion = 2
  connections.channels ||= {}
  connections.channelModels ||= {}
  routes.schemaVersion = 2
  routes.bindings ||= {}
  routes.groups ||= {}

  const removedPublicModelIds = Object.keys(models).filter(id => isDuplicatePublicModelId(id) || isRetiredPublicModelId(id))
  for (const id of removedPublicModelIds) delete models[id]
  if (Array.isArray(models._modelOrder)) {
    models._modelOrder = models._modelOrder.filter(id => !isDuplicatePublicModelId(id) && !isRetiredPublicModelId(id))
  }

  const removedLegacyChannelIds = []
  for (const id of LEGACY_PUBLIC_MODEL_IDS) {
    if (connections.channels[id]) {
      delete connections.channels[id]
      removedLegacyChannelIds.push(id)
    }
    if (connections.channelModels[id]) delete connections.channelModels[id]
  }

  const removedRetiredChannelIds = []
  for (const id of RETIRED_PUBLIC_MODEL_IDS) {
    if (connections.channels[id]) {
      delete connections.channels[id]
      removedRetiredChannelIds.push(id)
    }
    if (connections.channelModels[id]) delete connections.channelModels[id]
  }

  const removedBindingIds = []
  for (const [publicModelId, binding] of Object.entries(routes.bindings)) {
    if (isDuplicatePublicModelId(publicModelId)
      || isRetiredPublicModelId(publicModelId)
      || LEGACY_PUBLIC_MODEL_IDS.has(String(binding?.channelModelId || '').trim())
      || isRetiredPublicModelId(binding?.channelModelId)) {
      delete routes.bindings[publicModelId]
      removedBindingIds.push(publicModelId)
    }
  }

  const removedLegacyGroupMembers = []
  for (const group of Object.values(routes.groups)) {
    if (!Array.isArray(group?.members)) continue
    group.members = group.members.filter(member => {
      const id = String(member?.channelModelId || '').trim()
      const keep = !LEGACY_PUBLIC_MODEL_IDS.has(id) && !isRetiredPublicModelId(id)
      if (!keep) removedLegacyGroupMembers.push(id)
      return keep
    })
  }

  const routeTargets = {}
  for (const [id, channelModel] of Object.entries(connections.channelModels)) {
    const publicModelId = channelModelCanonicalId(id, channelModel)
    if (!publicModelId || !models[publicModelId] || LEGACY_PUBLIC_MODEL_IDS.has(id)) continue
    channelModel.logicalModelId = publicModelId
    channelModel.publicationMode = 'route-only'
    routeTargets[publicModelId] ||= id
  }

  for (const publicModelId of ['happy-horse-1.1', 'minimax-h3']) {
    if (!models[publicModelId]) continue
    const target = chooseChannelModelId(connections, publicModelId) || routeTargets[publicModelId]
    if (!target) continue
    routes.bindings[publicModelId] = { mode: 'direct', channelModelId: target, routeGroupId: '' }
    routeTargets[publicModelId] = target
  }

  const normalizedVideoPricingModelIds = normalizeVideoResolutionPricing(models, connections, routes)

  return {
    models,
    connections,
    routes,
    removedPublicModelIds,
    removedLegacyChannelIds,
    removedRetiredChannelIds,
    removedBindingIds,
    normalizedVideoPricingModelIds,
    removedLegacyGroupMembers,
    routeTargets,
  }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function main() {
  const dataDir = path.resolve(process.argv[2] || path.join(process.cwd(), 'server', 'data'))
  const modelsPath = path.join(dataDir, 'models.json')
  const connectionsPath = path.join(dataDir, 'provider-connections.json')
  const routesPath = path.join(dataDir, 'route-groups.json')
  const result = cleanupDuplicateProviderModels({
    models: readJson(modelsPath),
    connections: readJson(connectionsPath),
    routes: readJson(routesPath),
  })
  writeJsonAtomic(modelsPath, result.models)
  writeJsonAtomic(connectionsPath, result.connections)
  writeJsonAtomic(routesPath, result.routes)
  console.log(JSON.stringify({
    ok: true,
    removedPublicModelIds: result.removedPublicModelIds,
    removedLegacyChannelIds: result.removedLegacyChannelIds,
    removedRetiredChannelIds: result.removedRetiredChannelIds,
    removedBindingIds: result.removedBindingIds,
    normalizedVideoPricingModelIds: result.normalizedVideoPricingModelIds,
    routeTargets: result.routeTargets,
  }))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main()
