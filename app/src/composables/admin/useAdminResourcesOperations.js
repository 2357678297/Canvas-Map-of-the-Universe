export function useAdminResourcesOperations({
  IMAGE_QUALITY_KEYS, VIDEO_RESOLUTION_LABELS, api, applyAdminModelsResponse, capabilityProfiles,
  computed, defaultProviderProbe, editableVideoDurationCapabilities, fetchModelRouting, fetchProviderHealth, isGptImage2ModelId,
  models, normalizeImageQualityForModel, normalizeImageResolutionForModel,
  normalizeVideoResolutionKey, normalizeVideoResolutionList, providerConnections, providerHealth, providerPresets, providerProbeDraft,
  publicModelOrder, publicModelOrderMsg, reactive, ref, reloadAdminModels, routeBindings, routeGroups, savedPublicModelOrder,
  supportedImageQualities, supportedImageResolutions
}) {
  const upscaleAdminConfig = ref({ modelIds: [], defaultModelId: '', modelCosts: {}, availableModels: [] })

  const upscaleAdminMsg = ref(null)

  const upscaleAdminSaving = ref(false)

  function billingOwnerId(id, model = {}) {
    if (model.billingModelId === 'self') return id
    if (model.billingModelId && model.billingModelId !== id) return model.billingModelId
    if (model.billingModelId) return model.billingModelId
    if (model.channelId === 'image-router') return 'image2'
    if (model.channelId === 'banana2-router') return 'nano-banana-2'
    return id
  }

  function isCatalogModelCard(group) {
    const id = String(group?.id || '')
    if (!id || id.startsWith('_')) return false
    return Boolean(models.value[id])
  }

  function billingOwnerLabel(id) {
    if (id === 'image2') return 'GPT-Image2'
    if (id === 'nano-banana-2') return 'Banana 2'
    return models.value[id]?.label || models.value[id]?.name || id
  }

  function modelPricingSummary(id, model = {}) {
    const ownerId = billingOwnerId(id, model)
    if (model.inheritsPricing || ownerId !== id) return `继承 ${billingOwnerLabel(ownerId)} 统一计费`
    if (model.role === 'video-generate') {
      return model.resourcePricing ? '可视化模板定价' : '视频价格待配置'
    }
    return model.resourcePricing ? '显式资源定价模板' : '未配置用户定价'
  }

  function upscaleModelLabel(id) {
    return upscaleAdminConfig.value.availableModels.find(model => model.id === id)?.label
      || models.value[id]?.label
      || models.value[id]?.name
      || id
  }

  function toggleUpscaleModel(id) {
    const ids = [...upscaleAdminConfig.value.modelIds]
    const index = ids.indexOf(id)
    if (index >= 0) {
      if (ids.length === 1) {
        upscaleAdminMsg.value = { ok: false, text: '至少保留一个超分模型' }
        return
      }
      ids.splice(index, 1)
    } else {
      ids.push(id)
      if (!Number.isFinite(Number(upscaleAdminConfig.value.modelCosts[id]))) {
        upscaleAdminConfig.value.modelCosts[id] = 200
      }
    }
    upscaleAdminConfig.value.modelIds = ids
    if (!ids.includes(upscaleAdminConfig.value.defaultModelId)) upscaleAdminConfig.value.defaultModelId = ids[0] || ''
    upscaleAdminMsg.value = null
  }

  async function saveUpscaleAdminConfig() {
    if (!upscaleAdminConfig.value.modelIds.length) return
    upscaleAdminSaving.value = true
    upscaleAdminMsg.value = { ok: false, text: '保存中...' }
    try {
      const r = await api.request('POST', '/api/admin/upscale-config', {
        config: {
          modelIds: upscaleAdminConfig.value.modelIds,
          defaultModelId: upscaleAdminConfig.value.defaultModelId,
          modelCosts: Object.fromEntries(upscaleAdminConfig.value.modelIds.map(id => [
            id,
            Math.max(0, Number.parseInt(upscaleAdminConfig.value.modelCosts[id], 10) || 0),
          ])),
        },
      })
      const availableModels = upscaleAdminConfig.value.availableModels
      upscaleAdminConfig.value = { ...r.config, availableModels: r.config.availableModels || availableModels }
      upscaleAdminMsg.value = { ok: true, text: '4K 模型池与独立价格已生效' }
    } catch (e) {
      upscaleAdminMsg.value = { ok: false, text: '保存失败: ' + (e.message || '未知错误') }
    } finally {
      upscaleAdminSaving.value = false
    }
  }

  const showKeyEdit = ref(false)

  const modelRoutingMsg = ref(null)

  const routePreview = ref(null)

  const showProviderConnection = ref(false)

  const showRouteGroup = ref(false)

  const providerConnectionEditing = ref(false)

  const routeGroupEditing = ref(false)

  const routeMemberToAdd = ref('')

  function videoCapabilitiesFromParameters(parameters = {}) {
    const values = name => {
      const item = parameters?.[name]
      return Array.isArray(item) ? item : item?.values || item?.options || []
    }
    const number = (name, key) => {
      const value = parameters?.[name]?.[key]
      return value === undefined || value === '' ? undefined : Number(value)
    }
    const duration = parameters?.duration || {}
    const referenceImageCount = parameters?.referenceImageCount || {}
    const referenceVideoCount = parameters?.referenceVideoCount || {}
    return {
      resolutions: values('resolution'),
      ratios: values('ratio'),
      ...(number('duration', 'min') !== undefined ? { durationMin: number('duration', 'min') } : {}),
      ...(number('duration', 'max') !== undefined ? { durationMax: number('duration', 'max') } : {}),
      ...(number('duration', 'step') !== undefined ? { durationStep: number('duration', 'step') } : {}),
      ...(Array.isArray(duration.options) ? { durationOptions: duration.options } : {}),
      maxReferenceImages: Math.max(0, Number(referenceImageCount.max ?? 0)),
      maxReferenceVideos: Math.max(0, Number(referenceVideoCount.max ?? 0)),
    }
  }

  const emptyProviderConnection = () => ({ id: '', label: '', capabilityProfileId: 'image-generation', presetId: 'openai-images', publicationMode: 'standalone', endpoint: '', upstreamModel: '', authMode: 'bearer', apiKey: '', enabled: false, supportedQualities: [], videoResolutionsText: '', videoRatiosText: '', videoDurationMin: '', videoDurationMax: '', videoDurationStep: '' })

  const emptyRouteGroup = () => ({ id: '', name: '', capabilityProfileId: 'image-generation', enabled: true, members: [] })

  const providerConnectionForm = ref(emptyProviderConnection())

  const routeGroupForm = ref(emptyRouteGroup())

  const compatibleProviderPresets = computed(() => providerPresets.value.filter(item => (item.capabilityProfileIds || []).includes(providerConnectionForm.value.capabilityProfileId)))
  const availableRouteConnections = computed(() => providerConnections.value.filter(item => item.capabilityProfileId === routeGroupForm.value.capabilityProfileId && !routeGroupForm.value.members.some(member => member.connectionId === item.id)))

  function capabilityProfileLabel(id) { return capabilityProfiles.value.find(item => item.id === id)?.label || id || '未设置档案' }

  function providerPresetLabel(id) { return providerPresets.value.find(item => item.id === id)?.label || id || '未设置预设' }

  function providerConnectionLabel(id) { return providerConnections.value.find(item => item.id === id)?.label || id }

  function openProviderConnection(connection = null) {
    providerConnectionEditing.value = Boolean(connection)
    providerConnectionForm.value = connection ? {
      ...connection,
      publicationMode: connection.publicationMode || (models.value[connection.id] ? 'standalone' : 'route-only'),
      apiKey: '',
      supportedQualities: Array.isArray(connection.supportedQualities) ? [...connection.supportedQualities] : [],
      videoResolutionsText: videoCapabilitiesFromParameters(connection.parameterCapabilities || {}).resolutions.map(key => VIDEO_RESOLUTION_LABELS[key] || key).join(', '),
      videoRatiosText: videoCapabilitiesFromParameters(connection.parameterCapabilities || {}).ratios.join(', '),
      videoDurationMin: videoCapabilitiesFromParameters(connection.parameterCapabilities || {}).durationMin ?? '',
      videoDurationMax: videoCapabilitiesFromParameters(connection.parameterCapabilities || {}).durationMax ?? '',
      videoDurationStep: videoCapabilitiesFromParameters(connection.parameterCapabilities || {}).durationStep ?? '',
    } : emptyProviderConnection()
    modelRoutingMsg.value = null
    showProviderConnection.value = true
    applyProviderPreset()
  }

  function applyProviderPreset(forceDefaults = false) {
    const preset = providerPresets.value.find(item => item.id === providerConnectionForm.value.presetId)
    if (!preset) return
    if ((forceDefaults || !providerConnectionForm.value.endpoint) && preset.defaultBaseUrl) providerConnectionForm.value.endpoint = preset.defaultBaseUrl
    if (forceDefaults || !providerConnectionForm.value.authMode) providerConnectionForm.value.authMode = preset.authMode || 'bearer'
    if (forceDefaults) providerConnectionForm.value.adapterId = preset.adapterId || ''
  }

  async function saveProviderConnection() {
    try {
      const splitList = value => String(value || '').split(/[,，]/).map(item => item.trim()).filter(Boolean)
      const payload = { ...providerConnectionForm.value }
      if (payload.capabilityProfileId === 'video-generation') {
        payload.parameterCapabilities = {
          ...(payload.parameterCapabilities || {}),
          resolution: { type: 'enum', values: normalizeVideoResolutionList(splitList(payload.videoResolutionsText), []) },
          ratio: { type: 'enum', values: [...new Set(splitList(payload.videoRatiosText))] },
          duration: {
            type: 'number',
            ...(payload.videoDurationMin !== '' ? { min: Number(payload.videoDurationMin) } : {}),
            ...(payload.videoDurationMax !== '' ? { max: Number(payload.videoDurationMax) } : {}),
            ...(payload.videoDurationStep !== '' ? { step: Number(payload.videoDurationStep) } : {}),
          },
        }
      }
      delete payload.videoCapabilities
      delete payload.resolutions
      delete payload.videoResolutionsText
      delete payload.videoRatiosText
      delete payload.videoDurationMin
      delete payload.videoDurationMax
      delete payload.videoDurationStep
      const result = await api.request('POST', '/api/admin/provider-connections', payload)
      modelRoutingMsg.value = { ok: true, text: result.connection?.configurationStatus === 'ready'
        ? (payload.publicationMode === 'standalone' ? '供应商连接与模型档案已同步' : '供应商线路已保存，请继续完成配置')
        : '供应商连接已保存，请补全接口地址和上游模型' }
      await Promise.all([fetchModelRouting(), reloadAdminModels(), fetchProviderHealth()])
      setTimeout(() => { showProviderConnection.value = false }, 600)
    } catch (error) { modelRoutingMsg.value = { ok: false, text: error.message || error.error || '供应商连接保存失败' } }
  }

  async function testProviderConnection(connection) {
    modelRoutingMsg.value = null
    try {
      await api.request('POST', `/api/admin/provider-connections/${encodeURIComponent(connection.id)}/test`, {})
      modelRoutingMsg.value = { ok: true, text: `${connection.label} 测试成功` }
      await fetchProviderHealth()
    } catch (error) { modelRoutingMsg.value = { ok: false, text: `${connection.label} 测试失败：${error.message || error.error || '未知错误'}` } }
  }

  async function deleteProviderConnection(connection) {
    const id = String(connection?.id || '').trim()
    if (!id) return
    const isStandalone = connection.publicationMode === 'standalone' || Boolean(models.value[id])
    const message = isStandalone
      ? `删除 ${connection.label || id} 会同时删除对应模型档案、发布顺序和路由引用，确定继续？`
      : `确定删除供应商连接 ${connection.label || id}？`
    const ok = await window.$dialog?.({ title: '删除供应商连接', message, type: 'confirm', confirmText: '删除' })
    if (!ok) return
    try {
      const endpoint = isStandalone
        ? `/api/admin/models/${encodeURIComponent(id)}`
        : `/api/admin/provider-connections/${encodeURIComponent(id)}`
      await api.request('DELETE', endpoint)
      await Promise.all([fetchModelRouting(), reloadAdminModels(), fetchProviderHealth()])
      window.$toast?.(isStandalone ? '模型及供应商连接已删除' : '供应商连接已删除', 'success', 2500)
    } catch (error) {
      const dependencies = Array.isArray(error?.dependencies) ? error.dependencies : []
      const detail = dependencies
        .map(item => String(item?.message || item?.code || '').trim())
        .filter(Boolean)
        .join('；')
      const messageText = String(error?.error || error?.message || '供应商连接删除失败') + (detail ? `；${detail}` : '')
      window.$toast?.(messageText, 'error', 5000)
    }
  }

  function openRouteGroup(group = null) {
    routeGroupEditing.value = Boolean(group)
    routeGroupForm.value = group ? { ...group, members: (group.members || []).map(item => ({ ...item, constraints: { ...(item.constraints || {}) }, operationsText: (item.constraints?.operations || []).join(', '), resolutionsText: (item.constraints?.resolutions || []).join(', '), qualitiesText: (item.constraints?.qualities || []).join(', ') })) } : emptyRouteGroup()
    routeMemberToAdd.value = ''
    modelRoutingMsg.value = null
    showRouteGroup.value = true
  }

  function addRouteMember() {
    if (!routeMemberToAdd.value) return
    routeGroupForm.value.members.push({ connectionId: routeMemberToAdd.value, enabled: true, constraints: {}, operationsText: '', resolutionsText: '', qualitiesText: '' })
    routeMemberToAdd.value = ''
  }

  function removeRouteMember(index) { routeGroupForm.value.members.splice(index, 1) }

  function moveRouteMember(index, direction) {
    const target = index + direction
    if (target < 0 || target >= routeGroupForm.value.members.length) return
    const next = [...routeGroupForm.value.members]
    ;[next[index], next[target]] = [next[target], next[index]]
    routeGroupForm.value.members = next
  }

  async function saveRouteGroup() {
    try {
      const splitList = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean)
      const { id, name, capabilityProfileId, enabled, members: sourceMembers } = routeGroupForm.value
      const payload = { id, name, capabilityProfileId, enabled, members: sourceMembers.map(({ operationsText, resolutionsText, qualitiesText, ...member }) => ({ ...member, constraints: { ...(member.constraints || {}), operations: splitList(operationsText), resolutions: splitList(resolutionsText), qualities: splitList(qualitiesText).map(value => value.toLowerCase()) } })) }
      await api.request('POST', '/api/admin/route-groups', payload)
      modelRoutingMsg.value = { ok: true, text: '路由组已保存；模型接入关系请在模型池中配置' }
      await fetchModelRouting()
      setTimeout(() => { showRouteGroup.value = false }, 600)
    } catch (error) { modelRoutingMsg.value = { ok: false, text: error.message || error.error || '路由组保存失败' } }
  }

  async function previewRouteGroup(group) {
    try {
      const isVideo = group.capabilityProfileId === 'video-generation'
      const capabilityModel = isVideo ? routeGroupCapabilityModel(group) : {}
      const resolutions = isVideo ? normalizeVideoResolutionList(capabilityModel.videoCapabilities?.resolutions, []) : []
      const ratios = isVideo && Array.isArray(capabilityModel.videoCapabilities?.ratios) ? capabilityModel.videoCapabilities.ratios : []
      const duration = isVideo ? normalizeProbeDuration('', editableVideoDurationCapabilities(capabilityModel)) : undefined
      routePreview.value = await api.request('POST', `/api/admin/route-groups/${encodeURIComponent(group.id)}/preview`, {
        operation: isVideo ? 'text-to-video' : group.capabilityProfileId === 'text-generation' ? 'chat' : 'text-to-image',
        resolution: isVideo ? (resolutions[0] || '') : '1K',
        ratio: isVideo ? (ratios[0] || '') : '1:1',
        ...(isVideo ? { duration } : {}),
      })
    } catch (error) { modelRoutingMsg.value = { ok: false, text: error.message || error.error || '路由预览失败' } }
  }

  function routeGroupCapabilityModel(group = {}) {
    const firstConnection = (group.members || [])
      .map(member => providerConnections.value.find(connection => connection.id === (member.channelModelId || member.connectionId)))
      .find(Boolean) || {}
    return {
      ...firstConnection,
      protocol: firstConnection.presetId || '',
      videoCapabilities: videoCapabilitiesFromParameters(firstConnection.parameterCapabilities || {}),
    }
  }

  async function setRouteGroupDirect(group) {
    const bindingEntry = Object.entries(routeBindings.value).find(([, binding]) => binding?.mode === 'group' && binding.routeGroupId === group.id)
    const publicModelId = bindingEntry?.[0]
    const connectionId = group.members?.[0]?.channelModelId || group.members?.[0]?.connectionId
    if (!publicModelId || !connectionId) { modelRoutingMsg.value = { ok: false, text: '该路由组没有可恢复的模型绑定或供应商线路' }; return }
    try {
      await api.request('PUT', `/api/admin/model-route-bindings/${encodeURIComponent(publicModelId)}`, { mode: 'direct', channelModelId: connectionId })
      modelRoutingMsg.value = { ok: true, text: `${publicModelId} 已恢复单连接直连` }
      await fetchModelRouting()
    } catch (error) { modelRoutingMsg.value = { ok: false, text: error.message || error.error || '解除分组失败' } }
  }

  const modelOrder = computed(() => Object.keys(models.value))

  const providerHealthRunning = reactive({})

  const providerActiveSaving = reactive({})

  const openedLogicalModels = ref([])

  const unavailableProviderHealth = () => ({ level: 'gray', fresh: false })

  function providerRouteOrder(logicalModelId, providerId) {
    const binding = routeBindings.value[logicalModelId]
    const groups = binding?.mode === 'group' && binding.routeGroupId
      ? routeGroups.value.filter(group => group.id === binding.routeGroupId)
      : []
    const indexes = groups
      .map(group => (group.members || []).findIndex(member => (member.channelModelId || member.connectionId) === providerId))
      .filter(index => index >= 0)
    return indexes.length ? Math.min(...indexes) : Number.MAX_SAFE_INTEGER
  }

  const logicalModelGroups = computed(() => {
    const healthGroups = Array.isArray(providerHealth.value?.groups) ? providerHealth.value.groups : []
    const healthProviders = Array.isArray(providerHealth.value?.providers) ? providerHealth.value.providers : []
    const groups = new Map()
    const appendGroup = (id, provider, health = unavailableProviderHealth()) => {
      if (!id) return
      const group = groups.get(id) || { id, providers: [], health }
      if (!group.providers.some(item => item.id === provider.id)) group.providers.push(provider)
      groups.set(id, group)
    }

    // Health data is optional. The configured model list remains the source of truth for this tree.
    for (const group of healthGroups) {
      if (!group?.id) continue
      const groupHealth = group.health || unavailableProviderHealth()
      for (const provider of Array.isArray(group.providers) ? group.providers : []) {
        appendGroup(group.id, { ...provider, health: provider.health || unavailableProviderHealth() }, groupHealth)
      }
      const current = groups.get(group.id)
      if (current) current.health = groupHealth
    }
    for (const [id, model] of Object.entries(models.value || {})) {
      const groupId = billingOwnerId(id, model)
      const healthProvider = healthProviders.find(item => item.id === id)
      appendGroup(groupId, healthProvider
        ? { ...healthProvider, health: healthProvider.health || unavailableProviderHealth() }
        : {
            id,
            providerId: `model:${id}`,
            logicalModelId: groupId,
            label: model.label || model.name || id,
            role: model.role || 'generate',
            probeKind: model.role === 'video-generate' ? 'video-generation' : undefined,
            active: model.active !== false,
            endpointConfigured: Boolean(model.api?.endpoint || model.endpoint || model.channelId),
            credentialConfigured: false,
            probe: defaultProviderProbe(),
            latest: null,
            health: unavailableProviderHealth(),
          })
    }
    for (const group of groups.values()) {
      const enabled = group.providers.filter(provider => provider.active && provider.probe?.enabled)
      const green = enabled.filter(provider => provider.health?.level === 'green').length
      group.health = group.health?.level && group.health.level !== 'gray'
        ? group.health
        : { level: enabled.length ? (green === enabled.length ? 'green' : green ? 'yellow' : 'red') : 'gray', enabled: enabled.length, green }
      group.providers.sort((left, right) => providerRouteOrder(group.id, left.id) - providerRouteOrder(group.id, right.id) || left.id.localeCompare(right.id))
    }
    return [...groups.values()].sort((left, right) => {
      const leftIndex = modelOrder.value.indexOf(left.id)
      const rightIndex = modelOrder.value.indexOf(right.id)
      return (leftIndex < 0 ? Number.MAX_SAFE_INTEGER : leftIndex) - (rightIndex < 0 ? Number.MAX_SAFE_INTEGER : rightIndex) || left.id.localeCompare(right.id)
    })
  })

  const MODEL_POOL_CATEGORIES = Object.freeze([
    { id: 'image', label: '图片模型' },
    { id: 'video', label: '视频模型' },
    { id: 'reasoning', label: '推理模型' },
  ])

  const IMAGE_MODEL_ROLES = new Set(['generate', 'cross-border', 'domestic', 'ai-edit'])

  const modelPoolCategory = ref('image')

  function modelPoolCategoryForGroup(group) {
    const groupRole = models.value[group?.id]?.role
    const providerRole = (group?.providers || []).map(provider => provider?.role).find(Boolean)
    const role = groupRole || providerRole || ''
    if (IMAGE_MODEL_ROLES.has(role)) return 'image'
    if (role === 'video-generate') return 'video'
    return 'reasoning'
  }

  const modelPoolCategoryCounts = computed(() => logicalModelGroups.value.reduce((counts, group) => {
    const category = modelPoolCategoryForGroup(group)
    counts[category] = (counts[category] || 0) + 1
    return counts
  }, { image: 0, video: 0, reasoning: 0 }))

  const filteredLogicalModelGroups = computed(() => logicalModelGroups.value.filter(group => modelPoolCategoryForGroup(group) === modelPoolCategory.value))

  const activeModelPoolCategory = computed(() => MODEL_POOL_CATEGORIES.find(category => category.id === modelPoolCategory.value) || MODEL_POOL_CATEGORIES[0])

  function isLogicalModelOpen(id) { return openedLogicalModels.value.includes(id) }

  function toggleLogicalModel(id) {
    openedLogicalModels.value = isLogicalModelOpen(id)
      ? openedLogicalModels.value.filter(item => item !== id)
      : [...openedLogicalModels.value, id]
  }

  function logicalModelLabel(group) {
    const model = models.value[group.id] || {}
    return group.id === 'image2' ? 'GPT-Image2' : (model.label || model.name || group.id)
  }

  function providerDisplayLabel(provider = {}) {
    const model = models.value[provider.id] || {}
    const endpoint = String(model.api?.endpoint || model.endpoint || provider.endpoint || '').toLowerCase()
    if (provider.id === 'image2' && endpoint.includes('sudocode')) return 'Sudocode GPT-Image2'
    return provider.label || model.label || model.name || provider.id
  }

  function modelConfigLabel(id) {
    const model = models.value[id] || {}
    const endpoint = String(model.api?.endpoint || model.endpoint || '').toLowerCase()
    if (id === 'image2' && endpoint.includes('sudocode')) return 'Sudocode GPT-Image2'
    return model.label || model.name || id
  }

  function modelChannelLabel(role = '') {
    return ({
      'video-generate': '视频生成渠道',
      'video-understanding': '视觉推理渠道',
      segment: '视觉工具渠道',
      ocr: 'OCR 渠道',
      text: '文本推理渠道',
      'ai-edit': '图片编辑渠道',
      'selling-points': '文本分析渠道',
    })[role] || '图片生成渠道'
  }

  function providerHealthLabel(health = {}) {
    if (health.level === 'green') return `${health.green || health.enabled || 0}/${health.enabled || 0} 健康`
    if (health.level === 'yellow') return `${health.green || 0}/${health.enabled || 0} 可用`
    if (health.level === 'red') return '线路异常'
    return health.enabled ? '等待检查' : '未启用检查'
  }

  function providerProbe(provider = {}) {
    const id = provider.id
    if (!id) return defaultProviderProbe()
    if (!providerProbeDraft[id]) providerProbeDraft[id] = { ...defaultProviderProbe(), ...(provider.probe || {}) }
    if (provider.role === 'video-generate') {
      const normalized = normalizeVideoResolutionKey(providerProbeDraft[id].resolution)
      const resolutions = providerResolutionOptions(provider)
      providerProbeDraft[id].resolution = resolutions.includes(normalized) ? normalized : (resolutions[0] || '')
      const ratios = providerRatioOptions(provider)
      if (!ratios.includes(String(providerProbeDraft[id].ratio || ''))) providerProbeDraft[id].ratio = ratios[0] || ''
      providerProbeDraft[id].duration = normalizeProbeDuration(providerProbeDraft[id].duration, providerProbeDurationRange(provider))
    }
    return providerProbeDraft[id]
  }

  function providerCapabilityModel(provider = {}) {
    const model = models.value[provider.id]
      || models.value[provider.logicalModelId]
      || {}
    const connection = providerConnections.value.find(item => item.id === provider.id) || {}
    return {
      ...model,
      ...connection,
      protocol: connection.presetId || model.protocol || model.api?.protocol || provider.protocol || provider.template || '',
      videoCapabilities: videoCapabilitiesFromParameters(provider.parameterCapabilities || connection.parameterCapabilities || model.parameterCapabilities || {}),
    }
  }

  function providerResolutionOptions(provider = {}) {
    if (provider.role !== 'video-generate') return ['1K', '2K', '4K']
    const model = providerCapabilityModel(provider)
    const configured = normalizeVideoResolutionList(model.videoCapabilities?.resolutions, [])
    return configured
  }

  function providerResolutionLabel(key, provider = {}) {
    return provider.role === 'video-generate' ? (VIDEO_RESOLUTION_LABELS[key] || key) : key
  }

  function providerRatioOptions(provider = {}) {
    const ratios = providerCapabilityModel(provider).videoCapabilities?.ratios
    return Array.isArray(ratios) ? [...new Set(ratios.map(value => String(value || '').trim()).filter(Boolean))] : []
  }

  function providerProbeDurationRange(provider = {}) {
    return editableVideoDurationCapabilities(providerCapabilityModel(provider))
  }

  function providerProbeDurationOptions(provider = {}) {
    return providerProbeDurationRange(provider).options
  }

  function normalizeProbeDuration(value, capabilities = {}) {
    const min = Number(capabilities.min) || 1
    const max = Math.max(min, Number(capabilities.max) || min)
    const requested = Math.min(max, Math.max(min, Math.round(Number(value) || min)))
    if (Array.isArray(capabilities.options) && capabilities.options.length) {
      return capabilities.options.reduce((closest, option) => Math.abs(option - requested) < Math.abs(closest - requested) ? option : closest, capabilities.options[0])
    }
    const step = Math.max(1, Number(capabilities.step) || 1)
    return Math.min(max, Math.max(min, min + Math.round((requested - min) / step) * step))
  }

  function providerProbeKind(provider = {}) {
    if (provider.probeKind || provider.latest?.probeKind) return provider.probeKind || provider.latest?.probeKind
    return provider.role === 'video-generate' ? 'video-generation' : 'image-generation'
  }

  function providerProbeKindLabel(provider = {}) {
    return ({
      'image-generation': '生图',
      'video-generation': '视频生成',
      text: '文本响应',
      multimodal: '多模态理解',
      vision: '多模态理解',
      'video-understanding': '多模态理解',
      'media-understanding': '多模态理解',
      segmentation: '目标分割',
      'layer-decompose': '图层分解',
      ocr: 'OCR 识别',
    })[providerProbeKind(provider)] || '能力'
  }

  function isProviderHealthRunning(provider = {}) {
    return Boolean(provider?.running || providerHealthRunning[provider.id])
  }

  function providerHealthFailureMessage(record = {}) {
    const category = record.category || 'unknown'
    const raw = String(record.message || '').toLowerCase()
    if (category === 'auth') return '供应商鉴权未通过，请检查此线路的密钥与权限。'
    if (category === 'rate_limit') return '供应商触发限流或额度限制，请稍后重试。'
    if (category === 'timeout') return '供应商响应超时，请稍后重试或启用备用线路。'
    if (category === 'upstream') return '供应商服务暂时不可用，请稍后重试。'
    if (category === 'request_invalid' || raw.includes('generate image failed')) return '供应商未完成图像生成，请稍后重试；持续失败时检查该线路的模型与请求参数。'
    if (category === 'response_invalid') return '供应商已响应，但未返回可用图片数据。'
    return '供应商未返回有效结果，请稍后重试或切换备用线路。'
  }

  async function saveProviderProbe(provider) {
    try {
      await api.request('PUT', `/api/admin/provider-health/${encodeURIComponent(provider.id)}`, { probe: providerProbe(provider) })
      await fetchProviderHealth()
    } catch (error) {
      publicModelOrderMsg.value = { ok: false, text: '健康检查配置保存失败: ' + (error.message || error.error || '未知') }
    }
  }

  async function runProviderHealth(provider) {
    if (isProviderHealthRunning(provider)) return
    providerHealthRunning[provider.id] = true
    try {
      await api.request('POST', `/api/admin/provider-health/${encodeURIComponent(provider.id)}/run`)
      await fetchProviderHealth()
    } catch (error) {
      publicModelOrderMsg.value = { ok: false, text: '供应商测试失败: ' + (error.message || error.error || '未知') }
    } finally {
      delete providerHealthRunning[provider.id]
    }
  }

  async function toggleProviderActive(provider) {
    const id = provider?.id
    if (!id || providerActiveSaving[id]) return
    providerActiveSaving[id] = true
    try {
      await api.request('PUT', `/api/admin/provider-connections/${encodeURIComponent(id)}/enabled`, { enabled: !provider.active })
      await Promise.all([fetchModelRouting(), fetchProviderHealth()])
    } catch (error) {
      publicModelOrderMsg.value = { ok: false, text: '线路状态更新失败: ' + (error.message || error.error || '未知') }
    } finally {
      delete providerActiveSaving[id]
    }
  }

  async function openProviderConnectionById(id) {
    if (!providerConnections.value.length) await fetchModelRouting()
    const connection = providerConnections.value.find(item => item.id === id)
    if (!connection) {
      modelRoutingMsg.value = { ok: false, text: '供应商连接不存在或已删除' }
      return
    }
    openProviderConnection(connection)
  }

  async function selectModelConsoleView(view) {
    modelConsoleView.value = view
    if (view === 'catalog') await fetchProviderHealth()
    if (['connections', 'routes', 'profiles'].includes(view)) await fetchModelRouting()
  }

  const publicModelOrderSaving = ref(false)

  const draggedPublicModel = ref('')

  const modelVisibilitySaving = reactive({})

  const publicModelOrderDirty = computed(() => JSON.stringify(publicModelOrder.value) !== JSON.stringify(savedPublicModelOrder.value))

  const publicModelEnabledCount = computed(() => publicModelOrder.value.filter(id => models.value[id]?.active).length)

  const defaultPublicModelLabel = computed(() => {
    const id = publicModelOrder.value[0]
    if (!id) return '-'
    return models.value[id]?.label || models.value[id]?.name || id
  })

  const editingModel = ref('')

  const isEditingPublishedModel = computed(() => {
    const modelId = editingModel.value
    if (!modelId) return false
    return publicModelOrder.value.includes(modelId)
      || Object.prototype.hasOwnProperty.call(routeBindings.value, modelId)
  })

  function modelRouteTarget(modelId) {
    const binding = routeBindings.value[modelId]
    if (binding?.mode === 'group' && binding.routeGroupId) return `group:${binding.routeGroupId}`
    return `direct:${binding?.channelModelId || binding?.connectionId || modelId}`
  }

  function routeBindingPayload(target, modelId) {
    const value = String(target || '')
    if (value.startsWith('group:')) return { mode: 'group', routeGroupId: value.slice(6) }
    return { mode: 'direct', channelModelId: value.startsWith('direct:') ? value.slice(7) : modelId }
  }

  const editingRouteOptions = computed(() => {
    const modelId = editingModel.value
    if (!modelId) return []
    const model = models.value[modelId] || {}
    const profileId = model.capabilityProfileId || providerConnections.value.find(item => item.id === modelId)?.capabilityProfileId || ''
    const binding = routeBindings.value[modelId]
    const allowedConnectionIds = new Set([modelId])
    const allowedRouteGroupIds = new Set()
    for (const group of routeGroups.value) {
      if (profileId && group.capabilityProfileId !== profileId) continue
      allowedRouteGroupIds.add(group.id)
      if (group.id === binding?.routeGroupId) for (const member of group.members || []) {
        if (member.channelModelId || member.connectionId) allowedConnectionIds.add(member.channelModelId || member.connectionId)
      }
    }
    if (binding?.mode === 'direct' && (binding.channelModelId || binding.connectionId)) allowedConnectionIds.add(binding.channelModelId || binding.connectionId)
    if (binding?.mode === 'group' && binding.routeGroupId) allowedRouteGroupIds.add(binding.routeGroupId)
    const options = []
    const seen = new Set()
    const add = (value, label) => {
      if (!value || seen.has(value)) return
      seen.add(value)
      options.push({ value, label })
    }
    for (const connection of providerConnections.value) {
      if (!allowedConnectionIds.has(connection.id)) continue
      if (profileId && connection.capabilityProfileId !== profileId) continue
      add(`direct:${connection.id}`, `直连 · ${connection.label || connection.id}`)
    }
    for (const group of routeGroups.value) {
      if (!allowedRouteGroupIds.has(group.id)) continue
      if (profileId && group.capabilityProfileId !== profileId) continue
      add(`group:${group.id}`, `路由组 · ${group.name || group.id}`)
    }
    const current = modelRouteTarget(modelId)
    if (!seen.has(current)) add(current, current.startsWith('group:') ? `路由组 · ${current.slice(6)}` : `直连 · ${providerConnectionLabel(current.slice(7))}`)
    return options
  })

  const editingRouteOptionLabel = computed(() => editingRouteOptions.value.find(item => item.value === editForm.value.routeTarget)?.label || '未配置')

  const modelConsoleView = ref('public')

  const editingBillingModelId = computed(() => {
    const id = editingModel.value
    if (!id) return ''
    const explicit = String(editForm.value.billingModelId || '').trim()
    if (explicit === 'self' || explicit === id) return id
    if (explicit && models.value[explicit]) return explicit
    return billingOwnerId(id, models.value[id] || {})
  })

  const editingBillingOwnerOptions = computed(() => {
    const id = editingModel.value
    if (!id) return []
    const legacyOwner = billingOwnerId(id, models.value[id] || {})
    const options = [{ value: id, label: '本模型独立计费' }]
    if (legacyOwner !== id && models.value[legacyOwner]) options.push({ value: legacyOwner, label: `继承 ${billingOwnerLabel(legacyOwner)}` })
    return options
  })

  const editingModelUsesQualityPricing = computed(() => {
    const model = models.value[editingModel.value] || {}
    return isGptImage2ModelId(editingBillingModelId.value, model)
  })

  const editingModelInheritsPricing = computed(() => {
    const model = models.value[editingModel.value] || {}
    return Boolean(model.inheritsPricing || (editingModel.value && editingBillingModelId.value !== editingModel.value))
  })

  const editingPricingOptions = computed(() => modelPricingOptions(editingModel.value, models.value[editingModel.value] || {}))

  const showCreateModel = ref(false)

  const movePublicModel = (index, direction) => {
    const target = index + direction
    if (target < 0 || target >= publicModelOrder.value.length) return
    const next = [...publicModelOrder.value]
    ;[next[index], next[target]] = [next[target], next[index]]
    publicModelOrder.value = next
    publicModelOrderMsg.value = null
  }

  const startPublicModelDrag = (id, event) => {
    draggedPublicModel.value = id
    if (event?.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', id)
    }
  }

  const dropPublicModel = (targetId) => {
    const sourceId = draggedPublicModel.value
    draggedPublicModel.value = ''
    if (!sourceId || sourceId === targetId) return
    const sourceIndex = publicModelOrder.value.indexOf(sourceId)
    const targetIndex = publicModelOrder.value.indexOf(targetId)
    if (sourceIndex < 0 || targetIndex < 0) return
    const next = [...publicModelOrder.value]
    next.splice(sourceIndex, 1)
    next.splice(targetIndex, 0, sourceId)
    publicModelOrder.value = next
    publicModelOrderMsg.value = null
  }

  const savePublicModelOrder = async () => {
    if (!publicModelOrderDirty.value || publicModelOrderSaving.value) return
    publicModelOrderSaving.value = true
    publicModelOrderMsg.value = null
    try {
      const r = await api.request('POST', '/api/admin/models/reorder', {
        publicOnly: true,
        order: publicModelOrder.value,
      })
      const saved = Array.isArray(r.publicModelOrder) ? r.publicModelOrder : publicModelOrder.value
      publicModelOrder.value = [...saved]
      savedPublicModelOrder.value = [...saved]
      publicModelOrderMsg.value = { ok: true, text: '用户端顺序已生效' }
    } catch (e) {
      publicModelOrderMsg.value = { ok: false, text: e.error || e.message || '顺序保存失败' }
    } finally {
      publicModelOrderSaving.value = false
    }
  }

  const resolutionPricingKey = ref('2K')

  const qualityPricingKey = ref('low')

  const editForm = ref({ apiKey: '', baseUrl: '', model: '', authMode: 'bearer', channelId: '', billingModelId: '', routeTarget: '', protocol: '', role: 'generate', reqTemplate: '', resTemplate: '', paramAdapterText: '', label: '', models: [''], minTier: 'free', requiredFeature: '', minPixels: 0, defaultResolution: '1K', supportedResolutions: ['1K', '2K', '4K'], defaultQuality: 'low', supportedQualities: [...IMAGE_QUALITY_KEYS] })

  const editingQualityPriceKeys = computed(() => supportedImageQualities({ supportedQualities: editForm.value.supportedQualities }, []))

  const editingResolutionPriceKeys = computed(() => editingModelUsesQualityPricing.value
    ? ['1K', '2K', '4K']
    : supportedImageResolutions({ supportedResolutions: editForm.value.supportedResolutions }))

  function syncEditQualitySelection() {
    const supported = editingQualityPriceKeys.value
    if (!supported.length) return
    editForm.value.defaultQuality = normalizeImageQualityForModel(editForm.value.defaultQuality, { supportedQualities: supported })
    if (!supported.includes(qualityPricingKey.value)) qualityPricingKey.value = supported[0]
  }

  function addModelLine() { editForm.value.models.push('') }

  function removeModelLine(i) { editForm.value.models.splice(i, 1); if (!editForm.value.models.length) editForm.value.models = [''] }

  const testResults = ref({})

  const saveMsg = ref({})

  const saveModelConfig = async (id) => {
    if (!editForm.value.baseUrl && !editForm.value.model && !editForm.value.channelId && !editForm.value.reqTemplate && !editForm.value.resTemplate && !editForm.value.label && !editForm.value.apiKey) return
    const modelsArr = editForm.value.models.filter(Boolean)
    saveMsg.value[id] = { ok: false, text: '保存中...' }
    try {
      let paramAdapter = {}
      const paramAdapterText = String(editForm.value.paramAdapterText || '').trim()
      if (paramAdapterText) {
        try {
          paramAdapter = JSON.parse(paramAdapterText)
          if (!paramAdapter || typeof paramAdapter !== 'object' || Array.isArray(paramAdapter)) {
            throw new Error('必须是 JSON 对象')
          }
        } catch (e) {
          saveMsg.value[id] = { ok: false, text: '参数适配 JSON 错误: ' + (e.message || '格式不正确') }
          return
        }
      }
      const supportedResolutions = supportedImageResolutions({ supportedResolutions: editForm.value.supportedResolutions }, [])
      if (editForm.value.role === 'generate' && !supportedResolutions.length) {
        saveMsg.value[id] = { ok: false, text: '请至少勾选一个前端分辨率' }
        return
      }
      const qualityCapabilityEnabled = editingModelUsesQualityPricing.value && !editingModelInheritsPricing.value && editForm.value.role === 'generate'
      const supportedQualities = qualityCapabilityEnabled
        ? supportedImageQualities({ supportedQualities: editForm.value.supportedQualities }, [])
        : []
      if (qualityCapabilityEnabled && !supportedQualities.length) {
        saveMsg.value[id] = { ok: false, text: '请至少勾选一个前端质量档位' }
        return
      }
      const defaultQuality = qualityCapabilityEnabled
        ? normalizeImageQualityForModel(editForm.value.defaultQuality, { supportedQualities })
        : undefined
      const defaultResolution = editForm.value.role === 'generate'
        ? normalizeImageResolutionForModel(editForm.value.defaultResolution, { supportedResolutions })
        : ''
      const payload = {
        baseUrl: editForm.value.baseUrl || undefined,
        model: editForm.value.model || undefined,
        authMode: editForm.value.authMode,
        role: editForm.value.role,
        protocol: editForm.value.protocol,
        ...(!isEditingPublishedModel.value ? { channelId: editForm.value.channelId } : {}),
        billingModelId: editForm.value.billingModelId || id,
        minTier: editForm.value.minTier,
        requiredFeature: editForm.value.requiredFeature,
        minPixels: editForm.value.minPixels,
        defaultResolution,
        ...(editForm.value.role === 'generate' ? { supportedResolutions } : {}),
        ...(qualityCapabilityEnabled ? { supportedQualities, defaultQuality } : {}),
        reqTemplate: editForm.value.reqTemplate || undefined,
        resTemplate: editForm.value.resTemplate || undefined,
        paramAdapter,
        label: editForm.value.label || undefined,
        models: modelsArr.length ? modelsArr : undefined,
      }
      // 只有用户主动填写了 API Key 才发送，防止空字符串覆盖已有 Key
      if (editForm.value.apiKey && editForm.value.apiKey.trim() && editForm.value.apiKey !== '***') {
        payload.apiKey = editForm.value.apiKey
      }
      const r = await api.request('POST', '/api/admin/models/' + encodeURIComponent(id), payload)
      if (isEditingPublishedModel.value) {
        await api.request('PUT', `/api/admin/model-route-bindings/${encodeURIComponent(id)}`, routeBindingPayload(editForm.value.routeTarget, id))
        await fetchModelRouting()
      }
      saveMsg.value[id] = { ok: true, text: '已保存' }
      try { applyAdminModelsResponse(await api.request('GET', '/api/admin/models')) } catch {}
      setTimeout(() => { editingModel.value = ''; saveMsg.value[id] = null }, 1500)
    } catch (e) {
      saveMsg.value[id] = { ok: false, text: '保存失败: ' + (e.message || e.error || '未知') }
    }
  }

  const startEdit = (id, m) => {
    editingModel.value = id
    const supportedQualities = supportedImageQualities(m)
    qualityPricingKey.value = supportedQualities[0] || 'low'
    resolutionPricingKey.value = '2K'
    const rawModels = m.models || (m.api?.model ? [m.api.model] : [])
    // The legacy image2 entry is an actual Sudocode fallback supplier, not merely a logical parent.
    const isSudocodeFallback = id === 'image2' && m.channelId === 'image-router'
    const usesUnifiedImageRoute = ['image-router', 'banana2-router'].includes(m.channelId) && !isSudocodeFallback
    editForm.value = {
      apiKey: '',
      baseUrl: usesUnifiedImageRoute ? '' : (m.api?.endpoint || ''),
      model: usesUnifiedImageRoute ? '' : (m.api?.model || ''),
      authMode: m.api?.authMode || m.authMode || 'bearer',
      role: m.role || 'generate',
      protocol: m.protocol || m.api?.protocol || (m.role === 'video-generate' ? 'poyo-seedance' : m.role === 'video-understanding' ? 'openai-video-understanding' : ''),
      channelId: usesUnifiedImageRoute ? m.channelId : (m.channelId || m.providerId || m.imageProviderId || m.channel || ''),
      billingModelId: m.billingModelId || billingOwnerId(id, m),
      routeTarget: modelRouteTarget(id),
      reqTemplate: m.reqTemplate || m.api?.reqTemplate || '',
      resTemplate: m.resTemplate || m.api?.resTemplate || '',
      paramAdapterText: JSON.stringify(m.paramAdapter || {}, null, 2),
      label: m.label || '',
      minTier: m.minTier || 'free',
      requiredFeature: m.requiredFeature || '',
      minPixels: m.minPixels || 0,
      supportedResolutions: supportedImageResolutions(m),
      supportedQualities,
      defaultQuality: normalizeImageQualityForModel(m.defaultQuality, { ...m, supportedQualities }),
      defaultResolution: normalizeImageResolutionForModel(m.defaultResolution, m),
      models: rawModels.length ? [...rawModels] : [''],
    }
  }

  const openModelDetail = (id, model) => {
    startEdit(id, model)
  }

  const closeModelDetail = () => {
    editingModel.value = ''
    showKeyEdit.value = false
  }

  const toggleModelActive = async (id, m) => {
    try {
      await api.request('POST', '/api/admin/models/' + encodeURIComponent(id), { active: !m.active })
      m.active = !m.active
    } catch (e) { console.error('[TOGGLE]', e) }
  }

  const toggleModelVisible = async (id, m) => {
    if (!m || modelVisibilitySaving[id]) return
    const nextVisible = m.visible === false
    modelVisibilitySaving[id] = true
    publicModelOrderMsg.value = null
    try {
      const saved = await api.request('POST', '/api/admin/models/' + encodeURIComponent(id), { visible: nextVisible })
      if (saved?.visible !== nextVisible) throw new Error('服务器未返回预期显隐状态')
      applyAdminModelsResponse(await api.request('GET', '/api/admin/models'))
      const persistedVisible = models.value[id]?.visible !== false
      if (persistedVisible !== nextVisible) throw new Error('显隐状态未持久化')
      const text = nextVisible ? '模型已显示到用户端' : '模型已从用户端隐藏'
      publicModelOrderMsg.value = { ok: true, text }
      window.$toast?.(text, 'success', 2200)
    } catch (e) {
      try { applyAdminModelsResponse(await api.request('GET', '/api/admin/models')) } catch {}
      const text = '显隐状态保存失败：' + String(e?.error || e?.message || '未知错误')
      publicModelOrderMsg.value = { ok: false, text }
      window.$toast?.(text, 'error', 3200)
      console.error('[VISIBLE]', e)
    } finally {
      delete modelVisibilitySaving[id]
    }
  }

  const deleteModel = async (id) => {
    const ok = await window.$dialog?.({ title: '删除模型', message: '确定删除模型 ' + id + '？此操作会同步清理其供应商连接与路由引用。', type: 'confirm', confirmText: '删除' })
    if (!ok) return
    try {
      await api.request('DELETE', '/api/admin/models/' + encodeURIComponent(id))
      const modelsRes = await api.request('GET', '/api/admin/models')
      applyAdminModelsResponse(modelsRes)
      try { await fetchModelRouting() } catch {}
      try { await fetchProviderHealth() } catch {}
      window.$toast?.('模型已删除并刷新列表', 'success', 2500)
    } catch (e) {
      const deps = Array.isArray(e?.dependencies) ? e.dependencies : []
      const detail = deps.length
        ? '；' + deps
            .map(item => {
              const text = item && typeof item === 'object' ? String(item.message || item.code || '').trim() : String(item).trim()
              return text
            })
            .filter(Boolean)
            .join('；')
        : ''
      const message = String(e?.error || e?.message || '模型删除失败') + detail
      window.$toast?.(message, 'error', 5000)
    }
  }

  const testModel = async (id) => {
    testResults.value[id] = { ok: false, msg: '测试中...' }
    try {
      const r = await api.request('GET', '/api/ping-model/' + encodeURIComponent(id))
      testResults.value[id] = { ok: r.ok, msg: r.ok ? '连接成功' : '连接失败' }
    } catch (e) {
      testResults.value[id] = { ok: false, msg: '错误: ' + (e.message || '未知') }
    }
  }

  const bubbles = ref([])

  const showCreateBubble = ref(false)

  const editingBubbleId = ref(null)

  const bubbleForm = ref({ id: '', title: '', content: '', imageUrl: '', conditionTab: '', position: 'right', collapseAfterSec: 3, enabled: true })

  const bubbleMsg = ref(null)

  const bubbleFileInp = ref(null)

  function resetBubbleForm() {
  	  bubbleForm.value = { id: '', title: '', content: '', imageUrl: '', conditionTab: '', position: 'right', collapseAfterSec: 3, enabled: true }
  	}

  async function fetchBubbles() {
  	  bubbleMsg.value = { ok: false, text: '加载中...' }
  	  try {
  	    const r = await api.request('GET', '/api/admin/bubbles')
  	    bubbles.value = r.bubbles || []
  	    bubbleMsg.value = { ok: true, text: `已加载 ${bubbles.value.length} 条` }
  	  } catch (e) {
  	    bubbleMsg.value = { ok: false, text: '加载失败: ' + (e.message || '未知') }
  	  }
  	}

  async function saveBubble() {
  	  const f = bubbleForm.value
  	  if (!f.id.trim()) { bubbleMsg.value = { ok: false, text: 'ID 不能为空' }; return }
  	  bubbleMsg.value = { ok: false, text: '保存中...' }
  	  try {
  	    const body = {
  	      id: f.id.trim(),
  	      title: f.title.trim(),
  	      content: f.content.trim(),
  	      imageUrl: f.imageUrl.trim(),
  	      conditions: { tab: f.conditionTab.trim(), position: f.position },
  	      collapseAfterSec: Math.max(0, Number(f.collapseAfterSec ?? 3) || 0),
  	      enabled: f.enabled,
  	    }
  	    await api.request('POST', '/api/admin/bubbles', body)
  	    showCreateBubble.value = false
  	    editingBubbleId.value = null
  	    resetBubbleForm()
  	    bubbleMsg.value = { ok: true, text: '保存成功 ✓' }
  	    await fetchBubbles()
  	  } catch (e) {
  	    bubbleMsg.value = { ok: false, text: '保存失败: ' + (e.message || '未知') }
  	  }
  	}

  function editBubble(b) {
  	  editingBubbleId.value = b.id
  	  bubbleForm.value = {
  	    id: b.id,
  	    title: b.title || '',
  	    content: b.content || '',
  	    imageUrl: b.imageUrl || '',
  	    conditionTab: (b.conditions && b.conditions.tab) || '',
  	    position: (b.conditions && b.conditions.position) || 'right',
  	    collapseAfterSec: Math.max(0, Number(b.collapseAfterSec ?? b.autoCollapseSec ?? 3) || 0),
  	    enabled: b.enabled !== false,
  	  }
  	  showCreateBubble.value = true
  	  bubbleMsg.value = null
  	}

  function cancelBubbleEdit() {
  	  showCreateBubble.value = false
  	  editingBubbleId.value = null
  	  resetBubbleForm()
  	  bubbleMsg.value = null
  	}

  async function deleteBubble(id) {
  	  if (!confirm('确认删除此冒泡？')) return
  	  try {
  	    await api.request('DELETE', `/api/admin/bubbles/${id}`)
  	    bubbleMsg.value = { ok: true, text: '已删除' }
  	    await fetchBubbles()
  	  } catch (e) {
  	    bubbleMsg.value = { ok: false, text: '删除失败: ' + (e.message || '未知') }
  	  }
  	}

  async function toggleBubble(b) {
  		  const newEnabled = b.enabled === false ? true : false
  		  try {
  		    await api.request('PUT', `/api/admin/bubbles/${b.id}`, { enabled: newEnabled })
  		    await fetchBubbles()
  		  } catch (e) {
  		    bubbleMsg.value = { ok: false, text: '切换失败: ' + (e.message || '未知') }
  		  }
  		}

  async function handleBubbleImageUpload(e) {
  			  const file = e.target?.files?.[0]
  			  if (!file) return
  			  // 图片大小限制 10MB
  			  if (file.size > 10 * 1024 * 1024) {
  			    bubbleMsg.value = { ok: false, text: '图片不能超过 10MB' }
  			    return
  			  }
  			  bubbleMsg.value = { ok: false, text: '正在上传图片...' }
  			  try {
  			    // 先确保 token 未过期
  			    await api.tryRefresh()
  			    const fd = new FormData()
  			    fd.append('image', file)
  			    const token = api.token
  			    const r = await fetch('/api/admin/upload-image', {
  			      method: 'POST',
  			      headers: token ? { 'Authorization': 'Bearer ' + token } : {},
  			      body: fd,
  			    })
  			    if (!r.ok) {
  			      const err = await r.json().catch(() => ({ error: '上传失败' }))
  			      throw new Error(err.error || '上传失败')
  			    }
  			    const data = await r.json()
  			    bubbleForm.value.imageUrl = data.url
  			    bubbleMsg.value = { ok: true, text: '图片已上传 ✓' }
  			  } catch (e) {
  			    bubbleMsg.value = { ok: false, text: '上传失败: ' + (e.message || '未知') }
  			  } finally {
  			    // 重置 file input，允许重复上传同一文件
  			    if (bubbleFileInp.value) bubbleFileInp.value.value = ''
  			  }
  			}

  const contents = ref([])

  const showCreateContent = ref(false)

  const editingContentId = ref(null)

  const contentForm = ref({ title: '', content: '', tagsStr: '', imagesStr: '' })

  const contentMsg = ref(null)

  const contentFilterTag = ref('')

  const allContentTags = computed(() => {
  		  const tags = new Set()
  		  for (const c of contents.value) {
  		    if (c.tags && Array.isArray(c.tags)) {
  		      c.tags.forEach(t => tags.add(t))
  		    }
  		  }
  		  return [...tags].sort()
  		})

  const conditionTabOptions = computed(() => {
  		  const opts = [
  		    { value: '', label: '全部显示（留空）' },
  		    { value: '!edit', label: '非编辑页 (!edit)' },
  		    { value: 'multi-warn', label: '多图模式 (multi-warn)' },
  		    { value: 'text', label: '文生图 (text)' },
  		    { value: 'image', label: '图生图 (image)' },
  		    { value: 'edit', label: '图片编辑 (edit)' },
  		  ]
  		  for (const tag of allContentTags.value) {
  		    opts.push({ value: tag, label: '内容标签: ' + tag })
  		  }
  		  return opts
  		})

  const filteredContents = computed(() => {
  	  if (!contentFilterTag.value) return contents.value
  	  return contents.value.filter(c => c.tags && c.tags.includes(contentFilterTag.value))
  	})

  function resetContentForm() {
  	  contentForm.value = { title: '', content: '', tagsStr: '', imagesStr: '' }
  	}

  async function fetchContents() {
  	  contentMsg.value = { ok: false, text: '加载中...' }
  	  try {
  	    const r = await api.request('GET', '/api/admin/contents')
  	    contents.value = r.contents || []
  	    contentMsg.value = { ok: true, text: `已加载 ${contents.value.length} 条` }
  	  } catch (e) {
  	    contentMsg.value = { ok: false, text: '加载失败: ' + (e.message || '未知') }
  	  }
  	}

  async function saveContent() {
  	  const f = contentForm.value
  	  if (!f.title.trim()) { contentMsg.value = { ok: false, text: '标题不能为空' }; return }
  	  contentMsg.value = { ok: false, text: '保存中...' }
  	  try {
  	    const tags = f.tagsStr.split(',').map(s => s.trim()).filter(Boolean)
  	    const images = f.imagesStr.split('\n').map(s => s.trim()).filter(Boolean)
  	    const body = { title: f.title.trim(), content: f.content.trim(), tags, images }
  	    if (editingContentId.value) {
  	      await api.request('PUT', `/api/admin/contents/${editingContentId.value}`, body)
  	    } else {
  	      await api.request('POST', '/api/admin/contents', body)
  	    }
  	    showCreateContent.value = false
  	    editingContentId.value = null
  	    resetContentForm()
  	    contentMsg.value = { ok: true, text: '保存成功 ✓' }
  	    await fetchContents()
  	  } catch (e) {
  	    contentMsg.value = { ok: false, text: '保存失败: ' + (e.message || '未知') }
  	  }
  	}

  function editContent(c) {
  	  editingContentId.value = c.id
  	  contentForm.value = {
  	    title: c.title || '',
  	    content: c.content || '',
  	    tagsStr: (c.tags || []).join(', '),
  	    imagesStr: (c.images || []).join('\n'),
  	  }
  	  showCreateContent.value = true
  	  contentMsg.value = null
  	}

  function cancelContentEdit() {
  	  showCreateContent.value = false
  	  editingContentId.value = null
  	  resetContentForm()
  	  contentMsg.value = null
  	}

  async function deleteContent(id) {
  	  if (!confirm('确认删除此内容？')) return
  	  try {
  	    await api.request('DELETE', `/api/admin/contents/${id}`)
  	    contentMsg.value = { ok: true, text: '已删除' }
  	    await fetchContents()
  	  } catch (e) {
  	    contentMsg.value = { ok: false, text: '删除失败: ' + (e.message || '未知') }
  	  }
  	}

  return {
    upscaleAdminConfig, upscaleAdminMsg, upscaleAdminSaving,
    billingOwnerId, isCatalogModelCard, billingOwnerLabel, modelPricingSummary,
    upscaleModelLabel, toggleUpscaleModel, saveUpscaleAdminConfig, showKeyEdit,
    modelRoutingMsg, routePreview, showProviderConnection, showRouteGroup, providerConnectionEditing, routeGroupEditing, routeMemberToAdd,
    emptyProviderConnection, emptyRouteGroup, providerConnectionForm, routeGroupForm, capabilityProfileLabel, providerPresetLabel, providerConnectionLabel,
    compatibleProviderPresets, availableRouteConnections, openProviderConnection, applyProviderPreset, saveProviderConnection, testProviderConnection, deleteProviderConnection, openRouteGroup,
    addRouteMember, removeRouteMember, moveRouteMember, saveRouteGroup, previewRouteGroup, routeGroupCapabilityModel, setRouteGroupDirect,
    modelOrder, providerHealthRunning, providerActiveSaving, openedLogicalModels, unavailableProviderHealth, providerRouteOrder, logicalModelGroups,
    MODEL_POOL_CATEGORIES, IMAGE_MODEL_ROLES, modelPoolCategory, modelPoolCategoryForGroup, modelPoolCategoryCounts, filteredLogicalModelGroups, activeModelPoolCategory,
    isLogicalModelOpen, toggleLogicalModel, logicalModelLabel, providerDisplayLabel, modelConfigLabel, modelChannelLabel, providerHealthLabel,
    providerProbe, providerCapabilityModel, providerResolutionOptions, providerResolutionLabel, providerRatioOptions, providerProbeDurationRange, providerProbeDurationOptions,
    normalizeProbeDuration, providerProbeKind, providerProbeKindLabel, isProviderHealthRunning, providerHealthFailureMessage, saveProviderProbe, runProviderHealth,
    toggleProviderActive, openProviderConnectionById, selectModelConsoleView, publicModelOrderSaving, draggedPublicModel, modelVisibilitySaving, publicModelOrderDirty,
    publicModelEnabledCount, defaultPublicModelLabel, editingModel, isEditingPublishedModel, modelRouteTarget, routeBindingPayload, editingRouteOptions,
    editingRouteOptionLabel, modelConsoleView, editingBillingModelId, editingBillingOwnerOptions, editingModelUsesQualityPricing, editingModelInheritsPricing,
    showCreateModel, movePublicModel, startPublicModelDrag, dropPublicModel, savePublicModelOrder,
    resolutionPricingKey, qualityPricingKey, editForm, editingQualityPriceKeys, editingResolutionPriceKeys, syncEditQualitySelection, addModelLine,
    removeModelLine, testResults, saveMsg, saveModelConfig, startEdit, openModelDetail, closeModelDetail,
    toggleModelActive, toggleModelVisible, deleteModel, testModel, bubbles, showCreateBubble, editingBubbleId,
    bubbleForm, bubbleMsg, bubbleFileInp, resetBubbleForm, fetchBubbles, saveBubble, editBubble,
    cancelBubbleEdit, deleteBubble, toggleBubble, handleBubbleImageUpload, contents, showCreateContent, editingContentId,
    contentForm, contentMsg, contentFilterTag, allContentTags, conditionTabOptions, filteredContents, resetContentForm,
    fetchContents, saveContent, editContent, cancelContentEdit, deleteContent
  }
}
