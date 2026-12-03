<template>
<section class="adm-card adm-incident-center">
        <div class="adm-card-header">
          <span class="adm-card-icon" aria-hidden="true">!</span>
          <div>
            <h2 class="adm-card-title">故障与恢复中心</h2>
            <p class="adm-card-subtitle">供应商熔断、任务恢复与账务预留统一审计</p>
          </div>
          <div class="adm-card-badge">{{ incidentCircuitRows.length }} 条熔断</div>
        </div>
        <div class="adm-card-body">
          <div class="adm-incident-stats">
            <div><span>运行时熔断</span><strong>{{ incidentCircuitRows.length }}</strong><small>不改模型配置</small></div>
            <div><span>待释放预留</span><strong>{{ incidentCenter.reconciliation?.summary?.plannedReleases || 0 }}</strong><small>失败或缺失输出</small></div>
            <div><span>待确认扣除</span><strong>{{ incidentCenter.reconciliation?.summary?.plannedCommits || 0 }}</strong><small>成功输出未确认</small></div>
            <div><span>孤儿预留</span><strong>{{ incidentCenter.reconciliation?.summary?.orphanReservations || 0 }}</strong><small>仅记录，不自动处理</small></div>
          </div>
          <div class="adm-incident-layout">
            <section class="adm-subcard adm-incident-policy">
              <div class="adm-subcard-head"><strong class="adm-text-bright">自动熔断策略</strong><button class="adm-btn-xs" :disabled="incidentLoading" @click="fetchIncidentCenter">刷新</button></div>
              <label class="adm-check-label"><input v-model="incidentPolicy.enabled" type="checkbox" /> 启用运行时熔断</label>
              <div class="adm-incident-policy-grid">
                <label><span>429 冷却</span><input v-model.number="incidentPolicy.rateLimit.cooldownMinutes" type="number" min="1" /> <em>分钟</em></label>
                <label><span>瞬时失败阈值</span><input v-model.number="incidentPolicy.transient.threshold" type="number" min="1" /> <em>次</em></label>
                <label><span>统计窗口</span><input v-model.number="incidentPolicy.transient.windowMinutes" type="number" min="1" /> <em>分钟</em></label>
                <label><span>瞬时冷却</span><input v-model.number="incidentPolicy.transient.cooldownMinutes" type="number" min="1" /> <em>分钟</em></label>
                <label><span>复测超时</span><input v-model.number="incidentPolicy.recovery.probeTimeoutMinutes" type="number" min="1" /> <em>分钟</em></label>
              </div>
              <div class="adm-actions-bar">
                <button class="adm-btn-primary-sm" :disabled="incidentSaving" @click="saveIncidentPolicy">{{ incidentSaving ? '保存中…' : '保存策略' }}</button>
                <button class="adm-btn-outline" :disabled="incidentReconciling || !incidentReconciliationCount" @click="runIncidentReconciliation">{{ incidentReconciling ? '对账中…' : `执行确定性对账 (${incidentReconciliationCount})` }}</button>
              </div>
              <span v-if="incidentMsg" :class="incidentMsg.ok ? 'is-ok' : 'is-error'">{{ incidentMsg.text }}</span>
            </section>
            <section class="adm-subcard adm-incident-runtime">
              <div class="adm-subcard-head"><strong class="adm-text-bright">当前隔离线路</strong><span>{{ incidentCircuitRows.length ? '冷却后真实复测' : '路由状态正常' }}</span></div>
              <div v-if="!incidentCircuitRows.length" class="adm-empty">当前没有运行时熔断</div>
              <article v-for="row in incidentCircuitRows" :key="row.id" class="adm-incident-circuit">
                <span class="adm-provider-dot is-red"></span>
                <div><strong>{{ row.id }}</strong><small>{{ runtimeCategoryLabel(row.category) }} · {{ row.state === 'recovering' ? '正在复测' : `预计 ${formatProviderTestTime(row.retryAt)} 复测` }}</small></div>
                <button class="adm-btn-xs" :disabled="row.state === 'recovering' || providerRuntimeRunning[row.id]" @click="recoverProviderRuntime(row.id)">{{ providerRuntimeRunning[row.id] ? '复测中…' : '立即复测' }}</button>
              </article>
            </section>
          </div>
          <details class="adm-incident-events">
            <summary>运行事件记录（{{ incidentEvents.length }}）</summary>
            <div v-if="!incidentEvents.length" class="adm-empty">暂无运行事件</div>
            <div v-for="event in incidentEvents.slice(0, 30)" :key="event.id" class="adm-incident-event">
              <span>{{ runtimeEventLabel(event.type) }}</span><strong>{{ event.providerModelId }}</strong><small>{{ runtimeCategoryLabel(event.category) }} · {{ formatProviderTestTime(event.createdAt) }}</small>
            </div>
          </details>
        </div>
      </section>
</template>

<script>
import { inject } from 'vue'

export default {
  name: 'AdminSystemHealthPage',
  setup() {
    const context = inject('admin-system-context')
    if (!context) throw new Error('AdminSystemHealthPage context is missing')
    return context
  },
}
</script>
