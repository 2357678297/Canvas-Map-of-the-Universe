import fs from 'node:fs'
import path from 'node:path'

const dataDir = path.resolve(process.argv[2] || path.join(process.cwd(), 'server', 'data'))
const suppliedApiKey = String(process.argv[3] || process.env.XHHAI_API_KEY || '').trim()
const modelsPath = path.join(dataDir, 'models.json')
const connectionsPath = path.join(dataDir, 'provider-connections.json')
const routesPath = path.join(dataDir, 'route-groups.json')
const modelId = 'seedance-2'

function readJson(file, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function writeJsonAtomic(file, value) {
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(temp, file)
}

const models = readJson(modelsPath)
const current = models[modelId] || {}
const connections = readJson(connectionsPath, { schemaVersion: 2, channels: {}, channelModels: {} })
const routes = readJson(routesPath, { schemaVersion: 2, bindings: {}, groups: {} })
connections.schemaVersion = 2
connections.channels ||= {}
connections.channelModels ||= {}
routes.schemaVersion = 2
routes.bindings ||= {}
routes.groups ||= {}
const currentChannel = connections.channels[modelId] || {}
const currentChannelModel = connections.channelModels[modelId] || {}
const apiKey = suppliedApiKey || currentChannel.apiKey || current.api?.apiKey || current.apiKey || ''
const pricingReady = Boolean(current.resourcePricing)
const ready = Boolean(apiKey && pricingReady)
const { videoCapabilities: legacyVideoCapabilities, ...currentWithoutVideoCapabilities } = current
const videoCapabilities = {
  mode: 'mixed',
  minReferenceImages: 0,
  maxReferenceImages: 9,
  maxReferenceVideos: 3,
  ratioMode: 'select',
  ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'],
  resolutions: ['480p', '720p', '1080p', '4k'],
  durationMin: 4,
  durationMax: 15,
  durationStep: 1,
  supportsAudio: true,
  ...(legacyVideoCapabilities || {}),
  ...(currentChannelModel.videoCapabilities || {}),
}

models[modelId] = {
  ...currentWithoutVideoCapabilities,
  name: modelId,
  label: current.label || 'Seedance 2.0',
  type: 'video',
  role: 'video-generate',
  protocol: 'xhhai-video-tasks',
  active: ready ? (current.active ?? true) : false,
  visible: ready ? (current.visible ?? true) : false,
  minTier: current.minTier || 'free',
  requiredFeature: current.requiredFeature || '',
  costPerImage: 0,
  costTiers: current.costTiers || { free: 0, silver: 0, gold: 0, diamond: 0 },
  pricingFeature: 'video-generate',
  pricingMode: 'surcharge',
  iconPath: current.iconPath || '/model-icons/volcengine.png',
  ...(current.resourcePricing ? { resourcePricing: current.resourcePricing } : {}),
  models: ['dreamina-seedance-2.0'],
  api: {
    ...(current.api || {}),
    endpoint: 'https://api.xhhai.top',
    apiKey,
    authMode: current.api?.authMode || 'bearer',
    model: 'dreamina-seedance-2.0',
    protocol: 'xhhai-video-tasks',
  },
}

connections.channels[modelId] = {
  ...currentChannel,
  id: modelId,
  label: currentChannel.label || 'Seedance 2.0 供应商',
  presetId: 'xhhai-video-tasks',
  adapterId: currentChannel.adapterId || 'xhhai-video-tasks',
  defaultCapabilityProfileId: 'video-generation',
  endpoint: 'https://api.xhhai.top',
  apiKey,
  authMode: currentChannel.authMode || 'bearer',
  enabled: ready,
  configurationStatus: ready ? 'ready' : 'draft',
  managedBy: 'routing',
  updatedAt: new Date().toISOString(),
}
connections.channelModels[modelId] = {
  ...currentChannelModel,
  id: modelId,
  channelId: modelId,
  label: currentChannelModel.label || 'Seedance 2.0',
  upstreamModel: 'dreamina-seedance-2.0',
  capabilityProfileId: 'video-generation',
  enabled: ready,
  configurationStatus: 'mapped',
  logicalModelId: modelId,
  publicationMode: 'standalone',
  videoCapabilities,
  updatedAt: new Date().toISOString(),
}
routes.bindings[modelId] ||= { mode: 'direct', channelModelId: modelId, routeGroupId: '' }

const order = Array.isArray(models._modelOrder) ? models._modelOrder : []
models._modelOrder = [...order.filter((id) => id !== modelId), modelId]
writeJsonAtomic(modelsPath, models)
writeJsonAtomic(connectionsPath, connections)
writeJsonAtomic(routesPath, routes)
console.log(JSON.stringify({ ok: true, modelId, active: models[modelId].active, visible: models[modelId].visible, keyReady: !!apiKey, pricingReady }))
