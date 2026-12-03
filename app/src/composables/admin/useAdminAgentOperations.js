export function useAdminAgentOperations({
  api, computed, fetchAgentSkills, reactive, ref, watch
}) {
  const agentConfig = reactive({
    enabled: true,
    textProvider: 'qwen',
    textModel: 'qwen-3.7-plus',
    textBaseUrl: '',
    textApiKey: '',
    hasTextApiKey: false,
    visionEnabled: false,
    visionProvider: 'qwen',
    visionModel: '',
    visionBaseUrl: '',
    hasVisionApiKey: false,
    webSearch: { enabled: true, autoTrigger: true, endpoint: '', apiKey: '', hasApiKey: false, maxResults: 3, cacheMinutes: 720, dailyLimitPerUser: 20, costNotice: true },
    rag: { enabled: true, topK: 3, summaryMaxChars: 800, recentRounds: 3 },
    skills: { enabled: true, allowReadOnlyExecution: true, allowConfirmedExecution: true },
    openClaw: { enabled: false, inboundEnabled: false, sharedSecret: '', hasSharedSecret: false, maxClockSkewSeconds: 300 },
    ops: { minInspectIntervalMinutes: 210, quietHours: { start: '20:00', end: '07:00' }, dailyReportAt: '19:30' },
    safety: { allowDirectWrite: false, requireConfirmForDangerousActions: true, dangerousActions: ['refund', 'restart', 'deploy', 'delete', 'overwrite', 'model_config'] },
  })

  const agentMsg = ref(null)

  const agentConfigLoaded = ref(false)

  const agentPingLoading = ref(false)

  const agentPingResult = ref(null)

  const agentChatInput = ref('查看最近任务和模型状态')

  const agentChatLoading = ref(false)

  const agentReply = ref('')

  const skillDomain = ref('frontend')

  const agentSkills = reactive({ frontend: [], maintenance: [] })

  const skillZipInput = ref(null)

  const skillUploading = ref(false)

  const skillPublicSaving = ref('')

  const skillMsg = ref(null)

  const activeAgentSkills = computed(() => agentSkills[skillDomain.value] || [])

  const publicFrontendSkillCount = computed(() => agentSkills.frontend.filter(skill => skill.enabledForUsers === true).length)

  const autoFrontendSkillCount = computed(() => agentSkills.frontend.filter(skill => skill.autoTrigger === true).length)

  const requiredImageSkillCount = computed(() => agentSkills.frontend.filter(skill => skill.requiredForImageGeneration === true).length)

  const agentActions = ref([])

  const agentDiary = ref([])

  const pendingAgentActions = computed(() => agentActions.value.filter(item => item.status === 'pending'))

  const visibleAgentActions = computed(() => {
    const pending = pendingAgentActions.value
    if (pending.length) return pending.slice(0, 4)
    return agentActions.value.slice(0, 4)
  })

  const agentTextStatusText = computed(() => {
    if (!agentConfigLoaded.value) return '配置加载中'
    if (!agentConfig.hasTextApiKey) return '文本模型回退摘要'
    if (agentPingResult.value?.ok) return '文本模型可用'
    if (agentPingResult.value && !agentPingResult.value.ok) return '文本模型异常'
    return '文本模型待测试'
  })

  const agentTextStatusClass = computed(() => {
    if (!agentConfigLoaded.value) return 'is-muted'
    if (!agentConfig.hasTextApiKey) return 'is-warn'
    if (agentPingResult.value?.ok) return 'is-ok'
    if (agentPingResult.value && !agentPingResult.value.ok) return 'is-error'
    return 'is-warn'
  })

  function applyAgentConfig(config = {}) {
    Object.assign(agentConfig, {
      ...config,
      textApiKey: '',
      visionApiKey: '',
      webSearch: { ...agentConfig.webSearch, ...(config.webSearch || {}), apiKey: '' },
      rag: { ...agentConfig.rag, ...(config.rag || {}) },
      skills: { ...agentConfig.skills, ...(config.skills || {}) },
      openClaw: { ...agentConfig.openClaw, ...(config.openClaw || {}), sharedSecret: '' },
      ops: { ...agentConfig.ops, ...(config.ops || {}) },
      safety: { ...agentConfig.safety, ...(config.safety || {}) },
    })
    agentPingResult.value = null
  }

  const uploadAgentSkill = async (event) => {
    const input = event?.target
    const file = input?.files?.[0]
    if (!file || skillUploading.value) return
    const domain = skillDomain.value
    skillUploading.value = true
    skillMsg.value = { ok: false, text: '正在安装...' }
    try {
      const form = new FormData()
      form.append('domain', domain)
      form.append('file', file)
      const r = await api.requestForm('/api/admin/skills/upload', form)
      agentSkills[domain] = r.skills || []
      skillMsg.value = { ok: true, text: r.replaced ? 'Skill 已更新' : 'Skill 已安装' }
    } catch (e) {
      skillMsg.value = { ok: false, text: e.error || e.message || 'Skill 安装失败' }
    } finally {
      skillUploading.value = false
      if (input) input.value = ''
    }
  }

  const removeAgentSkill = async (skill) => {
    const domain = skillDomain.value
    if (!skill?.uploaded) return
    if (!window.confirm(`删除 Skill「${skill.name}」？`)) return
    try {
      const r = await api.request('DELETE', `/api/admin/skills/${encodeURIComponent(domain)}/${encodeURIComponent(skill.name)}`)
      agentSkills[domain] = r.skills || []
      skillMsg.value = { ok: true, text: 'Skill 已删除' }
    } catch (e) {
      skillMsg.value = { ok: false, text: e.error || e.message || 'Skill 删除失败' }
    }
  }

  const saveAgentSkillPublicConfig = async (skill) => {
    if (!skill?.name || skillDomain.value !== 'frontend' || skillPublicSaving.value) return
    skillPublicSaving.value = skill.name
    skillMsg.value = { ok: false, text: '正在保存 Skill 运行配置...' }
    try {
      const r = await api.request(
        'PATCH',
        `/api/admin/skills/frontend/${encodeURIComponent(skill.name)}/public-config`,
        {
          publicName: skill.publicName || '',
          publicSummary: skill.publicSummary || '',
          enabledForUsers: skill.enabledForUsers === true,
          autoTrigger: skill.autoTrigger === true,
          requiredForImageGeneration: skill.requiredForImageGeneration === true,
          triggerKeywords: skill.triggerKeywords || '',
          sortOrder: Number(skill.sortOrder || 0),
        },
      )
      agentSkills.frontend = r.skills || []
      skillMsg.value = { ok: true, text: 'Skill 运行配置已更新' }
    } catch (e) {
      skillMsg.value = { ok: false, text: e.error || e.message || 'Skill 运行配置保存失败' }
    } finally {
      skillPublicSaving.value = ''
    }
  }

  watch(skillDomain, domain => {
    skillMsg.value = null
    fetchAgentSkills(domain)
  })

  const fetchAgentConfig = async () => {
    agentConfigLoaded.value = false
    agentMsg.value = { ok: false, text: '加载中...' }
    try {
      const r = await api.request('GET', '/api/admin/agent/config')
      applyAgentConfig(r.config || {})
      agentMsg.value = null
    } catch (e) {
      agentMsg.value = { ok: false, text: 'Agent 配置加载失败: ' + (e.message || '未知') }
    } finally {
      agentConfigLoaded.value = true
    }
  }

  const saveAgentConfig = async () => {
    agentMsg.value = { ok: false, text: '保存中...' }
    try {
      const payload = JSON.parse(JSON.stringify(agentConfig))
      if (!payload.textApiKey) delete payload.textApiKey
      if (!payload.visionApiKey) delete payload.visionApiKey
      if (!payload.webSearch?.apiKey) delete payload.webSearch.apiKey
      if (!payload.openClaw?.sharedSecret) delete payload.openClaw.sharedSecret
      delete payload.hasTextApiKey
      delete payload.hasVisionApiKey
      if (payload.webSearch) delete payload.webSearch.hasApiKey
      if (payload.openClaw) delete payload.openClaw.hasSharedSecret
      const r = await api.request('PUT', '/api/admin/agent/config', payload)
      applyAgentConfig(r.config || {})
      agentMsg.value = { ok: true, text: 'Agent 配置已保存' }
      setTimeout(() => { agentMsg.value = null }, 2500)
    } catch (e) {
      agentMsg.value = { ok: false, text: '保存失败: ' + (e.message || '未知') }
    }
  }

  const pingAgentTextModel = async () => {
    if (agentPingLoading.value || !agentConfig.hasTextApiKey) return
    agentPingLoading.value = true
    agentMsg.value = { ok: false, text: '正在测试文本模型...' }
    try {
      const r = await api.request('POST', '/api/admin/agent/ping', {})
      agentPingResult.value = r
      agentMsg.value = r.ok
        ? { ok: true, text: `文本模型连接正常 · ${r.latencyMs || 0}ms` }
        : { ok: false, text: `文本模型异常：${r.error || 'API Error'}` }
    } catch (e) {
      agentPingResult.value = { ok: false, error: 'API Error' }
      agentMsg.value = { ok: false, text: '测试失败: ' + (e.message || '未知') }
    } finally {
      agentPingLoading.value = false
    }
  }

  const pingAgentWebSearch = async () => {
    if (agentPingLoading.value || !agentConfig.webSearch.endpoint) return
    agentPingLoading.value = true
    agentMsg.value = { ok: false, text: '正在测试网络搜索...' }
    try {
      const r = await api.request('POST', '/api/admin/agent/web-search/ping', { query: 'latest ecommerce trend' })
      agentMsg.value = r.ok
        ? { ok: true, text: `搜索可用 · 命中 ${r.resultCount || 0} 条${r.cached ? ' · 缓存' : ''}` }
        : { ok: false, text: `搜索异常：${r.error || r.reason || '无结果'}` }
    } catch (e) {
      agentMsg.value = { ok: false, text: '搜索测试失败: ' + (e.message || '未知') }
    } finally {
      agentPingLoading.value = false
    }
  }

  const sendAgentChat = async () => {
    const message = agentChatInput.value.trim()
    if (!message) return
    agentChatLoading.value = true
    agentReply.value = ''
    try {
      const r = await api.request('POST', '/api/admin/agent/chat', { message })
      const replyText = [
        r.replyPreview || r.reply || '已收到，暂无可读摘要。',
        r.action ? '已创建待确认操作：' + (r.action.title || r.action.id) : '',
      ].filter(Boolean).join('\n\n')
      agentReply.value = (r.mode ? `[${r.mode === 'model' ? '模型回复' : '摘要模式'}]\n` : '') + replyText
      await Promise.allSettled([fetchAgentActions(), fetchAgentDiary(false)])
    } catch (e) {
      agentReply.value = 'Agent 请求失败: ' + (e.message || '未知')
    } finally {
      agentChatLoading.value = false
    }
  }

  const fetchAgentActions = async () => {
    try {
      const r = await api.request('GET', '/api/admin/agent/actions')
      agentActions.value = r.actions || []
    } catch {}
  }

  const agentActionStatusLabel = (status) => ({
    pending: '待确认',
    executing: '执行中',
    completed: '已执行',
    rolled_back: '已回滚',
    failed: '执行失败',
    acknowledged: '已知晓',
    confirmed: '已确认',
    rejected: '已拒绝',
  }[status] || status || '未知')

  const providerProbeCategoryLabel = (category) => ({
    success: '测试成功',
    auth: '供应商鉴权失败',
    rate_limit: '供应商限流或额度不足',
    timeout: '供应商请求超时',
    upstream: '供应商上游服务异常',
    request_invalid: '请求参数不兼容',
    response_invalid: '供应商返回结果异常',
    executor_error: '测试执行异常',
    unknown: '未知供应商异常',
  }[category] || '测试异常')

  const agentActionExecutionSummary = (item = {}) => {
    const result = item.executionResult || {}
    if (!result || typeof result !== 'object' || !Object.keys(result).length) {
      return item.executionError ? `执行失败：${item.executionError}` : ''
    }
    if (item.executor === 'run_provider_probe') {
      const probe = result.probe || {}
      const spec = [probe.resolution, probe.ratio, probe.quality].filter(Boolean).join(' / ')
      if (probe.status === 'success') {
        return `真实测试成功${spec ? ` · ${spec}` : ''}${probe.durationMs ? ` · ${probe.durationMs}ms` : ''}${Number.isFinite(probe.outputCount) ? ` · 返回 ${probe.outputCount} 张` : ''}`
      }
      return `真实测试失败：${providerProbeCategoryLabel(probe.category)}${probe.message ? ` · ${probe.message}` : ''}`
    }
    if (item.executor === 'restore_provider_baseline') {
      const validation = result.validation || {}
      return result.ok
        ? `基线复测成功，线路已恢复${validation.recordId ? ` · 记录 ${validation.recordId}` : ''}`
        : `基线复测失败，线路保持停用：${providerProbeCategoryLabel(validation.category)}${validation.message ? ` · ${validation.message}` : ''}`
    }
    if (item.status === 'rolled_back') return item.executionError ? `已自动回滚：${item.executionError}` : '验证失败，已自动回滚'
    return result.ok === false ? '执行已完成，但结果未通过验证' : '执行完成，详细结果已记录'
  }

  const describeAgentActionReview = (item, action) => {
    const name = item?.title || item?.type || '该告警'
    const detail = item?.summary || item?.message ? `\n\n任务内容：${item.summary || item.message}` : ''
    if (action === 'confirm') {
      if (item?.executable) {
        return [
          `确认并执行「${name}」？`,
          '',
          `执行器：${item.executor || '未知'} · 风险等级：${item.riskLevel || 'safe_write'}`,
          '该操作会立即修改服务器现有配置，并把结果写入运维日记。',
          detail,
        ].join('\n')
      }
      return [
        `确认已知「${name}」？`,
        '',
        '这条记录没有白名单执行器，只会更新告警状态，不会修改系统。',
        detail,
      ].join('\n')
    }
    return [
      `拒绝「${name}」？`,
      '',
      '拒绝后不会执行系统修改。',
      detail,
    ].join('\n')
  }

  const reviewAgentAction = async (id, action) => {
    const item = agentActions.value.find(row => row.id === id)
    if (!item || item.status !== 'pending') {
      agentReply.value = '这条记录已经不是待确认状态，无需重复处理。'
      return
    }
    if (!window.confirm(describeAgentActionReview(item, action))) return
    try {
      const endpoint = action === 'confirm' ? 'confirm' : 'reject'
      const r = await api.request('POST', '/api/admin/agent/actions/' + encodeURIComponent(id) + '/' + endpoint)
      await fetchAgentActions()
      const resultSummary = agentActionExecutionSummary(r.action || {})
      agentReply.value = resultSummary || r.message || (action === 'confirm'
        ? (item.executable ? '任务已执行，结果已写入运维日记。' : '已记录管理员知晓；没有执行系统修改。')
        : '任务已拒绝，没有执行系统修改。')
    } catch (e) {
      agentReply.value = '操作状态更新失败: ' + (e.message || '未知')
    }
  }

  const fetchAgentDiary = async (showInChat = true) => {
    try {
      const r = await api.request('GET', '/api/admin/agent/diary?limit=20')
      agentDiary.value = r.diary || []
      if (showInChat && agentDiary.value.length) {
        agentReply.value = agentDiary.value.slice(0, 5).map(item => {
          const time = item.createdAt ? new Date(item.createdAt).toLocaleString() : ''
          const text = item.replyPreview || item.reply || item.message || '无摘要'
          return [time, text].filter(Boolean).join('\n')
        }).join('\n\n---\n\n')
      }
    } catch (e) {
      agentReply.value = '运维日记加载失败: ' + (e.message || '未知')
    }
  }

  const lalangPresets = ref([])

  const lalangPresetsLoading = ref(false)

  const lalangPresetSaving = ref(false)

  const lalangPresetFormOpen = ref(false)

  const lalangPresetMsg = ref(null)

  const lalangChatModels = ref([])

  const lalangChatModelId = ref('')

  const lalangChatModelEffectiveId = ref('')

  const lalangChatModelEffectiveLabel = ref('')

  const lalangChatModelFallback = ref(false)

  const lalangChatModelLoading = ref(false)

  const lalangChatModelSaving = ref(false)

  const lalangChatModelMsg = ref(null)

  /* ── 预设来源（抽调优先级 / 四类权重） ── */
  const PRESET_SOURCE_MODES = [
    { value: 'library-first', label: '抽调优先（推荐）', hint: '三张卡从提示词库按类型百分比随机抽调，数量不足时用后台预设补齐' },
    { value: 'auto', label: '后台完善就用后台', hint: '后台预设达到下面的阈值时用后台预设，否则走抽调' },
    { value: 'admin-first', label: '后台预设优先', hint: '与上一档行为一致，语义上强调后台优先' },
    { value: 'library-only', label: '只用提示词库', hint: '严格只从库里抽，数量不足也不补后台预设' },
  ]
  const presetSourceConfig = ref({ mode: 'library-first', minAdminPresets: 3, count: 3, coverExcludeHosts: [], mix: [] })
  const presetSourceTagDrafts = ref([])
  const presetSourceLoading = ref(false)
  const presetSourceSaving = ref(false)
  const presetSourceMsg = ref(null)
  const presetSourceWeightTotal = computed(() => (presetSourceConfig.value.mix || [])
    .reduce((sum, item) => sum + (Number(item.weight) || 0), 0))
  /** 权重之和不为 100 时给出提示（后端不做强制，只作为比例） */
  const presetSourceWeightHint = computed(() => {
    const total = presetSourceWeightTotal.value
    if (!total) return '权重之和必须大于 0'
    if (total === 100) return '权重合计 100%'
    return `权重合计 ${total}（按比例换算为 ${(presetSourceConfig.value.mix || []).map(item => `${item.label} ${Math.round((Number(item.weight) || 0) / total * 100)}%`).join(' · ')}）`
  })

  /** 当前优先级模式的说明文案 */
  const presetSourceModeHint = computed(() => {
    const found = PRESET_SOURCE_MODES.find(item => item.value === presetSourceConfig.value.mode)
    return found?.hint || ''
  })

  function applyPresetSourceConfig(config) {
    const next = config && typeof config === 'object' ? config : {}
    presetSourceConfig.value = {
      mode: String(next.mode || 'library-first'),
      minAdminPresets: Number(next.minAdminPresets ?? 3),
      count: Number(next.count ?? 3),
      coverExcludeHosts: Array.isArray(next.coverExcludeHosts) ? next.coverExcludeHosts.map(host => String(host || '').trim()).filter(Boolean) : [],
      mix: Array.isArray(next.mix) ? next.mix.map(item => ({ ...item, tags: [...(item.tags || [])] })) : [],
    }
    presetSourceTagDrafts.value = (presetSourceConfig.value.mix || []).map(item => (item.tags || []).join('、'))
  }

  async function fetchPresetSourceConfig() {
    presetSourceLoading.value = true
    presetSourceMsg.value = null
    try {
      const response = await api.request('GET', '/api/lalang/admin/preset-source')
      applyPresetSourceConfig(response?.config)
    } catch (error) {
      presetSourceMsg.value = { ok: false, text: '预设来源读取失败：' + (error?.error || error?.message || '未知错误') }
    } finally { presetSourceLoading.value = false }
  }

  function setPresetSourceTags(index, text) {
    const tags = String(text || '').split(/[、,，\n]/).map(tag => tag.trim()).filter(Boolean)
    presetSourceTagDrafts.value[index] = text
    if (presetSourceConfig.value.mix?.[index]) presetSourceConfig.value.mix[index].tags = tags
  }

  /**
   * 封面排除域名：按任意空白（含换行）、顿号、逗号切分。
   * 注意不要在模板里写 \\n 正则——在正则字面量里那是「反斜杠或字母 n」，不是换行（踩过）。
   */
  function setPresetSourceCoverHosts(text) {
    presetSourceConfig.value.coverExcludeHosts = String(text || '')
      .split(/[\s、,，]+/)
      .map(host => host.trim().toLowerCase())
      .filter(Boolean)
  }

  async function savePresetSourceConfig() {
    if (presetSourceSaving.value) return
    presetSourceSaving.value = true
    presetSourceMsg.value = null
    try {
      const response = await api.request('PUT', '/api/lalang/admin/preset-source', {
        mode: presetSourceConfig.value.mode,
        minAdminPresets: presetSourceConfig.value.minAdminPresets,
        count: presetSourceConfig.value.count,
        coverExcludeHosts: presetSourceConfig.value.coverExcludeHosts,
        mix: presetSourceConfig.value.mix,
      })
      applyPresetSourceConfig(response?.config)
      presetSourceMsg.value = { ok: true, text: '预设来源已保存，浪浪下一次抽取即生效' }
    } catch (error) {
      presetSourceMsg.value = { ok: false, text: '保存失败：' + (error?.error || error?.message || '未知错误') }
    } finally { presetSourceSaving.value = false }
  }

  async function resetPresetSourceConfig() {    if (presetSourceSaving.value) return
    if (!window.confirm('恢复默认（抽调优先 + 40/30/20/10）？')) return
    presetSourceSaving.value = true
    presetSourceMsg.value = null
    try {
      const response = await api.request('POST', '/api/lalang/admin/preset-source/reset', {})
      applyPresetSourceConfig(response?.config)
      presetSourceMsg.value = { ok: true, text: '已恢复默认配置' }
    } catch (error) {
      presetSourceMsg.value = { ok: false, text: '恢复默认失败：' + (error?.error || error?.message || '未知错误') }
    } finally { presetSourceSaving.value = false }
  }

  const blankLalangPreset = () => ({ id: '', value: '', title: '', description: '', prompt: '', promptDoc: null, referenceSlots: [], imageUrl: '', platform: 'all', enabled: true, sortOrder: 0 })

  const lalangPresetForm = reactive(blankLalangPreset())

  const lalangPresetMediaBusy = ref('')

  const lalangCoverInput = ref(null)

  const lalangReferenceInput = ref(null)

  const lalangReferenceReplaceInput = ref(null)

  let lalangReferenceReplaceIndex = -1

  function resetLalangPresetForm() {
    Object.assign(lalangPresetForm, blankLalangPreset())
  }

  async function fetchLalangPresets() {
    lalangPresetsLoading.value = true
    try {
      const response = await api.request('GET', '/api/lalang/admin/input-presets')
      lalangPresets.value = Array.isArray(response?.presets) ? response.presets : []
      lalangPresetMsg.value = { ok: true, text: `已读取 ${lalangPresets.value.length} 项` }
    } catch (error) {
      lalangPresetMsg.value = { ok: false, text: '预设读取失败：' + (error?.error || error?.message || '未知错误') }
    } finally { lalangPresetsLoading.value = false }
  }

  async function fetchLalangChatConfig() {
    lalangChatModelLoading.value = true
    lalangChatModelMsg.value = null
    try {
      const response = await api.request('GET', '/api/admin/lalang/chat-config')
      lalangChatModels.value = Array.isArray(response?.models) ? response.models : []
      lalangChatModelId.value = String(response?.modelId || '')
      lalangChatModelEffectiveId.value = String(response?.effectiveModelId || '')
      lalangChatModelFallback.value = response?.fallbackUsed === true
      const effective = lalangChatModels.value.find(model => model.id === lalangChatModelEffectiveId.value)
      lalangChatModelEffectiveLabel.value = effective?.label || lalangChatModelEffectiveId.value
    } catch (error) {
      lalangChatModelMsg.value = { ok: false, text: '模型配置读取失败：' + (error?.error || error?.message || '未知错误') }
    } finally { lalangChatModelLoading.value = false }
  }

  async function saveLalangChatConfig() {
    if (!lalangChatModelId.value || lalangChatModelSaving.value) return
    lalangChatModelSaving.value = true
    lalangChatModelMsg.value = null
    try {
      const response = await api.request('PUT', '/api/admin/lalang/chat-config', { modelId: lalangChatModelId.value })
      lalangChatModels.value = Array.isArray(response?.models) ? response.models : lalangChatModels.value
      lalangChatModelId.value = String(response?.modelId || lalangChatModelId.value)
      lalangChatModelEffectiveId.value = String(response?.effectiveModelId || lalangChatModelId.value)
      lalangChatModelFallback.value = response?.fallbackUsed === true
      const effective = lalangChatModels.value.find(model => model.id === lalangChatModelEffectiveId.value)
      lalangChatModelEffectiveLabel.value = effective?.label || lalangChatModelEffectiveId.value
      lalangChatModelMsg.value = { ok: true, text: '浪浪对话模型已保存，后续新请求立即生效' }
    } catch (error) {
      lalangChatModelMsg.value = { ok: false, text: '模型保存失败：' + (error?.error || error?.message || '未知错误') }
    } finally { lalangChatModelSaving.value = false }
  }

  function openLalangPresetCreate() {
    resetLalangPresetForm()
    lalangPresetFormOpen.value = true
  }

  function editLalangPreset(preset) {
    Object.assign(lalangPresetForm, blankLalangPreset(), JSON.parse(JSON.stringify(preset)))
    lalangPresetFormOpen.value = true
  }

  function createLalangReferenceSlot() {
    if (lalangPresetForm.referenceSlots.length >= 5) return
    const used = new Set(lalangPresetForm.referenceSlots.map(slot => slot.id))
    const number = [1, 2, 3, 4, 5].find(value => !used.has(`image-${value}`))
    const index = Math.max(0, Number(number || lalangPresetForm.referenceSlots.length + 1) - 1)
    const slot = { id: `image-${index + 1}`, label: `图${['一','二','三','四','五'][index] || index + 1}`, role: '', required: true, referenceImageUrl: '', sortOrder: (index + 1) * 10 }
    lalangPresetForm.referenceSlots.push(slot)
    lalangPresetForm.referenceSlots.sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
    return lalangPresetForm.referenceSlots.indexOf(slot)
  }

  function removeLalangPresetSlot(index) {
    lalangPresetForm.referenceSlots.splice(index, 1)
  }

  function openLalangReferenceReplace(index) {
    lalangReferenceReplaceIndex = index
    lalangReferenceReplaceInput.value?.click()
  }

  function handleLalangReferenceReplace(event) {
    const file = event.target.files?.[0]
    if (file) void replaceLalangReferenceFile(file, lalangReferenceReplaceIndex)
    event.target.value = ''
  }

  async function replaceLalangReferenceFile(file, index) {
    if (!file || !lalangPresetForm.referenceSlots[index]) return
    await uploadLalangPresetMedia(file, 'slot', index)
  }

  async function uploadLalangReferenceFiles(fileList) {
    if (lalangPresetMediaBusy.value) return
    const files = Array.from(fileList || []).filter(Boolean)
    if (!files.length) return
    const emptyIndexes = lalangPresetForm.referenceSlots
      .map((slot, index) => slot.referenceImageUrl ? -1 : index)
      .filter(index => index >= 0)
    const capacity = Math.max(0, 5 - lalangPresetForm.referenceSlots.length) + emptyIndexes.length
    if (files.length > capacity) lalangPresetMsg.value = { ok: false, text: `参考图最多 5 张，本次只处理前 ${capacity} 张` }
    lalangPresetMediaBusy.value = 'references'
    try {
      for (const file of files.slice(0, capacity)) {
        const usesExistingSlot = emptyIndexes.length > 0
        const index = usesExistingSlot ? emptyIndexes.shift() : createLalangReferenceSlot()
        if (index === undefined) break
        const uploaded = await uploadLalangPresetMedia(file, 'slot', index, { keepBusy: true })
        if (!uploaded && !usesExistingSlot) lalangPresetForm.referenceSlots.splice(index, 1)
      }
    } finally {
      lalangPresetMediaBusy.value = ''
    }
  }

  async function uploadLalangPresetMedia(file, target, slotIndex = -1, options = {}) {
    if (!file || (lalangPresetMediaBusy.value && !options.keepBusy)) return false
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 6 * 1024 * 1024) {
      lalangPresetMsg.value = { ok: false, text: '仅支持 6MB 内的 JPG、PNG、WebP 图片' }
      return false
    }
    const key = target === 'cover' ? 'cover' : `slot-${slotIndex}`
    if (!options.keepBusy) lalangPresetMediaBusy.value = key
    try {
      const form = new FormData()
      form.append('image', file)
      const response = await api.requestForm('/api/lalang/admin/input-presets/media', form)
      if (target === 'cover') lalangPresetForm.imageUrl = response.url
      else if (lalangPresetForm.referenceSlots[slotIndex]) lalangPresetForm.referenceSlots[slotIndex].referenceImageUrl = response.url
      lalangPresetMsg.value = { ok: true, text: '图片已上传' }
      return true
    } catch (error) {
      lalangPresetMsg.value = { ok: false, text: '图片上传失败：' + (error?.error || error?.message || '未知错误') }
      return false
    } finally { if (!options.keepBusy) lalangPresetMediaBusy.value = '' }
  }

  async function saveLalangPreset() {
    if (!lalangPresetForm.value || !lalangPresetForm.title || !lalangPresetForm.prompt) {
      lalangPresetMsg.value = { ok: false, text: '请填写标识、标题和输入内容' }
      return
    }
    lalangPresetSaving.value = true
    try {
      const method = lalangPresetForm.id ? 'PUT' : 'POST'
      const path = lalangPresetForm.id ? `/api/lalang/admin/input-presets/${encodeURIComponent(lalangPresetForm.id)}` : '/api/lalang/admin/input-presets'
      await api.request(method, path, { ...lalangPresetForm })
      lalangPresetFormOpen.value = false
      lalangPresetMsg.value = { ok: true, text: '预设已保存' }
      await fetchLalangPresets()
    } catch (error) {
      lalangPresetMsg.value = { ok: false, text: '预设保存失败：' + (error?.error || error?.message || '未知错误') }
    } finally { lalangPresetSaving.value = false }
  }

  async function deleteLalangPreset(preset) {
    if (!window.confirm(`确定删除“${preset.title}”吗？`)) return
    try {
      await api.request('DELETE', `/api/lalang/admin/input-presets/${encodeURIComponent(preset.id)}`)
      lalangPresetMsg.value = { ok: true, text: '预设已删除' }
      await fetchLalangPresets()
    } catch (error) {
      lalangPresetMsg.value = { ok: false, text: '预设删除失败：' + (error?.error || error?.message || '未知错误') }
    }
  }

  return {
    agentConfig, agentMsg, agentConfigLoaded, agentPingLoading, agentPingResult, agentChatInput, agentChatLoading,
    agentReply, skillDomain, agentSkills, skillZipInput, skillUploading, skillPublicSaving, skillMsg,
    activeAgentSkills, publicFrontendSkillCount, autoFrontendSkillCount, requiredImageSkillCount, agentActions, agentDiary, pendingAgentActions,
    visibleAgentActions, agentTextStatusText, agentTextStatusClass, applyAgentConfig, uploadAgentSkill, removeAgentSkill, saveAgentSkillPublicConfig,
    fetchAgentConfig, saveAgentConfig, pingAgentTextModel, pingAgentWebSearch, sendAgentChat, fetchAgentActions, agentActionStatusLabel,
    providerProbeCategoryLabel, agentActionExecutionSummary, describeAgentActionReview, reviewAgentAction, fetchAgentDiary, lalangPresets, lalangPresetsLoading,
    lalangPresetSaving, lalangPresetFormOpen, lalangPresetMsg, lalangChatModels, lalangChatModelId, lalangChatModelEffectiveId, lalangChatModelEffectiveLabel,
    lalangChatModelFallback, lalangChatModelLoading, lalangChatModelSaving, lalangChatModelMsg, blankLalangPreset, lalangPresetForm, lalangPresetMediaBusy,
    PRESET_SOURCE_MODES, presetSourceConfig, presetSourceTagDrafts, presetSourceLoading, presetSourceSaving, presetSourceMsg,
    presetSourceWeightTotal, presetSourceWeightHint, presetSourceModeHint, fetchPresetSourceConfig, savePresetSourceConfig, resetPresetSourceConfig, setPresetSourceTags, setPresetSourceCoverHosts,
    lalangCoverInput, lalangReferenceInput, lalangReferenceReplaceInput, lalangReferenceReplaceIndex, resetLalangPresetForm, fetchLalangPresets, fetchLalangChatConfig,
    saveLalangChatConfig, openLalangPresetCreate, editLalangPreset, createLalangReferenceSlot, removeLalangPresetSlot, openLalangReferenceReplace, handleLalangReferenceReplace,
    replaceLalangReferenceFile, uploadLalangReferenceFiles, uploadLalangPresetMedia, saveLalangPreset, deleteLalangPreset
  }
}
