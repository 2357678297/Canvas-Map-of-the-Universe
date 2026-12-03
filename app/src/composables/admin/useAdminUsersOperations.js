export function useAdminUsersOperations({
  api, computed, editableVideoDurationOptions, models, normalizeVideoResolutionList, publicModelOrder, reactive,
  ref, reloadAdminModels, supportedImageResolutions, tierKeys, tierLabel, watch
}) {
  const showCreatePwd = ref(false)

  const showUserPwd = ref({})

  function toggleUserPwd(uid) {
    showUserPwd.value[uid] = !showUserPwd.value[uid]
  }

  const adminUsers = ref([])

  const loadingUsers = ref(false)

  const userMsg = ref(null)

  const userSearch = ref('')

  const userPage = ref(1)

  const userTotalPages = ref(1)

  const userTotal = ref(0)

  const creditAdjustPresets = [100, 500, 1000, 5000]

  const formatAdminCredits = value => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format(Math.max(0, Number(value) || 0))

  const setCreditOperation = (user, operation) => { user._creditOperation = operation }

  const setCreditAmount = (user, amount) => { user._creditAmount = amount }

  const isCreditAdjustmentValid = user => Number.isFinite(Number(user?._creditAmount)) && Number(user._creditAmount) > 0

  const previewUserCredits = user => {
    const current = Math.max(0, Number(user?.credits) || 0)
    if (!isCreditAdjustmentValid(user)) return current
    const amount = Math.floor(Number(user._creditAmount))
    return user._creditOperation === 'subtract' ? Math.max(0, current - amount) : current + amount
  }

  const resourceDashboard = ref(null)

  const resourceDashboardLoading = ref(false)

  const resourceDashboardError = ref('')

  const desktopUsage = ref(null)
  const desktopUsageStatus = ref('loading')

  const resourceRange = ref('24h')

  const resourceRangeOptions = [
    { value: '24h', label: '24 小时' },
    { value: '7d', label: '7 天' },
    { value: '30d', label: '30 天' },
  ]

  const formatResourceNumber = value => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format(Number(value) || 0)

  const formatResourceMoney = value => `¥${(Number(value || 0) / 100).toFixed(2)}`

  const formatResourceDate = value => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '--'

  async function fetchDesktopUsage() {
    desktopUsageStatus.value = 'loading'
    try {
      const result = await api.request('GET', '/api/desktop-studio/usage/totals')
      if (!result?.ok || !Number.isSafeInteger(result.installs) || !Number.isSafeInteger(result.tasks)) {
        throw new Error('桌面端统计数据无效')
      }
      desktopUsage.value = { installs: result.installs, tasks: result.tasks }
      desktopUsageStatus.value = 'ready'
    } catch {
      desktopUsage.value = null
      desktopUsageStatus.value = 'unavailable'
    }
  }

  const fetchResourceDashboard = async () => {
    resourceDashboardLoading.value = true
    resourceDashboardError.value = ''
    try {
      const result = await api.request('GET', `/api/admin/resource-dashboard?range=${encodeURIComponent(resourceRange.value)}`)
      if (!result?.ok) throw new Error(result?.error || '接口未返回有效数据')
      resourceDashboard.value = result
    } catch (error) {
      resourceDashboardError.value = error?.message || error?.error || '资源仪表盘加载失败'
    } finally {
      resourceDashboardLoading.value = false
    }
  }

  const resourceMetricCards = computed(() => {
    const summary = resourceDashboard.value?.summary || {}
    return [
      { key: 'activeUsers', label: '活跃用户', value: formatResourceNumber(summary.activeUsers), note: '在选定时间内产生过行为', tone: 'blue' },
      { key: 'generatedOutputs', label: '生成输出', value: formatResourceNumber(summary.generatedOutputs), note: `图片 ${formatResourceNumber(summary.imageGeneratedOutputs)} · 视频 ${formatResourceNumber(summary.videoGeneratedOutputs)}`, tone: 'cyan' },
      { key: 'consumedCredits', label: '积分消耗', value: formatResourceNumber(summary.consumedCredits), note: `${formatResourceNumber(summary.failedJobs)} 个失败任务未计入输出`, tone: 'orange' },
      { key: 'rechargeFen', label: '充值金额', value: formatResourceMoney(summary.rechargeFen), note: `${formatResourceNumber(summary.rechargeOrders)} 笔已支付订单`, tone: 'green' },
    ]
  })

  const resourceTrendPoints = key => {
    const series = resourceDashboard.value?.series || []
    if (!series.length) return ''
    const values = series.map(item => Number(item[key]) || 0)
    const max = Math.max(1, ...values)
    return values.map((value, index) => {
      const x = series.length === 1 ? 430 : index / (series.length - 1) * 860
      const y = 194 - value / max * 176
      return `${x.toFixed(2)},${y.toFixed(2)}`
    }).join(' ')
  }

  const resourceBarHeight = (value, key) => {
    const values = (resourceDashboard.value?.series || []).map(item => Number(item[key]) || 0)
    const max = Math.max(1, ...values)
    return Math.max(8, Math.round((Number(value) || 0) / max * 100))
  }

  const benefitTier = ref('free')

  const emptyTierBenefits = () => ({ label: '', dailyFree: {}, monthlyFree: {}, features: {} })

  const membershipBenefits = reactive({ features: {}, workflows: {}, tiers: { free: emptyTierBenefits(), member: emptyTierBenefits() }, channelDailyFree: { free: {}, member: {} } })

  const MONTHLY_WORKFLOWS = ['qwen_layer']

  const monthlyWorkflowKeys = computed(() => Object.keys(membershipBenefits.workflows || {}).filter(key => MONTHLY_WORKFLOWS.includes(key)))

  const dailyWorkflowKeys = computed(() => Object.keys(membershipBenefits.workflows || {}).filter(key => !MONTHLY_WORKFLOWS.includes(key)))

  const benefitsMsg = ref('')

  const lastGeneratedRedeemCodes = ref([])

  const redeemMsg = ref('')

  const voucherTab = ref('campaigns')

  const voucherEntrypoints = ref(['web', 'rpa', 'agent', 'api'])

  const voucherTemplates = ref([])

  const voucherCampaigns = ref([])

  const voucherRedemptions = ref([])

  const voucherCampaignFilters = reactive({ q: '', status: '', entrypoint: '' })

  const voucherCampaignPage = ref(1)

  const voucherCampaignLimit = 12

  const voucherCampaignTotal = ref(0)

  const voucherCampaignTotalPages = ref(1)

  const voucherCampaignStats = reactive({ issued: 0, redeemed: 0, users: 0 })

  const voucherRedemptionFilters = reactive({ userId: '', entrypoint: '' })

  const voucherRedemptionPage = ref(1)

  const voucherRedemptionLimit = 15

  const voucherRedemptionTotal = ref(0)

  const voucherRedemptionTotalPages = ref(1)

  const showVoucherCampaignDialog = ref(false)

  const showVoucherTemplateDialog = ref(false)

  const voucherCampaignDialogMode = ref('create')

  const voucherSaving = ref(false)

  const voucherDetailCampaign = ref(null)

  const voucherCampaignCodes = ref([])

  const voucherCampaignCodeTotal = ref(0)

  const voucherCampaignForm = reactive({
    id: '',
    name: '',
    templateId: '',
    count: 20,
    prefix: 'WX',
    maxRedemptions: 1,
    expiresAt: '',
    boundUserId: '',
    note: '',
    skuCode: '',
    skuType: '',
    salePriceYuan: 0,
    commissionable: false,
    allowedEntrypoints: { web: true, rpa: false, agent: false, api: false },
  })

  const voucherTemplateForm = reactive({
    id: '',
    kind: 'mixed',
    name: '',
    description: '',
    credits: 0,
    membershipTier: '',
    membershipDays: 30,
    status: 'active',
    quotaBonus: {},
    modelQuotaBonus: {},
    legacyModelQuotaBonus: {},
    timesCardEnabled: false,
    timesCardCount: 50,
    timesCardValidDays: 60,
    timesCardSkuCode: 'times_50_1k',
    timesCardModelId: 'image2',
    timesCardResolution: '1K',
    timesCardMaxDurationSeconds: 0,
  })

  const voucherModelMenuOpen = ref(false)

  const billingPolicySaving = ref(false)

  const billingPolicyForm = reactive({
    modelIds: ['image2'],
    resolutionKeys: ['1K'],
    image2Qualities: ['low', 'default'],
    excludedOperationsText: 'ai-edit, bbox-edit, upscale_4k, layer-decompose, video-generate, prompt-analysis',
  })

  const voucherModelResolutions = ['1K', '2K', '4K']

  const voucherToolWorkflowIds = new Set(['chat', 'image_to_prompt', 'sam3_segment', 'qwen_layer'])

  const voucherToolWorkflows = computed(() => Object.entries(membershipBenefits.workflows || {}).filter(([id]) => voucherToolWorkflowIds.has(id)))

  const voucherModelLabel = id => {
    if (id === 'image2') return 'GPT-Image2'
    if (id === 'nano-banana-2') return 'Nano Banana 2'
    return models.value[id]?.label || models.value[id]?.name || id
  }

  const voucherSelectableModels = computed(() => publicModelOrder.value
    .filter(id => models.value[id]?.active !== false && models.value[id]?.role !== 'video-generate')
    .map(id => ({ id, label: voucherModelLabel(id) })))

  const voucherTimesCardModelOptions = computed(() => {
    const currentId = String(voucherTemplateForm.timesCardModelId || '')
    const ids = ['image2', ...publicModelOrder.value, currentId]
    return [...new Set(ids)]
      .filter(id => id && (id === currentId || id === 'image2' || (models.value[id]?.active !== false && ['generate', 'video-generate'].includes(models.value[id]?.role || 'generate'))))
      .map(id => ({ id, label: voucherModelLabel(id) + (id === currentId && models.value[id]?.active === false ? '（已下线，仅兼容编辑）' : ''), role: models.value[id]?.role || 'generate' }))
  })

  const voucherTimesCardModel = computed(() => models.value[voucherTemplateForm.timesCardModelId] || {})

  const voucherTimesCardIsVideo = computed(() => voucherTimesCardModel.value.role === 'video-generate')

  const voucherTimesCardResolutionOptions = computed(() => voucherTimesCardIsVideo.value
    ? normalizeVideoResolutionList(voucherTimesCardModel.value.videoCapabilities?.resolutions, [])
    : supportedImageResolutions(voucherTimesCardModel.value, ['1K', '2K', '4K']))

  const voucherTimesCardDurationOptions = computed(() => {
    if (!voucherTimesCardIsVideo.value) return []
    return editableVideoDurationOptions(voucherTimesCardModel.value)
  })

  function syncVoucherTimesCardCapabilities() {
    const resolutions = voucherTimesCardResolutionOptions.value
    if (!resolutions.includes(voucherTemplateForm.timesCardResolution)) voucherTemplateForm.timesCardResolution = resolutions[0] || ''
    if (voucherTimesCardIsVideo.value) {
      const durations = voucherTimesCardDurationOptions.value
      if (!durations.includes(Number(voucherTemplateForm.timesCardMaxDurationSeconds))) voucherTemplateForm.timesCardMaxDurationSeconds = durations[0] || 0
    } else {
      voucherTemplateForm.timesCardMaxDurationSeconds = 0
    }
  }

  function setVoucherTemplateKind(kind) {
    voucherTemplateForm.kind = ['points', 'times', 'mixed'].includes(kind) ? kind : 'mixed'
    if (voucherTemplateForm.kind === 'points') voucherTemplateForm.timesCardEnabled = false
    if (voucherTemplateForm.kind === 'times') {
      voucherTemplateForm.timesCardEnabled = true
      voucherTemplateForm.membershipTier = ''
    }
    voucherModelMenuOpen.value = false
    syncVoucherTimesCardCapabilities()
  }

  const voucherUnselectedModels = computed(() => voucherSelectableModels.value
    .filter(model => voucherTemplateForm.modelQuotaBonus[model.id] === undefined))

  const voucherSelectedModelQuotas = computed(() => {
    const selected = voucherTemplateForm.modelQuotaBonus || {}
    const orderedIds = [
      ...publicModelOrder.value.filter(id => selected[id] !== undefined),
      ...Object.keys(selected).filter(id => !publicModelOrder.value.includes(id)),
    ]
    return orderedIds.map(id => ({ id, label: voucherModelLabel(id) }))
  })

  const activeVoucherTemplates = computed(() => voucherTemplates.value.filter(item => item.status === 'active'))

  const selectedVoucherTemplate = computed(() => voucherTemplates.value.find(item => item.id === voucherCampaignForm.templateId) || null)

  watch(userSearch, () => { fetchUsers(true) })

  const showCreateUser = ref(false)

  const createForm = reactive({ email: '', name: '', password: '', credits: 0, isAdmin: false })

  const createMsg = ref(null)

  const userDateFrom = ref('')

  const userDateTo = ref('')

  const expandedUserBenefits = reactive({})

  const initUserFeatureOverrides = (user = {}) => {
    const current = user.effectiveMembership?.features || {}
    const overrides = user.featureOverrides || {}
    const result = {}
    for (const key of Object.keys(membershipBenefits.features || {})) result[key] = Boolean(overrides[key] ?? current[key])
    return result
  }

  const initUserQuotaBonus = (user = {}) => {
    const bonus = user.quotaBonus || {}
    const result = {}
    for (const key of Object.keys(membershipBenefits.workflows || {})) result[key] = Number(bonus[key] || 0)
    return result
  }

  const fetchUsers = async (resetPage = false) => {
    if (resetPage) userPage.value = 1
    loadingUsers.value = true
    userMsg.value = null
    try {
      const hasSearch = userSearch.value.trim()
      const params = hasSearch ? '?limit=1000' : '?page=' + userPage.value + '&limit=5'
      const r = await api.request('GET', '/api/admin/users' + params)
      let list = (r.users || []).map(u => ({ ...u, _creditAmount: '', _creditOperation: 'add', _changed: false, _editPwd: '', _membershipExpiresAt: u.membership?.expiresAt ? u.membership.expiresAt.slice(0, 10) : '', _featureOverrides: initUserFeatureOverrides(u), _quotaBonus: initUserQuotaBonus(u) }))
      if (hasSearch) {
        const q = userSearch.value.trim().toLowerCase()
        list = list.filter(u => (u.name || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q))
      }
      adminUsers.value = list
      userTotal.value = r.total || 0
      userTotalPages.value = hasSearch ? 1 : (r.totalPages || 1)
    } catch (e) {
      userMsg.value = { ok: false, text: '加载失败: ' + (e.message || e.error || '未知') }
    } finally {
      loadingUsers.value = false
    }
  }

  const cancelCreateUser = () => {
    showCreateUser.value = false
    createForm.email = ''; createForm.name = ''; createForm.password = ''; createForm.credits = 0; createForm.isAdmin = false
    createMsg.value = null
  }

  const submitCreateUser = async () => {
    if (!createForm.email.trim()) { createMsg.value = { ok: false, text: '邮箱不能为空' }; return }
    createMsg.value = { ok: false, text: '创建中...' }
    try {
      const r = await api.request('POST', '/api/admin/users', {
        email: createForm.email.trim(),
        name: createForm.name.trim() || undefined,
        password: createForm.password || undefined,
        credits: createForm.credits || 0,
        roles: createForm.isAdmin ? ['user', 'admin'] : ['user'],
      })
      if (r.ok) {
        adminUsers.value.push(r.user)
        cancelCreateUser()
        createMsg.value = { ok: true, text: '创建成功' }
        setTimeout(() => createMsg.value = null, 2000)
      }
    } catch (e) {
      createMsg.value = { ok: false, text: '创建失败: ' + (e.message || e.error || '未知') }
    }
  }

  const exportUsers = async () => {
    try {
      const r = await api.request('GET', '/api/admin/users/export')
      const blob = new Blob([JSON.stringify(r.users, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = 'users-export.json'; a.click()
      URL.revokeObjectURL(url)
      userMsg.value = { ok: true, text: '导出成功' }
      setTimeout(() => { if (userMsg.value?.text === '导出成功') userMsg.value = null }, 2000)
    } catch (e) {
      userMsg.value = { ok: false, text: '导出失败: ' + (e.message || '未知') }
    }
  }

  const applyUserCreditAdjustment = async (u) => {
    if (!isCreditAdjustmentValid(u)) {
      userMsg.value = { ok: false, text: '请输入大于 0 的调整数量' }
      return
    }
    const amount = Math.floor(Number(u._creditAmount))
    const nextCredits = previewUserCredits(u)
    const operationLabel = u._creditOperation === 'subtract' ? '扣减' : '充值'
    if (!await window.$dialog({ title: `确认${operationLabel}`, message: `将为 ${u.name || u.email} ${operationLabel} ${formatAdminCredits(amount)} 积分，调整后余额为 ${formatAdminCredits(nextCredits)}。`, type: u._creditOperation === 'subtract' ? 'warning' : 'confirm', confirmText: `确认${operationLabel}` })) return
    try {
      await api.request('POST', '/api/admin/users/' + u.id + '/credits', { credits: nextCredits })
      u.credits = nextCredits
      u.billingOverview = { ...(u.billingOverview || {}), permanentCredits: nextCredits }
      u._creditAmount = ''
      u._changed = true
      userMsg.value = { ok: true, text: `${operationLabel}${formatAdminCredits(amount)} 积分成功` }
      setTimeout(() => { u._changed = false; userMsg.value = null }, 2000)
    } catch (e) {
      userMsg.value = { ok: false, text: '更新失败: ' + (e.message || '未知') }
    }
  }

  const updateUserPassword = async (u) => {
    const pwd = u._editPwd
    if (!pwd || pwd.length < 6) {
      userMsg.value = { ok: false, text: '密码至少6位' }
      return
    }
    if (!await window.$dialog({ title: '修改密码', message: '确定修改用户 ' + (u.email || u.name) + ' 的密码？', type: 'confirm', confirmText: '修改' })) return
    try {
      await api.request('POST', '/api/admin/users/' + u.id + '/password', { password: pwd })
      u._editPwd = ''
      u._changed = true
      userMsg.value = { ok: true, text: '密码已更新' }
      setTimeout(() => { u._changed = false; userMsg.value = null }, 2000)
    } catch (e) {
      userMsg.value = { ok: false, text: '更新失败: ' + (e.message || '未知') }
    }
  }

  const makeAdmin = async (u) => {
    try {
      const roles = [...new Set([...u.roles, 'admin'])]
      await api.request('POST', '/api/admin/users/' + u.id + '/roles', { roles })
      u.roles = roles
      u._changed = true
      userMsg.value = { ok: true, text: u.name + ' 已设为管理员' }
      setTimeout(() => { u._changed = false; userMsg.value = null }, 2000)
    } catch (e) {
      userMsg.value = { ok: false, text: '操作失败: ' + (e.message || '未知') }
    }
  }

  const removeAdmin = async (u) => {
    try {
      const roles = u.roles.filter(r => r !== 'admin')
      await api.request('POST', '/api/admin/users/' + u.id + '/roles', { roles })
      u.roles = roles
      u._changed = true
      userMsg.value = { ok: true, text: u.name + ' 管理员权限已移除' }
    } catch (e) { console.error('[REMOVE_ADMIN]', e) }
  }

  const setUserTier = async (u, tier) => {
    try {
      const expiresAt = u._membershipExpiresAt ? new Date(u._membershipExpiresAt + 'T23:59:59+08:00').toISOString() : null
      const r = await api.request('POST', '/api/admin/users/' + u.id + '/membership', { tier, expiresAt, status: 'active' })
      u.membership = r.membership
      u.effectiveMembership = r.effective
      u.roles = r.roles || u.roles
      u._featureOverrides = initUserFeatureOverrides(u)
      u._quotaBonus = initUserQuotaBonus(u)
      userMsg.value = { ok: true, text: u.name + ' 已设为 ' + tierLabel(tier) }
      setTimeout(() => { u._changed = false; userMsg.value = null }, 2000)
    } catch (e) {
      userMsg.value = { ok: false, text: '操作失败: ' + (e.message || '未知') }
    }
  }

  const importUsers = async event => {
    const file = event?.target?.files?.[0]
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text())
      const users = Array.isArray(parsed) ? parsed : parsed?.users
      if (!Array.isArray(users) || !users.length) throw new Error('文件应为用户数组或包含 users 数组的 JSON')
      if (!await window.$dialog({ title: '导入用户资料', message: `将导入 ${users.length} 条用户资料。没有原密码的账户首次登录前需要通过邮箱重置密码。确定继续吗？`, type: 'confirm', confirmText: '导入' })) return
      const result = await api.request('POST', '/api/admin/users/import', { users })
      userMsg.value = { ok: true, text: `导入完成：${result.imported || 0} 个账户，${result.skipped || 0} 条跳过；${result.passwordResetRequired || 0} 个需重置密码` }
      await fetchUsers()
    } catch (error) {
      userMsg.value = { ok: false, text: '导入失败：' + (error.message || error.error || '文件格式不正确') }
    } finally {
      if (event?.target) event.target.value = ''
    }
  }

  const saveUserBenefits = async (u) => {
    try {
      const tier = u.effectiveMembership?.tier === 'member' ? 'member' : 'free'
      const expiresAt = u._membershipExpiresAt ? new Date(u._membershipExpiresAt + 'T23:59:59+08:00').toISOString() : (u.membership?.expiresAt || null)
      const quotaBonus = {}
      for (const key of Object.keys(membershipBenefits.workflows || {})) quotaBonus[key] = Math.max(0, Number(u._quotaBonus?.[key] || 0))
      const r = await api.request('POST', '/api/admin/users/' + u.id + '/membership', { tier, expiresAt, status: u.membership?.status || 'active', quotaBonus })
      u.membership = r.membership
      u.effectiveMembership = r.effective
      u.roles = r.roles || u.roles
      u.quotaBonus = quotaBonus
      u._changed = true
      userMsg.value = { ok: true, text: '个人权益已保存' }
      setTimeout(() => { u._changed = false; userMsg.value = null }, 2000)
    } catch (e) {
      userMsg.value = { ok: false, text: '权益保存失败: ' + (e.message || '未知') }
    }
  }

  const fetchMembershipBenefits = async () => {
    try {
      const r = await api.request('GET', '/api/admin/membership-benefits')
      Object.assign(membershipBenefits, r.benefits || {})
      ensureMembershipBenefitShape()
      syncRedeemBenefitFields()
    } catch (e) {
      benefitsMsg.value = '加载权益失败'
    }
  }

  function ensureMembershipBenefitShape() {
    membershipBenefits.channelDailyFree ||= { free: {}, member: {} }
    for (const tier of tierKeys) {
      membershipBenefits.channelDailyFree[tier] ||= {}
      membershipBenefits.tiers[tier] ||= { label: tier, dailyFree: {}, monthlyFree: {}, features: {} }
      membershipBenefits.tiers[tier].dailyFree ||= {}
      membershipBenefits.tiers[tier].monthlyFree ||= {}
      membershipBenefits.tiers[tier].features ||= {}
      for (const key of Object.keys(membershipBenefits.workflows || {})) {
        if (MONTHLY_WORKFLOWS.includes(key)) {
          membershipBenefits.tiers[tier].monthlyFree[key] = Number(membershipBenefits.tiers[tier].monthlyFree[key] ?? membershipBenefits.tiers[tier].dailyFree[key] ?? 0)
          membershipBenefits.tiers[tier].dailyFree[key] = 0
        } else {
          membershipBenefits.tiers[tier].dailyFree[key] = Number(membershipBenefits.tiers[tier].dailyFree[key] ?? 0)
          membershipBenefits.tiers[tier].monthlyFree[key] = 0
        }
      }
    }
  }

  const syncRedeemBenefitFields = () => {
    for (const user of adminUsers.value) {
      for (const key of Object.keys(membershipBenefits.features || {})) {
        if (!user._featureOverrides) user._featureOverrides = {}
        if (!(key in user._featureOverrides)) user._featureOverrides[key] = Boolean(user.effectiveMembership?.features?.[key])
      }
      for (const key of Object.keys(membershipBenefits.workflows || {})) {
        if (!user._quotaBonus) user._quotaBonus = {}
        if (!(key in user._quotaBonus)) user._quotaBonus[key] = Number(user.quotaBonus?.[key] || 0)
      }
    }
  }

  const saveMembershipBenefits = async () => {
    benefitsMsg.value = '保存中...'
    try {
      ensureMembershipBenefitShape()
      const r = await api.request('POST', '/api/admin/membership-benefits', { benefits: membershipBenefits })
      Object.assign(membershipBenefits, r.benefits || {})
      ensureMembershipBenefitShape()
      benefitsMsg.value = '已保存'
      setTimeout(() => { benefitsMsg.value = '' }, 2000)
    } catch (e) {
      benefitsMsg.value = '保存失败: ' + (e.message || '未知')
    }
  }

  const voucherEntrypointLabel = entrypoint => ({ web: '网站', rpa: 'RPA', agent: 'Agent', api: '开放 API' }[entrypoint] || entrypoint || '未知')

  const voucherStatusLabel = status => ({ active: '启用中', paused: '已暂停', disabled: '已停用' }[status] || status || '未知')

  const resetVoucherCampaignForm = () => {
    Object.assign(voucherCampaignForm, {
      id: '',
      name: '',
      templateId: activeVoucherTemplates.value[0]?.id || '',
      count: 20,
      prefix: 'WX',
      maxRedemptions: 1,
      expiresAt: '',
      boundUserId: '',
      note: '',
      skuCode: '',
      skuType: '',
      salePriceYuan: 0,
      commissionable: false,
      allowedEntrypoints: { web: true, rpa: false, agent: false, api: false },
    })
  }

  const resetVoucherTemplateForm = template => {
    const grant = template?.grant || {}
    const quotaBonus = {}
    for (const workflow of voucherToolWorkflowIds) {
      quotaBonus[workflow] = Number(grant.quotaBonus?.[workflow] || 0)
    }
    const modelQuotaBonus = {}
    const legacyModelQuotaBonus = {}
    for (const [key, value] of Object.entries(grant.quotaBonus || {})) {
      if (!key.startsWith('channel:')) continue
      const channelKey = key.slice(8)
      const resolutionMatch = channelKey.match(/^(.*):(1K|2K|4K)$/i)
      const modelId = resolutionMatch ? resolutionMatch[1] : channelKey
      modelQuotaBonus[modelId] ||= Object.fromEntries(voucherModelResolutions.map(resolution => [resolution, 0]))
      if (resolutionMatch) modelQuotaBonus[modelId][resolutionMatch[2].toUpperCase()] = Number(value || 0)
      else legacyModelQuotaBonus[modelId] = Number(value || 0)
    }
    Object.assign(voucherTemplateForm, {
      id: template?.id || '',
      kind: ['points', 'times', 'mixed'].includes(template?.kind)
        ? template.kind
        : (Number(grant.timesCard?.count || 0) > 0
            ? (Number(grant.credits || 0) > 0 || grant.membershipTier === 'member' || Object.keys(grant.quotaBonus || {}).length ? 'mixed' : 'times')
            : (Number(grant.credits || 0) > 0 && grant.membershipTier !== 'member' && !Object.keys(grant.quotaBonus || {}).length ? 'points' : 'mixed')),
      name: template?.name || '',
      description: template?.description || '',
      credits: Number(grant.credits || 0),
      membershipTier: grant.membershipTier === 'member' ? 'member' : '',
      membershipDays: Number(grant.membershipDays ?? 30),
      status: template?.status || 'active',
      quotaBonus,
      modelQuotaBonus,
      legacyModelQuotaBonus,
      timesCardEnabled: Number(grant.timesCard?.count || 0) > 0,
      timesCardCount: Number(grant.timesCard?.count || 50),
      timesCardValidDays: Number(grant.timesCard?.validDays || 60),
      timesCardSkuCode: String(grant.timesCard?.skuCode || 'times_50_1k'),
      timesCardModelId: String(grant.timesCard?.modelIds?.[0] || 'image2'),
      timesCardResolution: String(grant.timesCard?.resolutionKeys?.[0] || '1K'),
      timesCardMaxDurationSeconds: Number(grant.timesCard?.maxDurationSeconds || 0),
    })
    if (voucherTemplateForm.kind === 'times') voucherTemplateForm.timesCardEnabled = true
    syncVoucherTimesCardCapabilities()
    voucherModelMenuOpen.value = false
  }

  const fetchVoucherTemplates = async () => {
    try {
      const r = await api.request('GET', '/api/admin/voucher-templates?includeArchived=true')
      voucherTemplates.value = r.templates || []
      if (!voucherCampaignForm.templateId && activeVoucherTemplates.value.length) {
        voucherCampaignForm.templateId = activeVoucherTemplates.value[0].id
      }
    } catch (e) {
      redeemMsg.value = '加载权益模板失败: ' + (e.message || '未知')
    }
  }

  const fetchBillingPolicy = async () => {
    try {
      const result = await api.request('GET', '/api/admin/billing-policy')
      const policy = result.timesCardPolicy || {}
      billingPolicyForm.modelIds = [...(policy.modelIds || ['image2'])]
      billingPolicyForm.resolutionKeys = [...(policy.resolutionKeys || ['1K'])]
      billingPolicyForm.image2Qualities = [...(policy.qualityByModel?.image2 || ['low', 'default'])]
      billingPolicyForm.excludedOperationsText = (policy.excludedOperations || []).join(', ')
    } catch (error) {
      redeemMsg.value = '加载次数卡规则失败: ' + (error.message || '未知')
    }
  }

  const saveBillingPolicy = async () => {
    if (billingPolicySaving.value) return
    billingPolicySaving.value = true
    try {
      await api.request('POST', '/api/admin/billing-policy', {
        timesCardPolicy: {
          modelIds: billingPolicyForm.modelIds,
          pricingFeatures: ['text-to-image', 'image-to-image'],
          resolutionKeys: billingPolicyForm.resolutionKeys,
          qualityByModel: { image2: billingPolicyForm.image2Qualities },
          excludedOperations: billingPolicyForm.excludedOperationsText.split(/[,，\n]/).map(item => item.trim()).filter(Boolean),
        },
      })
      redeemMsg.value = '次数卡规则已保存，后续预估与实际结算立即使用同一规则'
    } catch (error) {
      redeemMsg.value = '保存次数卡规则失败: ' + (error.message || '未知')
    } finally {
      billingPolicySaving.value = false
    }
  }

  const fetchVoucherCampaigns = async (resetPage = false) => {
    try {
      if (resetPage) voucherCampaignPage.value = 1
      const params = new URLSearchParams({ page: String(voucherCampaignPage.value), limit: String(voucherCampaignLimit) })
      if (voucherCampaignFilters.q) params.set('q', voucherCampaignFilters.q)
      if (voucherCampaignFilters.status) params.set('status', voucherCampaignFilters.status)
      if (voucherCampaignFilters.entrypoint) params.set('entrypoint', voucherCampaignFilters.entrypoint)
      const r = await api.request('GET', '/api/admin/voucher-campaigns?' + params.toString())
      voucherCampaigns.value = r.campaigns || []
      voucherCampaignTotal.value = Number(r.total || 0)
      voucherCampaignTotalPages.value = Number(r.totalPages || 1)
      if (Array.isArray(r.entrypoints) && r.entrypoints.length) voucherEntrypoints.value = r.entrypoints
      const fallbackStats = voucherCampaigns.value.reduce((stats, item) => {
        stats.issued += Number(item.stats?.issued || 0)
        stats.redeemed += Number(item.stats?.redeemed || 0)
        stats.users += Number(item.stats?.users || 0)
        return stats
      }, { issued: 0, redeemed: 0, users: 0 })
      Object.assign(voucherCampaignStats, r.stats || fallbackStats)
    } catch (e) {
      redeemMsg.value = '加载发放批次失败: ' + (e.message || '未知')
    }
  }

  const fetchVoucherRedemptions = async (resetPage = false) => {
    try {
      if (resetPage) voucherRedemptionPage.value = 1
      const params = new URLSearchParams({ page: String(voucherRedemptionPage.value), limit: String(voucherRedemptionLimit) })
      if (voucherRedemptionFilters.userId) params.set('userId', voucherRedemptionFilters.userId)
      if (voucherRedemptionFilters.entrypoint) params.set('entrypoint', voucherRedemptionFilters.entrypoint)
      const r = await api.request('GET', '/api/admin/voucher-redemptions?' + params.toString())
      voucherRedemptions.value = r.records || []
      voucherRedemptionTotal.value = Number(r.total || 0)
      voucherRedemptionTotalPages.value = Number(r.totalPages || 1)
    } catch (e) {
      redeemMsg.value = '加载兑换流水失败: ' + (e.message || '未知')
    }
  }

  const formatRedeemGrant = (grant = {}) => {
    const parts = []
    if (grant.credits) parts.push(grant.credits + ' 积分')
    if (grant.membershipTier === 'member') parts.push('会员' + (grant.membershipDays ? ` ${grant.membershipDays} 天` : '（长期）'))
    if (Number(grant.timesCard?.count || 0) > 0) {
      const modelId = grant.timesCard.modelIds?.[0] || 'image2'
      const resolution = grant.timesCard.resolutionKeys?.[0] || '1K'
      const duration = Number(grant.timesCard.maxDurationSeconds || 0)
      parts.push(`${voucherModelLabel(modelId)} ${grant.timesCard.count} 次 / ${resolution}${duration ? ` / 最长 ${duration} 秒` : ''} / ${grant.timesCard.validDays || 60} 天`)
    }
    const quotas = Object.entries(grant.quotaBonus || {}).filter(([, value]) => Number(value || 0) > 0)
    if (quotas.length) {
      parts.push(quotas.map(([key, value]) => {
        if (key.startsWith('channel:')) {
          const channelKey = key.slice(8)
          const resolutionMatch = channelKey.match(/^(.*):(1K|2K|4K)$/i)
          const modelId = resolutionMatch ? resolutionMatch[1] : channelKey
          return `${voucherModelLabel(modelId)}${resolutionMatch ? ` ${resolutionMatch[2].toUpperCase()}` : ' 通用'} ${value}次`
        }
        return `${membershipBenefits.workflows?.[key] || key} ${value}次`
      }).join('、'))
    }
    return parts.join(' / ') || '无权益'
  }

  const selectVoucherModelQuota = id => {
    if (!id || voucherTemplateForm.modelQuotaBonus[id] !== undefined) return
    voucherTemplateForm.modelQuotaBonus[id] = Object.fromEntries(voucherModelResolutions.map(resolution => [resolution, 0]))
    voucherModelMenuOpen.value = false
  }

  const removeVoucherModelQuota = id => {
    delete voucherTemplateForm.modelQuotaBonus[id]
    delete voucherTemplateForm.legacyModelQuotaBonus[id]
  }

  const openVoucherCampaignDialog = async () => {
    if (!voucherTemplates.value.length) await fetchVoucherTemplates()
    resetVoucherCampaignForm()
    voucherCampaignDialogMode.value = 'create'
    showVoucherCampaignDialog.value = true
  }

  const openAppendVoucherDialog = campaign => {
    Object.assign(voucherCampaignForm, { id: campaign.id, name: campaign.name, count: 20 })
    voucherCampaignDialogMode.value = 'append'
    showVoucherCampaignDialog.value = true
  }

  const saveVoucherCampaign = async () => {
    if (voucherSaving.value) return
    const count = Math.min(500, Math.max(1, Number(voucherCampaignForm.count || 1)))
    voucherSaving.value = true
    redeemMsg.value = voucherCampaignDialogMode.value === 'append' ? '正在追加卡密...' : '正在创建批次...'
    try {
      let r
      if (voucherCampaignDialogMode.value === 'append') {
        r = await api.request('POST', `/api/admin/voucher-campaigns/${voucherCampaignForm.id}/generate`, { count })
      } else {
        const name = voucherCampaignForm.name.trim()
        if (!name) throw new Error('请填写批次名称')
        if (!voucherCampaignForm.templateId) throw new Error('请选择权益模板')
        const allowedEntrypoints = Object.entries(voucherCampaignForm.allowedEntrypoints)
          .filter(([, enabled]) => enabled)
          .map(([entry]) => entry)
        if (!allowedEntrypoints.length) throw new Error('至少选择一个兑换入口')
        if (voucherCampaignForm.commissionable) {
          if (!voucherCampaignForm.skuCode.trim()) throw new Error('可分佣批次必须填写 SKU 编码')
          if (!voucherCampaignForm.skuType) throw new Error('可分佣批次必须选择商品类型')
          if (!(Number(voucherCampaignForm.salePriceYuan) > 0)) throw new Error('可分佣批次必须填写销售面额')
        }
        r = await api.request('POST', '/api/admin/voucher-campaigns', {
          name,
          templateId: voucherCampaignForm.templateId,
          count,
          prefix: voucherCampaignForm.prefix,
          maxRedemptions: Math.max(1, Number(voucherCampaignForm.maxRedemptions || 1)),
          expiresAt: voucherCampaignForm.expiresAt ? new Date(voucherCampaignForm.expiresAt + 'T23:59:59+08:00').toISOString() : null,
          boundUserId: voucherCampaignForm.boundUserId.trim(),
          note: voucherCampaignForm.note.trim(),
          skuCode: voucherCampaignForm.skuCode.trim(),
          skuType: voucherCampaignForm.skuType,
          salePriceFen: Math.round(Number(voucherCampaignForm.salePriceYuan || 0) * 100),
          commissionable: voucherCampaignForm.commissionable === true,
          allowedEntrypoints,
        })
      }
      lastGeneratedRedeemCodes.value = (r.codes || []).filter(item => item.code)
      showVoucherCampaignDialog.value = false
      redeemMsg.value = `已生成 ${lastGeneratedRedeemCodes.value.length} 张卡密，原文仅本次可见`
      await fetchVoucherCampaigns(true)
    } catch (e) {
      redeemMsg.value = (voucherCampaignDialogMode.value === 'append' ? '追加失败: ' : '创建失败: ') + (e.message || '未知')
    } finally {
      voucherSaving.value = false
    }
  }

  const openVoucherTemplateDialog = async template => {
    if (!publicModelOrder.value.length) await reloadAdminModels()
    resetVoucherTemplateForm(template)
    voucherModelMenuOpen.value = false
    showVoucherTemplateDialog.value = true
  }

  const saveVoucherTemplate = async () => {
    if (voucherSaving.value) return
    if (!voucherTemplateForm.name.trim()) {
      redeemMsg.value = '请填写模板名称'
      return
    }
    voucherSaving.value = true
    try {
      const quotaBonus = Object.fromEntries(
        Object.entries(voucherTemplateForm.quotaBonus || {})
          .map(([key, value]) => [key, Number(value || 0)])
          .filter(([, value]) => value > 0)
      )
      for (const [modelId, resolutions] of Object.entries(voucherTemplateForm.modelQuotaBonus || {})) {
        for (const resolution of voucherModelResolutions) {
          const count = Number(resolutions?.[resolution] || 0)
          if (modelId && count > 0) quotaBonus[`channel:${modelId}:${resolution}`] = count
        }
        const legacyCount = Number(voucherTemplateForm.legacyModelQuotaBonus?.[modelId] || 0)
        if (modelId && legacyCount > 0) quotaBonus[`channel:${modelId}`] = legacyCount
      }
      await api.request('POST', '/api/admin/voucher-templates', {
        id: voucherTemplateForm.id || undefined,
        kind: voucherTemplateForm.kind,
        name: voucherTemplateForm.name.trim(),
        description: voucherTemplateForm.description.trim(),
        status: voucherTemplateForm.status,
        grant: {
          credits: voucherTemplateForm.kind === 'times' ? 0 : Math.max(0, Number(voucherTemplateForm.credits || 0)),
          membershipTier: voucherTemplateForm.kind === 'mixed' ? voucherTemplateForm.membershipTier : '',
          membershipDays: voucherTemplateForm.kind === 'mixed' && voucherTemplateForm.membershipTier === 'member' ? Math.max(0, Number(voucherTemplateForm.membershipDays || 0)) : 0,
          quotaBonus: voucherTemplateForm.kind === 'mixed' ? quotaBonus : {},
          timesCard: voucherTemplateForm.kind !== 'points' && voucherTemplateForm.timesCardEnabled
            ? {
                skuCode: voucherTemplateForm.timesCardSkuCode.trim() || 'times_card',
                count: Math.max(1, Number(voucherTemplateForm.timesCardCount || 1)),
                validDays: Math.max(1, Number(voucherTemplateForm.timesCardValidDays || 60)),
                modelIds: [voucherTemplateForm.timesCardModelId],
                resolutionKeys: [voucherTemplateForm.timesCardResolution],
                maxDurationSeconds: voucherTimesCardIsVideo.value ? Math.max(1, Number(voucherTemplateForm.timesCardMaxDurationSeconds || 1)) : 0,
              }
            : null,
        },
      })
      voucherModelMenuOpen.value = false
      showVoucherTemplateDialog.value = false
      redeemMsg.value = voucherTemplateForm.id ? '权益模板已更新，新版本不会影响已发行批次' : '权益模板已创建'
      await fetchVoucherTemplates()
    } catch (e) {
      redeemMsg.value = '保存模板失败: ' + (e.message || '未知')
    } finally {
      voucherSaving.value = false
    }
  }

  const setVoucherCampaignStatus = async (campaign, status) => {
    if (status === 'disabled') {
      const confirmed = await window.$dialog({ title: '停用批次', message: `停用“${campaign.name}”后，该批次全部卡密都不能兑换。`, type: 'warning', confirmText: '停用' })
      if (!confirmed) return
    }
    try {
      const r = await api.request('POST', `/api/admin/voucher-campaigns/${campaign.id}/status`, { status })
      Object.assign(campaign, r.campaign || { status })
      redeemMsg.value = `批次已${status === 'active' ? '启用' : status === 'paused' ? '暂停' : '停用'}`
      await fetchVoucherCampaigns()
    } catch (e) {
      redeemMsg.value = '更新批次状态失败: ' + (e.message || '未知')
    }
  }

  const toggleVoucherCampaignStatus = campaign => setVoucherCampaignStatus(campaign, campaign.status === 'active' ? 'paused' : 'active')

  const deleteVoucherCampaign = async campaign => {
    const confirmed = await window.$dialog({
      title: '删除发放批次',
      message: `删除“${campaign.name}”后，它会从列表移除，未兑换卡密立即失效；已兑换流水仍会保留。此操作不可恢复。`,
      type: 'warning',
      confirmText: '确认删除',
    })
    if (!confirmed) return
    try {
      const result = await api.request('DELETE', `/api/admin/voucher-campaigns/${campaign.id}`)
      redeemMsg.value = `批次已删除，${Number(result.disabledCodes || 0)} 张卡密已失效，兑换流水已保留`
      if (voucherDetailCampaign.value?.id === campaign.id) voucherDetailCampaign.value = null
      await fetchVoucherCampaigns(true)
    } catch (e) {
      redeemMsg.value = '删除批次失败: ' + (e.message || '未知')
    }
  }

  const openVoucherDetail = async campaign => {
    voucherDetailCampaign.value = campaign
    voucherCampaignCodes.value = []
    voucherCampaignCodeTotal.value = 0
    try {
      const r = await api.request('GET', `/api/admin/voucher-campaigns/${campaign.id}/codes?limit=500`)
      voucherCampaignCodes.value = r.codes || []
      voucherCampaignCodeTotal.value = Number(r.total || 0)
    } catch (e) {
      redeemMsg.value = '加载批次详情失败: ' + (e.message || '未知')
    }
  }

  function downloadTextFile(content, filename, type = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  function csvCell(value) {
    const text = String(value ?? '')
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text
  }

  const copyGeneratedRedeemCodes = async () => {
    const text = lastGeneratedRedeemCodes.value.map(item => item.code).filter(Boolean).join('\n')
    if (!text) {
      redeemMsg.value = '当前没有刚生成的卡密原文，请先点击“生成卡密”；历史卡密仅保留掩码'
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      redeemMsg.value = `已复制本批 ${lastGeneratedRedeemCodes.value.length} 张卡密`
    } catch (e) {
      redeemMsg.value = '复制失败，请从本批卡密文本框中手动复制'
    }
  }

  const exportRedeemCodes = async (format = 'txt') => {
    redeemMsg.value = '正在导出本批卡密...'
    try {
      const codes = lastGeneratedRedeemCodes.value.filter(item => item.code)
      if (!codes.length) {
        redeemMsg.value = '当前没有刚生成的卡密原文可导出'
        return
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')
      if (format === 'csv') {
        const header = ['卡密', '状态', '已兑/上限', '积分', '有效期', '绑定用户ID', '备注']
        const rows = codes.map(c => [
          c.code,
          c.status,
          `${c.redeemedCount || 0}/${c.maxRedemptions || 1}`,
          c.grant?.credits || 0,
          c.expiresAt ? String(c.expiresAt).slice(0, 10) : '',
          c.boundUserId || '',
          c.note || '',
        ])
        const csv = '\uFEFF' + [header, ...rows].map(row => row.map(csvCell).join(',')).join('\n')
        downloadTextFile(csv, `redeem-codes-${stamp}.csv`, 'text/csv;charset=utf-8')
      } else {
        downloadTextFile(codes.map(c => c.code).join('\n') + '\n', `redeem-codes-${stamp}.txt`)
      }
      redeemMsg.value = `已导出本批 ${codes.length} 条${format.toUpperCase()}`
      setTimeout(() => { if (redeemMsg.value?.startsWith('已导出')) redeemMsg.value = '' }, 2500)
    } catch (e) {
      redeemMsg.value = '导出失败: ' + (e.message || '未知')
    }
  }

  const deleteUser = async (u) => {
    if (!await window.$dialog({ title: '删除用户', message: '确定删除用户 ' + u.email + '？此操作不可撤销！', type: 'warning', confirmText: '删除' })) return
    try {
      await api.request('DELETE', '/api/admin/users/' + u.id)
      adminUsers.value = adminUsers.value.filter(x => x.id !== u.id)
      userMsg.value = { ok: true, text: '用户 ' + u.email + ' 已删除' }
      setTimeout(() => { userMsg.value = null }, 3000)
    } catch (e) {
      userMsg.value = { ok: false, text: '删除失败: ' + (e.message || '未知') }
    }
  }

  const importInput = ref(null)

  const triggerImportInput = () => {
    importInput.value?.click()
  }

  return {
    showCreatePwd, showUserPwd, toggleUserPwd, adminUsers, loadingUsers, userMsg, userSearch,
    userPage, userTotalPages, userTotal, creditAdjustPresets, formatAdminCredits, setCreditOperation, setCreditAmount,
    isCreditAdjustmentValid, previewUserCredits, resourceDashboard, resourceDashboardLoading, resourceDashboardError, resourceRange, resourceRangeOptions,
    formatResourceNumber, formatResourceMoney, formatResourceDate, fetchResourceDashboard, resourceMetricCards, resourceTrendPoints, resourceBarHeight,
    desktopUsage, desktopUsageStatus, fetchDesktopUsage,
    benefitTier, emptyTierBenefits, membershipBenefits, MONTHLY_WORKFLOWS, monthlyWorkflowKeys, dailyWorkflowKeys, benefitsMsg,
    lastGeneratedRedeemCodes, redeemMsg, voucherTab, voucherEntrypoints, voucherTemplates, voucherCampaigns, voucherRedemptions,
    voucherCampaignFilters, voucherCampaignPage, voucherCampaignLimit, voucherCampaignTotal, voucherCampaignTotalPages, voucherCampaignStats, voucherRedemptionFilters,
    voucherRedemptionPage, voucherRedemptionLimit, voucherRedemptionTotal, voucherRedemptionTotalPages, showVoucherCampaignDialog, showVoucherTemplateDialog, voucherCampaignDialogMode,
    voucherSaving, voucherDetailCampaign, voucherCampaignCodes, voucherCampaignCodeTotal, voucherCampaignForm, voucherTemplateForm, voucherModelMenuOpen,
    billingPolicySaving, billingPolicyForm, voucherModelResolutions, voucherToolWorkflowIds, voucherToolWorkflows, voucherModelLabel, voucherSelectableModels,
    voucherTimesCardModelOptions, voucherTimesCardModel, voucherTimesCardIsVideo, voucherTimesCardResolutionOptions, voucherTimesCardDurationOptions, syncVoucherTimesCardCapabilities, setVoucherTemplateKind,
    voucherUnselectedModels, voucherSelectedModelQuotas, activeVoucherTemplates, selectedVoucherTemplate, showCreateUser, createForm, createMsg,
    userDateFrom, userDateTo, expandedUserBenefits, initUserFeatureOverrides, initUserQuotaBonus, fetchUsers, cancelCreateUser,
    submitCreateUser, exportUsers, applyUserCreditAdjustment, updateUserPassword, makeAdmin, removeAdmin, setUserTier,
    importUsers, saveUserBenefits, fetchMembershipBenefits, ensureMembershipBenefitShape, syncRedeemBenefitFields, saveMembershipBenefits, voucherEntrypointLabel,
    voucherStatusLabel, resetVoucherCampaignForm, resetVoucherTemplateForm, fetchVoucherTemplates, fetchBillingPolicy, saveBillingPolicy, fetchVoucherCampaigns,
    fetchVoucherRedemptions, formatRedeemGrant, selectVoucherModelQuota, removeVoucherModelQuota, openVoucherCampaignDialog, openAppendVoucherDialog, saveVoucherCampaign,
    openVoucherTemplateDialog, saveVoucherTemplate, setVoucherCampaignStatus, toggleVoucherCampaignStatus, deleteVoucherCampaign, openVoucherDetail, downloadTextFile,
    csvCell, copyGeneratedRedeemCodes, exportRedeemCodes, deleteUser, importInput, triggerImportInput
  }
}
