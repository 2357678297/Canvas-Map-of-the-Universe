<template>
  <section class="arch-page" aria-label="架构图">
    <div class="arch-page-head">
      <div>
        <span class="arch-eyebrow">资源管理 · 架构</span>
        <h2 class="arch-title">供应商链路架构图</h2>
        <small class="arch-sub">前端 · API · 服务 · 供应商 · 数据 五层链路 · 可拖拽 / 连线 / 编辑备注</small>
      </div>
      <div class="arch-actions">
        <a class="arch-btn" href="/arch-workflow" target="_blank" rel="noopener">新标签打开</a>
        <button type="button" class="arch-btn" @click="reload">刷新</button>
      </div>
    </div>
    <iframe
      ref="frame"
      class="arch-frame"
      src="/arch-workflow"
      title="供应商链路架构图"
      @load="loaded = true"
    ></iframe>
    <div v-if="!loaded" class="arch-loading">
      <span class="arch-spinner"></span>正在加载架构图…
    </div>
  </section>
</template>

<script setup>
import { ref } from 'vue'

const frame = ref(null)
const loaded = ref(false)

function reload() {
  loaded.value = false
  if (frame.value) frame.value.src = '/arch-workflow'
}
</script>

<style scoped>
.arch-page {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: calc(100vh - 132px);
  min-height: 420px;
}

.arch-page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.arch-eyebrow {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.4px;
  color: var(--c-muted);
}

.arch-title {
  margin: 2px 0 0;
  font-size: 18px;
  font-weight: 700;
  color: var(--c-text);
}

.arch-sub {
  font-size: 11.5px;
  color: var(--c-faint);
}

.arch-actions {
  display: flex;
  gap: 8px;
}

.arch-btn {
  height: 30px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--c-border);
  border-radius: 7px;
  background: var(--c-surface);
  color: var(--c-text);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  transition: all 0.15s ease;
}
.arch-btn:hover { border-color: var(--c-accent); color: var(--c-accent-hi); }

.arch-frame {
  flex: 1;
  width: 100%;
  min-height: 0;
  border: 1px solid var(--c-border-soft);
  border-radius: 10px;
  background: #0d1017;
}

.arch-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 13px;
  color: var(--c-faint);
  pointer-events: none;
}

.arch-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid rgba(148, 163, 184, 0.3);
  border-top-color: var(--c-border);
  border-radius: 50%;
  animation: arch-spin 0.8s linear infinite;
}
@keyframes arch-spin { to { transform: rotate(360deg); } }
</style>
