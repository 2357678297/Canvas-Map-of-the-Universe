import { computed, reactive, ref, watch } from 'vue'

export function useAdminHealthOperations({ api, fetchProviderHealth, formatProviderTestTime, providerRuntimeRunning }) {
  const incidentCenter = ref({ providerRuntime: { circuits: {}, events: [] }, reconciliation: { summary: {} }, reconciliationHistory: [] })
  const incidentPolicy = reactive({
    enabled: true,
    rateLimit: { threshold: 1, cooldownMinutes: 15 },
    transient: { categories: ['timeout', 'upstream', 'response_invalid'], threshold: 3, windowMinutes: 10, cooldownMinutes: 5 },
    recovery: { probeTimeoutMinutes: 10 },
  })
  const incidentLoading = ref(false)
  const incidentSaving = ref(false)
  const incidentReconciling = ref(false)
  const incidentMsg = ref(null)
  const incidentCircuitRows = computed(() => Object.entries(incidentCenter.value?.providerRuntime?.circuits || {}).map(([id, circuit]) => ({ id, ...circuit })))
  const incidentEvents = computed(() => Array.isArray(incidentCenter.value?.providerRuntime?.events) ? incidentCenter.value.providerRuntime.events : [])
  const incidentReconciliationCount = computed(() => Number(incidentCenter.value?.reconciliation?.summary?.plannedCommits || 0) + Number(incidentCenter.value?.reconciliation?.summary?.plannedReleases || 0))

  function runtimeCategoryLabel(category = '') {
    return ({ rate_limit: '限流或额度', timeout: '请求超时', upstream: '上游异常', response_invalid: '返回格式异常', manual_isolation: '管理员隔离', executor_error: '恢复执行异常', success: '验证成功' })[category] || category || '未知原因'
  }
  function runtimeEventLabel(type = '') {
    return ({ route_failure: '路由失败', route_success: '路由成功', circuit_opened: '自动熔断', circuit_opened_manual: '手动隔离', recovery_started: '开始自动复测', recovery_started_manual: '开始手动复测', recovery_failed: '复测失败', recovery_timeout: '复测超时', circuit_closed: '熔断解除' })[type] || type || '运行事件'
  }
  function applyIncidentPolicy(policy = {}) {
    incidentPolicy.enabled = policy.enabled !== false
    Object.assign(incidentPolicy.rateLimit, policy.rateLimit || {})
    Object.assign(incidentPolicy.transient, policy.transient || {})
    Object.assign(incidentPolicy.recovery, policy.recovery || {})
  }
  async function fetchIncidentCenter() {
    incidentLoading.value = true
    try {
      const result = await api.request('GET', '/api/admin/incidents')
      incidentCenter.value = result || incidentCenter.value
      applyIncidentPolicy(result?.providerRuntime?.policy || {})
    } catch (error) {
      incidentMsg.value = { ok: false, text: error?.message || '故障中心读取失败' }
    } finally {
      incidentLoading.value = false
    }
  }
  async function saveIncidentPolicy() {
    incidentSaving.value = true
    incidentMsg.value = null
    try {
      const result = await api.request('PUT', '/api/admin/provider-runtime/policy', { ...incidentPolicy, rateLimit: { ...incidentPolicy.rateLimit }, transient: { ...incidentPolicy.transient }, recovery: { ...incidentPolicy.recovery } })
      applyIncidentPolicy(result?.policy || {})
      incidentMsg.value = { ok: true, text: '熔断与恢复策略已保存' }
      await fetchIncidentCenter()
    } catch (error) {
      incidentMsg.value = { ok: false, text: error?.message || '策略保存失败' }
    } finally {
      incidentSaving.value = false
    }
  }
  async function isolateProviderRuntime(provider) {
    if (!provider?.id || providerRuntimeRunning[provider.id]) return
    providerRuntimeRunning[provider.id] = true
    try {
      await api.request('POST', `/api/admin/provider-runtime/${encodeURIComponent(provider.id)}/isolate`, { cooldownMinutes: incidentPolicy.transient.cooldownMinutes, reason: '管理员从模型资源台临时隔离' })
      incidentMsg.value = { ok: true, text: `${provider.id} 已临时移出运行路由` }
      await Promise.allSettled([fetchProviderHealth(), fetchIncidentCenter()])
    } catch (error) {
      incidentMsg.value = { ok: false, text: error?.message || '临时隔离失败' }
    } finally {
      delete providerRuntimeRunning[provider.id]
    }
  }
  async function recoverProviderRuntime(providerModelId) {
    if (!providerModelId || providerRuntimeRunning[providerModelId]) return
    providerRuntimeRunning[providerModelId] = true
    try {
      const result = await api.request('POST', `/api/admin/provider-runtime/${encodeURIComponent(providerModelId)}/recover`, {})
      incidentMsg.value = result?.result?.recovered
        ? { ok: true, text: `${providerModelId} 真实复测成功，已恢复路由` }
        : { ok: false, text: `${providerModelId} 复测失败，已重新进入冷却` }
      await Promise.allSettled([fetchProviderHealth(), fetchIncidentCenter()])
    } catch (error) {
      incidentMsg.value = { ok: false, text: error?.message || '恢复复测失败' }
    } finally {
      delete providerRuntimeRunning[providerModelId]
    }
  }
  async function runIncidentReconciliation() {
    if (!incidentReconciliationCount.value || incidentReconciling.value) return
    incidentReconciling.value = true
    try {
      const result = await api.request('POST', '/api/admin/incidents/reconcile', {})
      incidentMsg.value = { ok: true, text: `对账完成：确认 ${result?.summary?.committed || 0} 项，释放 ${result?.summary?.released || 0} 项` }
      await fetchIncidentCenter()
    } catch (error) {
      incidentMsg.value = { ok: false, text: error?.message || '确定性对账失败' }
    } finally {
      incidentReconciling.value = false
    }
  }

  return {
    fetchIncidentCenter,
    formatProviderTestTime,
    incidentCenter,
    incidentCircuitRows,
    incidentEvents,
    incidentLoading,
    incidentMsg,
    incidentPolicy,
    incidentReconciliationCount,
    incidentReconciling,
    incidentSaving,
    isolateProviderRuntime,
    providerRuntimeRunning,
    recoverProviderRuntime,
    runIncidentReconciliation,
    runtimeCategoryLabel,
    runtimeEventLabel,
    saveIncidentPolicy,
  }
}
