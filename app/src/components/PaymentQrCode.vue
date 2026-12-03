<template>
  <div class="payment-qr-code" :aria-busy="state === 'loading'">
    <img v-if="source" :key="source" :src="source" :alt="alt" class="payment-qr-code__image" @error="onSvgError" />
    <div v-else-if="state === 'loading'" class="payment-qr-code__state" role="status">
      <span class="payment-qr-code__spinner" aria-hidden="true"></span>
      <span>正在准备付款码</span>
    </div>
    <div v-else class="payment-qr-code__state" role="status">
      <slot name="error" :message="message"><span>{{ message }}</span></slot>
    </div>
  </div>
</template>

<script setup>
import { onUnmounted, ref, watch } from 'vue'
import { paymentMethodMeta } from '../utils/paymentOrder.js'
import { paymentQrInput, redrawPaymentQr } from '../utils/paymentQr.js'

const props = defineProps({
  order: { type: Object, default: null },
  allowStatic: { type: Boolean, default: false },
  alt: { type: String, default: '订单付款二维码' },
})
const emit = defineEmits(['ready', 'error'])
const source = ref('')
const state = ref('loading')
const message = ref('付款码暂未就绪')
let version = 0
let controller = null
let deadline = null

function showError(error) {
  source.value = ''
  state.value = 'error'
  message.value = error?.message || '付款码暂未就绪'
  emit('error', { code: error?.code || 'QR_UNAVAILABLE', message: message.value })
}

function onSvgError(event) {
  if (!source.value || event.target.getAttribute('src') !== source.value) return
  showError({ code: 'SVG_UNAVAILABLE', message: '付款码暂时无法显示，请刷新重试' })
}

watch([
  () => props.order?.id, () => props.order?.method, () => props.order?.qrData,
  () => props.order?.qrImageUrl, () => props.order?.qrMode, () => props.allowStatic,
], async () => {
  const activeVersion = ++version
  const identity = { orderId: props.order?.id || '', qrData: props.order?.qrData || '', qrImageUrl: props.order?.qrImageUrl || '' }
  controller?.abort()
  if (deadline) clearTimeout(deadline)
  controller = new AbortController()
  const activeController = controller
  source.value = ''
  state.value = 'loading'
  message.value = '付款码暂未就绪'
  deadline = setTimeout(() => {
    if (activeVersion !== version) return
    activeController.abort()
    showError({ code: 'QR_TIMEOUT', message: '付款码读取超时，请刷新重试' })
  }, 12000)
  try {
    const input = paymentQrInput(props.order, props.allowStatic ? paymentMethodMeta(props.order?.method).qrUrl : '')
    const result = await redrawPaymentQr(input, { signal: controller.signal })
    if (activeVersion !== version || identity.orderId !== (props.order?.id || '') || identity.qrData !== (props.order?.qrData || '') || identity.qrImageUrl !== (props.order?.qrImageUrl || '')) return
    source.value = result
    state.value = 'ready'
    emit('ready', { ...identity, source: result })
  } catch (error) {
    if (activeVersion !== version || error?.name === 'AbortError') return
    showError(error)
  } finally {
    if (activeVersion === version && deadline) {
      clearTimeout(deadline)
      deadline = null
    }
  }
}, { immediate: true, flush: 'sync' })

onUnmounted(() => {
  version += 1
  controller?.abort()
  if (deadline) clearTimeout(deadline)
})
</script>

<style scoped>
.payment-qr-code{display:grid;place-items:center;width:100%;height:100%;min-height:160px;background:#fff;color:#64748b}.payment-qr-code__image{display:block;width:100%;height:100%;object-fit:contain;image-rendering:pixelated}.payment-qr-code__state{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;max-width:100%;padding:16px;text-align:center;font-size:12px;line-height:1.6}.payment-qr-code__spinner{width:24px;height:24px;border:2px solid #e2e8f0;border-top-color:#64748b;border-radius:50%;animation:qr-spin .8s linear infinite}@keyframes qr-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.payment-qr-code__spinner{animation:none}}
</style>
