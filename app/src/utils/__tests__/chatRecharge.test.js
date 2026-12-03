import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createChatRechargeController, normalizeChatRecharge, chatRechargeQrSource, chatRechargeProductBenefits, chatRechargePaidBenefits, sanitizeChatPaymentOrder, chatRechargeIdempotencyKey } from '../paymentOrder.js'
import { createLalangChatRun, restoreLalangChatMessages, chatAccountOperationText } from '../lalang-chat-run.js'
import { recoverPersistedChatGenerations } from '../chatGenerationRecovery.js'

const products = [{ id: 'points_100', name: '积分包', priceFen: 10000, type: 'points', grant: { permanentCredits: 1200 } }, { id: 'trial', name: '体验票', priceFen: 100, disabled: true, disabledReason: '尚未开放' }]
const catalog = overrides => ({ source: 'chat-recharge', type: 'subscription_recharge', status: 'catalog', products, selectedSkuId: 'points_100', method: 'wechat', ...overrides })
const order = overrides => ({ id: 'order_1', number: 'P100', skuId: 'points_100', productName: '积分包', method: 'wechat', status: 'pending', schedPriceFen: 10000, expiresAt: new Date(60000).toISOString(), qrData: 'data:image/png;base64,aGVsbG8=', ...overrides })
const deferred = () => { let resolve; const promise = new Promise(accept => { resolve = accept }); return { promise, resolve } }
let controller

