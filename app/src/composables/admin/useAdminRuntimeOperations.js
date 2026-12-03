import { computed, reactive, ref, watch } from 'vue'

export function useAdminRuntimeOperations({ api }) {
  const logs = ref('')
  const logType = ref('api')
  const logCount = ref(0)

  watch(logType, () => fetchLogs())

  const fetchLogs = async () => {
    try {
      const r = await api.request('GET', '/api/logs/' + logType.value + '?limit=100')
      if (r.lines?.length) {
        logs.value = r.lines.join('\n')
        logCount.value = r.total || r.lines.length
      } else {
        logs.value = '暂无日志'
        logCount.value = 0
      }
    } catch (e) {
      logs.value = '加载失败: ' + (e.message || '未知')
      logCount.value = 0
    }
  }

  const maintenance = reactive({ enabled: false, message: '', expectedResumeAt: '', allowAdmin: true, allowInternalTest: true, disabledActions: ['generate', 'upload_generate', 'model_call', 'credit_charge'] })
  const maintenanceMsg = ref('')
  const maintenanceRunningJobs = ref([])

  const jobs = ref([])
  const selectedJob = ref(null)
  const jobStatuses = ['queued', 'paused', 'validating', 'running', 'model_call', 'recovering', 'completed', 'failed', 'failed_recoverable']
  const jobFilters = reactive({ status: '', workflowId: '', modelId: '', search: '' })
  const jobPage = ref(1)
  const jobLimit = 20
  const jobTotal = ref(0)
  const jobTotalPages = ref(1)
  const creditLedger = ref([])
  const selectedJobRoute = computed(() => {
    const detail = selectedJob.value
    if (!detail?.job) return []
    const attempts = Array.isArray(detail.job.routeAttempts) ? detail.job.routeAttempts : []
    const plan = Array.isArray(detail.job.requestSummary?.routePlan) ? detail.job.requestSummary.routePlan : []
    const ids = plan.length ? plan : attempts.map(item => item.providerId)
    return ids.map((id, index) => {
      const attempt = attempts.find(item => item.providerId === id)
      return {
        id: `${id}-${index}`,
        label: attempt?.providerLabel || formatRouteLabel(id, index),
        status: attempt?.status || 'waiting',
      }
    })
  })
  const selectedJobAttemptRows = computed(() => {
    const detail = selectedJob.value
    if (!detail?.job) return []
    const events = Array.isArray(detail.job.routeAttemptEvents) && detail.job.routeAttemptEvents.length
      ? detail.job.routeAttemptEvents
      : (Array.isArray(detail.job.routeAttempts) ? detail.job.routeAttempts : [])
    return events.slice(-12).map((attempt, index) => ({
      id: attempt.id || `${attempt.providerId || 'route'}-${attempt.attemptedAt || index}`,
      label: attempt.providerLabel || formatRouteLabel(attempt.providerId || '', attempt.index ?? index),
      status: attempt.status || 'waiting',
      error: attempt.error?.message || '',
      path: attempt.requestMeta?.requestPath || attempt.requestPath || '',
    }))
  })
  function taskSourceLabel(job = {}) {
    const source = job.taskSource || job.requestSummary?.source || ''
    if (source === 'provider-health') return '后台测试'
    if (source === 'user') return '用户生成'
    if (source === 'system' || source === 'schedule') return '系统任务'
    if (job.userId || job.user?.id || job.user?.email) return '用户生成'
    return source || '未知来源'
  }
  function requestBooleanLabel(value) {
    if (value === true) return '是'
    if (value === false) return '否'
    return '-'
  }
  function videoRequestRows(job = {}, request = {}) {
    const duration = Number(request.duration)
    return [
      { label: '供应商模型', value: request.upstreamModel || job.providerModelId || '-' },
      { label: '供应商档案', value: request.providerModelId || job.providerModelId || '-' },
      { label: '协议', value: request.protocol || '-' },
      { label: '请求路径', value: request.requestPath || '-', mono: true },
      { label: '分辨率', value: request.resolution || '-' },
      { label: '比例', value: request.ratio || '-' },
      { label: '时长', value: Number.isFinite(duration) && duration > 0 ? `${duration} 秒` : '-' },
      { label: '异步请求', value: requestBooleanLabel(request.async) },
      { label: '生成音频', value: requestBooleanLabel(request.generateAudio) },
      { label: '水印', value: requestBooleanLabel(request.watermark) },
      { label: '首帧', value: `${Number(request.firstFrameCount) || 0} 张` },
      { label: '参考图', value: `${Number(request.referenceImageCount) || 0} 张` },
      { label: '参考视频', value: `${Number(request.referenceVideoCount) || 0} 个` },
      { label: '提示词长度', value: `${Number(request.promptLength) || 0} 字` },
      { label: '上游任务 ID', value: job.upstreamTaskId || '-', mono: true },
    ]
  }
  function imageRequestRows(job = {}, request = {}) {
    const referenceCount = Number(request.referenceCount ?? request.referenceImageCount ?? request.inputImageCount)
    const count = Number(request.count)
    return [
      { label: '供应商模型', value: request.providerModelId || job.providerModelId || job.providerId || '-' },
      { label: '供应商档案', value: request.providerId || job.providerId || '-' },
      { label: '协议', value: request.protocol || job.adapterId || '-' },
      { label: '请求路径', value: request.requestPath || '-', mono: true },
      { label: '分辨率', value: request.size || request.resolution || '-' },
      { label: '质量', value: request.quality || '-' },
      { label: '比例', value: request.ratio || '-' },
      { label: '数量', value: Number.isFinite(count) && count > 0 ? `${count} 张` : '-' },
      { label: '参考图', value: Number.isFinite(referenceCount) && referenceCount >= 0 ? `${referenceCount} 张` : '-' },
      { label: '响应格式', value: request.responseFormat || '-' },
      { label: '编辑模式', value: request.editMode || request.operation || '-' },
    ]
  }
  function requestRowsForJob(job = {}, request = {}) {
    const workflow = String(job.workflowId || '').toLowerCase()
    return workflow === 'video_generate' || job.taskSource === 'provider-health'
      ? videoRequestRows(job, request)
      : imageRequestRows(job, request)
  }
  function providerTestRequestRows(provider = {}) {
    return videoRequestRows({
      providerModelId: provider.id,
      upstreamTaskId: provider.latest?.upstreamTaskId,
    }, provider.latest?.requestSummary || {})
  }
  function providerTestRequestHeadline(provider = {}) {
    const request = provider.latest?.requestSummary || {}
    return [
      request.upstreamModel || request.providerModelId,
      request.resolution,
      request.ratio,
      Number(request.duration) > 0 ? `${request.duration} 秒` : '',
      request.requestPath,
    ].filter(Boolean).join(' · ')
  }
  const selectedJobRequestRows = computed(() => {
    const job = selectedJob.value?.job || {}
    return requestRowsForJob(job, job.requestSummary || {})
  })
  const selectedJobOutputs = computed(() => {
    const outputs = selectedJob.value?.job?.outputs
    return Array.isArray(outputs) ? outputs.filter(output => output?.url) : []
  })

  const fetchMaintenance = async () => {
    try {
      const r = await api.request('GET', '/api/admin/maintenance')
      Object.assign(maintenance, r.maintenance || r)
      maintenanceRunningJobs.value = r.runningJobs || []
    } catch (e) {
      maintenanceMsg.value = '维护状态加载失败'
    }
  }

  const saveMaintenance = async () => {
    maintenanceMsg.value = '保存中...'
    try {
      const r = await api.request('POST', '/api/admin/maintenance', { ...maintenance })
      Object.assign(maintenance, r.maintenance || r)
      await fetchMaintenance()
      maintenanceMsg.value = '已保存'
      setTimeout(() => { maintenanceMsg.value = '' }, 2000)
    } catch (e) {
      maintenanceMsg.value = '保存失败: ' + (e.message || '未知')
    }
  }

  const fetchJobs = async (resetPage = false) => {
    try {
      if (resetPage) jobPage.value = 1
      const params = new URLSearchParams({ page: String(jobPage.value), limit: String(jobLimit) })
      for (const [key, value] of Object.entries(jobFilters)) if (value) params.set(key, value)
      const r = await api.request('GET', '/api/admin/jobs?' + params.toString())
      jobs.value = r.jobs || []
      jobTotal.value = r.total || 0
      jobTotalPages.value = r.totalPages || 1
    } catch {}
  }

  const fetchJobDetail = async (jobId) => {
    try {
      selectedJob.value = await api.request('GET', '/api/admin/jobs/' + encodeURIComponent(jobId))
    } catch (e) {
      selectedJob.value = { job: { jobId, status: 'failed', error: { code: 'DETAIL_LOAD_FAILED', message: e.message || '详情加载失败' }, requestSummary: {} }, user: {}, ledger: [], summary: { durationMs: null, charged: 0, refunded: 0, outputCount: 0 } }
    }
  }

  const formatDuration = (value) => {
    if (value === null || value === undefined) return '-'
    if (value < 1000) return value + ' ms'
    return (value / 1000).toFixed(1) + ' s'
  }

  const formatTaskTime = (value) => {
    const date = new Date(value || '')
    if (Number.isNaN(date.getTime())) return '-'
    const pad = number => String(number).padStart(2, '0')
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  }

  const formatTaskDateTime = (value) => {
    const date = new Date(value || '')
    if (Number.isNaN(date.getTime())) return '-'
    const pad = number => String(number).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  }

  const maskTaskId = (value) => {
    const id = String(value || '')
    if (!id) return '-'
    if (id.length <= 10) return '********'
    return `${id.slice(0, 4)}-********-${id.slice(-4)}`
  }

  const formatRouteLabel = (value, index) => {
    const raw = String(value || '').replace(/^(image-provider|model):/i, '')
    const key = raw.toLowerCase()
    if (key.includes('poyo')) return 'Poyo'
    if (/(^|[-_])sc($|[-_])|sudocode/.test(key)) return 'SC'
    if (/(^|[-_])bc($|[-_])|baichuan/.test(key)) return 'BC'
    if (/(^|[-_])ga($|[-_])/.test(key)) return 'GA'
    if (key.includes('grsai')) return 'GRSAI'
    return raw || `链路${index + 1}`
  }

  const fetchCreditLedger = async () => {
    try {
      const r = await api.request('GET', '/api/admin/credit-ledger?limit=50')
      creditLedger.value = r.entries || []
    } catch {}
  }

  const formatLedgerAmount = (row = {}) => {
    if (row.type === 'free' || row.type === 'redeem') return '0'
    const value = Number(row.amount || 0)
    if (row.type === 'debit') return '-' + value
    if (row.type === 'credit') return '+' + value
    return String(value)
  }

  return {
    creditLedger,
    fetchCreditLedger,
    fetchJobDetail,
    fetchJobs,
    fetchLogs,
    fetchMaintenance,
    formatDuration,
    formatLedgerAmount,
    formatTaskDateTime,
    formatTaskTime,
    jobFilters,
    jobPage,
    jobs,
    jobStatuses,
    jobTotal,
    jobTotalPages,
    logCount,
    logs,
    logType,
    maintenance,
    maintenanceMsg,
    maintenanceRunningJobs,
    maskTaskId,
    saveMaintenance,
    selectedJob,
    selectedJobAttemptRows,
    selectedJobOutputs,
    selectedJobRequestRows,
    selectedJobRoute,
    taskSourceLabel,
    providerTestRequestHeadline,
    providerTestRequestRows,
  }
}
