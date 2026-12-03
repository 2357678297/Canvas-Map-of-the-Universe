import { computed, reactive, ref, toRaw, watch } from 'vue'

const FLOW_STORAGE_KEY = 'walangx.admin.supplier-flow'

function messageOf(error, fallback) {
  return String(error?.error || error?.message || fallback)
}

export function useAdminResourceWorkspace({ api }) {
  const workspace = ref(null)
  const loading = ref(false)
  const error = ref('')
  const notice = ref(null)
  const search = ref('')
  const selectedSupplierId = ref('')
  const selectedRouteId = ref('')
  const modelCategory = ref('image')
  const pricingScope = ref('user')
  const drawer = reactive({ open: false, type: '', mode: 'edit', title: '', data: null })
  const discovery = ref(null)
  const flowModels = ref([])
  const flowChannelId = ref('')
  // 第三步已确认、待第四步定价发布的模型键（channelId:upstreamModel）
  const flowConfirmed = ref([])

  // 流程内选择只存在浏览器会话：刷新不丢，服务端不产生等待态
  try {
    const raw = sessionStorage.getItem(FLOW_STORAGE_KEY)
    const stored = raw ? JSON.parse(raw) : null
    if (Array.isArray(stored?.models)) flowModels.value = stored.models
    if (typeof stored?.channelId === 'string') flowChannelId.value = stored.channelId
    if (Array.isArray(stored?.confirmed)) flowConfirmed.value = stored.confirmed.map(String)
  } catch { /* 忽略损坏的会话缓存 */ }
  watch([flowModels, flowChannelId, flowConfirmed], () => {
    try {
      sessionStorage.setItem(FLOW_STORAGE_KEY, JSON.stringify({ models: flowModels.value, channelId: flowChannelId.value, confirmed: flowConfirmed.value }))
    } catch { /* 存储不可用时仅保留内存态 */ }
  }, { deep: true })

  const routePreview = ref(null)
  const pricingValidation = ref(null)
  const pricingQuote = ref(null)
  const llmPrompt = ref('')

  const suppliers = computed(() => workspace.value?.suppliers || [])
  const channels = computed(() => workspace.value?.channels || [])
  const protocols = computed(() => workspace.value?.protocols || [])
  const capabilityProfiles = computed(() => workspace.value?.capabilityProfiles || [])
  const logicalModels = computed(() => workspace.value?.logicalModels || [])
  const routes = computed(() => workspace.value?.routes || [])
  const bindings = computed(() => workspace.value?.bindings || {})
  const upstreamModels = computed(() => workspace.value?.upstreamModels || [])
  const selectedSupplier = computed(() => suppliers.value.find(item => item.id === selectedSupplierId.value) || suppliers.value[0] || null)
  const selectedSupplierChannels = computed(() => channels.value.filter(item => item.supplierId === selectedSupplier.value?.id))
  const selectedRoute = computed(() => routes.value.find(item => item.id === selectedRouteId.value) || routes.value[0] || null)
  const normalizedSearch = computed(() => search.value.trim().toLowerCase())
  const filteredModels = computed(() => logicalModels.value.filter(model => {
    if (model.category !== modelCategory.value) return false
    if (!normalizedSearch.value) return true
    return `${model.id} ${model.label}`.toLowerCase().includes(normalizedSearch.value)
  }))
  const filteredProtocols = computed(() => protocols.value.filter(protocol => {
    if (!normalizedSearch.value) return true
    return `${protocol.id} ${protocol.label}`.toLowerCase().includes(normalizedSearch.value)
  }))

  function syncSelection() {
    if (!suppliers.value.some(item => item.id === selectedSupplierId.value)) selectedSupplierId.value = suppliers.value[0]?.id || ''
    if (!routes.value.some(item => item.id === selectedRouteId.value)) selectedRouteId.value = routes.value[0]?.id || ''
  }

  async function fetchWorkspace() {
    loading.value = true
    error.value = ''
    try {
      const response = await api.request('GET', '/api/admin/resources/workspace')
      workspace.value = response.workspace || null
      syncSelection()
      return workspace.value
    } catch (requestError) {
      error.value = messageOf(requestError, '资源工作区加载失败')
      throw requestError
    } finally {
      loading.value = false
    }
  }

  async function mutate(task, successText) {
    notice.value = null
    try {
      const result = await task()
      await fetchWorkspace()
      notice.value = { ok: true, text: successText }
      return result
    } catch (requestError) {
      notice.value = { ok: false, text: messageOf(requestError, '操作失败') }
      throw requestError
    }
  }

  function openDrawer(type, data = null, mode = 'edit', title = '') {
    const clonedData = data ? structuredClone(toRaw(data)) : null
    drawer.type = type
    drawer.mode = mode
    drawer.title = title
    drawer.data = clonedData
    drawer.open = true
  }

  function closeDrawer() {
    drawer.open = false
    drawer.type = ''
    drawer.data = null
  }

  async function saveChannel(payload) {
    return mutate(() => api.request('POST', '/api/admin/provider-connections', payload), '供应商已保存')
  }

  async function toggleChannel(channel) {
    return mutate(
      () => api.request('PUT', `/api/admin/provider-connections/${encodeURIComponent(channel.id)}/enabled`, { enabled: channel.enabled !== true }),
      channel.enabled ? '供应商已停用' : '供应商已启用',
    )
  }

  async function testChannel(channel) {
    return mutate(
      () => api.request('POST', `/api/admin/provider-connections/${encodeURIComponent(channel.id)}/test`),
      '供应商连接已确认',
    )
  }

  // draft：未发布候选（id 以 candidate: 开头）的渠道 / 上游模型 / 端口，后端据此临时构造探测目标
  async function testChannelModelConnection(channelModel, capabilitySpec = null, draft = null, operations = []) {
    const id = typeof channelModel === 'string' ? channelModel : channelModel?.id
    if (!id) throw new Error('缺少渠道模型 ID')
    const response = await api.request('POST', `/api/admin/channel-models/${encodeURIComponent(id)}/test-connection`, {
      ...(capabilitySpec ? { capabilitySpec } : {}),
      ...(draft ? { channelModel: draft } : {}),
      ...(operations.length ? { operations } : {}),
    })
    return { ok: Boolean(response?.ok), result: response?.result || null, error: response?.error || '' }
  }

  async function deleteChannel(channel) {
    return mutate(() => api.request('DELETE', `/api/admin/provider-connections/${encodeURIComponent(channel.id)}`), '供应商已删除')
  }

  async function deleteChannelModel(channelModel) {
    return mutate(() => api.request('DELETE', `/api/admin/channel-models/${encodeURIComponent(channelModel.id)}`), '模型已删除')
  }

  async function discoverSupplierModels(supplier, channel = null) {
    discovery.value = { loading: true, supplierId: supplier.id, channelId: channel?.id || '' }
    try {
      const result = await api.request('POST', `/api/admin/resources/suppliers/${encodeURIComponent(supplier.id)}/discover-models`, { channelId: channel?.id || '' })
      discovery.value = result.supported === false
        ? { ...result, loading: false, supplierId: supplier.id, channelId: channel?.id || '', error: result.reason || '当前供应商不支持拉取上游模型' }
        : { ...result, loading: false, supplierId: supplier.id, channelId: channel?.id || '' }
      return result
    } catch (requestError) {
      discovery.value = { loading: false, supplierId: supplier.id, channelId: channel?.id || '', error: messageOf(requestError, '拉取供应商模型失败') }
      throw requestError
    }
  }

  async function saveChannelModel(channelModel) {
    return mutate(
      () => api.request('PUT', `/api/admin/channel-models/${encodeURIComponent(channelModel.id)}`, channelModel),
      '供应商模型已保存',
    )
  }

  async function importDiscoveredModels(models) {
    notice.value = null
    const selected = Array.isArray(models) ? models.filter(Boolean) : []
    if (!selected.length) throw new Error('请至少选择一个上游模型')
    const channelId = discovery.value?.channelId || selected[0]?.channelId || ''
    const keyOf = model => `${model.channelId || channelId}:${model.id}`
    // 模型池按渠道累积：同一渠道重复推送时以最新能力配置覆盖，不丢弃其他渠道已推送的模型
    const merged = new Map(flowModels.value.map(model => [keyOf(model), model]))
    selected.forEach(model => {
      const key = keyOf(model)
      merged.set(key, { ...(merged.get(key) || {}), ...model, capabilityConfirmed: false })
    })
    discovery.value = {
      ...discovery.value,
      selectedModels: selected,
      confirmed: true,
      importing: false,
      importResult: { selectedCount: selected.length },
      error: '',
    }
    flowModels.value = [...merged.values()]
    if (channelId) flowChannelId.value = channelId
    notice.value = { ok: true, text: `已确认 ${selected.length} 个上游模型，进入第三步配置` }
    return { selectedCount: selected.length }
  }

  function closeDiscovery() {
    discovery.value = null
  }

  async function publishSupplierFlow(payload) {
    return mutate(
      () => api.request('POST', '/api/admin/resources/supplier-flow/publish', payload),
      '供应商配置已发布',
    )
  }

  async function saveProtocol(payload) {
    return mutate(() => api.request('POST', '/api/admin/provider-presets', payload), '自定义协议已保存')
  }

  async function deleteProtocol(protocol) {
    return mutate(
      () => api.request('DELETE', `/api/admin/provider-presets/${encodeURIComponent(protocol.id)}`, protocol.system ? { confirmationId: protocol.id } : undefined),
      protocol.system ? '系统协议已永久删除' : '自定义协议已删除',
    )
  }

  async function saveModel(modelId, payload) {
    return mutate(() => api.request('POST', `/api/admin/models/${encodeURIComponent(modelId)}`, payload), '模型配置已保存')
  }

  async function cloneModel(source, payload) {
    const config = {
      label: payload.label,
      role: source.role,
      type: source.category,
      active: false,
      visible: false,
      minTier: source.minTier || 'free',
    }
    return mutate(() => api.request('POST', '/api/admin/models', { modelId: payload.id, config }), '模型副本已创建，请配置路由和定价')
  }

  async function createModel(payload) {
    const roleByCategory = { image: 'generate', video: 'video-generate', reasoning: 'text', multimodal: 'vision' }
    const config = {
      label: payload.label,
      role: roleByCategory[payload.category] || 'generate',
      type: payload.category,
      active: false,
      visible: false,
      minTier: payload.minTier || 'free',
    }
    return mutate(() => api.request('POST', '/api/admin/models', { modelId: payload.id, config }), '逻辑模型已创建，请继续配置路由和定价')
  }

  async function deleteModel(model) {
    return mutate(() => api.request('DELETE', `/api/admin/models/${encodeURIComponent(model.id)}`), '模型已删除')
  }

  async function saveRoute(payload) {
    return mutate(() => api.request('POST', '/api/admin/route-groups', payload), '路由组已保存')
  }

  async function deleteRoute(route) {
    return mutate(() => api.request('DELETE', `/api/admin/route-groups/${encodeURIComponent(route.id)}`), '路由组已删除')
  }

  async function previewRoute(route, parameters) {
    routePreview.value = await api.request('POST', `/api/admin/route-groups/${encodeURIComponent(route.id)}/preview`, parameters)
    return routePreview.value
  }

  async function validatePricing(rule) {
    const result = await api.request('POST', '/api/admin/resources/pricing/validate', rule)
    pricingValidation.value = result.rule
    return result.rule
  }

  async function quotePricing(rule, parameters) {
    const result = await api.request('POST', '/api/admin/resources/pricing/quote', { rule, parameters })
    pricingQuote.value = result.quote
    return result.quote
  }

  async function savePricing(modelId, rule) {
    return mutate(() => api.request('PUT', `/api/admin/resources/models/${encodeURIComponent(modelId)}/pricing`, { rule }), '用户计价模板已保存并生效')
  }

  async function saveSupplierPricing(channelModelId, rule) {
    return mutate(
      () => api.request('PUT', `/api/admin/channel-models/${encodeURIComponent(channelModelId)}/cost`, { rule }),
      '供应商成本模板已保存',
    )
  }

  async function generateLlmPrompt(category) {
    const result = await api.request('POST', '/api/admin/resources/pricing/llm-prompt', { category })
    llmPrompt.value = result.prompt || ''
    return llmPrompt.value
  }

  return {
    workspace, loading, error, notice, search, selectedSupplierId, selectedRouteId, modelCategory, pricingScope, drawer,
    discovery, flowModels, flowChannelId, flowConfirmed, routePreview, pricingValidation, pricingQuote, llmPrompt,
    suppliers, channels, protocols, capabilityProfiles, logicalModels, routes, bindings, upstreamModels, selectedSupplier, selectedSupplierChannels,
    selectedRoute, filteredModels, filteredProtocols,
    fetchWorkspace, openDrawer, closeDrawer, saveChannel, toggleChannel, testChannel, testChannelModelConnection, deleteChannel, deleteChannelModel, discoverSupplierModels, importDiscoveredModels, closeDiscovery,
    saveChannelModel, publishSupplierFlow,
    saveProtocol, deleteProtocol, saveModel, cloneModel, createModel, deleteModel, saveRoute, deleteRoute, previewRoute,
    validatePricing, quotePricing, savePricing, saveSupplierPricing, generateLlmPrompt,
  }
}
