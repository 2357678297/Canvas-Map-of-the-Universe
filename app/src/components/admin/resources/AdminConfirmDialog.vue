<template>
  <teleport to="body">
    <transition name="rw-confirm">
      <div v-if="open" class="rw-confirm-layer" @mousedown.self="settle(false)">
        <div class="rw-confirm" role="alertdialog" aria-modal="true" :aria-label="state.title">
          <div class="rw-confirm-top">
            <div class="rw-confirm-icon" :class="state.danger ? 'is-danger' : 'is-info'">
              <svg v-if="state.danger" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
              <svg v-else width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
            </div>
            <div class="rw-confirm-head">
              <span v-if="state.eyebrow" class="rw-confirm-eyebrow">{{ state.eyebrow }}</span>
              <h3>{{ state.title }}</h3>
            </div>
          </div>

          <p v-if="state.message" class="rw-confirm-message">{{ state.message }}</p>

          <div v-if="state.items.length" class="rw-confirm-items" role="list">
            <div
              v-for="(item, index) in state.items"
              :key="`${item.label}-${index}`"
              class="rw-confirm-item"
              :class="{ 'is-danger': state.danger }"
              role="listitem"
            >
              <strong>{{ item.label }}</strong>
              <small v-if="item.sub">{{ item.sub }}</small>
            </div>
          </div>

          <p v-if="state.note" class="rw-confirm-note">{{ state.note }}</p>

          <div class="rw-confirm-actions">
            <button type="button" class="rw-confirm-btn ghost" @click="settle(false)">{{ state.cancelText }}</button>
            <button type="button" class="rw-confirm-btn" :class="state.danger ? 'danger' : 'primary'" @click="settle(true)">{{ state.confirmText }}</button>
          </div>
        </div>
      </div>
    </transition>
  </teleport>
</template>

<script setup>
import { onMounted, onUnmounted, reactive, ref } from 'vue'

/**
 * 资源工作区统一确认对话框（新构建设计规范：白底 + 品牌蓝 + 危险红）
 * show({ eyebrow?, title, message?, items?: [{label, sub?}], note?, danger?, confirmText?, cancelText? })
 * → Promise<boolean>（true = 确认，false = 取消）
 */
const open = ref(false)
const state = reactive({
  eyebrow: '',
  title: '',
  message: '',
  items: [],
  note: '',
  danger: false,
  confirmText: '确定',
  cancelText: '取消',
})
let resolver = null

function show(opts = {}) {
  Object.assign(state, {
    eyebrow: opts.eyebrow || '',
    title: opts.title || '请确认',
    message: opts.message || '',
    items: Array.isArray(opts.items) ? opts.items : [],
    note: opts.note || '',
    danger: opts.danger === true,
    confirmText: opts.confirmText || (opts.danger ? '确认删除' : '确定'),
    cancelText: opts.cancelText || '取消',
  })
  open.value = true
  return new Promise(resolve => { resolver = resolve })
}

function settle(value) {
  if (!open.value) return
  open.value = false
  if (resolver) { resolver(value); resolver = null }
}

function onKeydown(event) {
  if (event.key === 'Escape') settle(false)
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))

defineExpose({ show, settle })
</script>

<style scoped>
/* 设计令牌与 src/styles/admin/resource-workspace.css 保持一致（对话框 teleport 到 body，需自带） */
.rw-confirm-layer {
  --rw-bg: #ffffff;
  --rw-panel: #f8fafc;
  --rw-line: #e2e8f0;
  --rw-ink: #0f172a;
  --rw-muted: #64748b;
  --rw-blue: #2563eb;
  --rw-blue-hover: #1d4ed8;
  --rw-danger: #ef4444;
  --rw-danger-hover: #dc2626;
  position: fixed;
  inset: 0;
  z-index: 9500;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.42);
}
.rw-confirm {
  width: min(440px, 100%);
  padding: 20px 20px 16px;
  border: 1px solid var(--rw-line);
  border-radius: 10px;
  background: var(--rw-bg);
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.22);
  color: var(--rw-ink);
  font: 13px/1.55 system-ui, -apple-system, sans-serif;
}
.rw-confirm-top { display: flex; gap: 12px; align-items: flex-start; }
.rw-confirm-icon {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 9px;
}
.rw-confirm-icon.is-danger { background: var(--c-danger-wash); color: var(--rw-danger); }
.rw-confirm-icon.is-info { background: var(--c-accent-wash); color: var(--rw-blue); }
.rw-confirm-head { min-width: 0; }
.rw-confirm-eyebrow { display: block; margin-bottom: 2px; color: var(--rw-muted); font-size: 10.5px; font-weight: 700; letter-spacing: 0.4px; }
.rw-confirm-head h3 { margin: 0; color: var(--rw-ink); font-size: 15.5px; font-weight: 700; line-height: 1.35; }
.rw-confirm-message { margin: 10px 0 0; color: var(--rw-muted); font-size: 12.5px; line-height: 1.6; }
.rw-confirm-items { display: grid; gap: 6px; max-height: 190px; overflow-y: auto; margin-top: 12px; padding: 2px; }
.rw-confirm-item {
  display: grid;
  gap: 1px;
  padding: 8px 10px;
  border: 1px solid var(--rw-line);
  border-left: 3px solid var(--c-border);
  border-radius: 8px;
  background: var(--rw-panel);
}
.rw-confirm-item.is-danger { border-left-color: var(--rw-danger); }
.rw-confirm-item strong { color: var(--rw-ink); font-size: 12.5px; font-weight: 650; overflow-wrap: anywhere; }
.rw-confirm-item small { color: var(--rw-muted); font: 500 10.5px/1.4 ui-monospace, Consolas, monospace; overflow-wrap: anywhere; }
.rw-confirm-note {
  margin: 12px 0 0;
  padding: 8px 10px;
  border: 1px solid var(--rw-line);
  border-radius: 8px;
  background: var(--rw-panel);
  color: var(--rw-muted);
  font-size: 11.5px;
  line-height: 1.55;
}
.rw-confirm-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.rw-confirm-btn {
  height: 32px;
  padding: 0 16px;
  border-radius: 7px;
  border: 1px solid transparent;
  font-size: 12.5px;
  font-weight: 650;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.rw-confirm-btn.ghost { background: var(--c-surface); border-color: var(--c-border); color: var(--c-muted); }
.rw-confirm-btn.ghost:hover { border-color: var(--c-border); color: var(--rw-ink); }
.rw-confirm-btn.primary { background: var(--rw-blue); color: #ffffff; }
.rw-confirm-btn.primary:hover { background: var(--rw-blue-hover); }
.rw-confirm-btn.danger { background: var(--rw-danger); color: #ffffff; }
.rw-confirm-btn.danger:hover { background: var(--rw-danger-hover); }

.rw-confirm-enter-active { animation: rwConfirmIn 0.18s cubic-bezier(0.2, 0.9, 0.3, 1.1); }
.rw-confirm-leave-active { animation: rwConfirmOut 0.14s ease-in; }
@keyframes rwConfirmIn { from { opacity: 0; transform: scale(0.96) translateY(8px); } to { opacity: 1; transform: scale(1) translateY(0); } }
@keyframes rwConfirmOut { from { opacity: 1; } to { opacity: 0; transform: scale(0.98); } }
</style>
