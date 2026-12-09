import crypto from 'node:crypto'
import fs from 'node:fs'
import { dirname, join } from 'node:path'
import { normalizeImageResolutionTier } from '../../shared/image-resolution-tier.js'
import { normalizeVideoResolutionKey } from '../../shared/video-pricing.js'

export const DEFAULT_TIMES_CARD_POLICY = Object.freeze({
  modelIds: ['image2'],
  pricingFeatures: ['text-to-image', 'image-to-image'],
  resolutionKeys: ['1K'],
  qualityByModel: { image2: ['low', 'default'] },
  excludedOperations: ['ai-edit', 'bbox-edit', 'upscale_4k', 'layer-decompose', 'video-generate', 'prompt-analysis'],
})

const RESERVATION_TTL_MS = 30 * 60 * 1000

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function writeJson(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true })
  const tempFile = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tempFile, JSON.stringify(value, null, 2), 'utf8')
  fs.renameSync(tempFile, file)
}

function clone(value) {
  return structuredClone(value)
}

function safeNumber(value) {
  return Math.max(0, Number(value) || 0)
}

function safeInt(value, fallback = 0) {
  const number = Number.parseInt(value, 10)
  return Number.isFinite(number) ? Math.max(0, number) : fallback
}

function normalizeDurationSeconds(value) {
  const duration = Number(value)
  return Number.isFinite(duration) && duration > 0 ? Math.ceil(duration) : 0
}

function normalizeBillingResolution(value, workflow = '') {
  return String(workflow || '').trim().toLowerCase() === 'video-generate'
    ? normalizeVideoResolutionKey(value)
    : normalizeImageResolutionTier(value)
}

function safeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`
}

function normalizeLogicalModelId(value = '') {
  const compact = String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '')
  if (compact === 'image2' || compact === 'gptimage2') return 'image2'
  return String(value || '').trim().toLowerCase()
}

export function billingWalletFiles(dataDir) {
  return {
    wallets: join(dataDir, 'billing-wallets.json'),
    reservations: join(dataDir, 'billing-reservations.json'),
    policy: join(dataDir, 'billing-policy.json'),
  }
}

function emptyWalletState() {
  return { version: 1, users: {} }
}

function emptyReservationState() {
  return { version: 1, reservations: {} }
}

function normalizeLot(lot, type) {
  const granted = safeNumber(lot?.granted)
  const remaining = Math.min(granted, safeNumber(lot?.remaining ?? granted))
  const reserved = Math.min(remaining, safeNumber(lot?.reserved))
  const maxDurationSeconds = normalizeDurationSeconds(lot?.maxDurationSeconds || lot?.durationSeconds)
  return {
    id: String(lot?.id || safeId(`${type}_lot`)),
    type,
    skuCode: String(lot?.skuCode || ''),
    granted,
    remaining,
    reserved,
    purchasedAt: lot?.purchasedAt || lot?.grantedAt || new Date().toISOString(),
    expiresAt: lot?.expiresAt || null,
    status: String(lot?.status || 'active'),
    sourceId: String(lot?.sourceId || ''),
    modelIds: Array.isArray(lot?.modelIds) ? lot.modelIds.map(normalizeLogicalModelId).filter(Boolean) : [],
    resolutionKeys: Array.isArray(lot?.resolutionKeys) ? [...new Set(lot.resolutionKeys.map(value => {
      const raw = String(value || '').trim()
      return maxDurationSeconds > 0
        ? normalizeVideoResolutionKey(raw)
        : normalizeImageResolutionTier(raw)
    }).filter(Boolean))] : [],
    maxDurationSeconds,
  }
}

function normalizeWallet(wallet = {}) {
  return {
    promoLots: Array.isArray(wallet.promoLots) ? wallet.promoLots.map(lot => normalizeLot(lot, 'promo')) : [],
    monthlyLots: Array.isArray(wallet.monthlyLots) ? wallet.monthlyLots.map(lot => normalizeLot(lot, 'monthly')) : [],
    timesCardLots: Array.isArray(wallet.timesCardLots) ? wallet.timesCardLots.map(lot => normalizeLot(lot, 'times_card')) : [],
    updatedAt: wallet.updatedAt || null,
  }
}

function getWallet(state, userId) {
  state.users ||= {}
  state.users[userId] = normalizeWallet(state.users[userId])
  return state.users[userId]
}

function isActiveLot(lot, now = Date.now()) {
  if (lot.status !== 'active') return false
  if (lot.expiresAt && new Date(lot.expiresAt).getTime() <= now) return false
  return lot.remaining > lot.reserved
}

function activeLots(lots, now = Date.now()) {
  return lots.filter(lot => isActiveLot(lot, now)).sort((a, b) => {
    const ae = a.expiresAt ? new Date(a.expiresAt).getTime() : Number.MAX_SAFE_INTEGER
    const be = b.expiresAt ? new Date(b.expiresAt).getTime() : Number.MAX_SAFE_INTEGER
    return ae - be || new Date(a.purchasedAt).getTime() - new Date(b.purchasedAt).getTime()
  })
}

export function normalizeTimesCardPolicy(input = {}) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const models = Array.isArray(source.modelIds) ? source.modelIds : DEFAULT_TIMES_CARD_POLICY.modelIds
  const features = Array.isArray(source.pricingFeatures) ? source.pricingFeatures : DEFAULT_TIMES_CARD_POLICY.pricingFeatures
  const resolutions = Array.isArray(source.resolutionKeys) ? source.resolutionKeys : DEFAULT_TIMES_CARD_POLICY.resolutionKeys
  const excluded = Array.isArray(source.excludedOperations) ? source.excludedOperations : DEFAULT_TIMES_CARD_POLICY.excludedOperations
  const qualitySource = source.qualityByModel && typeof source.qualityByModel === 'object'
    ? source.qualityByModel
    : DEFAULT_TIMES_CARD_POLICY.qualityByModel
  return {
    modelIds: [...new Set(models.map(normalizeLogicalModelId).filter(Boolean))],
    pricingFeatures: [...new Set(features.map(value => String(value || '').trim().toLowerCase()).filter(Boolean))],
    resolutionKeys: [...new Set(resolutions.map(value => normalizeImageResolutionTier(value)).filter(Boolean))],
    qualityByModel: Object.fromEntries(Object.entries(qualitySource).map(([modelId, qualities]) => [
      normalizeLogicalModelId(modelId),
      [...new Set((Array.isArray(qualities) ? qualities : []).map(value => String(value || '').trim().toLowerCase()).filter(Boolean))],
    ])),
    excludedOperations: [...new Set(excluded.map(value => String(value || '').trim().toLowerCase()).filter(Boolean))],
  }
}

export function loadTimesCardPolicy(dataDir) {
  const file = billingWalletFiles(dataDir).policy
  return normalizeTimesCardPolicy(readJson(file, DEFAULT_TIMES_CARD_POLICY))
}

export function saveTimesCardPolicy(dataDir, input) {
  const policy = normalizeTimesCardPolicy(input)
  writeJson(billingWalletFiles(dataDir).policy, policy)
  return policy
}

export function resolveTimesCardEligibility(request = {}, policy = DEFAULT_TIMES_CARD_POLICY) {
  const normalized = normalizeTimesCardPolicy(policy)
  const modelId = normalizeLogicalModelId(request.billingModelId || request.modelId)
  const workflow = String(request.workflow || request.pricingFeature || '').trim().toLowerCase()
  const operation = String(request.operation || workflow).trim().toLowerCase()
  const resolutionKey = normalizeBillingResolution(request.resolutionKey || request.resolution, workflow)
  const durationSeconds = normalizeDurationSeconds(request.durationSeconds || request.duration)
  const quality = String(request.quality || 'default').trim().toLowerCase() || 'default'
  let reason = ''
  const policyListsModel = normalized.modelIds.includes(modelId)
  const policyListsWorkflow = normalized.pricingFeatures.includes(workflow)
  const policyListsResolution = normalized.resolutionKeys.includes(resolutionKey)
  if (workflow !== 'video-generate' && !policyListsModel) reason = 'model'
  else if (workflow !== 'video-generate' && !policyListsWorkflow) reason = 'workflow'
  else if (workflow !== 'video-generate' && !policyListsResolution) reason = 'resolution'
  else if (workflow !== 'video-generate' && normalized.excludedOperations.includes(operation)) reason = 'operation'
  else if (workflow !== 'video-generate' && !(normalized.qualityByModel[modelId] || ['default']).includes(quality)) reason = 'quality'
  else if (workflow === 'video-generate' && durationSeconds <= 0) reason = 'duration'
  return { eligible: !reason, reason, modelId, workflow, operation, resolutionKey, quality, durationSeconds }
}

function takeFromLots(lots, amount, sourceType, sources) {
  let needed = safeNumber(amount)
  for (const lot of activeLots(lots)) {
    if (needed <= 0) break
    const available = Math.max(0, lot.remaining - lot.reserved)
    const taken = Math.min(available, needed)
    if (taken <= 0) continue
    lot.reserved += taken
    sources.push({ type: sourceType, lotId: lot.id, amount: taken })
    needed -= taken
  }
  return needed
}

function availableLotsAmount(lots) {
  return activeLots(lots).reduce((sum, lot) => sum + Math.max(0, lot.remaining - lot.reserved), 0)
}

function matchingTimesCardLot(wallet, eligibility) {
  return activeLots(wallet.timesCardLots).find(item => {
    const modelOk = !item.modelIds.length || item.modelIds.includes(eligibility.modelId)
    const resolutionOk = !item.resolutionKeys.length || item.resolutionKeys.includes(eligibility.resolutionKey)
    const durationOk = eligibility.workflow === 'video-generate'
      ? item.maxDurationSeconds > 0 && eligibility.durationSeconds > 0 && eligibility.durationSeconds <= item.maxDurationSeconds
      : true
    return modelOk && resolutionOk && durationOk
  })
}

function takeTimesCard(wallet, eligibility, sources) {
  const lot = matchingTimesCardLot(wallet, eligibility)
  if (!lot) return false
  lot.reserved += 1
  sources.push({ type: 'times_card', lotId: lot.id, units: 1 })
  return true
}

function allocateOutputs(wallet, user, request, policy) {
  const count = Math.min(100, Math.max(1, safeInt(request.count, 1)))
  const unitCost = safeNumber(request.unitCost)
  const eligibility = resolveTimesCardEligibility(request, policy)
  const outputs = []
  let permanentNeeded = 0
  for (let index = 0; index < count; index += 1) {
    const sources = []
    const limitedAvailable = availableLotsAmount(wallet.promoLots) + availableLotsAmount(wallet.monthlyLots)
    if (limitedAvailable >= unitCost) {
      let needed = takeFromLots(wallet.promoLots, unitCost, 'promo', sources)
      needed = takeFromLots(wallet.monthlyLots, needed, 'monthly', sources)
    } else if (eligibility.eligible && takeTimesCard(wallet, eligibility, sources)) {
      // One eligible times-card use pays for one complete output.
    } else {
      let needed = takeFromLots(wallet.promoLots, unitCost, 'promo', sources)
      needed = takeFromLots(wallet.monthlyLots, needed, 'monthly', sources)
      if (needed > 0) {
        sources.push({ type: 'permanent', amount: needed })
        permanentNeeded += needed
      }
    }
    outputs.push({ index, status: 'reserved', sources })
  }
  const permanentAvailable = safeNumber(user?.credits)
  if (permanentNeeded > permanentAvailable) {
    const error = new Error('积分或次数不足，无法预留整批任务')
    error.code = 'INSUFFICIENT_BILLING_RESOURCES'
    error.needed = permanentNeeded
    error.remaining = permanentAvailable
    throw error
  }
  return { outputs, eligibility, permanentNeeded, count, unitCost }
}

function sourceTotals(outputs) {
  const totals = { promoCredits: 0, monthlyCredits: 0, timesCardUses: 0, permanentCredits: 0 }
  for (const output of outputs) {
    for (const source of output.sources || []) {
      if (source.type === 'promo') totals.promoCredits += safeNumber(source.amount)
      if (source.type === 'monthly') totals.monthlyCredits += safeNumber(source.amount)
      if (source.type === 'times_card') totals.timesCardUses += safeNumber(source.units || 1)
      if (source.type === 'permanent') totals.permanentCredits += safeNumber(source.amount)
    }
  }
  return totals
}

function summaryText(totals, eligibility) {
  const parts = []
  if (totals.promoCredits) parts.push(`限时积分 ${totals.promoCredits}`)
  if (totals.monthlyCredits) parts.push(`月度积分 ${totals.monthlyCredits}`)
  if (totals.timesCardUses) parts.push(`次数卡 ${totals.timesCardUses} 次`)
  if (totals.permanentCredits) parts.push(`永久积分 ${totals.permanentCredits}`)
  const prefix = eligibility?.reason === 'resolution' && totals.timesCardUses === 0
    ? `${eligibility.resolutionKey} 不可使用次数卡，`
    : ''
  return `${prefix}本次预计扣除：${parts.join(' + ') || '0 积分'}`
}

function releaseSource(wallet, source, userStore, userId) {
  if (source.type === 'permanent') {
    const user = userStore?.findById(userId)
    if (user) userStore.update(userId, { credits: safeNumber(user.credits) + safeNumber(source.amount) })
    return
  }
  const lots = source.type === 'promo' ? wallet.promoLots : source.type === 'monthly' ? wallet.monthlyLots : wallet.timesCardLots
  const lot = lots.find(item => item.id === source.lotId)
  if (!lot) return
  const amount = source.type === 'times_card' ? safeNumber(source.units || 1) : safeNumber(source.amount)
  lot.reserved = Math.max(0, lot.reserved - amount)
}

function commitSource(wallet, source) {
  if (source.type === 'permanent') return
  const lots = source.type === 'promo' ? wallet.promoLots : source.type === 'monthly' ? wallet.monthlyLots : wallet.timesCardLots
  const lot = lots.find(item => item.id === source.lotId)
  if (!lot) return
  const amount = source.type === 'times_card' ? safeNumber(source.units || 1) : safeNumber(source.amount)
  lot.reserved = Math.max(0, lot.reserved - amount)
  lot.remaining = Math.max(0, lot.remaining - amount)
  if (lot.remaining === 0) lot.status = 'consumed'
}

function cleanupExpiredReservations(walletState, reservationState, userStore) {
  const now = Date.now()
  let changed = false
  for (const reservation of Object.values(reservationState.reservations || {})) {
    if (reservation.status !== 'reserved') continue
    if (new Date(reservation.expiresAt).getTime() > now) continue
    const wallet = getWallet(walletState, reservation.userId)
    for (const output of reservation.outputs || []) {
      if (output.status !== 'reserved') continue
      for (const source of output.sources || []) releaseSource(wallet, source, userStore, reservation.userId)
      output.status = 'released'
      output.releasedAt = new Date().toISOString()
    }
    reservation.status = 'released'
    reservation.releaseReason = 'reservation-expired'
    changed = true
  }
  return changed
}

function loadState(dataDir, userStore) {
  const files = billingWalletFiles(dataDir)
  const wallets = readJson(files.wallets, emptyWalletState())
  const reservations = readJson(files.reservations, emptyReservationState())
  if (cleanupExpiredReservations(wallets, reservations, userStore)) {
    writeJson(files.wallets, wallets)
    writeJson(files.reservations, reservations)
  }
  return { files, wallets, reservations }
}

function reservationStatus(outputs) {
  if (outputs.every(output => output.status === 'committed')) return 'committed'
  if (outputs.every(output => output.status !== 'reserved')) return 'settled'
  return 'reserved'
}

export function previewBilling({ dataDir, user, request }) {
  const files = billingWalletFiles(dataDir)
  const state = readJson(files.wallets, emptyWalletState())
  const wallet = clone(getWallet(state, user.id))
  const policy = loadTimesCardPolicy(dataDir)
  try {
    const allocation = allocateOutputs(wallet, user, request, policy)
    const totals = sourceTotals(allocation.outputs)
    return {
      affordable: true,
      count: allocation.count,
      unitCost: allocation.unitCost,
      cost: totals.promoCredits + totals.monthlyCredits + totals.permanentCredits,
      ...totals,
      eligibility: allocation.eligibility,
      outputs: allocation.outputs,
      summaryText: summaryText(totals, allocation.eligibility),
    }
  } catch (error) {
    return {
      affordable: false,
      code: error.code || 'INSUFFICIENT_BILLING_RESOURCES',
      error: error.message,
      needed: error.needed || 0,
      remaining: error.remaining || 0,
      eligibility: resolveTimesCardEligibility(request, policy),
    }
  }
}

export function reserveBilling({ dataDir, user, userStore, jobId, request }) {
  const normalizedJobId = String(jobId || '').trim()
  if (!normalizedJobId) throw new Error('计费预留缺少 jobId')
  const { files, wallets, reservations } = loadState(dataDir, userStore)
  const existing = reservations.reservations[normalizedJobId]
  if (existing) return { ...clone(existing), reused: true }
  const wallet = getWallet(wallets, user.id)
  const allocation = allocateOutputs(wallet, user, request, loadTimesCardPolicy(dataDir))
  const now = new Date()
  const totals = sourceTotals(allocation.outputs)
  if (allocation.permanentNeeded > 0) {
    userStore.update(user.id, { credits: safeNumber(user.credits) - allocation.permanentNeeded })
  }
  const reservation = {
    id: normalizedJobId,
    userId: user.id,
    status: 'reserved',
    request: {
      billingModelId: allocation.eligibility.modelId,
      workflow: allocation.eligibility.workflow,
      operation: allocation.eligibility.operation,
      resolutionKey: allocation.eligibility.resolutionKey,
      quality: allocation.eligibility.quality,
      durationSeconds: allocation.eligibility.durationSeconds,
      count: allocation.count,
      unitCost: allocation.unitCost,
    },
    eligibility: allocation.eligibility,
    outputs: allocation.outputs,
    totals,
    summaryText: summaryText(totals, allocation.eligibility),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + RESERVATION_TTL_MS).toISOString(),
  }
  wallet.updatedAt = now.toISOString()
  reservations.reservations[normalizedJobId] = reservation
  try {
    writeJson(files.wallets, wallets)
    writeJson(files.reservations, reservations)
  } catch (error) {
    if (allocation.permanentNeeded > 0) {
      const current = userStore.findById(user.id)
      if (current) userStore.update(user.id, { credits: safeNumber(current.credits) + allocation.permanentNeeded })
    }
    throw error
  }
  return clone(reservation)
}

export function commitBillingOutput({ dataDir, userId, userStore, jobId, outputIndex }) {
  const { files, wallets, reservations } = loadState(dataDir, userStore)
  const reservation = reservations.reservations[jobId]
  if (!reservation || reservation.userId !== userId) throw new Error('计费预留不存在')
  const output = reservation.outputs.find(item => item.index === Number(outputIndex))
  if (!output) throw new Error('计费输出索引不存在')
  if (output.status === 'committed') return { reused: true, reservation: clone(reservation), output: clone(output) }
  if (output.status !== 'reserved') throw new Error('计费输出已释放')
  const wallet = getWallet(wallets, userId)
  for (const source of output.sources || []) commitSource(wallet, source)
  output.status = 'committed'
  output.committedAt = new Date().toISOString()
  reservation.status = reservationStatus(reservation.outputs)
  wallet.updatedAt = output.committedAt
  writeJson(files.wallets, wallets)
  writeJson(files.reservations, reservations)
  return { reused: false, reservation: clone(reservation), output: clone(output) }
}

export function releaseBillingOutput({ dataDir, userId, userStore, jobId, outputIndex, reason = 'generation-failed' }) {
  const { files, wallets, reservations } = loadState(dataDir, userStore)
  const reservation = reservations.reservations[jobId]
  if (!reservation || reservation.userId !== userId) throw new Error('计费预留不存在')
  const output = reservation.outputs.find(item => item.index === Number(outputIndex))
  if (!output) throw new Error('计费输出索引不存在')
  if (output.status === 'released') return { reused: true, reservation: clone(reservation), output: clone(output) }
  if (output.status !== 'reserved') return { reused: true, reservation: clone(reservation), output: clone(output) }
  const wallet = getWallet(wallets, userId)
  for (const source of output.sources || []) releaseSource(wallet, source, userStore, userId)
  output.status = 'released'
  output.releaseReason = String(reason || 'generation-failed')
  output.releasedAt = new Date().toISOString()
  reservation.status = reservationStatus(reservation.outputs)
  wallet.updatedAt = output.releasedAt
  writeJson(files.wallets, wallets)
  writeJson(files.reservations, reservations)
  return { reused: false, reservation: clone(reservation), output: clone(output) }
}

export function releaseBillingReservation({ dataDir, userId, userStore, jobId, reason = 'generation-failed' }) {
  const { files, wallets, reservations } = loadState(dataDir, userStore)
  const reservation = reservations.reservations[jobId]
  if (!reservation || reservation.userId !== userId) return null
  const wallet = getWallet(wallets, userId)
  let released = 0
  for (const output of reservation.outputs || []) {
    if (output.status !== 'reserved') continue
    for (const source of output.sources || []) releaseSource(wallet, source, userStore, userId)
    output.status = 'released'
    output.releaseReason = String(reason || 'generation-failed')
    output.releasedAt = new Date().toISOString()
    released += 1
  }
  reservation.status = reservationStatus(reservation.outputs)
  wallet.updatedAt = new Date().toISOString()
  writeJson(files.wallets, wallets)
  writeJson(files.reservations, reservations)
  return { released, reservation: clone(reservation) }
}

export function grantCreditLot(dataDir, userId, input = {}) {
  const files = billingWalletFiles(dataDir)
  const state = readJson(files.wallets, emptyWalletState())
  const wallet = getWallet(state, userId)
  const type = input.type === 'promo' ? 'promo' : 'monthly'
  const list = type === 'promo' ? wallet.promoLots : wallet.monthlyLots
  const sourceId = String(input.sourceId || '')
  if (sourceId) {
    const existing = list.find(lot => lot.sourceId === sourceId)
    if (existing) return clone(existing)
  }
  const now = new Date()
  const validDays = safeInt(input.validDays, type === 'promo' ? 30 : 31)
  const lot = normalizeLot({
    id: input.id || safeId(`${type}_lot`),
    skuCode: input.skuCode,
    sourceId,
    granted: safeNumber(input.credits),
    remaining: safeNumber(input.credits),
    purchasedAt: input.purchasedAt || now.toISOString(),
    expiresAt: input.expiresAt || new Date(now.getTime() + validDays * 86400000).toISOString(),
  }, type)
  list.push(lot)
  wallet.updatedAt = now.toISOString()
  writeJson(files.wallets, state)
  return clone(lot)
}

export function grantTimesCardLot(dataDir, userId, input = {}) {
  const files = billingWalletFiles(dataDir)
  const state = readJson(files.wallets, emptyWalletState())
  const wallet = getWallet(state, userId)
  const sourceId = String(input.sourceId || '')
  if (sourceId) {
    const existing = wallet.timesCardLots.find(lot => lot.sourceId === sourceId)
    if (existing) return clone(existing)
  }
  const now = new Date()
  const validDays = safeInt(input.validDays, 60)
  const count = safeInt(input.count ?? input.granted, 0)
  const lot = normalizeLot({
    id: input.id || safeId('times_lot'),
    skuCode: input.skuCode || 'times_card',
    sourceId,
    granted: count,
    remaining: count,
    purchasedAt: input.purchasedAt || now.toISOString(),
    expiresAt: input.expiresAt || new Date(now.getTime() + validDays * 86400000).toISOString(),
    modelIds: input.modelIds || ['image2'],
    resolutionKeys: input.resolutionKeys || ['1K'],
    maxDurationSeconds: input.maxDurationSeconds || input.durationSeconds || 0,
  }, 'times_card')
  wallet.timesCardLots.push(lot)
  wallet.updatedAt = now.toISOString()
  writeJson(files.wallets, state)
  return clone(lot)
}

function summarizeLots(lots, now = Date.now()) {
  const items = lots.map(lot => ({
    ...lot,
    available: Math.max(0, lot.remaining - lot.reserved),
    expired: !!lot.expiresAt && new Date(lot.expiresAt).getTime() <= now,
  }))
  const active = items.filter(item => !item.expired && item.status === 'active')
  return {
    totalRemaining: active.reduce((sum, item) => sum + item.available, 0),
    reserved: active.reduce((sum, item) => sum + item.reserved, 0),
    nearestExpiry: active.map(item => item.expiresAt).filter(Boolean).sort()[0] || null,
    lots: items,
  }
}

// Read the persisted available balance without releasing reservations or
// performing maintenance. Only the authenticated user's wallet is summarized.
export function getUserCreditBalanceSnapshot(dataDir, user, { now = Date.now() } = {}) {
  const files = billingWalletFiles(dataDir)
  const state = readJson(files.wallets, emptyWalletState())
  const wallet = normalizeWallet(state.users?.[String(user.id)] || {})
  const promoCredits = summarizeLots(wallet.promoLots, now).totalRemaining
  const monthlyCredits = summarizeLots(wallet.monthlyLots, now).totalRemaining
  const permanentCredits = safeNumber(user.credits)
  return {
    source: 'chat-account-balance',
    type: 'account_balance',
    ownerUserId: String(user.id),
    checkedAt: new Date(now).toISOString(),
    availableCredits: permanentCredits + monthlyCredits + promoCredits,
    permanentCredits,
    monthlyCredits,
    promoCredits,
  }
}

export function getUserBillingOverview(dataDir, user, userStore = null) {
  const { wallets } = loadState(dataDir, userStore)
  const wallet = getWallet(wallets, user.id)
  return {
    promo: summarizeLots(wallet.promoLots),
    monthly: summarizeLots(wallet.monthlyLots),
    timesCards: summarizeLots(wallet.timesCardLots),
    permanent: { remaining: safeNumber(user.credits) },
    timesCardPolicy: loadTimesCardPolicy(dataDir),
  }
}

export function getUsersBillingSummaries(dataDir, users = [], userStore = null) {
  const { wallets } = loadState(dataDir, userStore)
  return Object.fromEntries((Array.isArray(users) ? users : []).map(user => {
    const wallet = getWallet(wallets, user.id)
    return [String(user.id), {
      promoCredits: summarizeLots(wallet.promoLots).totalRemaining,
      monthlyCredits: summarizeLots(wallet.monthlyLots).totalRemaining,
      timesCardUses: summarizeLots(wallet.timesCardLots).totalRemaining,
      permanentCredits: safeNumber(user.credits),
    }]
  }))
}

const SUCCESS_JOB_STATUSES = new Set(['completed', 'succeeded', 'success'])
const FAILED_JOB_STATUSES = new Set(['failed', 'failed_recoverable', 'cancelled', 'canceled', 'stopped'])

function reconciliationFiles(dataDir) {
  return { ...billingWalletFiles(dataDir), history: join(dataDir, 'billing-reconciliation.json') }
}

function reconciliationPlan({ dataDir, jobs = [] }) {
  const files = reconciliationFiles(dataDir)
  const reservations = readJson(files.reservations, emptyReservationState())
  const byJobId = new Map()
  for (const job of (Array.isArray(jobs) ? jobs : [])) {
    for (const ref of [job?.jobId, job?.billingReservationId, job?.resultTaskId, job?.idempotencyKey]) {
      const key = String(ref || '').trim()
      if (key && !byJobId.has(key)) byJobId.set(key, job)
    }
  }
  const actions = []
  const issues = []
  for (const reservation of Object.values(reservations.reservations || {})) {
    const pending = (reservation.outputs || []).filter(output => output.status === 'reserved')
    if (!pending.length) continue
    const job = byJobId.get(String(reservation.id || ''))
    if (!job) {
      issues.push({ type: 'orphan_reservation', jobId: reservation.id, userId: reservation.userId, pendingOutputs: pending.length, automatic: false })
      continue
    }
    const status = String(job.status || '').toLowerCase()
    if (SUCCESS_JOB_STATUSES.has(status)) {
      const completedOutputs = Array.isArray(job.outputs) ? job.outputs.length : 0
      for (const output of pending) {
        const commit = Number(output.index) < completedOutputs
        actions.push({ type: commit ? 'commit' : 'release', jobId: reservation.id, userId: reservation.userId, outputIndex: Number(output.index), reason: commit ? 'completed-output-reconciliation' : 'completed-missing-output' })
      }
      continue
    }
    if (FAILED_JOB_STATUSES.has(status)) {
      for (const output of pending) actions.push({ type: 'release', jobId: reservation.id, userId: reservation.userId, outputIndex: Number(output.index), reason: `terminal-job-${status}` })
    }
  }
  return { files, actions, issues, reservations }
}

export function reconcileBillingReservations({ dataDir, userStore, jobs = [], apply = false, source = 'admin' }) {
  const plan = reconciliationPlan({ dataDir, jobs })
  const summary = {
    scannedReservations: Object.keys(plan.reservations.reservations || {}).length,
    plannedCommits: plan.actions.filter(item => item.type === 'commit').length,
    plannedReleases: plan.actions.filter(item => item.type === 'release').length,
    orphanReservations: plan.issues.length,
    applied: false,
    committed: 0,
    released: 0,
  }
  if (!apply || !plan.actions.length) return { summary, actions: plan.actions, issues: plan.issues }

  const wallets = readJson(plan.files.wallets, emptyWalletState())
  const reservations = plan.reservations
  const appliedActions = []
  for (const action of plan.actions) {
    const reservation = reservations.reservations[action.jobId]
    const output = reservation?.outputs?.find(item => Number(item.index) === action.outputIndex)
    if (!reservation || !output || output.status !== 'reserved') continue
    const wallet = getWallet(wallets, reservation.userId)
    if (action.type === 'commit') {
      for (const item of output.sources || []) commitSource(wallet, item)
      output.status = 'committed'
      output.committedAt = new Date().toISOString()
      summary.committed += 1
    } else {
      for (const item of output.sources || []) releaseSource(wallet, item, userStore, reservation.userId)
      output.status = 'released'
      output.releaseReason = action.reason
      output.releasedAt = new Date().toISOString()
      summary.released += 1
    }
    reservation.status = reservationStatus(reservation.outputs || [])
    wallet.updatedAt = new Date().toISOString()
    appliedActions.push(action)
  }
  writeJson(plan.files.wallets, wallets)
  writeJson(plan.files.reservations, reservations)
  const history = readJson(plan.files.history, { version: 1, runs: [] })
  const run = {
    id: safeId('reconcile'),
    source: String(source || 'admin').slice(0, 80),
    createdAt: new Date().toISOString(),
    summary: { ...summary, applied: true },
    actions: appliedActions.slice(0, 500),
    issues: plan.issues.slice(0, 200),
  }
  history.runs = [run, ...(history.runs || [])].slice(0, 200)
  writeJson(plan.files.history, history)
  summary.applied = true
  return { summary, actions: appliedActions, issues: plan.issues, runId: run.id }
}

export function getBillingReconciliationHistory(dataDir, limit = 20) {
  const state = readJson(reconciliationFiles(dataDir).history, { version: 1, runs: [] })
  return (Array.isArray(state.runs) ? state.runs : []).slice(0, Math.max(1, Math.min(100, Number(limit) || 20)))
}
