<template>
  <teleport to="body">
    <transition-group
      name="toast"
      tag="div"
      class="toast-container"
      :class="{ 'toast-container--workbench': inWorkbench }"
      aria-live="polite"
      aria-relevant="additions"
    >
      <div v-for="t in toasts" :key="t.id" :class="['toast-notify', t.type]">
        <svg class="toast-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
          <path v-if="t.type === 'success'" d="m5 12 4 4L19 6" />
          <path v-else-if="t.type === 'error'" d="m7 7 10 10M17 7 7 17" />
          <path v-else-if="t.type === 'warning'" d="M12 3 2.5 20h19L12 3ZM12 9v5m0 3v.01" />
          <path v-else d="M12 11v5m0-8v.01m9 4a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
        </svg>
        <span class="toast-msg">{{ t.message }}</span>
      </div>
    </transition-group>
  </teleport>
</template>

<script setup>
import { ref } from 'vue'

defineProps({ inWorkbench: Boolean })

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
.toast-container {
  --toast-edge: 24px;
  --toast-top: var(--toast-edge);
  position: fixed;
  inset-block-start: max(var(--toast-top), env(safe-area-inset-top));
  inset-inline: var(--toast-edge);
  /* 位于工作台顶栏上方，保留维护屏的优先级。 */
  z-index: 10110;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  pointer-events: none;
}
.toast-container--workbench {
  --toast-edge: var(--sg-gutter, 16px);
  --toast-top: var(--sg-stage-top, 64px);
  align-items: center;
}
@media (min-width: 1080px) {
  html[data-sg-theme="soft-glass"] .toast-container--workbench {
    --toast-top: calc(var(--sg-gutter) + var(--sg-s1));
  }
}
.toast-notify {
  --toast-accent: var(--cyan);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  max-inline-size: min(360px, 100%);
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: var(--sg-radius-card, 20px);
  background: var(--surface-elevated);
  color: var(--text);
  box-shadow: var(--wb-float-shadow, 0 6px 24px rgb(0 0 0 / .18));
  font-size: var(--font-size-notice);
  font-weight: 500;
  line-height: 1.4;
}
.toast-notify.success { --toast-accent: var(--green); }
.toast-notify.warning { --toast-accent: var(--ui-warning, currentColor); }
.toast-notify.error { --toast-accent: var(--red); }
.toast-icon { flex: none; color: var(--toast-accent); }
.toast-msg { min-inline-size: 0; overflow-wrap: anywhere; }
.toast-enter-active {
  transition: opacity .2s ease, transform .23s cubic-bezier(.2, .8, .24, 1);
}
.toast-leave-active { position: absolute; transition: opacity .15s ease; }
.toast-enter-from { opacity: 0; transform: translateY(-6px) scale(.98); }
.toast-leave-to { opacity: 0; }
.toast-move { transition: transform .23s cubic-bezier(.2, .8, .24, 1); }
@media (prefers-reduced-motion: reduce) {
  .toast-enter-active, .toast-leave-active, .toast-move { transition: none; }
}
</style>
