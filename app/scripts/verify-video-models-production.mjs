import fs from 'node:fs'
import path from 'node:path'
import { videoPricingBreakdown } from '../shared/video-pricing.js'

const root = path.resolve(process.argv[2] || process.cwd())
const models = JSON.parse(fs.readFileSync(path.join(root, 'server/data/models.json'), 'utf8'))
const indexHtml = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')
const entry = indexHtml.match(/assets\/index-[A-Za-z0-9_-]+\.js/)?.[0] || ''
if (!entry || !fs.existsSync(path.join(root, 'dist', entry))) throw new Error('frontend entry missing')

const required = ['happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v', 'gemini-3.5-flash', 'seedance-2-fast']
for (const id of required) if (!models[id]) throw new Error(`model missing: ${id}`)

const seedance = models['seedance-2-fast']
const prices = {
  noVideo480: videoPricingBreakdown(seedance.videoPricing, { resolution: '480p', duration: 5 })?.total,
  withVideo480: videoPricingBreakdown(seedance.videoPricing, { resolution: '480p', duration: 5, referenceVideoUrls: ['ref'], referenceVideoDurations: [5] })?.total,
  noVideo720: videoPricingBreakdown(seedance.videoPricing, { resolution: '720p', duration: 5 })?.total,
  withVideo720: videoPricingBreakdown(seedance.videoPricing, { resolution: '720p', duration: 5, referenceVideoUrls: ['ref'], referenceVideoDurations: [5] })?.total,
}
if (JSON.stringify(prices) !== JSON.stringify({ noVideo480: 70, withVideo480: 90, noVideo720: 140, withVideo720: 200 })) {
  throw new Error(`video price verification failed: ${JSON.stringify(prices)}`)
}

const healthResponse = await fetch('http://127.0.0.1:3001/health')
const health = await healthResponse.json()
if (!healthResponse.ok || !health.ok) throw new Error('health check failed')
const modelsResponse = await fetch('http://127.0.0.1:3001/api/models')
const publicPayload = await modelsResponse.json()
if (!modelsResponse.ok) throw new Error(`public model request failed: ${modelsResponse.status}`)
const publicIds = new Set((publicPayload.models || []).map((model) => model.id))
for (const id of ['happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v', 'seedance-2-fast']) {
  if (!publicIds.has(id)) throw new Error(`public model missing: ${id}`)
}
if (publicIds.has('gemini-3.5-flash')) throw new Error('inactive Gemini model should not be public')
const publicSeedance = (publicPayload.models || []).find((model) => model.id === 'seedance-2-fast')
if (JSON.stringify(publicSeedance?.videoCapabilities?.resolutions) !== JSON.stringify(['480p', '720p'])) {
  throw new Error('public Seedance resolutions mismatch')
}
if (publicSeedance?.videoPricing?.rates?.['720p']?.withoutReferenceVideo !== 28) {
  throw new Error('public Seedance pricing missing')
}

console.log(JSON.stringify({
  ok: true,
  health: health.status,
  entry,
  publicVideoModels: [...publicIds].filter((id) => required.includes(id)),
  happyHorseKeyReady: required.slice(0, 3).every((id) => !!models[id].api?.apiKey),
  poyoKeyReady: !!seedance.api?.apiKey,
  gemini: {
    protocol: models['gemini-3.5-flash'].protocol,
    endpoint: models['gemini-3.5-flash'].api?.endpoint,
    keyReady: !!models['gemini-3.5-flash'].api?.apiKey,
    active: !!models['gemini-3.5-flash'].active,
  },
  prices,
}))
