export function useAdminCommerceOperations({
  affiliateForm, affiliateMsg, api, applyAffiliateConfig, computed, editableVideoDurationOptions, fetchAffiliateAdmin,
  models, normalizeVideoResolutionList, publicModelOrder, reactive, ref, supportedImageResolutions
}) {
  const defaultCheckinConfig = () => ({ firstReward: 100, base: [5,8,11,14,17,20], day7: 30, day7Bonus: 50, resetAfter: 7 })

  const checkinTier = ref('free')

  const checkinConfig = reactive({ free: defaultCheckinConfig(), member: defaultCheckinConfig() })

  const checkinMsg = ref(null)

  const fetchCheckinConfig = async () => {
    try {
      const r = await api.request('GET', '/api/admin/checkin-config')
      if (r.config) {
        Object.assign(checkinConfig.free, r.config.free || {})
        Object.assign(checkinConfig.member, r.config.member || r.config.free || {})
      }
    } catch {}
  }

  const saveCheckinConfig = async () => {
    checkinMsg.value = { ok: false, text: '保存中...' }
    try {
      const r = await api.request('POST', '/api/admin/checkin-config', { checkinByTier: checkinConfig })
      if (r.ok) {
        if (r.config) {
          Object.assign(checkinConfig.free, r.config.free || {})
          Object.assign(checkinConfig.member, r.config.member || r.config.free || {})
        }
        checkinMsg.value = { ok: true, text: '已保存 ✓' }
        setTimeout(() => { checkinMsg.value = null }, 3000)
      }
    } catch (e) {
      checkinMsg.value = { ok: false, text: '保存失败: ' + (e.message || '未知') }
    }
  }

  const affiliateSaving = ref(false)

  const affiliateStatusLabel = status => ({ pending: '待审核', active: '已认证', suspended: '已暂停', rejected: '已驳回' }[status] || status || '未申请')

  const affiliateWithdrawalLabel = status => ({ pending: '待审核', approved: '待打款', paid: '已打款', rejected: '已驳回' }[status] || status || '未知')

  const saveAffiliateRules = async () => {
    affiliateSaving.value = true
    try {
      const result = await api.request('PUT', '/api/admin/affiliate/rules', {
        enabled: true,
        freezeDays: Number(affiliateForm.freezeDays || 0),
        minWithdrawalFen: Math.round(Number(affiliateForm.minWithdrawalYuan || 0) * 100),
        rates: {
          trial_pass: Math.round(Number(affiliateForm.trialPassRate || 0) * 100),
          membership: Math.round(Number(affiliateForm.membershipRate || 0) * 100),
          points_pack: Math.round(Number(affiliateForm.pointsPackRate || 0) * 100),
          times_card: Math.round(Number(affiliateForm.timesCardRate || 0) * 100),
        },
      })
      applyAffiliateConfig(result.config)
      affiliateMsg.value = { ok: true, text: '代理规则已保存' }
    } catch (error) {
      affiliateMsg.value = { ok: false, text: '保存失败: ' + (error.message || error.error || '未知') }
    } finally {
      affiliateSaving.value = false
    }
  }

  const subscriptionProducts = ref([])

  const subscriptionProductsLoading = ref(false)

  const subscriptionProductsSaving = ref(false)

  const subscriptionProductsMsg = ref(null)

  const subscriptionFinancialsVisible = ref(false)

  function addSubscriptionProductTemplate(type) {
    const stamp = Date.now().toString(36)
    const isTimes = type === 'times'
    subscriptionProducts.value.push({
      id: `${isTimes ? 'times' : 'points'}_${stamp}`,
      type: isTimes ? 'times' : 'points',
      name: isTimes ? '新次数卡' : '新积分卡',
      nameEn: isTimes ? 'Times Card' : 'Credits Card',
      priceFen: 100,
      tag: '',
      description: '',
      highlight: false,
      enabled: false,
      grant: isTimes
        ? { times: 1, validDays: 60, modelIdsText: 'image2', resolutionKeysText: '1K', maxDurationSeconds: 0 }
        : { permanentCredits: 100, memberPermanentCredits: 100 },
      financial: { unitCostFen: 0, costUnit: '整单预估成本', formula: '' },
    })
    subscriptionProductsMsg.value = { ok: true, text: `已新增${isTimes ? '次数卡' : '积分卡'}模板，完善配置后保存即可` }
  }

  function subscriptionTimesModelIds(product) {
    return String(product?.grant?.modelIdsText || '').split(',').map(value => value.trim()).filter(Boolean)
  }

  const subscriptionTimesModelOptions = computed(() => {
    const ids = ['image2', ...publicModelOrder.value, ...subscriptionProducts.value
      .filter(product => product.type === 'times')
      .flatMap(subscriptionTimesModelIds)]
    return [...new Set(ids)].filter(id => id && (id === 'image2' || models.value[id]?.active !== false))
      .map(id => ({ id, label: id === 'image2' ? 'GPT-Image2（逻辑模型）' : (models.value[id]?.label || models.value[id]?.name || id) }))
  })

  function subscriptionTimesResolutionOptions(product) {
    const model = models.value[subscriptionTimesModelIds(product)[0]] || {}
    if (model.role === 'video-generate') {
      return normalizeVideoResolutionList(model.videoCapabilities?.resolutions, [])
    }
    return supportedImageResolutions(model, ['1K', '2K', '4K'])
  }

  function syncSubscriptionTimesResolution(product) {
    const options = subscriptionTimesResolutionOptions(product)
    if (!options.includes(String(product?.grant?.resolutionKeysText || ''))) product.grant.resolutionKeysText = options[0] || ''
    if (!subscriptionTimesUsesVideo(product)) product.grant.maxDurationSeconds = 0
  }

  function subscriptionTimesUsesVideo(product) {
    return subscriptionTimesModelIds(product).some(id => models.value[id]?.role === 'video-generate')
  }

  function subscriptionVideoDurationOptions(product) {
    const values = new Set()
    for (const id of subscriptionTimesModelIds(product)) {
      const model = models.value[id]
      if (model?.role !== 'video-generate') continue
      editableVideoDurationOptions(model).forEach(value => values.add(value))
    }
    const options = [...values].sort((a, b) => a - b)
    if (!options.length) return []
    if (!options.includes(Number(product?.grant?.maxDurationSeconds))) product.grant.maxDurationSeconds = options[0]
    return options
  }

  function decorateSubscriptionProducts(products = []) {
    return products.map(product => ({
      ...product,
      grant: {
        ...(product.grant || {}),
        modelIdsText: Array.isArray(product.grant?.modelIds) ? product.grant.modelIds.join(', ') : '',
        resolutionKeysText: Array.isArray(product.grant?.resolutionKeys) ? product.grant.resolutionKeys.join(', ') : '',
      },
    }))
  }

  function subscriptionProductsPayload() {
    return subscriptionProducts.value.map(product => {
      const grant = { ...(product.grant || {}) }
      if (product.type === 'times') {
        grant.modelIds = String(grant.modelIdsText || '').split(',').map(value => value.trim()).filter(Boolean)
        grant.resolutionKeys = String(grant.resolutionKeysText || '').split(',').map(value => value.trim()).filter(Boolean)
      }
      delete grant.modelIdsText
      delete grant.resolutionKeysText
      return { ...product, grant }
    })
  }

  const fetchSubscriptionProducts = async () => {
    subscriptionProductsLoading.value = true
    try {
      const result = await api.request('GET', `/api/admin/subscription-products?revealFinancials=${subscriptionFinancialsVisible.value ? '1' : '0'}`)
      subscriptionProducts.value = decorateSubscriptionProducts(result.products || [])
    } catch (error) {
      subscriptionProductsMsg.value = { ok: false, text: '读取套餐失败：' + (error.message || error.error || '未知') }
    } finally {
      subscriptionProductsLoading.value = false
    }
  }

  const saveSubscriptionProducts = async () => {
    subscriptionProductsSaving.value = true
    try {
      const result = await api.request('PUT', '/api/admin/subscription-products', {
        products: subscriptionProductsPayload(),
        revealFinancials: subscriptionFinancialsVisible.value,
      })
      subscriptionProducts.value = decorateSubscriptionProducts(result.products || [])
      subscriptionProductsMsg.value = { ok: true, text: '套餐配置已保存，后续新订单将使用新版本权益' }
    } catch (error) {
      subscriptionProductsMsg.value = { ok: false, text: '保存失败：' + (error.message || error.error || '未知') }
    } finally {
      subscriptionProductsSaving.value = false
    }
  }

  const reviewAffiliateWithdrawal = async (item, status) => {
    try {
      await api.request('POST', `/api/admin/affiliate/withdrawals/${item.id}`, { status })
      affiliateMsg.value = { ok: true, text: '提现状态已更新' }
      await fetchAffiliateAdmin()
    } catch (error) {
      affiliateMsg.value = { ok: false, text: '提现审核失败: ' + (error.message || error.error || '未知') }
    }
  }

  const inviteCfg = reactive({ baseReward: 100, inviteeReward: 100, monthlyLimit: 50 })

  const inviteCfgMsg = ref(null)

  const saveInviteCfg = async () => {
    inviteCfgMsg.value = { ok: false, text: '保存中...' }
    try {
      const r = await api.request('POST', '/api/admin/invite-config', { ...inviteCfg })
      if (r.ok) {
        if (r.config) Object.assign(inviteCfg, r.config)
        inviteCfgMsg.value = { ok: true, text: '已保存 ✓' }
        setTimeout(() => { inviteCfgMsg.value = null }, 3000)
      }
    } catch (e) {
      inviteCfgMsg.value = { ok: false, text: '保存失败: ' + (e.message || '未知') }
    }
  }

  const announcement = reactive({ text: '', align: 'center', height: 'auto' })

  const fetchAnnouncement = async () => {
    try {
      const r = await api.request('GET', '/api/announcement')
      if (r?.announcement) Object.assign(announcement, {
        text: r.announcement.text || '',
        align: r.announcement.align || 'center',
        height: r.announcement.height || 'auto',
      })
    } catch {}
  }

  const announcementMsg = ref(null)

  const saveAnnouncement = async () => {
    announcementMsg.value = { ok: false, text: '保存中...' }
    try {
      const r = await api.request('POST', '/api/admin/announcement', { text: announcement.text, align: announcement.align, height: announcement.height })
      if (!r.ok) throw new Error(r.error || '请求失败')
      announcementMsg.value = { ok: true, text: '公告已保存 ✅' }
      setTimeout(() => { announcementMsg.value = null }, 2000)
    } catch (e) {
      announcementMsg.value = { ok: false, text: '保存失败: ' + (e.error || e.message || '未知') }
      console.error('[ANNOUNCEMENT]', e)
    }
  }

  const chatCfg = reactive({
    dailyFreeRounds: 3,
  })

  const chatMsg = ref(null)

  const saveChatConfig = async () => {
    chatMsg.value = { ok: false, text: '保存中...' }
    try {
      await api.request('POST', '/api/admin/chat-config', {
        dailyFreeRounds: chatCfg.dailyFreeRounds,
      })
      chatMsg.value = { ok: true, text: '聊天权益已保存' }
      setTimeout(() => { chatMsg.value = null }, 2000)
    } catch (e) {
  	    chatMsg.value = { ok: false, text: '保存失败: ' + (e.message || '未知') }
  	  }
  	}

  return {
    defaultCheckinConfig, checkinTier, checkinConfig, checkinMsg, fetchCheckinConfig, saveCheckinConfig, affiliateSaving,
    affiliateStatusLabel, affiliateWithdrawalLabel, saveAffiliateRules, subscriptionProducts, subscriptionProductsLoading, subscriptionProductsSaving, subscriptionProductsMsg,
    subscriptionFinancialsVisible, addSubscriptionProductTemplate, subscriptionTimesModelIds, subscriptionTimesModelOptions, subscriptionTimesResolutionOptions, syncSubscriptionTimesResolution, subscriptionTimesUsesVideo,
    subscriptionVideoDurationOptions, decorateSubscriptionProducts, subscriptionProductsPayload, fetchSubscriptionProducts, saveSubscriptionProducts, reviewAffiliateWithdrawal, inviteCfg,
    inviteCfgMsg, saveInviteCfg, announcement, fetchAnnouncement, announcementMsg, saveAnnouncement, chatCfg, chatMsg,
    saveChatConfig
  }
}
