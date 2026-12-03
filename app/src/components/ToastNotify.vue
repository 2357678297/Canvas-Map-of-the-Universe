<template>
  <teleport to="body">
    <transition-group name="toast" tag="div" class="toast-container">
      <div v-for="t in toasts" :key="t.id" :class="['toast-notify', t.type]">
        <span class="toast-icon">{{ t.type === 'warning' ? '⚠' : t.type === 'success' ? '✓' : t.type === 'error' ? '✕' : '●' }}</span>
        <span class="toast-msg">{{ t.message }}</span>
      </div>
    </transition-group>
  </teleport>
</template>

<script setup>
import { ref } from 'vue'

const toasts = ref([])
let toastId = 0
const MAX_VISIBLE = 3

const addToast = (message, type = 'info', duration = 4000) => {
  // 去重：相同消息不重复添加
  const exists = toasts.value.some(t => t.message === message && t.type === type)
  if (exists) return

  const id = ++toastId
  toasts.value.push({ id, message, type })

  // 超出最大显示数量，移除最早的
  if (toasts.value.length > MAX_VISIBLE) {
    toasts.value = toasts.value.slice(-MAX_VISIBLE)
  }

  setTimeout(() => {
    toasts.value = toasts.value.filter(t => t.id !== id)
  }, duration)
}

defineExpose({ addToast })
</script>

<style>
.toast-container { position: fixed; top: 24px; right: 24px; z-index: 9999; display: flex; flex-direction: column; gap: 8px; pointer-events: none; max-height: calc(100vh - 48px); overflow: hidden; align-items: flex-end }
.toast-notify {
  pointer-events: auto;
  display: flex; align-items: center; gap: 10px;
  padding: 14px 20px;
  border-radius: 32px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 8px 32px rgba(0,0,0,.35), 0 0 0 1px rgba(255,255,255,.08);
  max-width: 360px;
  word-break: break-word;
  flex-shrink: 0;
  position: relative;
}
.toast-icon { font-size: 16px; flex-shrink: 0; line-height: 1 }
.toast-msg { flex: 1 }
.toast-notify.info { background: rgba(124,58,237,.55); color: #e0d4ff; border: 1px solid rgba(124,58,237,.35) }
.toast-notify.warning { background: rgba(255,69,0,.55); color: #fff; border: 1px solid rgba(255,69,0,.4); border-radius: 32px }
.toast-notify.success { background: rgba(34,197,94,.4); color: #bbf7d0; border: 1px solid rgba(34,197,94,.3) }
.toast-notify.error { background: rgba(239,68,68,.4); color: #fecaca; border: 1px solid rgba(239,68,68,.3) }
[data-theme="light"] .toast-notify.info { background: rgba(124,58,237,.65) !important; border-color: rgba(124,58,237,.35) !important; }
[data-theme="light"] .toast-notify.warning { background: rgba(255,69,0,.65) !important; }
[data-theme="light"] .toast-notify.success { background: rgba(34,197,94,.5) !important; }
[data-theme="light"] .toast-notify.error { background: rgba(239,68,68,.5) !important; }
.toast-enter-active { animation: toastIn .35s cubic-bezier(.34,1.56,.64,1) }
.toast-leave-active { animation: toastOut .2s ease-in; position: absolute; right: 24px }
.toast-move { transition: all .3s ease }
@keyframes toastIn { from { transform: translateX(120px) scale(.9); opacity: 0 } to { transform: translateX(0) scale(1); opacity: 1 } }
@keyframes toastOut { from { opacity: 1 } to { opacity: 0 } }
</style>
