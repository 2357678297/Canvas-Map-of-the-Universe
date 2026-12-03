<template>
  <main class="payment-page" :class="`payment-page--${order?.method || 'alipay'}`">
    <header class="payment-brand">
      <button type="button" class="payment-brand__back" aria-label="返回订阅中心" @click="returnToSubscription">
        <span aria-hidden="true">‹</span>
      </button>
      <div class="payment-brand__mark">W</div>
      <div><strong>哇浪收银台</strong><small>订单与到账状态实时同步</small></div>
    </header>

    <section v-if="loading" class="checkout-card checkout-card--loading" aria-live="polite">
      <div class="checkout-skeleton checkout-skeleton--title"></div>
      <div class="checkout-skeleton checkout-skeleton--amount"></div>
      <div class="checkout-skeleton checkout-skeleton--qr"></div>
      <div class="checkout-skeleton checkout-skeleton--line"></div>
      <p>正在获取充值信息</p>
    </section>

    <section v-else-if="error" class="checkout-card checkout-state checkout-state--error" role="alert">
      <div class="checkout-state__icon">!</div>
      <h1>订单读取失败</h1>
      <p>{{ error }}</p>
      <div class="checkout-actions">
        <button type="button" class="checkout-button checkout-button--primary" @click="loadOrder">重新加载</button>
        <button type="button" class="checkout-button" @click="returnToSubscription">返回订阅中心</button>
      </div>
    </section>

    <section v-else-if="terminalCopy" class="checkout-card checkout-state" :class="{ 'checkout-state--success': order.status === 'paid' }" aria-live="polite">
      <div class="checkout-state__icon">{{ order.status === 'paid' ? '✓' : '!' }}</div>
      <h1>{{ terminalCopy.title }}</h1>
      <p>{{ terminalCopy.detail }}</p>
      <small v-if="order.status === 'paid'">{{ returnSeconds }} 秒后自动返回</small>
      <p v-if="pollWarning" class="checkout-warning">{{ pollWarning }}</p>
      <div class="checkout-actions">
        <button v-if="order.status !== 'paid'" type="button" class="checkout-button checkout-button--primary" :disabled="refreshing" @click="refreshOrder">{{ refreshing ? '正在获取...' : '重新获取付款码' }}</button>
        <button type="button" class="checkout-button" :class="{ 'checkout-button--primary': order.status === 'paid' }" @click="returnToSubscription">{{ order.status === 'paid' ? '立即返回' : '返回订阅中心' }}</button>
      </div>
    </section>

    <section v-else class="checkout-card" aria-labelledby="checkout-title">
      <div class="checkout-head">
        <div>
          <span class="checkout-channel"><i>{{ order.method === 'wechat' ? '微' : '支' }}</i>{{ methodMeta.label }}支付</span>
          <h1 id="checkout-title">{{ order.productName }}</h1>
        </div>
        <span class="checkout-status"><i></i>等待付款</span>
      </div>

      <div class="checkout-amount">
        <span>本次应付</span>
        <strong><small>¥</small>{{ formatPaymentFen(order.schedPriceFen) }}</strong>
        <p>请按此金额付款，多付或少付都无法自动到账</p>
      </div>

      <div class="checkout-qr">
        <PaymentQrCode v-if="!refreshing && !canceling" :order="order" allow-static :alt="`${methodMeta.label}订单付款二维码`">
          <template #error="{ message }">
            <p>{{ message }}</p>
            <button class="checkout-qr__retry" type="button" :disabled="refreshing" @click="refreshOrder">{{ refreshing ? '正在获取...' : '刷新付款码' }}</button>
          </template>
        </PaymentQrCode>
        <div v-else class="checkout-qr__preparing" role="status">{{ canceling ? '正在取消订单' : '正在获取付款码' }}</div>
      </div>
      <p class="checkout-scan">请使用{{ methodMeta.label }}扫码付款</p>

      <div class="checkout-timer" :class="{ urgent: secondsRemaining <= 60 }">
        <span>付款码剩余时间</span>
        <strong>{{ countdown }}</strong>
      </div>

      <dl class="checkout-order-meta">
        <div><dt>商品</dt><dd>{{ order.productName }}</dd></div>
        <div><dt>订单号</dt><dd><code>{{ order.number }}</code><button type="button" @click="copyOrderNumber">{{ copied ? '已复制' : '复制' }}</button></dd></div>
      </dl>

      <p v-if="pollWarning" class="checkout-warning">{{ pollWarning }}</p>
      <button type="button" class="checkout-cancel" :disabled="canceling" @click="cancelOrder">{{ canceling ? '取消中...' : '取消订单并返回' }}</button>
    </section>

    <footer class="payment-footer">支付状态由服务端确认，页面关闭后权益仍会正常到账</footer>
  </main>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useApi } from '../composables/useApi.js'
