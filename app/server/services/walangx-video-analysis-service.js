import crypto from 'node:crypto'
import { createWalangxVideoAnalysisStore } from './walangx-video-analysis-store.js'
import {
  normalizeVideoAnalysisRange,
  normalizeVideoEvidencePack,
  publicVideoEvidence,
  validateVideoAnalysisRequest,
  VIDEO_ANALYSIS_DURATION_TOLERANCE_SECONDS,
  VIDEO_ANALYSIS_MAX_BYTES,
  VIDEO_ANALYSIS_MAX_SECONDS,
  VIDEO_ANALYSIS_TERMINAL_STATUSES,
} from './walangx-video-evidence-schema.js'
import { assertVideoReportBinding, publicVideoReport } from './walangx-video-report-schema.js'

const STAGE_PROGRESS = Object.freeze({ queued: 5, probing: 12, extracting: 28, transcribing: 42, reading_text: 55, understanding: 72, merging: 88, composing: 94, completed: 100, failed: 100, cancelled: 100 })

export function videoAnalysisFailure(error) {
  const message = String(error?.publicMessage || error?.message || '').trim()
  const causeCode = String(error?.cause?.code || '').trim().toUpperCase()
  const isFetchFailure = /^fetch failed$/i.test(message)
  const isNetworkFailure = isFetchFailure || [
    'EAI_AGAIN',
    'ECONNRESET',
    'ECONNREFUSED',
    'ECONNABORTED',
    'ETIMEDOUT',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_SOCKET',
    'ENETUNREACH',
    'EHOSTUNREACH',
  ].includes(causeCode)
  if (/^VIDEO_PREVIEW_/.test(String(error?.code || ''))) {
    return {
      code: String(error.code),
      message: message || '视频兼容格式准备失败，请重新上传后再试',
    }
  }
  if (error?.name === 'TimeoutError' || /aborted due to timeout|timed?\s*out|请求超时|响应超时/i.test(message)) {
    return {
      code: 'analysis_timeout',
      message: '视频分析线路响应超时，未完成任务不会扣费，请重新分析或切换模型。',
    }
  }
  if (isNetworkFailure) {
    return {
      code: 'analysis_network_error',
      message: '视频分析线路连接中断，未完成任务不会扣费，请重新分析或切换模型。',
    }
  }
  return {
    code: String(error?.code || 'analysis_failed'),
    message: message || '视频分析失败，请重试',
  }
}

function jobId() { return `vaj_${crypto.randomBytes(12).toString('base64url')}` }
function fingerprint(record) {
  const source = [record?.id, record?.size, record?.ossPath, record?.supabaseOriginalPath, record?.updatedAt, record?.createdAt].map(value => String(value || '')).join('|')
  return String(record?.sha256 || record?.sourceHash || crypto.createHash('sha256').update(source).digest('hex'))
}

function videoPreviewError(code, message) {
  return Object.assign(new Error(message), { code })
}

function waitForPreviewPoll(ms, signal) {
  if (signal?.aborted) return Promise.reject(videoPreviewError('CANCELLED', 'cancelled'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms)
    function done() {
      signal?.removeEventListener('abort', cancelled)
      resolve()
    }
    function cancelled() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancelled)
      reject(videoPreviewError('CANCELLED', 'cancelled'))
    }
    signal?.addEventListener('abort', cancelled, { once: true })
  })
}

