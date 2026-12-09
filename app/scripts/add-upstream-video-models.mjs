import fs from 'node:fs'
import path from 'node:path'
import { buildVideoResourcePricingRule } from '../shared/video-resource-pricing.js'
import { upstreamModelPricingEntry } from '../shared/upstream-model-pricing.js'

const dataDir = path.resolve(process.argv[2] || path.join(process.cwd(), 'server', 'data'))
const modelsPath = path.join(dataDir, 'models.json')
const connectionsPath = path.join(dataDir, 'provider-connections.json')
const routesPath = path.join(dataDir, 'route-groups.json')
const models = JSON.parse(fs.readFileSync(modelsPath, 'utf8'))
const connections = JSON.parse(fs.readFileSync(connectionsPath, 'utf8'))
const routes = JSON.parse(fs.readFileSync(routesPath, 'utf8'))
connections.schemaVersion = 2
connections.channels ||= {}
connections.channelModels ||= {}
routes.schemaVersion = 2
routes.bindings ||= {}
routes.groups ||= {}

const common = {
  type: 'video',
  role: 'video-generate',
  protocol: 'velapi-video-generations',
  active: true,
  visible: true,
  minTier: 'free',
  requiredFeature: '',
  costPerImage: 0,
  costTiers: { free: 0, silver: 0, gold: 0, diamond: 0 },
  pricingFeature: 'video-generate',
  pricingMode: 'surcharge',
}
const commonCapabilities = {
  mode: 'mixed',
  minReferenceImages: 0,
  maxReferenceImages: 9,
  maxReferenceVideos: 1,
  ratioMode: 'select',
  ratios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
  durationMin: 1,
  durationMax: 15,
  durationStep: 1,
  supportsAudio: false,
}
const definitions = {
  'minimax-h3': {
    label: 'MiniMax H3',
    upstreamModel: 'minimax-h3',
    resolutions: ['768p', '2k', '4k'],
    upstreamRatesCnyPerSecond: { '768p': 0.08, '2k': 0.1, '4k': 0.14 },
  },
  'happy-horse-1.1': {
    label: 'Happy Horse 1.1',
    upstreamModel: 'happy-horse-1.1',
    resolutions: ['720p', '1080p'],
    upstreamRatesCnyPerSecond: { '720p': 0.1, '1080p': 0.13 },
  },
  'flux-3-video': {
    label: 'Flux 3 Video',
    upstreamModel: 'flux-3-video',
    resolutions: ['720p', '1080p'],
    durationMin: 5,
    durationMax: 20,
    useCatalogPricing: true,
  },
  'kling-o3': {
    label: 'Kling O3',
    upstreamModel: 'kling-o3',
    resolutions: ['720p', '1080p', '2160p'],
    durationMin: 3,
    durationMax: 15,
    supportsAudio: true,
    useCatalogPricing: true,
  },
}

function toCreditRates(rates, markup = 0.1, creditPerCny = 10) {
  return Object.fromEntries(Object.entries(rates).map(([resolution, upstream]) => [resolution, {
    withoutReferenceVideo: Number(((upstream + markup) * creditPerCny).toFixed(4)),
    withReferenceVideo: Number(((upstream + markup) * creditPerCny).toFixed(4)),
  }]))
}

function routedChannelModelIds(publicModelId) {
  const binding = routes.bindings[publicModelId]
  if (binding?.mode === 'group') {
    return (routes.groups[binding.routeGroupId]?.members || [])
      .map(member => String(member.channelModelId || '').trim())
      .filter(id => connections.channelModels[id]?.capabilityProfileId === 'video-generation')
  }
  const id = String(binding?.channelModelId || '').trim()
  return id && connections.channelModels[id]?.capabilityProfileId === 'video-generation' ? [id] : []
}

function routedChannelModels(publicModelId) {
  const binding = routes.bindings[publicModelId]
  const ids = binding?.mode === 'group'
    ? (routes.groups[binding.routeGroupId]?.members || []).map(member => String(member.channelModelId || '').trim())
    : [String(binding?.channelModelId || '').trim()]
  return ids.map(id => connections.channelModels[id]).filter(Boolean)
}

function credentialSource(publicModelId, model, definition = {}) {
  const own = connections.channels[publicModelId]
  if (own?.endpoint && own?.apiKey) return own
  for (const channelModel of routedChannelModels(publicModelId)) {
    const parent = connections.channels[channelModel.channelId]
    if (parent?.endpoint && parent?.apiKey) return parent
  }
  const preferred = connections.channels[definition.sourceChannelId]
  if (preferred?.endpoint && preferred?.apiKey) return preferred
  const inherited = Object.values(connections.channels)
    .filter(channel => channel?.presetId === 'velapi-video-generations'
      && channel?.defaultCapabilityProfileId === 'video-generation'
      && channel?.endpoint && channel?.apiKey)
    .sort((left, right) => String(left.id).localeCompare(String(right.id)))
  if (inherited[0]) return inherited[0]
  const api = model.api || {}
  return { endpoint: api.endpoint || model.endpoint || '', apiKey: api.apiKey || model.apiKey || '', authMode: api.authMode || model.authMode || 'bearer' }
}

