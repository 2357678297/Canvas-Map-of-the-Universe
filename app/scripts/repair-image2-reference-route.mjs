import fs from 'node:fs'
import path from 'node:path'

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

const model = models.image2 || {}
const imageChannel = connections.channels['gpt-image2'] || {}
const imageChannelModel = connections.channelModels['gpt-image2'] || {}
if (imageChannel.enabled === false || imageChannelModel.enabled === false) {
  console.warn('gpt-image2 图生图渠道已停用，跳过历史线路迁移并保留现有配置')
  process.exit(0)
}
if (!imageChannel.endpoint || !imageChannel.apiKey || !imageChannelModel.upstreamModel) {
  console.warn('gpt-image2 图生图渠道缺少接口、凭证或上游模型，跳过历史线路迁移并保留现有配置')
  process.exit(0)
}

const now = new Date().toISOString()
connections.channels['gpt-image2'] = {
  ...imageChannel,
  id: 'gpt-image2',
  defaultCapabilityProfileId: 'image-generation',
  updatedAt: now,
}
connections.channelModels['gpt-image2'] = {
  ...imageChannelModel,
  id: 'gpt-image2',
  channelId: 'gpt-image2',
  capabilityProfileId: 'image-generation',
  logicalModelId: 'image2',
  updatedAt: now,
}

const grsaiChannel = connections.channels['nano-banana-2'] || {}
if (grsaiChannel.enabled === false || !grsaiChannel.endpoint || !grsaiChannel.apiKey) {
  console.warn('GRSAI 供应商渠道缺少接口、凭证或已停用，跳过历史线路迁移并保留现有配置')
  process.exit(0)
}
connections.channelModels['grsai-gpt-image2'] = {
  ...(connections.channelModels['grsai-gpt-image2'] || {}),
  id: 'grsai-gpt-image2',
  channelId: 'nano-banana-2',
  label: 'GPT-Image2',
  upstreamModel: 'gpt-image-2',
  capabilityProfileId: 'image-generation',
  adapterId: 'gpt-image-2',
  presetId: 'grsai-generate',
  enabled: true,
  configurationStatus: 'ready',
  logicalModelId: 'image2',
  visible: false,
  managedBy: 'image-route-migration',
  updatedAt: now,
}
connections.channels['nano-banana-2'] = {
  ...grsaiChannel,
  label: 'GRSAI',
  updatedAt: now,
}

// Retire legacy supplier records from execution without deleting persisted
// configuration. They remain available for audit and rollback only.
for (const retiredId of ['image2', 'poyo-gpt-image2']) {
  if (connections.channels[retiredId]) {
    connections.channels[retiredId] = {
      ...connections.channels[retiredId],
      enabled: false,
      configurationStatus: 'retired',
      updatedAt: now,
    }
  }
  if (connections.channelModels[retiredId]) {
    connections.channelModels[retiredId] = {
      ...connections.channelModels[retiredId],
      enabled: false,
      configurationStatus: 'unassigned',
      updatedAt: now,
    }
  }
}

// Delete the duplicate executable owner. This is an explicit migration of
// persisted routing state: GPT-Image2 is the sole owner for image edits.
delete connections.channels['image2-reference']
delete connections.channelModels['image2-reference']

const group = routes.groups['image-router'] || {
  id: 'image-router',
  name: 'image-router',
  publicModelId: 'image2',
  capabilityProfileId: 'image-generation',
  enabled: true,
  members: [],
}
// GPT-Image2 supports both generation and edits through the primary VelAPI
// channel. GRSAI is a distinct supplier fallback under its existing provider
// channel, so a primary 503 switches supplier without duplicating credentials.
const imageOperations = ['text-to-image', 'image-to-image', 'masked-edit']
const existingMembers = new Map((group.members || [])
  .filter(member => !['image2-reference', 'image2', 'poyo-gpt-image2', 'nano-banana-2'].includes(member.channelModelId))
  .map(member => [member.channelModelId, member]))
const preferredMember = existingMembers.get('gpt-image2') || {}
const fallbackOrder = ['grsai-gpt-image2']
const orderedIds = ['gpt-image2', ...fallbackOrder]
const executableMembers = orderedIds.map(channelModelId => {
  const channelModel = connections.channelModels[channelModelId]
  const channel = channelModel ? connections.channels[channelModel.channelId || channelModelId] : null
  if (!channelModel || !channel || channelModel.enabled === false || channel.enabled === false
    || !channel.endpoint || !channel.apiKey || !channelModel.upstreamModel
    || channelModel.capabilityProfileId !== 'image-generation') return null
  const previous = existingMembers.get(channelModelId) || {}
  return {
    ...previous,
    channelModelId,
    enabled: true,
    constraints: {
      ...(previous.constraints || {}),
      operations: imageOperations,
    },
  }
}).filter(Boolean)
if (!executableMembers.some(member => member.channelModelId === 'gpt-image2')) {
  throw new Error('image-router 缺少可执行的 gpt-image2 主线路')
}
group.members = executableMembers
routes.groups['image-router'] = group
routes.bindings.image2 = { mode: 'group', channelModelId: '', routeGroupId: 'image-router' }

// Credentials now belong to the provider channel. Keep only non-secret legacy
// metadata on the public model so there is one executable configuration owner.
for (const legacyId of ['image2', 'gpt-image2', 'poyo-gpt-image2']) {
  if (models[legacyId]?.api && Object.prototype.hasOwnProperty.call(models[legacyId].api, 'apiKey')) {
    delete models[legacyId].api.apiKey
  }
}

function writeJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(temporary, file)
}

writeJson(connectionsPath, connections)
writeJson(routesPath, routes)
writeJson(modelsPath, models)
console.log(JSON.stringify({ ok: true, modelId: 'image2', channelModelId: 'gpt-image2' }))