import PaymentQrCode from '../components/PaymentQrCode.vue'
import {
  formatPaymentCountdown,
  formatPaymentFen,
  paymentMethodMeta,
  paymentSecondsRemaining,
  paymentStatusCopy,
} from '../utils/paymentOrder.js'

const route = useRoute()
const router = useRouter()
const { api, checkAuth } = useApi()
const loading = ref(true)
const error = ref('')
const pollWarning = ref('')
const order = ref(null)
const now = ref(Date.now())
const copied = ref(false)
const canceling = ref(false)
const refreshing = ref(false)
const returnSeconds = ref(3)
let pollTimer = null
let clockTimer = null
let returnTimer = null
let expiryRefreshStarted = false

const methodMeta = computed(() => paymentMethodMeta(order.value?.method))
const secondsRemaining = computed(() => paymentSecondsRemaining(order.value?.expiresAt, now.value))
const countdown = computed(() => formatPaymentCountdown(secondsRemaining.value))
const terminalCopy = computed(() => paymentStatusCopy(order.value?.status))

function stopPolling() {
  if (pollTimer) window.clearInterval(pollTimer)
  pollTimer = null
}

function stopTimers() {
  stopPolling()
  if (clockTimer) window.clearInterval(clockTimer)
  if (returnTimer) window.clearInterval(returnTimer)
  clockTimer = null
  returnTimer = null
}

function beginSuccessReturn() {
  stopPolling()
  if (returnTimer) return
  returnSeconds.value = 3
  returnTimer = window.setInterval(() => {
    returnSeconds.value -= 1
    if (returnSeconds.value <= 0) returnToSubscription()
  }, 1000)
}

async function fetchOrder({ initial = false } = {}) {
  const orderId = String(route.params.orderId || '')
  if (!orderId) throw new Error('订单编号缺失')
  try {
    const response = await api.request('GET', `/api/pay/orders/${encodeURIComponent(orderId)}`)
    order.value = response.order
    pollWarning.value = ''
    now.value = Date.now()
    if (order.value?.status === 'paid') beginSuccessReturn()
    else if (['expired', 'canceled'].includes(order.value?.status)) stopPolling()
    return order.value
  } catch (requestError) {
    const message = requestError?.error || requestError?.message || '订单状态读取失败'
    if (initial) throw new Error(message)
    pollWarning.value = `${message}，页面会继续重试`
    return null
  }
}

function beginPolling() {
  stopPolling()
  if (order.value?.status !== 'pending') return
  pollTimer = window.setInterval(() => void fetchOrder(), 2000)
}

async function loadOrder() {
  loading.value = true
  error.value = ''
  pollWarning.value = ''
  try {
    await checkAuth()
    if (!api.isLoggedIn()) return router.replace('/arch-preview?section=subscription')
    await fetchOrder({ initial: true })
    beginPolling()
  } catch (loadError) {
    error.value = loadError?.message || '订单读取失败'
  } finally {
    loading.value = false
  }
}

async function copyOrderNumber() {
  if (!order.value?.number) return
  await navigator.clipboard.writeText(order.value.number)
  copied.value = true
  window.setTimeout(() => { copied.value = false }, 1600)
}

async function cancelOrder() {
  if (!order.value?.id || canceling.value) return
  canceling.value = true
  pollWarning.value = ''
  try {
    const response = await api.request('POST', `/api/pay/orders/${encodeURIComponent(order.value.id)}/cancel`)
    order.value = response.order
    if (order.value?.status === 'paid') beginSuccessReturn()
    else stopPolling()
  } catch (requestError) {
    pollWarning.value = requestError?.error || requestError?.message || '订单取消失败'
  } finally {
    canceling.value = false
  }
}

