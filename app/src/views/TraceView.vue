<template>
  <div class="trace-page">
    <div class="trace-header">
      <h1>🔍 请求链路追踪</h1>
      <div class="trace-controls">
        <span class="badge" :class="{ active: autoRefresh }" @click="autoRefresh = !autoRefresh">
          {{ autoRefresh ? '● 自动刷新' : '○ 暂停' }}
        </span>
        <button class="btn-refresh" @click="fetchTraces">刷新</button>
      </div>
    </div>

    <!-- 请求列表 -->
    <div class="trace-layout">
      <div class="trace-list">
        <div v-for="t in traces" :key="t.id" class="trace-item" :class="{ active: selected?.id === t.id, error: t.result === 'error', timeout: t.result === 'timeout' }" @click="selectTrace(t)">
          <div class="trace-time">{{ formatTime(t.ts) }}</div>
          <div class="trace-status">{{ t.result === 'ok' ? '✅' : t.result ? '❌' : '🎈' }}</div>
          <div class="trace-info">
            <span class="trace-dur">{{ t.totalMs > 1000 ? (t.totalMs / 1000).toFixed(1) + 's' : t.totalMs + 'ms' }}</span>
            <span class="trace-meta">{{ t.meta.count }}张 | {{ t.meta.resolution }}</span>
          </div>
        </div>
        <div v-if="!traces.length" class="trace-empty">暂无请求记录</div>
      </div>

      <!-- 链路详情 -->
      <div class="trace-detail" v-if="selected">
        <div class="detail-header">
          <span class="detail-id">{{ selected.id }}</span>
          <span class="detail-result" :class="selected.result || 'processing'">{{ selected.result === 'ok' ? '成功' : selected.result ? '失败' : '处理中' }}</span>
        </div>
        <div class="detail-meta">
          <span>模型: {{ selected.meta.modelId || '-' }}</span>
          <span>图生图: {{ selected.meta.referenceMode ? '是' : '否' }}</span>
          <span>提示词: {{ selected.meta.promptLen }}字</span>
          <span>数量: {{ selected.meta.count }}</span>
          <span>分辨率: {{ selected.meta.resolution }}</span>
        </div>

        <!-- 阶段链路图 -->
        <div class="stage-chain">
          <div v-for="(s, i) in selected.stages" :key="i" class="stage-node" :class="s.status">
            <div class="stage-connector" v-if="i > 0" :class="selected.stages[i-1].status"></div>
            <div class="stage-card">
              <div class="stage-name">{{ s.name }}</div>
              <div class="stage-dur">{{ s.dur > 1000 ? (s.dur / 1000).toFixed(1) + 's' : s.dur + 'ms' }}</div>
              <div class="stage-status">{{ s.status === 'ok' ? '✓' : s.status === 'error' ? '✗' : s.status === 'start' ? '→' : '⚠' }}</div>
              <div class="stage-meta" v-if="s.meta">{{ s.meta }}</div>
            </div>
          </div>
        </div>

        <!-- 警告：超时检测 -->
        <div class="detail-warn" v-if="selected.stages.some(s => s.dur > 30000)">
          ⚠️ 检测到耗时超过 30s 的阶段，可能是 API 响应慢或超时
        </div>
        <div class="detail-warn warn-orange" v-if="detectRedundant(selected)">
          ⚠️ 检测到冗余路径（脚本→模板降级），建议优化
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted } from 'vue'
import { useApi } from '../composables/useApi.js'

const { api } = useApi()
const traces = ref([])
const selected = ref(null)
const autoRefresh = ref(true)
let timer = null

async function fetchTraces() {
  try {
    const data = await api.request('GET', '/api/logs/requests?limit=30')
    traces.value = data.traces || []
  } catch {}
}

function selectTrace(t) {
  selected.value = t
}

function formatTime(ts) {
  const d = new Date(ts)
  return d.toLocaleTimeString('zh-CN', { hour12: false })
}

function detectRedundant(t) {
  const names = t.stages.map(s => s.name)
  return names.some(n => n.includes('SCRIPT')) && names.some(n => n.includes('generateImage'))
}

onMounted(() => {
  fetchTraces()
  timer = setInterval(() => { if (autoRefresh.value) fetchTraces() }, 1000)
})

