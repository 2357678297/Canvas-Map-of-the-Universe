import fs from 'node:fs'
import path from 'node:path'
import { videoCreditsFromDiscountedPrice } from '../shared/video-pricing.js'

const dataDir = path.resolve(process.argv[2] || path.join(process.cwd(), 'server', 'data'))
const modelsPath = path.join(dataDir, 'models.json')
const pricingPath = path.join(dataDir, 'pricing.json')
const videoCredits = 999

const happyHorseModels = [
  { id: 'happyhorse-1.1-i2v', label: 'HappyHorse-I2V', videoMode: 'i2v', discountedPrices: { '720p': 0.54, '1080p': 0.72 } },
  { id: 'happyhorse-1.1-t2v', label: 'HappyHorse-T2V', videoMode: 't2v', discountedPrices: { '720p': 0.54, '1080p': 0.72 } },
  { id: 'happyhorse-1.1-r2v', label: 'HappyHorse-R2V', videoMode: 'r2v' },
]

function pricingFromDiscountedPrices(discountedPrices = {}) {
  const rates = Object.fromEntries(Object.entries(discountedPrices).map(([resolution, price]) => {
    const credits = videoCreditsFromDiscountedPrice(price)
    return [resolution, { withoutReferenceVideo: credits, withReferenceVideo: credits }]
  }))
  return Object.keys(rates).length ? {
    billingUnit: 'second',
    includeReferenceVideoDuration: false,
    fallbackReferenceVideoSeconds: 15,
    rates,
  } : null
}

function readJson(file, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function writeJsonAtomic(file, value) {
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(temp, file)
}

function zeroTierCosts() {
  return { free: 0, silver: 0, gold: 0, diamond: 0 }
}

const models = readJson(modelsPath)
const dashScopeSource = Object.values(models).find((model) => {
  const endpoint = String(model?.api?.endpoint || '')
  return endpoint.includes('.maas.aliyuncs.com') && model?.api?.apiKey
})
if (!dashScopeSource?.api?.endpoint || !dashScopeSource?.api?.apiKey) {
  throw new Error('缺少同地域的阿里云百炼 Workspace Endpoint 或 API Key')
}

const workspaceOrigin = new URL(dashScopeSource.api.endpoint).origin
const happyHorseEndpoint = `${workspaceOrigin}/api/v1/services/aigc/video-generation/video-synthesis`

delete models['seedance-video-placeholder']
for (const config of happyHorseModels) {
  const current = models[config.id] || {}
  const videoPricing = current.videoPricing || pricingFromDiscountedPrices(config.discountedPrices)
  models[config.id] = {
    ...current,
    name: config.id,
    label: config.label,
    type: 'video',
    role: 'video-generate',
    protocol: 'dashscope-happyhorse',
    videoMode: config.videoMode,
    active: current.active ?? true,
    visible: current.visible ?? true,
    minTier: current.minTier || 'free',
    requiredFeature: current.requiredFeature || '',
    costPerImage: videoPricing ? 0 : (current.costPerImage ?? videoCredits),
    costTiers: current.costTiers || zeroTierCosts(),
    pricingFeature: 'video-generate',
    pricingMode: current.pricingMode || 'surcharge',
    videoPricing,
    models: [config.id],
    api: {
      ...(current.api || {}),
      endpoint: current.api?.endpoint || happyHorseEndpoint,
      apiKey: current.api?.apiKey || dashScopeSource.api.apiKey,
      authMode: 'bearer',
      model: config.id,
      protocol: 'dashscope-happyhorse',
      videoMode: config.videoMode,
    },
  }
}

if (models['happyhorse-1.0-i2v'] && !models['happyhorse-1.0-i2v'].videoPricing) {
  models['happyhorse-1.0-i2v'].videoPricing = pricingFromDiscountedPrices({ '720p': 0.72, '1080p': 1.28 })
}

const geminiId = 'gemini-3.5-flash'
const currentGemini = models[geminiId] || {}
models[geminiId] = {
  ...currentGemini,
  name: geminiId,
  label: 'Gemini 3.5 Flash 视频理解',
  type: 'vision',
  role: 'video-understanding',
  protocol: 'grsai-video-understanding',
  active: currentGemini.active ?? false,
  visible: currentGemini.visible ?? true,
  minTier: currentGemini.minTier || 'free',
  requiredFeature: currentGemini.requiredFeature || '',
  costPerImage: videoCredits,
  costTiers: currentGemini.costTiers || zeroTierCosts(),
  pricingFeature: 'video-understanding',
  pricingMode: currentGemini.pricingMode || 'surcharge',
  models: [geminiId],
  api: {
    ...(currentGemini.api || {}),
    endpoint: currentGemini.api?.endpoint || 'https://grsai.dakka.com.cn/v1/chat/completions',
    apiKey: currentGemini.api?.apiKey || '',
    authMode: 'bearer',
    model: geminiId,
    protocol: 'grsai-video-understanding',
  },
}

const addedIds = [...happyHorseModels.map((item) => item.id), geminiId]
const order = Array.isArray(models._modelOrder) ? models._modelOrder : []
models._modelOrder = [...order.filter((id) => id !== 'seedance-video-placeholder' && !addedIds.includes(id)), ...addedIds]

const pricing = readJson(pricingPath)
pricing['video-generate'] = videoCredits
pricing['video-understanding'] = videoCredits

writeJsonAtomic(modelsPath, models)
writeJsonAtomic(pricingPath, pricing)
console.log(JSON.stringify({
  ok: true,
  videoModels: happyHorseModels.map((item) => item.id),
  understandingModel: geminiId,
  understandingActive: models[geminiId].active,
  credits: videoCredits,
}))