function setup({ request = vi.fn(async () => ({ order: order() })), visible = true } = {}) {
  let userId = 'user_1'
  let shown = visible
  const message = { id: 'reply_1', role: 'assistant', ownerUserId: userId, c: '', status: 'completed', recharge: normalizeChatRecharge(catalog(), userId) }
  const messages = [message]
  const onPaid = vi.fn()
  controller = createChatRechargeController({ getMessages: () => messages, getUserId: () => userId, request, isVisible: () => shown, onPaid, pollMs: 1000 })
  return { message, messages, request, onPaid, getUser: () => userId, setUser: value => { userId = value }, setVisible: value => { shown = value } }
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0) })
afterEach(() => { controller?.stop(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('chat recharge metadata and real QR display', () => {
  it('accepts only typed catalog cards and strips private fields and oversized QR data', () => {
    expect(normalizeChatRecharge({ products })).toBeNull()
    expect(normalizeChatRecharge(catalog({ products: {} }))).toBeNull()
    const result = normalizeChatRecharge(catalog({ secret: 'private', orderId: 'order_1', order: order({ qrData: `data:image/png;base64,${'a'.repeat(350001)}`, merchantSecret: 'private' }) }), 'user_1')
    expect(result.secret).toBeUndefined()
    expect(result.order.merchantSecret).toBeUndefined()
    expect(result.order.qrData).toBeUndefined()
    expect(result.products[1].disabledReason).toBe('尚未开放')
    expect(chatRechargeProductBenefits(result.products[0])).toBe('1,200 永久积分')
    expect(sanitizeChatPaymentOrder(order({ qrData: 'data:image/svg+xml,<svg onload="alert(1)">', qrImageUrl: 'javascript:alert(1)' }))).not.toHaveProperty('qrData')
  })

  it('shows only unexpired pending QR with an explicit configured static mode', () => {
    const recharge = normalizeChatRecharge(catalog({ status: 'pending', orderId: 'order_1', order: order() }), 'user_1')
    expect(chatRechargeQrSource(recharge, 0)).toBe('data:image/png;base64,aGVsbG8=')
    expect(chatRechargeQrSource(recharge, 60000)).toBe('')
    recharge.status = 'paid'
    expect(chatRechargeQrSource(recharge, 0)).toBe('')
    recharge.status = 'pending'
    recharge.order = order({ qrData: '', qrMode: 'static' })
    expect(chatRechargeQrSource(recharge, 0)).toBe('/qrcodes/wechat-qr.svg')
    const restored = normalizeChatRecharge(JSON.parse(JSON.stringify(recharge)), 'user_1')
    expect(chatRechargeQrSource(restored, 0)).toBe('/qrcodes/wechat-qr.svg')
    restored.order.qrMode = 'dynamic'
    expect(chatRechargeQrSource(restored, 0)).toBe('')
  })

  it('keeps the original text payment payload through persistence for SVG reconstruction', () => {
    const payload = 'https://qr.alipay.com/test-payment-payload'
    const recharge = normalizeChatRecharge(catalog({ status: 'pending', orderId: 'order_1', order: order({ qrData: payload }) }), 'user_1')
    const restored = normalizeChatRecharge(JSON.parse(JSON.stringify(recharge)), 'user_1')
    expect(restored.order.qrData).toBe(payload)
    expect(chatRechargeQrSource(restored, 0)).toBe(payload)
    expect(chatRechargeQrSource(restored, 60000)).toBe('')
  })

  it.each(['<svg onload="alert(1)">', 'payment\u0000code', '码'.repeat(800)])('rejects markup, control bytes and oversized UTF-8 QR payloads', qrData => {
    const sanitized = sanitizeChatPaymentOrder(order({ qrData }))
    expect(sanitized).not.toHaveProperty('qrData')
  })

  it('keeps selected SKU and order id through legacy generation and chat restoration', () => {
    const saved = [{ id: 'reply', role: 'assistant', c: '', status: 'completed', recharge: normalizeChatRecharge(catalog({ status: 'pending', orderId: 'order_1', order: order() }), 'user_1') }]
    const restored = restoreLalangChatMessages(recoverPersistedChatGenerations(JSON.parse(JSON.stringify(saved))).messages)
    expect(restored[0].recharge).toMatchObject({ selectedSkuId: 'points_100', orderId: 'order_1', ownerUserId: 'user_1' })
  })
})

describe('paid recharge benefits from the purchased order', () => {
  it('keeps the actual grant through persistence while stripping invalid or private grant fields', () => {
    const grant = { membershipDays: 3, promoCredits: 550, maxConcurrentJobs: 3, permanentCredits: Infinity, monthlyCredits: '4000', times: -5, validDays: 0, maxDurationSeconds: 3601, merchantSecret: 'private', nested: { credits: 10 } }
    const sanitized = sanitizeChatPaymentOrder(order({ status: 'paid', grant }))
    expect(sanitized.grant).toEqual({ membershipDays: 3, promoCredits: 550, maxConcurrentJobs: 3 })
    const saved = normalizeChatRecharge(catalog({ status: 'paid', orderId: 'order_1', order: sanitized }), 'user_1')
    const restored = normalizeChatRecharge(JSON.parse(JSON.stringify(saved)))
    expect(restored.order.grant).toEqual(sanitized.grant)
    expect(chatRechargePaidBenefits(restored)).toEqual(['3 天会员', '550 赠送积分', '3 路并发'])
    expect(sanitizeChatPaymentOrder(order())).not.toHaveProperty('grant')
    expect(sanitizeChatPaymentOrder(order({ grant: {} })).grant).toEqual({})
    expect(sanitizeChatPaymentOrder(order({ grant: [] }))).not.toHaveProperty('grant')
  })

  it('shows only the purchased grant when the catalog changes and never presents catalog benefits as received', () => {
    const recharge = normalizeChatRecharge(catalog({ status: 'paid', products: [{ ...products[0], grant: { permanentCredits: 999999 } }], orderId: 'order_1', order: order({ status: 'paid', grant: { permanentCredits: 1200 } }) }), 'user_1')
    expect(chatRechargePaidBenefits(recharge)).toEqual(['1,200 永久积分'])
    delete recharge.order.grant
    expect(chatRechargePaidBenefits(recharge)).toEqual([])
    recharge.order.grant = { permanentCredits: 1200 }
    recharge.status = 'pending'
    expect(chatRechargePaidBenefits(recharge)).toEqual([])
  })

  it('formats the actual limits and allocations of a paid times card', () => {
    const recharge = normalizeChatRecharge(catalog({ status: 'paid', orderId: 'order_1', order: order({ status: 'paid', grant: { monthlyCredits: 4000, times: 50, validDays: 60, maxDurationSeconds: 30 } }) }), 'user_1')
    expect(chatRechargePaidBenefits(recharge)).toEqual(['4,000 月度积分', '50 次标准出图', '60 天有效', '每次最长 30 秒'])
  })

  it('fetches a legacy paid order once to fill its actual grant without repeating the balance notification', async () => {
    const state = setup({ request: vi.fn(async () => ({ order: order({ status: 'paid', grant: { membershipDays: 3, promoCredits: 550, maxConcurrentJobs: 3 } }) })) })
    Object.assign(state.message.recharge, { status: 'paid', orderId: 'order_1', order: order({ status: 'paid' }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.request.mock.calls).toEqual([['GET', '/api/pay/orders/order_1']])
    expect(chatRechargePaidBenefits(state.message.recharge)).toEqual(['3 天会员', '550 赠送积分', '3 路并发'])
    expect(state.onPaid).not.toHaveBeenCalled()
    controller.restore()
    await vi.advanceTimersByTimeAsync(5000)
    expect(state.request).toHaveBeenCalledTimes(1)
    expect(state.onPaid).not.toHaveBeenCalled()
  })

  it.each([{}, { permanentCredits: 1200 }])('does not request an already restored paid grant %j', async grant => {
    const state = setup()
    Object.assign(state.message.recharge, { status: 'paid', orderId: 'order_1', order: order({ status: 'paid', grant }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(5000)
    expect(state.request).not.toHaveBeenCalled()
    expect(state.onPaid).not.toHaveBeenCalled()
  })

  it('reads a missing paid grant once even if the provider still omits it', async () => {
    const state = setup({ request: vi.fn(async () => ({ order: order({ status: 'paid' }) })) })
    Object.assign(state.message.recharge, { status: 'paid', orderId: 'order_1', order: order({ status: 'paid' }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(5000)
    controller.restore()
    await vi.advanceTimersByTimeAsync(5000)
    expect(state.request.mock.calls).toEqual([['GET', '/api/pay/orders/order_1']])
    expect(chatRechargePaidBenefits(state.message.recharge)).toEqual([])
    expect(state.onPaid).not.toHaveBeenCalled()
  })

  it('never downgrades a paid card or restarts checkout when grant hydration reports another state', async () => {
    const state = setup()
    Object.assign(state.message.recharge, { status: 'paid', orderId: 'order_1', order: order({ status: 'paid' }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(5000)
    expect(state.message.recharge.status).toBe('paid')
    expect(state.message.recharge.order.status).toBe('paid')
    expect(state.message.recharge.error).toMatch(/已支付订单/)
    expect(state.request).toHaveBeenCalledTimes(1)
    expect(state.onPaid).not.toHaveBeenCalled()
  })

  it.each(['clear', 'account', 'close'])('ignores a late legacy paid-grant response after %s', async reason => {
    const gate = deferred()
    const state = setup({ request: vi.fn(() => gate.promise) })
    Object.assign(state.message.recharge, { status: 'paid', orderId: 'order_1', order: order({ status: 'paid' }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(1000)
    if (reason === 'clear') state.messages.length = 0
    if (reason === 'account') state.setUser('user_2')
    if (reason === 'close') { state.setVisible(false); controller.stop() }
    gate.resolve({ order: order({ status: 'paid', grant: { permanentCredits: 1200 } }) })
    await vi.advanceTimersByTimeAsync(0)
    expect(state.message.recharge.order.grant).toBeUndefined()
    expect(state.message.recharge.status).toBe('paid')
    expect(state.onPaid).not.toHaveBeenCalled()
  })

  it('hydrates the saved order identity when its SKU has disappeared from the current catalog', async () => {
    const state = setup({ request: vi.fn(async () => ({ order: order({ status: 'paid', grant: { permanentCredits: 1200 } }) })) })
    Object.assign(state.message.recharge, { products: [], selectedSkuId: '', status: 'paid', orderId: 'order_1', order: order({ status: 'paid' }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(1000)
    expect(chatRechargePaidBenefits(state.message.recharge)).toEqual(['1,200 永久积分'])
    expect(state.onPaid).not.toHaveBeenCalled()
  })

  it('records actual grants on pending-to-paid once and does not add a restore hydration request', async () => {
    const state = setup({ request: vi.fn(async () => ({ order: order({ status: 'paid', grant: { permanentCredits: 1200 } }) })) })
    Object.assign(state.message.recharge, { status: 'pending', orderId: 'order_1', order: order() })
    controller.resume()
    await vi.advanceTimersByTimeAsync(1000)
    expect(chatRechargePaidBenefits(state.message.recharge)).toEqual(['1,200 永久积分'])
    expect(state.onPaid).toHaveBeenCalledTimes(1)
    controller.restore()
    await vi.advanceTimersByTimeAsync(5000)
    expect(state.request).toHaveBeenCalledTimes(1)
    expect(state.onPaid).toHaveBeenCalledTimes(1)
  })
})

describe('chat recharge order ownership and explicit checkout', () => {
  it('loads restored pending orders with GET and never replays saved autoCreate', async () => {
    const state = setup()
    state.message.recharge.orderId = 'order_1'
    state.message.recharge.status = 'pending'
    state.message.recharge.autoCreate = true
    controller.restore()
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.request).toHaveBeenCalledWith('GET', '/api/pay/orders/order_1')
    expect(state.request.mock.calls.every(call => call[0] === 'GET')).toBe(true)
  })

  it.each(['expired', 'canceled'])('reconciles a cached %s checkout with a server-confirmed late payment on restore', async status => {
    const state = setup({ request: vi.fn(async () => ({ order: order({ status: 'paid' }) })) })
    Object.assign(state.message.recharge, { status, orderId: 'order_1', order: order({ status }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.message.recharge.status).toBe('paid')
    expect(state.request.mock.calls).toEqual([['GET', '/api/pay/orders/order_1']])
    expect(state.onPaid).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(state.request).toHaveBeenCalledTimes(1)
  })

  it.each(['expired', 'canceled'])('checks a still-%s restored order once without recreating it or polling forever', async status => {
    const state = setup({ request: vi.fn(async () => ({ order: order({ status }) })) })
    Object.assign(state.message.recharge, { status, orderId: 'order_1', order: order({ status }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(1000)
    controller.resume()
    await vi.advanceTimersByTimeAsync(5000)
    expect(state.request.mock.calls).toEqual([['GET', '/api/pay/orders/order_1']])
    expect(state.message.recharge.status).toBe(status)
    expect(state.onPaid).not.toHaveBeenCalled()
  })

  it('defers a restored terminal-order check while hidden and reads it after the window opens', async () => {
    const state = setup({ visible: false, request: vi.fn(async () => ({ order: order({ status: 'paid' }) })) })
    Object.assign(state.message.recharge, { status: 'expired', orderId: 'order_1', order: order({ status: 'expired' }) })
    controller.restore()
    controller.stop()
    await vi.advanceTimersByTimeAsync(3000)
    expect(state.request).not.toHaveBeenCalled()
    state.setVisible(true)
    controller.resume()
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.message.recharge.status).toBe('paid')
    expect(state.request.mock.calls).toEqual([['GET', '/api/pay/orders/order_1']])
  })

  it('does not read a restored terminal checkout that belongs to another account', async () => {
    const state = setup()
    Object.assign(state.message.recharge, { status: 'expired', ownerUserId: 'other_user', orderId: 'order_1', order: order({ status: 'expired' }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(3000)
    expect(state.request).not.toHaveBeenCalled()
  })

  it.each(['clear', 'account', 'close'])('ignores a late restored-terminal read after %s', async reason => {
    const gate = deferred()
    const state = setup({ request: vi.fn(() => gate.promise) })
    Object.assign(state.message.recharge, { status: 'expired', orderId: 'order_1', order: order({ status: 'expired' }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(1000)
    if (reason === 'clear') state.messages.length = 0
    if (reason === 'account') state.setUser('user_2')
    if (reason === 'close') { state.setVisible(false); controller.stop() }
    gate.resolve({ order: order({ status: 'paid' }) })
    await vi.advanceTimersByTimeAsync(0)
    expect(state.message.recharge.status).toBe('expired')
    expect(state.onPaid).not.toHaveBeenCalled()
  })

  it('does not repeat the paid balance notification when a reconciled order is restored or read again', async () => {
    const state = setup({ request: vi.fn(async () => ({ order: order({ status: 'paid' }) })) })
    Object.assign(state.message.recharge, { status: 'expired', orderId: 'order_1', order: order({ status: 'expired' }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(1000)
    controller.restore()
    await vi.advanceTimersByTimeAsync(3000)
    expect(state.request).toHaveBeenCalledTimes(1)
    await controller.read(state.message)
    expect(state.onPaid).toHaveBeenCalledTimes(1)
  })

  it('allows a failed terminal restore check to be retried explicitly without starting terminal polling', async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ order: order({ status: 'paid' }) })
    const state = setup({ request })
    Object.assign(state.message.recharge, { status: 'expired', orderId: 'order_1', order: order({ status: 'expired' }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(5000)
    expect(state.request).toHaveBeenCalledTimes(1)
    expect(state.message.recharge.status).toBe('expired')
    expect(state.message.recharge.error).toBe('offline')
    await controller.read(state.message)
    expect(state.message.recharge.status).toBe('paid')
  })

  it('guards double clicks and preserves the idempotency key after creation failure', async () => {
    const gate = deferred()
    const request = vi.fn().mockImplementationOnce(() => gate.promise).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ order: order() })
    const state = setup({ request })
    const first = controller.create(state.message, 'wechat')
    await controller.create(state.message, 'wechat')
    expect(request).toHaveBeenCalledTimes(1)
    const key = state.message.recharge.idempotencyKey
    gate.resolve({ order: order() })
    await first
    expect(state.message.recharge.orderId).toBe('order_1')
    controller.stop()
    state.message.recharge.order = null
    state.message.recharge.orderId = ''
    state.message.recharge.status = 'catalog'
    await controller.create(state.message, 'wechat')
    expect(state.message.recharge.status).toBe('error')
    expect(state.message.recharge.selectedSkuId).toBe('points_100')
    await controller.create(state.message, 'wechat')
    expect(request.mock.calls[1][2].idempotencyKey).toBe(key)
    expect(request.mock.calls[2][2].idempotencyKey).toBe(key)
  })

  it('creates an explicit live automatic purchase only once', async () => {
    const state = setup()
    delete state.message.recharge
    controller.live(state.message, catalog({ autoCreate: true }))
    controller.live(state.message, catalog({ autoCreate: true }))
    await vi.advanceTimersByTimeAsync(0)
    expect(state.request.mock.calls.filter(call => call[0] === 'POST')).toHaveLength(1)
    expect(state.message.recharge.autoCreateConsumed).toBe(true)
    expect(state.message.recharge.autoCreate).toBe(false)
  })

  it('rejects disabled products without contacting checkout', async () => {
    const state = setup()
    state.message.recharge.selectedSkuId = 'trial'
    await controller.create(state.message, 'wechat')
    expect(state.request).not.toHaveBeenCalled()
    expect(state.message.recharge.error).toBe('尚未开放')
  })

  it.each(['clear', 'account', 'close'])('ignores a late creation response after %s', async reason => {
    const gate = deferred()
    const state = setup({ request: vi.fn(() => gate.promise) })
    const operation = controller.create(state.message, 'wechat')
    if (reason === 'clear') state.messages.length = 0
    if (reason === 'account') state.setUser('user_2')
    controller.stop()
    gate.resolve({ order: order({ status: 'paid' }) })
    await operation
    expect(state.message.recharge.orderId).toBe('')
    expect(state.onPaid).not.toHaveBeenCalled()
  })

  it('polls serially and stops while hidden or after a terminal status', async () => {
    const gate = deferred()
    const request = vi.fn().mockImplementationOnce(() => gate.promise).mockResolvedValue({ order: order({ status: 'paid' }) })
    const state = setup({ request })
    Object.assign(state.message.recharge, { status: 'pending', orderId: 'order_1', order: order() })
    controller.resume()
    await vi.advanceTimersByTimeAsync(5000)
    expect(request).toHaveBeenCalledTimes(1)
    gate.resolve({ order: order() })
    await vi.advanceTimersByTimeAsync(0)
    state.setVisible(false)
    await vi.advanceTimersByTimeAsync(2000)
    expect(request).toHaveBeenCalledTimes(1)
    state.setVisible(true)
    controller.resume()
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.message.recharge.status).toBe('paid')
    expect(state.onPaid).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(request).toHaveBeenCalledTimes(2)
    expect(chatRechargeQrSource(state.message.recharge, 0)).toBe('')
  })

  it('rebuilds an expired checkout only after an explicit refresh', async () => {
    const state = setup({ request: vi.fn(async () => ({ order: order({ status: 'expired' }) })) })
    Object.assign(state.message.recharge, { status: 'expired', orderId: 'order_1', order: order({ status: 'expired' }) })
    controller.restore()
    await vi.advanceTimersByTimeAsync(4000)
    expect(state.request.mock.calls).toEqual([['GET', '/api/pay/orders/order_1']])
    await controller.create(state.message, 'wechat', { refresh: true })
    expect(state.request).toHaveBeenCalledWith('POST', '/api/pay/orders/order_1/refresh', { idempotencyKey: state.message.recharge.idempotencyKey })
  })

  it('selects another channel without changing the active QR or making a request', async () => {
    const state = setup()
    Object.assign(state.message.recharge, { status: 'pending', orderId: 'order_1', order: order() })
    controller.selectMethod(state.message, 'alipay')
    expect(state.request).not.toHaveBeenCalled()
    expect(state.message.recharge).toMatchObject({ method: 'wechat', selectedMethod: 'alipay' })
    expect(chatRechargeQrSource(state.message.recharge, 0)).toBe(order().qrData)
    await controller.read(state.message)
    expect(state.message.recharge.selectedMethod).toBe('alipay')
    expect(normalizeChatRecharge(state.message.recharge, 'user_1').selectedMethod).toBe('alipay')
  })

  it.each(['canceled', 'expired'])('recreates a %s order using the selected channel after verifying the original order', async status => {
    const request = vi.fn().mockResolvedValueOnce({ order: order({ status }) }).mockResolvedValueOnce({ order: order({ id: 'order_2', method: 'alipay' }) })
    const state = setup({ request })
    Object.assign(state.message.recharge, { status, orderId: 'order_1', order: order({ status }) })
    controller.selectMethod(state.message, 'alipay')
    expect(request).not.toHaveBeenCalled()
    await controller.create(state.message, 'alipay', { refresh: true })
    expect(request.mock.calls.map(call => [call[0], call[1]])).toEqual([['GET', '/api/pay/orders/order_1'], ['POST', '/api/pay/orders']])
    expect(request.mock.calls[1][2]).toMatchObject({ skuId: 'points_100', method: 'alipay' })
    expect(state.message.recharge).toMatchObject({ orderId: 'order_2', method: 'alipay', selectedMethod: 'alipay', status: 'pending' })
  })

  it('waits for confirmed cancellation before creating a different-channel order', async () => {
    const canceled = deferred()
    const request = vi.fn().mockResolvedValueOnce({ order: order() }).mockImplementationOnce(() => canceled.promise).mockResolvedValueOnce({ order: order({ id: 'order_2', method: 'alipay' }) })
    const state = setup({ request })
    Object.assign(state.message.recharge, { status: 'pending', orderId: 'order_1', order: order() })
    controller.selectMethod(state.message, 'alipay')
    const switching = controller.create(state.message, 'alipay', { refresh: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(request.mock.calls.map(call => [call[0], call[1]])).toEqual([['GET', '/api/pay/orders/order_1'], ['POST', '/api/pay/orders/order_1/cancel']])
    controller.selectMethod(state.message, 'wechat')
    await controller.create(state.message, 'alipay', { refresh: true })
    expect(state.message.recharge.selectedMethod).toBe('alipay')
    expect(request).toHaveBeenCalledTimes(2)
    canceled.resolve({ order: order({ status: 'canceled' }) })
    await switching
    expect(request.mock.calls[2]).toEqual(['POST', '/api/pay/orders', expect.objectContaining({ method: 'alipay' })])
    expect(state.message.recharge.orderId).toBe('order_2')
  })

  it.each(['pending', 'canceled', 'expired'])('stops a channel switch when the original %s order has since been paid', async status => {
    const state = setup({ request: vi.fn(async () => ({ order: order({ status: 'paid' }) })) })
    Object.assign(state.message.recharge, { status, orderId: 'order_1', order: order({ status }) })
    controller.selectMethod(state.message, 'alipay')
    await controller.create(state.message, 'alipay', { refresh: true })
    expect(state.request.mock.calls).toEqual([['GET', '/api/pay/orders/order_1']])
    expect(state.message.recharge).toMatchObject({ status: 'paid', selectedMethod: 'wechat', method: 'wechat' })
    expect(state.onPaid).toHaveBeenCalledTimes(1)
  })

  it.each([
    { order: order({ status: 'pending' }) },
    { order: order({ id: 'wrong_order', status: 'canceled' }) },
    { order: order({ method: 'alipay', status: 'canceled' }) },
  ])('does not create a new payment when cancellation returns an unconfirmed or mismatched order', async response => {
    const request = vi.fn().mockResolvedValueOnce({ order: order() }).mockResolvedValueOnce(response)
    const state = setup({ request })
    Object.assign(state.message.recharge, { status: 'pending', orderId: 'order_1', order: order() })
    await controller.create(state.message, 'alipay', { refresh: true })
    expect(request).toHaveBeenCalledTimes(2)
    expect(state.message.recharge.orderId).toBe('order_1')
    expect(state.message.recharge.error).toBeTruthy()
  })

  it('keeps the paid original order when payment wins the cancel race', async () => {
    const request = vi.fn().mockResolvedValueOnce({ order: order() }).mockResolvedValueOnce({ order: order({ status: 'paid' }) })
    const state = setup({ request })
    Object.assign(state.message.recharge, { status: 'pending', orderId: 'order_1', order: order() })
    await controller.create(state.message, 'alipay', { refresh: true })
    expect(request).toHaveBeenCalledTimes(2)
    expect(state.message.recharge).toMatchObject({ orderId: 'order_1', status: 'paid', method: 'wechat', selectedMethod: 'wechat' })
    controller.selectMethod(state.message, 'alipay')
    await controller.create(state.message, 'alipay', { refresh: true })
    expect(request).toHaveBeenCalledTimes(2)
    expect(state.message.recharge.selectedMethod).toBe('wechat')
  })

  it('does not create after a rejected cancellation', async () => {
    const request = vi.fn().mockResolvedValueOnce({ order: order() }).mockRejectedValueOnce(new Error('已支付订单不能重新生成二维码'))
    const state = setup({ request })
    Object.assign(state.message.recharge, { status: 'pending', orderId: 'order_1', order: order() })
    await controller.create(state.message, 'alipay', { refresh: true })
    expect(request).toHaveBeenCalledTimes(2)
    expect(state.message.recharge.orderId).toBe('order_1')
    expect(state.message.recharge.error).toBe('已支付订单不能重新生成二维码')
  })

  it('ignores a late original-order check after the account changes during a switch', async () => {
    const gate = deferred()
    const state = setup({ request: vi.fn(() => gate.promise) })
    Object.assign(state.message.recharge, { status: 'pending', orderId: 'order_1', order: order() })
    const switching = controller.create(state.message, 'alipay', { refresh: true })
    state.setUser('user_2')
    controller.stop()
    gate.resolve({ order: order() })
    await switching
    expect(state.request).toHaveBeenCalledTimes(1)
    expect(state.onPaid).not.toHaveBeenCalled()
  })

  it('retries a failed different-channel creation with the same key and keeps the original canceled', async () => {
    const request = vi.fn().mockResolvedValueOnce({ order: order() }).mockResolvedValueOnce({ order: order({ status: 'canceled' }) }).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ order: order({ status: 'canceled' }) }).mockResolvedValueOnce({ order: order({ id: 'order_2', method: 'alipay' }) })
    const state = setup({ request })
    Object.assign(state.message.recharge, { status: 'pending', orderId: 'order_1', order: order() })
    await controller.create(state.message, 'alipay', { refresh: true })
    expect(state.message.recharge).toMatchObject({ status: 'canceled', method: 'wechat', selectedMethod: 'alipay' })
    expect(chatRechargeQrSource(state.message.recharge, 0)).toBe('')
    await controller.create(state.message, 'alipay', { refresh: true })
    expect(request.mock.calls[2][2].idempotencyKey).toBe(request.mock.calls[4][2].idempotencyKey)
    expect(state.message.recharge.orderId).toBe('order_2')
  })

  it('keeps a mutation gate until a stopped creation request settles', async () => {
    const gate = deferred()
    const state = setup({ request: vi.fn(() => gate.promise) })
    const creating = controller.create(state.message, 'wechat')
    state.setVisible(false)
    controller.stop()
    state.setVisible(true)
    controller.restore()
    await controller.create(state.message, 'wechat')
    expect(state.request).toHaveBeenCalledTimes(1)
    gate.resolve({ order: order() })
    await creating
    expect(state.message.recharge.orderId).toBe('')
    await controller.create(state.message, 'wechat')
    expect(state.request).toHaveBeenCalledTimes(2)
    expect(state.request.mock.calls[0][2].idempotencyKey).toBe(state.request.mock.calls[1][2].idempotencyKey)
  })

  it('retains a hidden live catalog but never automatically buys when reopened', async () => {
    const state = setup({ visible: false })
    delete state.message.recharge
    controller.live(state.message, catalog({ autoCreate: true }))
    await controller.create(state.message, 'wechat')
    expect(state.message.recharge.selectedSkuId).toBe('points_100')
    expect(state.request).not.toHaveBeenCalled()
    state.setVisible(true)
    controller.resume()
    await vi.advanceTimersByTimeAsync(3000)
    expect(state.request).not.toHaveBeenCalled()
    await controller.create(state.message, 'wechat')
    expect(state.request).toHaveBeenCalledTimes(1)
  })

  it('rejects late live checkout events from a different original account', async () => {
    const state = setup()
    delete state.message.recharge
    state.setUser('user_2')
    controller.stop()
    controller.live(state.message, catalog({ autoCreate: true }))
    await vi.advanceTimersByTimeAsync(0)
    expect(state.message.recharge).toBeUndefined()
    expect(state.request).not.toHaveBeenCalled()
  })

  it.each([{ skuId: 'other_sku' }, { method: 'alipay' }])('rejects mismatched server checkout identity %j before showing QR', async mismatch => {
    const state = setup({ request: vi.fn(async () => ({ order: order(mismatch) })) })
    await controller.create(state.message, 'wechat')
    expect(state.message.recharge.status).toBe('error')
    expect(state.message.recharge.error).toMatch(/套餐或支付方式不一致/)
    expect(state.message.recharge.orderId).toBe('')
    expect(chatRechargeQrSource(state.message.recharge, 0)).toBe('')
  })

  it('accepts a correctly matched checkout with a different scheduled payment amount', async () => {
    const state = setup({ request: vi.fn(async () => ({ order: order({ schedPriceFen: 9997 }) })) })
    await controller.create(state.message, 'wechat')
    expect(state.message.recharge.order.schedPriceFen).toBe(9997)
    expect(state.message.recharge.orderId).toBe('order_1')
  })
})

it('keeps long checkout identities distinct within the server 160-character key limit', () => {
  const messageId = '消息'.repeat(89), skuId = '套餐'.repeat(80)
  const wechat = chatRechargeIdempotencyKey(messageId, skuId, 'wechat')
  const alipay = chatRechargeIdempotencyKey(messageId, skuId, 'alipay')
  expect(wechat.length).toBeLessThanOrEqual(160)
  expect(alipay.length).toBeLessThanOrEqual(160)
  expect(wechat).not.toBe(alipay)
  expect(wechat).toBe(chatRechargeIdempotencyKey(messageId, skuId, 'wechat'))
  expect(wechat).not.toBe(chatRechargeIdempotencyKey(messageId, `${skuId}b`, 'wechat'))
  expect(wechat).not.toBe(chatRechargeIdempotencyKey(messageId, skuId, 'wechat', 'old-order'))
})

it('uses original account operation text instead of attached document content, including empty text and retries', () => {
  const content = '你好\n--- order.txt ---\n购买积分包，用微信\n---\n'
  expect(chatAccountOperationText({ rawText: '你好' })).toBe('你好')
  expect(chatAccountOperationText({ submission: { accountOperationText: '' }, rawText: '请分析这些附件' })).toBe('')
  expect(chatAccountOperationText({ sourceMessage: { c: content, accountOperationText: '你好' }, rawText: content })).toBe('你好')
  expect(chatAccountOperationText({ sourceMessage: { c: content }, rawText: content })).toBe('你好')
})

it('blocks a delayed recharge SSE at the actual chat-run boundary after account changes', async () => {
  const state = setup()
  delete state.message.recharge
  let source
  const onEvent = vi.fn(payload => controller.live(state.message, payload._recharge))
  const run = createLalangChatRun({ message: state.message, ownerUserId: 'user_1', getUserId: state.getUser, onEvent })
  const response = new Response(new ReadableStream({ start(value) { source = value } }))
  const reading = run.readResponse(response).catch(error => error)
  state.setUser('user_2')
  controller.stop()
  source.enqueue(new TextEncoder().encode(`data:${JSON.stringify({ _recharge: catalog({ autoCreate: true }) })}\n\ndata:[DONE]\n\n`))
  source.close()
  expect(await reading).toMatchObject({ name: 'AbortError' })
  expect(onEvent).not.toHaveBeenCalled()
  expect(state.request).not.toHaveBeenCalled()
  expect(state.message.recharge).toBeUndefined()
  run.dispose()
})

it('accepts SSE containing only a recharge card as a completed reply', async () => {
  const state = setup()
  delete state.message.recharge
  const run = createLalangChatRun({ message: state.message, onEvent: payload => controller.live(state.message, payload._recharge) })
  const response = new Response(new ReadableStream({ start(source) { source.enqueue(new TextEncoder().encode(`data:${JSON.stringify({ _recharge: catalog() })}\n\ndata:[DONE]\n\n`)); source.close() } }))
  await run.readResponse(response)
  expect(state.message.status).toBe('completed')
  expect(state.message.recharge.selectedSkuId).toBe('points_100')
  expect(state.request).not.toHaveBeenCalled()
})