onUnmounted(() => { clearInterval(timer) })
</script>

<style scoped>
.trace-page { padding: 80px 24px 24px; max-width: 1200px; margin: 0 auto; color: #e5e7eb; min-height: 100vh; }
.trace-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; }
.trace-header h1 { font-size: 22px; font-weight: 600; margin: 0; }
.trace-controls { display: flex; gap: 12px; align-items: center; }
.badge { cursor: pointer; padding: 4px 12px; border-radius: 999px; font-size: 12px; background: rgba(255,255,255,.08); }
.badge.active { background: #7c3aed4d; color: #c4b5fd; }
.btn-refresh { padding: 6px 16px; border-radius: 8px; border: 1px solid rgba(255,255,255,.1); background: transparent; color: #e5e7eb; cursor: pointer; font-size: 13px; }
.btn-refresh:hover { background: rgba(255,255,255,.08); }
.trace-layout { display: grid; grid-template-columns: 320px 1fr; gap: 20px; height: calc(100vh - 120px); }
.trace-list { overflow-y: auto; border-radius: 12px; background: rgba(0,0,0,.2); border: 1px solid rgba(255,255,255,.06); padding: 8px; }
.trace-item { display: flex; gap: 10px; padding: 10px 12px; border-radius: 8px; cursor: pointer; transition: all .2s; align-items: center; }
.trace-item:hover { background: rgba(255,255,255,.04); }
.trace-item.active { background: rgba(124,58,237,.15); border: 1px solid rgba(124,58,237,.3); }
.trace-item.error { border-left: 3px solid #ef4444; }
.trace-time { font-size: 12px; color: rgba(255,255,255,.4); min-width: 70px; }
.trace-status { font-size: 14px; }
.trace-info { display: flex; flex-direction: column; gap: 2px; }
.trace-dur { font-size: 14px; font-weight: 600; }
.trace-meta { font-size: 11px; color: rgba(255,255,255,.4); }
.trace-empty { padding: 40px; text-align: center; color: rgba(255,255,255,.3); font-size: 14px; }
.trace-detail { overflow-y: auto; border-radius: 12px; background: rgba(0,0,0,.2); border: 1px solid rgba(255,255,255,.06); padding: 20px; }
.detail-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
.detail-id { font-size: 13px; color: rgba(255,255,255,.5); font-family: monospace; }
.detail-result { padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; }
.detail-result.ok { background: rgba(34,197,94,.2); color: #86efac; }
.detail-result.error { background: rgba(239,68,68,.2); color: #fca5a5; }
.detail-result.processing { background: rgba(251,191,36,.15); color: #fbbf24; }
.detail-meta { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px; }
.detail-meta span { font-size: 12px; padding: 4px 10px; border-radius: 6px; background: rgba(255,255,255,.05); color: rgba(255,255,255,.6); }
.stage-chain { display: flex; flex-direction: column; gap: 0; padding: 12px 0; }
.stage-node { display: flex; align-items: flex-start; gap: 0; }
.stage-connector { width: 2px; min-height: 20px; margin-left: 28px; background: rgba(255,255,255,.15); }
.stage-connector.error { background: #ef4444; }
.stage-connector.warn { background: #f59e0b; }
.stage-card { display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-radius: 8px; background: rgba(255,255,255,.03); border: 1px solid rgba(255,255,255,.06); margin: 4px 0 4px 12px; flex: 1; }
.stage-node.error .stage-card { border-color: rgba(239,68,68,.3); background: rgba(239,68,68,.06); }
.stage-name { flex: 1; font-size: 13px; font-weight: 500; }
.stage-dur { font-size: 13px; font-weight: 600; min-width: 60px; text-align: right; color: rgba(255,255,255,.7); }
.stage-status { font-size: 14px; min-width: 20px; text-align: center; }
.stage-meta { font-size: 11px; color: rgba(255,255,255,.35); max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detail-warn { margin-top: 16px; padding: 10px 14px; border-radius: 8px; background: rgba(239,68,68,.1); border: 1px solid rgba(239,68,68,.2); font-size: 13px; color: #fca5a5; }
.warn-orange { background: rgba(245,158,11,.1); border-color: rgba(245,158,11,.2); color: #fbbf24; }
</style>
