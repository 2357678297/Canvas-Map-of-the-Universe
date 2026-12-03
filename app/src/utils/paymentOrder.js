import { hasPaymentQrInput } from './paymentQr.js'

export const PAYMENT_METHODS = Object.freeze({
  alipay: Object.freeze({ label: '支付宝', qrUrl: '/qrcodes/alipay-qr.svg', accent: '#1677ff' }),
  wechat: Object.freeze({ label: '微信', qrUrl: '/qrcodes/wechat-qr.svg', accent: '#07c160' }),
})

export function paymentMethodMeta(method) {
  return PAYMENT_METHODS[String(method || '').toLowerCase()] || PAYMENT_METHODS.alipay
}

export function paymentQrSource(order) {
  const imageUrl = String(order?.qrImageUrl || '').trim()
  if (/^https?:\/\//i.test(imageUrl)) return imageUrl
  const qrData = String(order?.qrData || '').trim()
  return /^data:image\//i.test(qrData) ? qrData : ''
}

export function formatPaymentFen(value) {
  return (Math.max(0, Number(value || 0)) / 100).toFixed(2)
}

export function paymentSecondsRemaining(expiresAt, now = Date.now()) {
  const timestamp = new Date(expiresAt || 0).getTime()
  if (!Number.isFinite(timestamp)) return 0
  return Math.max(0, Math.ceil((timestamp - Number(now || 0)) / 1000))
}

export function formatPaymentCountdown(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds || 0)))
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`
}

export function paymentStatusCopy(status) {
  return ({
    paid: { title: '充值成功', detail: '权益已到账，即将返回订阅中心。' },
    expired: { title: '订单已过期', detail: '本次订单未完成，请返回订阅中心重新下单。' },
    canceled: { title: '订单已取消', detail: '本次订单未扣款，可以重新选择套餐。' },
  })[String(status || '').toLowerCase()] || null
}

const RECHARGE_STATUSES = new Set(['catalog', 'creating', 'pending', 'paid', 'expired', 'canceled', 'error'])
const ORDER_STATUSES = new Set(['pending', 'paid', 'expired', 'canceled'])
const textField = (value, limit = 200) => typeof value === 'string' ? value.slice(0, limit) : ''
const positiveNumber = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0
const ORDER_GRANT_LIMITS = Object.freeze({ membershipDays: 366, customApiDays: 366, customApiIncludedDays: 366, permanentCredits: 100000000, monthlyCredits: 10000000, promoCredits: 10000000, maxConcurrentJobs: 100, times: 10000000, validDays: 3650, maxDurationSeconds: 3600 })

function sanitizePaymentGrant(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const grant = {}
  for (const [key, limit] of Object.entries(ORDER_GRANT_LIMITS)) {
    const amount = value[key]
    if (Object.hasOwn(value, key) && typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0 && amount <= limit) grant[key] = amount
  }
  return grant
}

export function normalizeChatRecharge(input, ownerUserId = '') {
  if (!input || input.source !== 'chat-recharge' || input.type !== 'subscription_recharge' || !Array.isArray(input.products)) return null
  const products = input.products.slice(0, 40).filter(item => item && typeof item.id === 'string' && item.id.trim()).map(item => {
    const grant = {}
    for (const key of ['permanentCredits', 'monthlyCredits', 'promoCredits', 'membershipDays', 'maxConcurrentJobs', 'times', 'validDays', 'customApiDays', 'customApiIncludedDays']) {
      if (item.grant?.[key] != null) grant[key] = positiveNumber(item.grant[key])
    }
    return { id: textField(item.id, 120), name: textField(item.name, 100), type: textField(item.type, 24), priceFen: positiveNumber(item.priceFen), description: textField(item.description, 300), disabled: item.disabled === true, disabledReason: textField(item.disabledReason, 200), trial: item.trial === true, grant }
  })
  const selectedSkuId = products.some(item => item.id === input.selectedSkuId) ? input.selectedSkuId : ''
  const orderId = textField(input.orderId, 160)
  const savedOrder = sanitizeChatPaymentOrder(input.order)
  return {
    source: 'chat-recharge', type: 'subscription_recharge', products,
    ownerUserId: String(ownerUserId || input.ownerUserId || '').slice(0, 120),
    selectedSkuId, method: ['alipay', 'wechat'].includes(input.method) ? input.method : '',
    selectedMethod: ['alipay', 'wechat'].includes(input.selectedMethod) ? input.selectedMethod : (['alipay', 'wechat'].includes(savedOrder?.method) ? savedOrder.method : (['alipay', 'wechat'].includes(input.method) ? input.method : 'alipay')),
    status: RECHARGE_STATUSES.has(input.status) ? input.status : 'catalog',
    orderId, order: orderId && savedOrder?.id === orderId ? savedOrder : null,
    idempotencyKey: textField(input.idempotencyKey, 220), error: '', busy: false,
    autoCreate: false, autoCreateConsumed: input.autoCreateConsumed === true,
    qrLoadFailed: false,
  }
}

export function sanitizeChatPaymentOrder(input) {
  if (!input || typeof input !== 'object' || !textField(input.id, 160) || !ORDER_STATUSES.has(input.status)) return null
  const order = {}
  for (const key of ['id', 'number', 'skuId', 'productName', 'method', 'expiresAt', 'status']) order[key] = textField(input[key], key === 'productName' ? 100 : 160)
  order.schedPriceFen = positiveNumber(input.schedPriceFen)
  const grant = sanitizePaymentGrant(input.grant)
  if (grant !== undefined) order.grant = grant
  if (['static', 'dynamic'].includes(input.qrMode)) order.qrMode = input.qrMode
  const imageUrl = textField(input.qrImageUrl, 2048)
  if (/^https?:\/\//i.test(imageUrl)) order.qrImageUrl = imageUrl
  const data = textField(input.qrData, 350000)
  if (typeof input.qrData === 'string' && input.qrData.length <= 350000 && /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(data)) order.qrData = data
  else if (typeof input.qrData === 'string') {
    const payload = input.qrData.trim()
    if (payload && !/^data:/i.test(payload) && !/[\u0000-\u001f\u007f<>]/.test(payload) && new TextEncoder().encode(payload).length <= 2331) order.qrData = payload
  }
  return order
}

export function chatRechargeIdempotencyKey(messageId, skuId, method, previousOrderId = '') {
  const identity = JSON.stringify([messageId, skuId, method, previousOrderId].map(value => String(value || '')))
  let first = 0x811c9dc5, second = 0x9e3779b9
  for (let index = 0; index < identity.length; index++) {
    const code = identity.charCodeAt(index)
    first = Math.imul(first ^ code, 0x01000193)
    second = Math.imul(second ^ code, 0x85ebca6b)
  }
  return `chat_recharge_${method}_${(first >>> 0).toString(16).padStart(8, '0')}${(second >>> 0).toString(16).padStart(8, '0')}`
}

export function chatRechargeProductBenefits(product) {
  const grant = product?.grant || {}
  const parts = []
  if (grant.permanentCredits) parts.push(`${Number(grant.permanentCredits).toLocaleString()} 永久积分`)
  if (grant.monthlyCredits) parts.push(`${Number(grant.monthlyCredits).toLocaleString()} 月度积分`)
  if (grant.promoCredits) parts.push(`${Number(grant.promoCredits).toLocaleString()} 限时积分`)
  if (grant.customApiDays) parts.push(`${grant.customApiDays} 天自定义 API 使用权`)
  if (grant.customApiIncludedDays) parts.push(`含 ${grant.customApiIncludedDays} 天自定义 API`)
  if (grant.membershipDays) parts.push(`${grant.membershipDays} 天会员`)
  if (grant.maxConcurrentJobs) parts.push(`${grant.maxConcurrentJobs} 路并发`)
  if (grant.times) parts.push(`${grant.times} 次标准出图`)
  if (grant.validDays) parts.push(`${grant.validDays} 天有效`)
  return parts.join(' · ') || product?.description || '以套餐说明为准'
}

/** Paid copy is based only on the order's granted snapshot, never the current catalog. */
export function chatRechargePaidBenefits(recharge) {
  if (recharge?.status !== 'paid' || recharge.order?.status !== 'paid') return []
  const grant = sanitizePaymentGrant(recharge.order.grant)
  if (!grant) return []
  const parts = []
  const number = value => value.toLocaleString('zh-CN')
  if (grant.customApiDays) parts.push(`${grant.customApiDays} 天自定义 API 使用权`)
  if (grant.customApiIncludedDays) parts.push(`含 ${grant.customApiIncludedDays} 天自定义 API`)
  if (grant.membershipDays) parts.push(`${number(grant.membershipDays)} 天会员`)
  if (grant.promoCredits) parts.push(`${number(grant.promoCredits)} 赠送积分`)
  if (grant.monthlyCredits) parts.push(`${number(grant.monthlyCredits)} 月度积分`)
  if (grant.permanentCredits) parts.push(`${number(grant.permanentCredits)} 永久积分`)
  if (grant.times) parts.push(`${number(grant.times)} 次标准出图`)
  if (grant.validDays) parts.push(`${number(grant.validDays)} 天有效`)
  if (grant.maxConcurrentJobs) parts.push(`${number(grant.maxConcurrentJobs)} 路并发`)
  if (grant.maxDurationSeconds) parts.push(`每次最长 ${number(grant.maxDurationSeconds)} 秒`)
  return parts
}

export function chatRechargeQrSource(recharge, now = Date.now()) {
  const order = recharge?.order
  if (recharge?.qrLoadFailed || recharge?.status !== 'pending' || order?.status !== 'pending' || paymentSecondsRemaining(order.expiresAt, now) <= 0) return ''
  if (hasPaymentQrInput(order)) return paymentQrSource(order) || order.qrData || ''
  return order.qrMode === 'static' && ['alipay', 'wechat'].includes(order.method) ? paymentMethodMeta(order.method).qrUrl : ''
}

/** Owns only chat checkout state. Restoring or resuming never creates an order. */
export function createChatRechargeController({ getMessages, getUserId, request, isVisible = () => true, onChange = () => {}, onPaid = () => {}, pollMs = 2500 } = {}) {
  let epoch = 0
  let timer = null
  let polling = false
  const busyMessages = new Set()
  const mutationMessages = new Set()
  const notifiedPaid = new Set()
  const restoredTerminalChecks = new Set()
  const paidBenefitCheckAttempts = new Set()
  const current = (message, recharge, userId = getUserId(), version = epoch) => version === epoch && Boolean(userId) && String(getUserId()) === String(userId) && getMessages().includes(message) && message.recharge === recharge && recharge.ownerUserId === String(userId)
  const changed = () => onChange()
  const candidates = () => getMessages().filter(message => current(message, message.recharge || {}) && message.recharge.orderId && !['paid', 'expired', 'canceled'].includes(message.recharge.status))
  const paidKey = recharge => `${recharge.ownerUserId}:${recharge.orderId}`
  const needsPaidBenefits = recharge => recharge.status === 'paid' && recharge.order?.grant === undefined && !paidBenefitCheckAttempts.has(paidKey(recharge))
  const restoredCandidates = () => [...restoredTerminalChecks].filter(message => current(message, message.recharge || {}) && message.recharge.orderId && (['expired', 'canceled'].includes(message.recharge.status) || needsPaidBenefits(message.recharge)) && !busyMessages.has(message) && !mutationMessages.has(message))

  function stop() {
    epoch += 1
    if (timer != null) clearTimeout(timer)
    timer = null
    polling = false
    busyMessages.clear()
    for (const message of getMessages()) if (message.recharge) {
      message.recharge.busy = mutationMessages.has(message)
      if (message.recharge.status === 'creating') message.recharge.status = message.recharge.order?.status || (message.recharge.orderId ? 'pending' : 'catalog')
    }
  }

  function applyOrder(message, recharge, value, expected = {}) {
    const order = sanitizeChatPaymentOrder(value)
    if (!order) throw new Error('支付服务返回的订单信息不完整')
    const expectedSkuId = expected.skuId || recharge.order?.skuId || recharge.selectedSkuId
    const expectedMethod = expected.method || recharge.method
    if (order.skuId !== expectedSkuId || order.method !== expectedMethod) throw new Error('支付服务返回的套餐或支付方式不一致，请重新查询')
    const previousQr = paymentQrSource(recharge.order)
    recharge.order = order
    recharge.orderId = order.id
    recharge.status = order.status
    recharge.method = ['alipay', 'wechat'].includes(order.method) ? order.method : recharge.method
    if (expected.selectMethod || order.status === 'paid') recharge.selectedMethod = order.method
    if (previousQr !== paymentQrSource(order)) recharge.qrLoadFailed = false
    recharge.error = ''
    changed()
    if (order.status === 'paid') paidBenefitCheckAttempts.add(paidKey(recharge))
    if (order.status === 'paid' && !notifiedPaid.has(`${recharge.ownerUserId}:${order.id}`)) {
      notifiedPaid.add(`${recharge.ownerUserId}:${order.id}`)
      void Promise.resolve(onPaid(message, order)).catch(() => {})
    }
  }

  async function read(message) {
    const recharge = message?.recharge
    if (!recharge?.orderId || !current(message, recharge) || busyMessages.has(message)) return null
    const version = epoch, userId = String(getUserId()), orderId = recharge.orderId, wasPaid = recharge.status === 'paid'
    busyMessages.add(message)
    try {
      const response = await request('GET', `/api/pay/orders/${encodeURIComponent(orderId)}`)
      if (!current(message, recharge, userId, version) || recharge.orderId !== orderId) return null
      if (response?.order?.id !== orderId) throw new Error('支付服务返回的订单编号不一致')
      if (wasPaid && response.order.status !== 'paid') throw new Error('已支付订单的状态尚未同步，请稍后查询')
      applyOrder(message, recharge, response?.order)
      return recharge.order
    } catch (error) {
      if (current(message, recharge, userId, version)) {
        recharge.error = error?.message || error?.error || '支付状态读取失败，稍后会继续查询'
        changed()
      }
      return null
    } finally {
      if (version === epoch) busyMessages.delete(message)
    }
  }

  function resume() {
    if (timer != null || polling || !isVisible() || (!candidates().length && !restoredCandidates().length)) return
    const version = epoch
    timer = setTimeout(async () => {
      timer = null
      if (version !== epoch || !isVisible()) return
      polling = true
      for (const message of [...candidates(), ...restoredCandidates()]) {
        if (version !== epoch || !isVisible()) break
        const paidBenefitsCheck = needsPaidBenefits(message.recharge)
        await read(message)
        if (version === epoch) {
          if (paidBenefitsCheck && current(message, message.recharge || {})) paidBenefitCheckAttempts.add(paidKey(message.recharge))
          restoredTerminalChecks.delete(message)
        }
      }
      if (version !== epoch) return
      polling = false
      changed()
      resume()
    }, pollMs)
  }

  function selectMethod(message, method) {
    const recharge = message?.recharge
    if (!recharge || !current(message, recharge) || !isVisible() || recharge.busy || mutationMessages.has(message) || recharge.status === 'paid' || !['alipay', 'wechat'].includes(method)) return
    recharge.selectedMethod = method
    recharge.error = ''
    changed()
  }

  async function create(message, method, { refresh = false } = {}) {
    const recharge = message?.recharge
    if (!recharge || !current(message, recharge) || !isVisible() || recharge.busy || busyMessages.has(message) || mutationMessages.has(message) || !['alipay', 'wechat'].includes(method)) return null
    const product = recharge.products.find(item => item.id === recharge.selectedSkuId)
    if (!product || product.disabled) {
      recharge.error = product?.disabledReason || '请先选择可购买套餐'
      changed()
      return null
    }
    if (recharge.orderId && recharge.status === 'paid') return recharge.order
    if (recharge.orderId && recharge.status === 'pending' && !refresh) { await read(message); resume(); return recharge.order }
    const version = epoch, userId = String(getUserId()), previousOrderId = recharge.orderId
    const previousMethod = recharge.order?.method || recharge.method
    const switchingMethod = Boolean(previousOrderId) && method !== previousMethod
    recharge.selectedMethod = method
    if (!previousOrderId) recharge.method = method
    recharge.idempotencyKey = chatRechargeIdempotencyKey(message.id, product.id, method, previousOrderId)
    recharge.busy = true
    recharge.status = 'creating'
    recharge.error = ''
    busyMessages.add(message)
    mutationMessages.add(message)
    changed()
    try {
      if (switchingMethod) {
        const existing = await request('GET', `/api/pay/orders/${encodeURIComponent(previousOrderId)}`)
        if (!current(message, recharge, userId, version)) return null
        if (existing?.order?.id !== previousOrderId) throw new Error('支付服务返回的订单编号不一致')
        applyOrder(message, recharge, existing?.order, { skuId: product.id, method: previousMethod })
        if (recharge.status === 'paid') return recharge.order
        if (recharge.status === 'pending') {
          const canceled = await request('POST', `/api/pay/orders/${encodeURIComponent(previousOrderId)}/cancel`, {})
          if (!current(message, recharge, userId, version)) return null
          if (canceled?.order?.id !== previousOrderId) throw new Error('支付服务返回的订单编号不一致')
          applyOrder(message, recharge, canceled?.order, { skuId: product.id, method: previousMethod })
          if (recharge.status === 'paid') return recharge.order
        }
        if (!['canceled', 'expired'].includes(recharge.status)) throw new Error('原支付订单尚未取消，请稍后重试')
        recharge.status = 'creating'
        changed()
      }
      const reuseMethod = Boolean(previousOrderId) && !switchingMethod
      const response = await request('POST', reuseMethod ? `/api/pay/orders/${encodeURIComponent(previousOrderId)}/refresh` : '/api/pay/orders', reuseMethod ? { idempotencyKey: recharge.idempotencyKey } : { skuId: product.id, method, idempotencyKey: recharge.idempotencyKey })
      if (!current(message, recharge, userId, version)) return null
      applyOrder(message, recharge, response?.order, { skuId: product.id, method, selectMethod: true })
      return recharge.order
    } catch (error) {
      if (current(message, recharge, userId, version)) {
        recharge.status = previousOrderId ? (recharge.order?.status || 'error') : 'error'
        recharge.error = error?.message || error?.error || '付款码获取失败，请重试'
        changed()
      }
      return null
    } finally {
      mutationMessages.delete(message)
      if (message.recharge === recharge && getMessages().includes(message) && String(getUserId()) === userId) recharge.busy = false
      if (current(message, recharge, userId, version)) { busyMessages.delete(message); changed(); resume() }
    }
  }

  async function cancel(message) {
    const recharge = message?.recharge
    if (!recharge?.orderId || !current(message, recharge) || !isVisible() || recharge.busy || busyMessages.has(message) || mutationMessages.has(message)) return
    const version = epoch, userId = String(getUserId())
    recharge.busy = true
    busyMessages.add(message)
    mutationMessages.add(message)
    changed()
    try {
      const response = await request('POST', `/api/pay/orders/${encodeURIComponent(recharge.orderId)}/cancel`, {})
      if (current(message, recharge, userId, version)) applyOrder(message, recharge, response?.order)
    } catch (error) {
      if (current(message, recharge, userId, version)) recharge.error = error?.message || error?.error || '取消订单失败'
    } finally {
      mutationMessages.delete(message)
      if (message.recharge === recharge && getMessages().includes(message) && String(getUserId()) === userId) recharge.busy = false
      if (current(message, recharge, userId, version)) { busyMessages.delete(message); changed(); resume() }
    }
  }

  function live(message, input) {
    const ownerUserId = String(message?.ownerUserId || '')
    if (!ownerUserId || ownerUserId !== String(getUserId() || '')) return
    const recharge = normalizeChatRecharge(input, ownerUserId)
    if (!recharge || !getMessages().includes(message)) return
    if (message.recharge && current(message, message.recharge)) return
    message.recharge = recharge
    changed()
    if (input.autoCreate === true && !recharge.autoCreateConsumed) {
      recharge.autoCreateConsumed = true
      if (isVisible()) void create(message, recharge.method)
    }
  }

  function restore() {
    restoredTerminalChecks.clear()
    for (const message of getMessages()) {
      if (!message.recharge) continue
      message.recharge = normalizeChatRecharge(message.recharge)
      if (message.recharge?.status === 'creating') message.recharge.status = message.recharge.order?.status || (message.recharge.orderId ? 'pending' : 'catalog')
      if (current(message, message.recharge || {}) && message.recharge.orderId) {
        if (message.recharge.status === 'paid') notifiedPaid.add(paidKey(message.recharge))
        if (['expired', 'canceled'].includes(message.recharge.status) || needsPaidBenefits(message.recharge)) restoredTerminalChecks.add(message)
      }
    }
    changed()
    resume()
  }

  return { live, restore, resume, stop, read, create, cancel, selectMethod }
}