function ensureVideoChannel(publicModelId, model, capabilities, definition) {
  const previousRouted = routedChannelModels(publicModelId)
  const source = credentialSource(publicModelId, model, definition)
  const existingChannel = connections.channels[publicModelId]
  const existingModel = connections.channelModels[publicModelId]
  const reusable = existingChannel?.presetId === 'velapi-video-generations'
    && existingChannel.defaultCapabilityProfileId === 'video-generation'
    && existingModel?.capabilityProfileId === 'video-generation'
  const baseId = reusable ? publicModelId : (connections.channels[publicModelId] || connections.channelModels[publicModelId]
    ? `${publicModelId}-video`
    : publicModelId)
  const id = String(baseId).replace(/[^a-zA-Z0-9._:/-]+/g, '-').slice(0, 120)
  const channelEndpoint = String(source.endpoint || '').trim().replace(/\/+$/, '')
  const upstreamModel = definition.upstreamModel
  const ready = Boolean(channelEndpoint && source.apiKey && upstreamModel)
  if (!ready) throw new Error(`${publicModelId} 缺少可迁移的视频供应商接口或凭证`)
  connections.channels[id] = {
    ...(connections.channels[id] || {}),
    id,
    label: connections.channels[id]?.label || `${model.label || publicModelId} 供应商`,
    presetId: 'velapi-video-generations',
    adapterId: 'grok-imagine-video',
    defaultCapabilityProfileId: 'video-generation',
    endpoint: channelEndpoint,
    apiKey: source.apiKey,
    authMode: source.authMode || 'bearer',
    enabled: true,
    configurationStatus: 'ready',
    managedBy: 'generation-route-repair',
    updatedAt: new Date().toISOString(),
  }
  connections.channelModels[id] = {
    ...(connections.channelModels[id] || {}),
    id,
    channelId: id,
    label: connections.channelModels[id]?.label || model.label || upstreamModel,
    upstreamModel,
    capabilityProfileId: 'video-generation',
    enabled: true,
    configurationStatus: 'mapped',
    logicalModelId: publicModelId,
    publicationMode: 'route-only',
    videoCapabilities: capabilities,
    updatedAt: new Date().toISOString(),
  }
  routes.bindings[publicModelId] = { mode: 'direct', channelModelId: id, routeGroupId: '' }
  for (const stale of previousRouted) {
    if (stale.id === id) continue
    const parent = connections.channels[stale.channelId]
    if (parent?.defaultCapabilityProfileId !== 'image-generation') continue
    stale.enabled = false
    stale.configurationStatus = 'unassigned'
    stale.updatedAt = new Date().toISOString()
  }
  return [id]
}

const definitionCapabilities = {}
for (const [id, definition] of Object.entries(definitions)) {
  const previous = models[id] || {}
  const { videoPricing: _retiredVideoPricing, ...previousWithoutVideoPricing } = previous
  const pricing = upstreamModelPricingEntry(definition.upstreamModel)
  if (!pricing || pricing.rule.category !== 'video') throw new Error(`${id} 缺少统一视频定价表达式`)
  definitionCapabilities[id] = {
    ...commonCapabilities,
    resolutions: definition.resolutions,
    ...(definition.durationMin ? { durationMin: definition.durationMin } : {}),
    ...(definition.durationMax ? { durationMax: definition.durationMax } : {}),
    ...(definition.supportsAudio !== undefined ? { supportsAudio: definition.supportsAudio } : {}),
  }
  models[id] = {
    ...previousWithoutVideoPricing,
    ...common,
    name: id,
    label: definition.label,
    shortLabel: definition.label,
    models: [id],
    resourcePricing: definition.useCatalogPricing
      ? pricing.rule
      : previous.resourcePricingCatalogVersion
        ? previous.resourcePricing
        : buildVideoResourcePricingRule(toCreditRates(definition.upstreamRatesCnyPerSecond)),
    ...(definition.useCatalogPricing ? { resourcePricingCatalogVersion: pricing.version } : {}),
    api: {
      ...(previous.api || {}),
      endpoint: previous.api?.endpoint || '',
      model: definition.upstreamModel,
      authMode: previous.api?.authMode || 'bearer',
      protocol: 'velapi-video-generations',
    },
  }
  models[id].pricingAuthority = 'model'
  models[id].pricingMode = 'formula'
}

const migrated = []
for (const [id, model] of Object.entries(models)) {
  if (id.startsWith('_') || model?.role !== 'video-generate') continue
  const capabilities = model.videoCapabilities || definitionCapabilities[id]
  if (!capabilities) continue
  if (definitions[id]) {
    const source = credentialSource(id, model, definitions[id])
    const ready = Boolean(String(source.endpoint || '').trim() && source.apiKey)
    if (!ready) {
      console.warn(`${id} 缺少供应商接口或凭证，跳过迁移并保留现有配置`)
      continue
    }
  }
  const channelModelIds = definitions[id]
    ? ensureVideoChannel(id, model, capabilities, definitions[id])
    : routedChannelModelIds(id)
  for (const channelModelId of channelModelIds) {
    const channelModel = connections.channelModels[channelModelId]
    if (definitionCapabilities[id]) channelModel.videoCapabilities = definitionCapabilities[id]
    else if (!channelModel.videoCapabilities) channelModel.videoCapabilities = capabilities
    channelModel.logicalModelId ||= id
    channelModel.configurationStatus = 'mapped'
  }
  delete model.videoCapabilities
  if (model.resourcePricing?.category === 'video') delete model.videoPricing
  migrated.push({ modelId: id, channelModelIds })
}

for (const id of ['happyhorse-1.1-i2v', 'happyhorse-1.1-t2v', 'happyhorse-1.1-r2v']) {
  if (models[id]) models[id].visible = false
}
const order = Array.isArray(models._modelOrder) ? models._modelOrder : Object.keys(models)
models._modelOrder = [
  ...order.filter(id => !Object.hasOwn(definitions, id)),
  'minimax-h3',
  'happy-horse-1.1',
  'flux-3-video',
  'kling-o3',
]

function writeJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(temporary, file)
}

writeJson(connectionsPath, connections)
writeJson(routesPath, routes)
writeJson(modelsPath, models)
console.log(JSON.stringify({ ok: true, models: Object.keys(definitions), migratedCount: migrated.length }))