export async function waitForVideoPreviewAsset({
  assetId,
  userId,
  resolveAsset,
  ensurePreview,
  signal,
  timeoutMs = 90_000,
  pollIntervalMs = 500,
} = {}) {
  if (typeof resolveAsset !== 'function') throw new Error('video preview asset resolver is required')
  if (typeof ensurePreview !== 'function') throw new Error('video preview queue is required')
  const startedAt = Date.now()
  let previewQueued = false

  while (true) {
    if (signal?.aborted) throw videoPreviewError('CANCELLED', 'cancelled')
    const record = await resolveAsset(assetId)
    if (!record || String(record.userId) !== String(userId)) {
      throw videoPreviewError('VIDEO_ASSET_UNAVAILABLE', '视频资产不存在或不属于当前用户')
    }
    const previewReference = String(record.ossPreviewPath || record.previewPath || record.ossPreviewUrl || record.supabasePreviewUrl || record.previewUrl || '').trim()
    if (record.previewStatus === 'ready' && previewReference) return record
    if (record.previewStatus === 'failed') {
      throw videoPreviewError('VIDEO_PREVIEW_FAILED', '视频兼容格式准备失败，请重新上传或重新选取片段后再试')
    }
    if (record.previewStatus === 'ready' && !previewReference) {
      throw videoPreviewError('VIDEO_PREVIEW_UNAVAILABLE', '视频兼容格式不可用，请重新上传后再试')
    }

    if (!previewQueued) {
      const queued = await ensurePreview(assetId, { userId })
      if (!queued?.ok) {
        throw videoPreviewError('VIDEO_PREVIEW_FAILED', '视频兼容格式无法准备，请重新上传后再试')
      }
      previewQueued = true
      continue
    }

    const elapsed = Date.now() - startedAt
    if (elapsed >= timeoutMs) {
      throw videoPreviewError('VIDEO_PREVIEW_TIMEOUT', '视频兼容格式准备超时，本次不会扣费，请稍后重新分析')
    }
    await waitForPreviewPoll(Math.min(pollIntervalMs, timeoutMs - elapsed), signal)
  }
}

export function publicVideoAnalysisJob(job, evidence = null, report = null) {
  if (!job) return null
  return {
    id: job.id,
    assetId: job.assetId,
    requestId: job.requestId,
    status: job.status,
    stage: job.stage,
    progress: Number(job.progress || 0),
    attempt: Number(job.attempt || 1),
    modelId: job.modelId,
    source: job.source,
    evidencePackId: job.evidencePackId || '',
    reportPackId: job.reportPackId || '',
    failedStage: job.failedStage || '',
    errorCode: job.errorCode || '',
    error: job.publicError || '',
    retryable: job.retryable === true,
    billing: job.billing ? { status: job.billing.status, totalCost: Number(job.billing.totalCost || 0), remaining: job.billing.remaining } : null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    completedAt: job.completedAt || null,
    evidence: evidence ? publicVideoEvidence(evidence) : null,
    result: report ? publicVideoReport(report) : null,
  }
}

