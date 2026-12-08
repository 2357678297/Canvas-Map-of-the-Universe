<template>
  <teleport to="body">
    <transition name="dialog">
      <div v-if="visible" class="dialog-overlay" @click.self="handleCancel">
        <div class="dialog-box liquid-glass-strong">
          <!-- 图标 -->
          <div class="dialog-icon-wrap">
            <svg v-if="dialogType === 'confirm'" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            <svg v-else-if="dialogType === 'warning'" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            <svg v-else width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
          </div>
          <h3 class="dialog-title">{{ dialogTitle }}</h3>
          <p class="dialog-message">{{ dialogMessage }}</p>
          <div class="dialog-actions">
            <button v-if="showCancel" class="dialog-btn dialog-btn--ghost" @click="handleCancel">{{ cancelText }}</button>
            <button class="dialog-btn dialog-btn--primary" @click="handleConfirm">{{ confirmText }}</button>
          </div>
        </div>
      </div>
    </transition>
  </teleport>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from 'vue'

const visible = ref(false)
const dialogTitle = ref('')
const dialogMessage = ref('')
const dialogType = ref('info')
const showCancel = ref(true)
const confirmText = ref('确定')
const cancelText = ref('取消')
let resolveCallback = null

function showDialog(opts) {
  dialogTitle.value = opts.title || '提示'
  dialogMessage.value = opts.message || ''
  dialogType.value = opts.type || 'info'
  showCancel.value = opts.showCancel !== false
  confirmText.value = opts.confirmText || '确定'
  cancelText.value = opts.cancelText || '取消'
  visible.value = true
  return new Promise((resolve) => {
    resolveCallback = resolve
  })
}

function handleConfirm() {
  visible.value = false
  if (resolveCallback) resolveCallback(true)
}

function handleCancel() {
  visible.value = false
  if (resolveCallback) resolveCallback(false)
}

// 监听全局事件
function onDialogEvent(e) {
  showDialog(e.detail)
}

onMounted(() => {
  window.addEventListener('app-dialog', onDialogEvent)
})
onUnmounted(() => {
  window.removeEventListener('app-dialog', onDialogEvent)
})

// 暴露方法供父组件调用
defineExpose({ showDialog })
</script>

<style scoped>
.dialog-overlay {
  position: fixed; inset: 0; z-index: 1000;
  display: flex; align-items: center; justify-content: center;
  background: var(--wb-scrim-override, rgba(0,0,0,.5));
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}
.dialog-box {
  width: 380px; max-width: 90vw; padding: 32px;
  border-radius: 20px; text-align: center;
  transform: scale(1); transition: transform .3s ease;
}
.dialog-icon-wrap {
  width: 56px; height: 56px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  margin: 0 auto 16px;
}
.dialog-icon-wrap svg { opacity: .9 }

/* type-based icon colors */
.dialog-overlay .dialog-icon-wrap { background: color-mix(in srgb,var(--ui-action,#2563EB) 15%,transparent); color: var(--ui-link,#8AB4FF) }
.dialog-overlay:has([data-type="warning"]) .dialog-icon-wrap { background: color-mix(in srgb,var(--ui-warning,#FEC84B) 16%,transparent); color: var(--ui-warning,#FEC84B) }
.dialog-overlay:has([data-type="confirm"]) .dialog-icon-wrap { background: color-mix(in srgb,var(--ui-action,#2563EB) 15%,transparent); color: var(--ui-link,#8AB4FF) }

.dialog-title {
  font-family: var(--font-heading); font-style: italic;
  font-size: var(--ui-font-title,20px); color: var(--ui-text,#F4F6FA); margin-bottom: 8px;
}
.dialog-message {
  font-size: var(--ui-font-body,15px); line-height: var(--ui-line-body,1.6); color: var(--ui-muted,#B6C0CF);
  margin-bottom: 24px;
}
.dialog-actions { display: flex; gap: 12px; justify-content: center }
.dialog-btn {
  padding: 10px 28px; border-radius: 9999px; font-size: 14px; font-weight: 600;
  border: none; cursor: pointer; transition: all .2s;
}
[data-theme="light"] .dialog-title { color: var(--ui-text,#172033) !important; }
[data-theme="light"] .dialog-message { color: var(--ui-muted,#536173) !important; }
[data-theme="light"] .dialog-btn--ghost { background: var(--ui-surface-sunken,#E8EDF3) !important; color: var(--ui-muted,#536173) !important; }
[data-theme="light"] .dialog-btn--ghost:hover { background: color-mix(in srgb,var(--ui-action,#2563EB) 9%,#fff) !important; color: var(--ui-text,#172033) !important; }
.dialog-btn--primary {
  background: var(--ui-action,#2563EB);
  color: var(--ui-on-action,#fff);
}
.dialog-btn--primary:hover { box-shadow: 0 4px 20px var(--accent-glow); transform: translateY(-1px) }
.dialog-btn--ghost {
  background: rgba(255,255,255,.08); color: rgba(255,255,255,.6);
}
.dialog-btn--ghost:hover { background: rgba(255,255,255,.12); color: #fff }

/* transition */
.dialog-enter-active { animation: dialogIn .35s cubic-bezier(.34,1.56,.64,1) }
.dialog-leave-active { animation: dialogOut .25s ease-in }
@keyframes dialogIn { from { opacity:0; transform:scale(.9) translateY(16px) } to { opacity:1; transform:scale(1) translateY(0) } }
@keyframes dialogOut { from { opacity:1; transform:scale(1) } to { opacity:0; transform:scale(.95) } }
</style>
