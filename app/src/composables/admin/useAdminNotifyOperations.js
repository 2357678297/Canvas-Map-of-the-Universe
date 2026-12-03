import { computed, reactive, ref, watch } from 'vue'

export function useAdminNotifyOperations({ api, formatChannelTime }) {
  const serverMsg = ref('')

  const showSmtpPass = ref(false)

  // SMTP
  const smtp = reactive({
    host: localStorage.getItem("smtp_host") || "",
    port: localStorage.getItem("smtp_port") || "587",
    user: localStorage.getItem("smtp_user") || "",
    pass: localStorage.getItem("smtp_pass") || "",
    from: localStorage.getItem("smtp_from") || "",
  })
  const smtpMsg = ref(null)

  const envHost = ref("")
  const envPort = ref("")

  const fetchSmtpStatus = async () => {
    try {
      const sr = await api.request('GET', '/api/admin/smtp-status')
      envHost.value = sr.host || ''
      envPort.value = sr.port || ''
    } catch {}
  }

  const notifyConfig = reactive({
    enabled: false,
    channel: 'wechat',
    webhookUrl: '',
    webhookUrlSet: false,
    targetId: '',
    contactName: '',
    clawbot: { baseUrl: 'http://127.0.0.1:26322', botId: '', apiToken: '', hasApiToken: false },
    quietStart: '20:00',
    quietEnd: '07:00',
    dailyReportTimes: ['07:00', '10:30', '14:00', '17:30', '19:30'],
    dailyReportTimesText: '07:00,10:30,14:00,17:30,19:30',
    minInspectIntervalMinutes: 210,
    dedupeMinutes: 180,
    autoInspect: true,
    autoDailyReport: true,
    note: '',
  })
  const notifyMsg = ref(null)
  const notifyRecords = ref([])
  const wechatStatus = ref(null)
  const clawbotQr = ref(null)
  const clawbotQrLoading = ref(false)
  const clawbotQrMsg = ref(null)
  const wechatMsg = ref(null)

  function applyNotifyConfig(config = {}) {
    const times = Array.isArray(config.dailyReportTimes) ? config.dailyReportTimes : (String(config.dailyReportTimes || '').split(/[,\n]/).map(v => v.trim()).filter(Boolean))
    Object.assign(notifyConfig, {
      ...config,
      webhookUrl: config.webhookUrl || '',
      webhookUrlSet: !!config.webhookUrlSet,
      clawbot: { ...notifyConfig.clawbot, ...(config.clawbot || {}), apiToken: '' },
      dailyReportTimes: times,
      dailyReportTimesText: times.join(','),
    })
  }

  const restartServer = async () => {
    try {
      await api.request('POST', '/api/restart')
      serverMsg.value = '重启信号已发送'
    } catch (e) { serverMsg.value = '重启失败: ' + e.message }
  }

  const checkHealth = async () => {
    try {
      const r = await api.request('GET', '/health')
      serverMsg.value = '服务器状态: ' + (r.status || 'OK')
    } catch (e) { serverMsg.value = '健康检查失败: ' + e.message }
  }

  const saveSmtpConfig = async () => {
    localStorage.setItem("smtp_host", smtp.host)
    localStorage.setItem("smtp_port", smtp.port)
    localStorage.setItem("smtp_user", smtp.user)
    localStorage.setItem("smtp_pass", btoa(smtp.pass))
    localStorage.setItem("smtp_from", smtp.from)
    smtpMsg.value = { ok: true, text: "已保存到本地（重启服务器后生效）" }
    setTimeout(() => smtpMsg.value = null, 3000)
  }

  const fetchNotifyConfig = async () => {
    try {
      const r = await api.request('GET', '/api/admin/notify/config')
      applyNotifyConfig(r.config || {})
    } catch (e) {
      notifyMsg.value = { ok: false, text: '通知配置加载失败' }
    }
  }

  const fetchNotifyRecords = async () => {
    try {
      const r = await api.request('GET', '/api/admin/notify/records?limit=20')
      notifyRecords.value = r.records || []
    } catch {}
  }

  const notifyTypeLabel = type => ({
    inspect: '巡检',
    daily: '日报',
    test: '测试',
  }[type] || type || '通知')

  const notifyStatusLabel = status => ({
    sent: '已发送',
    failed: '失败',
    stored: '仅记录',
    skipped: '已跳过',
  }[status] || status || '未知')

  const notifyErrorLabel = error => ({
    clawbot_context_expired: '会话失效，请先向 ClawBot 发送任意消息',
    clawbot_auto_delivery_failed: 'ClawBot 自动发送失败',
    clawbot_delivery_failed: 'ClawBot 发送失败',
    clawbot_base_url_invalid: 'ClawBot 地址配置无效',
  }[error] || '发送失败')

  const applyNotifySendResult = (result, label) => {
    if (result?.reused) {
      notifyMsg.value = { ok: result.record?.status !== 'failed', text: `${label}已去重` }
      return
    }
    if (result?.delivered || result?.record?.status === 'sent') {
      notifyMsg.value = { ok: true, text: `${label}已发送` }
      return
    }
    if (result?.record?.status === 'failed') {
      notifyMsg.value = { ok: false, text: `${label}发送失败：${notifyErrorLabel(result.record.error)}` }
      return
    }
    notifyMsg.value = { ok: true, text: `${label}仅记录（未配置发送通道）` }
  }

  const refreshClawBotLoginQr = async () => {
    clawbotQrLoading.value = true
    clawbotQrMsg.value = null
    try {
      const r = await api.request('POST', '/api/admin/clawbot/login-qr/refresh', { tail: 180 })
      clawbotQr.value = r.qr || null
      if (r.status) {
        wechatStatus.value = {
          ...(wechatStatus.value || {}),
          channel: 'clawbot',
          clawbot: r.status,
          bound: wechatStatus.value?.bound ?? true,
        }
      }
      clawbotQrMsg.value = {
        ok: !!r.qr?.available,
        text: r.qr?.available
          ? (r.qr.expired ? '已取到二维码，但可能临近过期，请尽快扫码' : '已刷新，请扫码登录')
          : (r.qr?.message || '未取到二维码'),
      }
    } catch (e) {
      clawbotQrMsg.value = { ok: false, text: e?.message || '刷新二维码失败' }
    } finally {
      clawbotQrLoading.value = false
    }
  }

  const fetchWechatStatus = async () => {
    try {
      wechatStatus.value = await api.request('GET', '/api/admin/wechat/status')
      if (wechatStatus.value?.channel === 'clawbot' && !wechatStatus.value?.clawbot?.loggedIn && !clawbotQr.value?.imageDataUrl) {
        try {
          const qrRes = await api.request('GET', '/api/admin/clawbot/login-qr')
          clawbotQr.value = qrRes.qr || null
        } catch {}
      }
    } catch (e) {
      wechatMsg.value = { ok: false, text: '微信状态加载失败' }
    }
  }

  const saveNotifyConfig = async () => {
    notifyMsg.value = { ok: false, text: '保存中...' }
    try {
      const payload = JSON.parse(JSON.stringify(notifyConfig))
      payload.dailyReportTimes = String(notifyConfig.dailyReportTimesText || '')
        .split(/[,\n]/).map(v => v.trim()).filter(Boolean)
      if (!payload.webhookUrl || !payload.webhookUrl.trim()) delete payload.webhookUrl
      if (!payload.clawbot?.apiToken) delete payload.clawbot.apiToken
      if (payload.clawbot) delete payload.clawbot.hasApiToken
      const r = await api.request('PUT', '/api/admin/notify/config', payload)
      applyNotifyConfig(r.config || {})
      await fetchWechatStatus()
      notifyMsg.value = { ok: true, text: '通知配置已保存' }
      setTimeout(() => { notifyMsg.value = null }, 2000)
    } catch (e) {
      notifyMsg.value = { ok: false, text: '保存失败: ' + (e.message || '未知') }
    }
  }

  const sendNotifyTest = async () => {
    notifyMsg.value = { ok: false, text: '发送测试中...' }
    try {
      const r = await api.request('POST', '/api/admin/notify/test', { content: '浪浪通知测试' })
      applyNotifySendResult(r, '测试消息')
      await fetchNotifyRecords()
    } catch (e) {
      notifyMsg.value = { ok: false, text: '测试失败: ' + (e.message || '未知') }
    }
  }

  const sendInspectReport = async () => {
    notifyMsg.value = { ok: false, text: '生成巡检中...' }
    try {
      const r = await api.request('POST', '/api/admin/notify/send-inspect-report', { force: true })
      applyNotifySendResult(r, '巡检报告')
      await fetchNotifyRecords()
    } catch (e) {
      notifyMsg.value = { ok: false, text: '巡检失败: ' + (e.message || '未知') }
    }
  }

  const sendDailyReport = async () => {
    notifyMsg.value = { ok: false, text: '生成日报中...' }
    try {
      const r = await api.request('POST', '/api/admin/notify/send-daily-report', { force: true })
      applyNotifySendResult(r, '日报')
      await fetchNotifyRecords()
    } catch (e) {
      notifyMsg.value = { ok: false, text: '日报失败: ' + (e.message || '未知') }
    }
  }

  const saveWechatBinding = async () => {
    wechatMsg.value = { ok: false, text: '保存中...' }
    try {
      const r = await api.request('POST', '/api/admin/wechat/save-credentials', {
        webhookUrl: notifyConfig.webhookUrl,
        targetId: notifyConfig.targetId,
        contactName: notifyConfig.contactName,
        enabled: notifyConfig.enabled,
      })
      wechatStatus.value = r.status || null
      wechatMsg.value = { ok: true, text: '微信绑定已保存' }
      setTimeout(() => { wechatMsg.value = null }, 2000)
    } catch (e) {
      wechatMsg.value = { ok: false, text: '保存失败: ' + (e.message || '未知') }
    }
  }

  const resetWechatBinding = async () => {
    try {
      const r = await api.request('POST', '/api/admin/wechat/channel-reset', {})
      wechatStatus.value = r.status || null
      notifyConfig.webhookUrl = ''
      notifyConfig.targetId = ''
      notifyConfig.contactName = ''
      Object.assign(notifyConfig.clawbot, { baseUrl: 'http://127.0.0.1:26322', botId: '', apiToken: '', hasApiToken: false })
      notifyConfig.enabled = false
      wechatMsg.value = { ok: true, text: '已清除绑定' }
    } catch (e) {
      wechatMsg.value = { ok: false, text: '清除失败: ' + (e.message || '未知') }
    }
  }

  const testSmtp = async () => {
    smtpMsg.value = { ok: false, text: "测试中..." }
    try {
      await api.request("POST", "/api/admin/smtp-test", {
        host: smtp.host, port: smtp.port, user: smtp.user, pass: smtp.pass, from: smtp.from
      })
      smtpMsg.value = { ok: true, text: "SMTP 连接成功 ✅" }
    } catch (e) {
      smtpMsg.value = { ok: false, text: "连接失败: " + (e.error || e.message || "未知") }
    }
  }

  return {
    checkHealth,
    clawbotQr,
    clawbotQrLoading,
    clawbotQrMsg,
    envHost,
    envPort,
    fetchNotifyConfig,
    fetchNotifyRecords,
    fetchSmtpStatus,
    fetchWechatStatus,
    formatChannelTime,
    notifyConfig,
    notifyErrorLabel,
    notifyMsg,
    notifyRecords,
    notifyStatusLabel,
    notifyTypeLabel,
    refreshClawBotLoginQr,
    resetWechatBinding,
    restartServer,
    saveNotifyConfig,
    saveSmtpConfig,
    saveWechatBinding,
    sendDailyReport,
    sendInspectReport,
    sendNotifyTest,
    serverMsg,
    showSmtpPass,
    smtp,
    smtpMsg,
    testSmtp,
    wechatMsg,
    wechatStatus,
  }
}