export function createWalangxVideoAnalysisService({ dataDir, resolveAsset, validateModel = null, analyze, compose, billing = {}, logger = console, maxConcurrent = 1 } = {}) {
  if (typeof resolveAsset !== 'function') throw new Error('video analysis resolveAsset is required')
  if (typeof analyze !== 'function') throw new Error('video analysis analyzer is required')
  if (typeof compose !== 'function') throw new Error('video analysis report composer is required')
  const store = createWalangxVideoAnalysisStore({ dataDir })
  const queue = []
  const active = new Map()
  const billingSettlements = new Map()
  let running = 0

  function ownedJob(userId, id) {
    const job = store.getJob(id)
    if (!job) return null
    if (String(job.userId) !== String(userId)) {
      const error = new Error('视频分析任务不存在或不属于当前用户')
      error.statusCode = 404
      throw error
    }
    return job
  }

  async function prepare(userId, input = {}) {
    const request = validateVideoAnalysisRequest(input)
    if (validateModel) await validateModel(request.modelId)
    const record = await resolveAsset(request.assetId)
    if (!record || String(record.userId) !== String(userId)) {
      const error = new Error('视频资产不存在或不属于当前用户')
      error.statusCode = 404
      throw error
    }
    const mime = String(record.mime || record.contentType || '').toLowerCase()
    if (record.kind !== 'video' && !mime.startsWith('video/')) throw new Error('所选资产不是视频')
    const size = Number(record.size || record.originalSize || 0)
    if (size > VIDEO_ANALYSIS_MAX_BYTES) throw new Error('视频分析文件最大 24MB，请压缩或重新选段')
    const verifiedDuration = Number(record.layout?._duration || record.duration || 0)
    if (!(verifiedDuration > 0)) throw new Error('服务端无法确认视频时长，请重新上传')
    if (verifiedDuration > VIDEO_ANALYSIS_MAX_SECONDS + VIDEO_ANALYSIS_DURATION_TOLERANCE_SECONDS) throw new Error(`视频分析最长 ${VIDEO_ANALYSIS_MAX_SECONDS} 秒，请先选取片段`)
    const source = normalizeVideoAnalysisRange({
      originalDuration: record.layout?._originalDuration || input.originalDuration || verifiedDuration,
      sourceStart: record.layout?._sourceStart ?? input.sourceStart ?? 0,
      sourceEnd: record.layout?._sourceEnd ?? input.sourceEnd ?? verifiedDuration,
      analyzedDuration: verifiedDuration,
    }, verifiedDuration)
    const sourceHash = fingerprint(record)
    const idempotencyKey = crypto.createHash('sha256').update(`${userId}|${request.requestId}|${request.assetId}|${sourceHash}`).digest('hex')
    return { request, record, source, sourceHash, idempotencyKey }
  }

  function updateStage(id, stage, patch = {}) {
    return store.updateJob(id, { status: stage, stage, progress: STAGE_PROGRESS[stage] ?? 0, ...patch })
  }

  async function settleBilling(job, outcome) {
    const current = job?.id ? (store.getJob(job.id) || job) : job
    if (current?.id && billingSettlements.has(current.id)) return billingSettlements.get(current.id)
    if (!current?.billing?.reservationId || current.billing.status !== 'reserved') return current
    const settlement = (async () => {
      const settlingStatus = outcome === 'commit' ? 'committing' : 'releasing'
      const claimed = store.updateJob(current.id, { billing: { ...current.billing, status: settlingStatus } }) || current
      try {
        const result = outcome === 'commit'
          ? await billing.commit?.(claimed)
          : await billing.release?.(claimed, outcome)
        return store.updateJob(current.id, { billing: { ...claimed.billing, ...(result || {}), status: outcome === 'commit' ? 'committed' : 'released' } }) || claimed
      } catch (error) {
        return store.updateJob(current.id, { billing: { ...current.billing, status: 'reserved' } }) || current
      }
    })()
    billingSettlements.set(current.id, settlement)
    try {
      const result = await settlement
      if (result?.billing?.status === 'reserved') {
        logger.warn?.('[VIDEO_ANALYSIS/BILLING]', { jobId: current.id, outcome, error: 'billing settlement failed' })
      }
      return result
    } finally {
      if (billingSettlements.get(current.id) === settlement) billingSettlements.delete(current.id)
    }
  }

  async function run(id) {
    let job = store.getJob(id)
    if (!job || VIDEO_ANALYSIS_TERMINAL_STATUSES.includes(job.status)) return
    const controller = new AbortController()
    active.set(id, controller)
    running += 1
    try {
      let pack = job.evidencePackId ? store.getEvidence(job.evidencePackId) : null
      if (!pack) {
        job = updateStage(id, 'probing')
        const analysis = await analyze({ job, signal: controller.signal, update: (stage, patch) => updateStage(id, stage, patch) })
        if (controller.signal.aborted) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' })
        job = updateStage(id, 'merging')
        pack = store.saveEvidence(normalizeVideoEvidencePack({
          ...analysis,
          jobId: job.id,
          userId: job.userId,
          assetId: job.assetId,
          sourceHash: job.sourceHash,
          source: job.source,
        }))
        job = store.updateJob(id, { evidencePackId: pack.id, retryable: false, publicError: '', errorCode: '' })
      }
      job = updateStage(id, 'composing')
      const composed = await compose({ job, evidence: pack, signal: controller.signal })
      const report = composed?.report || composed
      if (!report?.id) throw new Error('视频报告生成失败')
      const persistedReport = store.getReport(report.id) || store.saveReport(report)
      job = store.updateJob(id, { reportPackId: persistedReport.id, failedStage: '', retryable: false, publicError: '', errorCode: '' })
      controller.settling = true
      try { job = await settleBilling(job, 'commit') }
      finally { controller.settling = false }
      if (job?.billing?.reservationId && job.billing.status !== 'committed') {
        throw Object.assign(new Error('视频分析计费结算失败，任务未扣费'), { code: 'BILLING_SETTLEMENT_FAILED' })
      }
      job = store.updateJob(id, { status: 'completed', stage: 'completed', progress: 100, completedAt: new Date().toISOString() })
    } catch (error) {
      const cancelled = controller.signal.aborted || error?.code === 'CANCELLED'
      const failedStage = job?.stage || 'analysis'
      const failure = videoAnalysisFailure(error)
      job = store.updateJob(id, {
        retryable: false,
        failedStage: cancelled ? '' : failedStage,
        errorCode: cancelled ? 'cancelled' : failure.code,
        publicError: cancelled ? '已取消视频分析' : failure.message.slice(0, 400),
      })
      controller.settling = true
      try { job = await settleBilling(job, cancelled ? 'cancelled' : 'failed') }
      finally { controller.settling = false }
      job = store.updateJob(id, {
        status: cancelled ? 'cancelled' : 'failed',
        stage: cancelled ? 'cancelled' : 'failed',
        progress: 100,
        retryable: !cancelled,
        completedAt: new Date().toISOString(),
      })
    } finally {
      active.delete(id)
      running = Math.max(0, running - 1)
      pump()
    }
  }

  function pump() {
    while (running < Math.max(1, maxConcurrent) && queue.length) {
      const next = queue.shift()
      if (next && !active.has(next)) void run(next)
    }
  }

  function enqueue(id) {
    if (!queue.includes(id) && !active.has(id)) queue.push(id)
    pump()
  }

  async function submit(userId, input = {}) {
    const prepared = await prepare(userId, input)
    const existing = store.getJobByIdempotencyKey(prepared.idempotencyKey)
    if (existing) return { job: existing, reused: true }
    const id = jobId()
    let reservation = null
    try {
      reservation = await billing.reserve?.({ id, userId, modelId: prepared.request.modelId, duration: prepared.source.analyzedDuration })
      const created = store.createJob({
        id,
        userId: String(userId),
        assetId: prepared.request.assetId,
        requestId: prepared.request.requestId,
        modelId: prepared.request.modelId,
        source: prepared.source,
        sourceHash: prepared.sourceHash,
        idempotencyKey: prepared.idempotencyKey,
        status: 'queued',
        stage: 'queued',
        progress: STAGE_PROGRESS.queued,
        attempt: 1,
        evidencePackId: '',
        reportPackId: '',
        failedStage: '',
        retryable: false,
        billing: reservation ? { reservationId: reservation.reservationId || id, status: 'reserved', totalCost: reservation.totalCost || 0, remaining: reservation.remaining } : null,
      }, prepared.idempotencyKey)
      if (!created.reused) enqueue(created.job.id)
      else if (reservation && billing.release) {
        try {
          await billing.release({ id, userId, billing: { reservationId: reservation.reservationId || id, status: 'reserved' } }, 'duplicate_submission')
        } catch {}
      }
      return created
    } catch (error) {
      if (reservation && billing.release) {
        try { await billing.release({ id, userId, billing: { reservationId: reservation.reservationId || id, status: 'reserved' } }, 'create_failed') } catch {}
      }
      throw error
    }
  }

  function get(userId, id) {
    const job = ownedJob(userId, id)
    const evidence = job?.evidencePackId ? store.getEvidence(job.evidencePackId) : null
    const report = job?.reportPackId ? store.getReport(job.reportPackId) : null
    return publicVideoAnalysisJob(job, evidence, report)
  }

  async function cancel(userId, id) {
    let job = ownedJob(userId, id)
    if (!job) return null
    if (VIDEO_ANALYSIS_TERMINAL_STATUSES.includes(job.status)) return get(userId, id)
    const controller = active.get(id)
    if (controller?.settling) throw Object.assign(new Error('视频分析正在结算，请等待任务完成'), { statusCode: 409 })
    controller?.abort()
    const queuedIndex = queue.indexOf(id)
    if (queuedIndex >= 0) queue.splice(queuedIndex, 1)
    job = store.updateJob(id, { retryable: false, publicError: '正在取消视频分析' })
    job = await settleBilling(job, 'cancelled')
    job = store.updateJob(id, { status: 'cancelled', stage: 'cancelled', progress: 100, retryable: false, publicError: '已取消视频分析', completedAt: new Date().toISOString() })
    return publicVideoAnalysisJob(store.getJob(id))
  }

  async function retry(userId, id) {
    let job = ownedJob(userId, id)
    if (!job || job.status !== 'failed' || job.retryable !== true) throw Object.assign(new Error('当前视频分析任务不可重试'), { statusCode: 409 })
    const attempt = Number(job.attempt || 1) + 1
    const reservation = await billing.reserve?.({ id: `${id}:attempt:${attempt}`, userId, modelId: job.modelId, duration: job.source?.analyzedDuration })
    job = store.updateJob(id, {
      status: 'queued', stage: 'queued', progress: STAGE_PROGRESS.queued, attempt, retryable: false, publicError: '', errorCode: '', completedAt: null,
      billing: reservation ? { reservationId: reservation.reservationId || `${id}:attempt:${attempt}`, status: 'reserved', totalCost: reservation.totalCost || 0, remaining: reservation.remaining } : null,
    })
    enqueue(id)
    return publicVideoAnalysisJob(job)
  }

  function recover() {
    for (const job of store.listRecoverableJobs()) {
      const recovered = store.updateJob(job.id, { status: 'queued', stage: 'queued', progress: STAGE_PROGRESS.queued, recoveredAt: new Date().toISOString() })
      if (recovered) enqueue(recovered.id)
    }
  }

  function readEvidenceForBinding(userId, reference = {}, assetId = '') {
    const job = ownedJob(userId, reference.jobId)
    if (!job || job.status !== 'completed' || !job.evidencePackId) throw new Error('视频分析尚未完成')
    if (String(job.assetId) !== String(assetId)) throw new Error('视频分析任务与当前视频不匹配')
    if (String(job.evidencePackId) !== String(reference.evidencePackId)) throw new Error('视频分析证据引用不匹配')
    const pack = store.getEvidence(job.evidencePackId)
    if (!pack || Number(reference.schemaVersion) !== Number(pack.schemaVersion)) throw new Error('视频分析证据版本不可用')
    if (String(pack.userId) !== String(userId) || String(pack.assetId) !== String(assetId)) throw new Error('视频分析证据不属于当前用户')
    return pack
  }

  function readReportForBinding(userId, reference = {}, assetId = '') {
    const job = ownedJob(userId, reference.jobId)
    if (!job || job.status !== 'completed' || !job.evidencePackId || !job.reportPackId) throw new Error('视频分析报告尚未完成')
    const evidence = store.getEvidence(job.evidencePackId)
    const report = store.getReport(job.reportPackId)
    assertVideoReportBinding(report, {
      userId, assetId, jobId: job.id, evidencePackId: evidence?.id, reportPackId: reference.reportPackId,
    })
    return { job, evidence, report }
  }

  return { prepare, submit, get, cancel, retry, recover, readEvidenceForBinding, readReportForBinding, store }
}