async function refreshOrder() {
  if (!order.value?.id || refreshing.value) return
  refreshing.value = true
  pollWarning.value = ''
  try {
    const previousOrderId = order.value.id
    const response = await api.request('POST', `/api/pay/orders/${encodeURIComponent(previousOrderId)}/refresh`)
    if (!response.order?.id) throw new Error('支付服务返回的新订单编号缺失')
    order.value = response.order
    now.value = Date.now()
    expiryRefreshStarted = false
    await router.replace(`/payment/${encodeURIComponent(response.order.id)}`)
    beginPolling()
  } catch (requestError) {
    pollWarning.value = requestError?.error || requestError?.message || '付款码刷新失败'
    await fetchOrder().catch(() => null)
  } finally {
    refreshing.value = false
  }
}

function returnToSubscription() {
  stopTimers()
  router.replace('/arch-preview?section=subscription' + (order.value?.status === 'paid' ? '&payment=success' : ''))
}

watch(secondsRemaining, (seconds) => {
  if (seconds > 0) {
    expiryRefreshStarted = false
    return
  }
  if (order.value?.status === 'pending' && !expiryRefreshStarted) {
    expiryRefreshStarted = true
    void fetchOrder()
  }
})

onMounted(() => {
  clockTimer = window.setInterval(() => { now.value = Date.now() }, 1000)
  void loadOrder()
})
onUnmounted(stopTimers)
</script>

