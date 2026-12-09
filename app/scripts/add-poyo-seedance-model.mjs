import fs from 'node:fs'
import path from 'node:path'

const dataDir = path.resolve(process.argv[2] || path.join(process.cwd(), 'server', 'data'))
const modelsPath = path.join(dataDir, 'models.json')
const modelId = 'seedance-2-fast'

function readJson(file, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function writeJsonAtomic(file, value) {
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(temp, file)
}

const models = readJson(modelsPath)
const poyoSource = Object.values(models).find((model) => {
  const endpoint = String(model?.api?.endpoint || '')
  return /poyo\.ai/i.test(endpoint) && model?.api?.apiKey
})
if (!poyoSource?.api?.apiKey) throw new Error('缺少现有 Poyo API Key，请先在后台配置 Poyo 供应商')

const current = models[modelId] || {}
models[modelId] = {
  ...current,
  name: modelId,
  label: 'Seedance 2 Fast',
  type: 'video',
  role: 'video-generate',
  protocol: 'poyo-seedance',
  active: current.active ?? true,
  visible: current.visible ?? true,
  minTier: current.minTier || 'free',
  requiredFeature: current.requiredFeature || '',
  costPerImage: 0,
  costTiers: current.costTiers || { free: 0, silver: 0, gold: 0, diamond: 0 },
  pricingFeature: 'video-generate',
  pricingMode: current.pricingMode || 'surcharge',
  videoCapabilities: {
    mode: 'mixed',
    minReferenceImages: 0,
    maxReferenceImages: 9,
    maxReferenceVideos: 3,
    ratioMode: 'select',
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    resolutions: ['480p', '720p'],
    durationMin: 4,
    durationMax: 15,
    supportsAudio: true,
  },
  videoPricing: {
    billingUnit: 'second',
    includeReferenceVideoDuration: true,
    fallbackReferenceVideoSeconds: 15,
    rates: {
      '480p': { withReferenceVideo: 9, withoutReferenceVideo: 14 },
      '720p': { withReferenceVideo: 20, withoutReferenceVideo: 28 },
    },
  },
  models: [modelId],
  api: {
    ...(current.api || {}),
    endpoint: current.api?.endpoint || poyoSource.api.endpoint || 'https://api.poyo.ai',
    apiKey: current.api?.apiKey || poyoSource.api.apiKey,
    authMode: 'bearer',
    model: modelId,
    protocol: 'poyo-seedance',
  },
}

const order = Array.isArray(models._modelOrder) ? models._modelOrder : []
models._modelOrder = [...order.filter((id) => id !== modelId), modelId]
writeJsonAtomic(modelsPath, models)
console.log(JSON.stringify({ ok: true, modelId, active: models[modelId].active, visible: models[modelId].visible, videoPricing: models[modelId].videoPricing }))