<style scoped>
.payment-page{--pay-accent:#1677ff;min-height:100dvh;padding:28px 20px 24px;background:#f4f6f8;color:#111827;font-family:"Noto Sans SC","Microsoft YaHei",sans-serif}.payment-page--wechat{--pay-accent:#07a952}.payment-brand{display:flex;align-items:center;gap:11px;width:min(620px,100%);margin:0 auto 22px}.payment-brand__back{display:grid;place-items:center;width:38px;height:38px;border:1px solid #dfe4ea;border-radius:12px;background:#fff;color:#334155;cursor:pointer}.payment-brand__back span{font-size:26px;line-height:1;transform:translateY(-1px)}.payment-brand__mark{display:grid;place-items:center;width:38px;height:38px;border-radius:12px;background:#002fa7;color:#fff;font-size:17px;font-weight:850;box-shadow:0 8px 20px rgba(0,47,167,.2)}.payment-brand strong,.payment-brand small{display:block;letter-spacing:0}.payment-brand strong{font-size:14px}.payment-brand small{margin-top:2px;color:#94a0b0;font-size:10px}.checkout-card{width:min(620px,100%);margin:0 auto;padding:26px;border:1px solid #e4e8ed;border-radius:20px;background:#fff;box-shadow:0 18px 56px rgba(35,48,67,.09);animation:checkout-enter .28s cubic-bezier(.16,1,.3,1)}.checkout-card *{letter-spacing:0}.checkout-head{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;padding-bottom:18px;border-bottom:1px solid #edf0f3}.checkout-channel{display:flex;align-items:center;gap:7px;color:#6b7482;font-size:11px}.checkout-channel i{display:grid;place-items:center;width:22px;height:22px;border-radius:7px;background:var(--pay-accent);color:#fff;font-size:11px;font-style:normal;font-weight:800}.checkout-head h1{margin:7px 0 0;font-size:17px;line-height:1.35}.checkout-status{display:flex;align-items:center;gap:6px;flex:0 0 auto;padding:6px 9px;border-radius:9px;background:#f3f6fa;color:#667085;font-size:10px}.checkout-status i{width:6px;height:6px;border-radius:50%;background:var(--pay-accent);animation:status-pulse 1.8s ease-in-out infinite}.checkout-amount{text-align:center;padding:22px 0 8px}.checkout-amount>span{color:#7d8794;font-size:11px}.checkout-amount strong{display:block;margin:2px 0;color:#0f172a;font-size:38px;line-height:1.2}.checkout-amount strong small{margin-right:4px;font-size:17px;font-weight:650}.checkout-amount p{color:#df3e3e;font-size:11px}.checkout-qr{width:236px;aspect-ratio:1;margin:15px auto 9px;padding:12px;border:1px solid #e5e7eb;border-radius:16px;background:#fff;box-shadow:0 10px 28px rgba(15,23,42,.08)}.checkout-qr img{display:block;width:100%;height:100%;object-fit:contain;image-rendering:auto}.checkout-scan{text-align:center;color:#485466;font-size:12px}.checkout-timer{display:flex;align-items:center;justify-content:space-between;margin:18px 0 12px;padding:12px 14px;border-radius:12px;background:#f4f7fa;color:#647084;font-size:11px}.checkout-timer strong{color:#1f2937;font-variant-numeric:tabular-nums;font-size:14px}.checkout-timer.urgent strong{color:#dc3f3f}.checkout-order-meta{padding:0 14px;border:1px solid #edf0f3;border-radius:12px}.checkout-order-meta>div{display:grid;grid-template-columns:64px minmax(0,1fr);align-items:center;gap:12px;min-height:42px}.checkout-order-meta>div+div{border-top:1px solid #edf0f3}.checkout-order-meta dt{color:#98a1ae;font-size:10px}.checkout-order-meta dd{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0;color:#4b5563;font-size:11px;text-align:right}.checkout-order-meta code{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Consolas,monospace}.checkout-order-meta button{flex:0 0 auto;border:0;background:none;color:#175cff;font-size:10px;cursor:pointer}.checkout-warning{margin-top:11px;padding:9px 11px;border-radius:10px;background:#fff5f5;color:#c24141;font-size:11px;line-height:1.45}.checkout-cancel{display:block;margin:15px auto 0;padding:7px 10px;border:0;background:transparent;color:#98a1ae;font-size:11px;cursor:pointer}.checkout-cancel:hover{color:#475569}.checkout-state{display:flex;min-height:440px;align-items:center;justify-content:center;flex-direction:column;text-align:center}.checkout-state__icon{display:grid;place-items:center;width:58px;height:58px;border-radius:18px;background:#fff1f1;color:#dc3f3f;font-size:25px;font-weight:800}.checkout-state--success .checkout-state__icon{background:#eafaf2;color:#10a45c}.checkout-state h1{margin:18px 0 8px;font-size:24px}.checkout-state p{max-width:360px;color:#7a8492;font-size:12px;line-height:1.7}.checkout-state>small{margin-top:8px;color:#a0a7b2;font-size:10px}.checkout-actions{display:flex;gap:9px;margin-top:22px}.checkout-button{min-width:120px;height:40px;padding:0 16px;border:1px solid #dfe4ea;border-radius:11px;background:#fff;color:#475569;font-size:12px;font-weight:650;cursor:pointer}.checkout-button--primary{margin-top:22px;border-color:#175cff;background:#175cff;color:#fff}.checkout-actions .checkout-button{margin-top:0}.checkout-card--loading{display:flex;min-height:540px;align-items:center;flex-direction:column;padding-top:58px}.checkout-skeleton{border-radius:10px;background:linear-gradient(90deg,#edf0f4 20%,#f7f8fa 50%,#edf0f4 80%);background-size:200% 100%;animation:skeleton-shift 1.4s linear infinite}.checkout-skeleton--title{width:130px;height:20px}.checkout-skeleton--amount{width:180px;height:48px;margin-top:24px}.checkout-skeleton--qr{width:220px;height:220px;margin-top:28px;border-radius:16px}.checkout-skeleton--line{width:260px;height:42px;margin-top:20px}.checkout-card--loading p{margin-top:24px;color:#929baa;font-size:11px}.payment-footer{width:min(620px,100%);margin:16px auto 0;text-align:center;color:#99a2af;font-size:10px}.payment-brand__back:active,.checkout-button:active{transform:scale(.98)}@keyframes checkout-enter{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}@keyframes skeleton-shift{to{background-position:-200% 0}}@keyframes status-pulse{50%{opacity:.35;transform:scale(.8)}}@media(max-width:560px){.payment-page{padding:18px 12px}.payment-brand{margin-bottom:14px}.checkout-card{padding:20px 16px;border-radius:18px}.checkout-head{gap:10px}.checkout-amount strong{font-size:34px}.checkout-qr{width:min(228px,72vw)}.checkout-order-meta{padding:0 10px}.checkout-order-meta>div{grid-template-columns:54px minmax(0,1fr)}.checkout-actions{width:100%;flex-direction:column}.checkout-actions .checkout-button{width:100%}}@media(prefers-reduced-motion:reduce){.checkout-card,.checkout-status i,.checkout-skeleton{animation:none!important}.payment-brand__back:active,.checkout-button:active{transform:none}}
.checkout-qr__retry{border:0;background:transparent;color:#175cff;font-size:11px;cursor:pointer}.checkout-qr__retry:disabled,.checkout-button:disabled{cursor:not-allowed;opacity:.55}
.checkout-qr__preparing{display:grid;place-items:center;width:100%;height:100%;color:#64748b;font-size:12px}
</style>
