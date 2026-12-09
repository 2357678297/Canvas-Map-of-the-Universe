/**
 * Canvas-import task service — independent atomic task store.
 *
 * This is a bounded-context task store for canvas-import only. It deliberately
 * does not touch `jobs.json` or any other shared queue, and it never records
 * image bytes, keys or credentials. Ownership is always scoped by userId and
 * canvasId; every read/cancel checks the requester's identity.
 *
 * Responsibilities:
 *  - atomic JSON persistence (tmp + rename) under DATA_DIR
 *  - queued/running/completed/failed/cancelled state machine with progress
 *  - concurrency-limited worker pump with per-task AbortController
 *  - restart recovery (running tasks are requeued, queued tasks refreshed)
 *  - 7-day retention cleanup for terminal tasks
 *  - safe logging (redacted event stream)
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const TASK_SCHEMA_VERSION = 1
const ACTIVE_STATUSES = new Set(['queued', 'running'])
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled'])
const DEFAULT_CONCURRENCY = 2
const DEFAULT_RETENTION_DAYS = 7

function safeWriteJson(file, value) {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), 'utf8')
  fs.renameSync(temp, file)
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function nowIso(now = new Date()) {
  return new Date(now).toISOString()
}

function safeText(value, max = 500) {
  return String(value || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max)
}

/** Redact anything that could be a secret or sensitive payload. */
function safeLogEntry(event, data = {}) {
  const clean = {}
  for (const [key, value] of Object.entries(data || {})) {
    if (/api.?key|secret|token|credential|authorization|password|base64|image|bytes|content/i.test(key)) continue
    clean[key] = value
  }
  return { event, ts: nowIso(), ...clean }
}

function createSafeLogger(consoleLike = console) {
  return {
    info(event, data) {
      try { consoleLike.log('[canvas-import]', JSON.stringify(safeLogEntry(event, data))) } catch {}
    },
    warn(event, data) {
      try { consoleLike.warn('[canvas-import]', JSON.stringify(safeLogEntry(event, data))) } catch {}
    },
    error(event, data) {
      try { consoleLike.error('[canvas-import]', JSON.stringify(safeLogEntry(event, data))) } catch {}
    },
  }
}

function publicTask(task) {
  if (!task) return null
  const safe = structuredClone(task)
  delete safe.userId
  delete safe.requestSnapshot
  delete safe.screenshot
  return deepFreeze(safe)
}
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

export function createCanvasImportTaskService({
  dataDir,
  logger = createSafeLogger(),
  concurrency = DEFAULT_CONCURRENCY,
  retentionDays = DEFAULT_RETENTION_DAYS,
  now = () => new Date(),
} = {}) {
  const file = path.join(dataDir, 'canvas-import-tasks.json')
  fs.mkdirSync(dataDir, { recursive: true })
  const controllers = new Map()
  let workerRunning = false
  let activeCount = 0
  let handler = null

  /**
   * Global serialization stage: OSS / local persistence writes are serialized
   * across ALL tasks and ALL users so heavy crop-writes never pile up. This is
   * the "默认串行保存阶段" guarantee; analysis phases still run concurrently
   * up to `concurrency`.
   */
  let serialChain = Promise.resolve()
  function withSerialStage(fn) {
    const run = serialChain.then(
      () => Promise.resolve().then(fn),
      () => Promise.resolve().then(fn),
    )
    serialChain = run.catch(() => {})
    return run
  }

  function readAll() {
    const data = readJson(file, { schemaVersion: TASK_SCHEMA_VERSION, tasks: [] })
    return Array.isArray(data.tasks) ? data.tasks : []
  }

  function writeAll(tasks) {
    safeWriteJson(file, { schemaVersion: TASK_SCHEMA_VERSION, tasks })
  }

  function findTask(taskId) {
    const key = String(taskId || '').trim()
    if (!key) return null
    return readAll().find(task => task.id === key) || null
  }

  function taskId() {
    return `cimpt_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`
  }

  function enqueue({ userId, canvasId, source = 'upload', sourceAssetId = '', screenshot = null, toolNodeId = '', mode = 'source-rect', regionLimits = {}, options = {} } = {}) {
    if (!userId) throw new Error('userId 不能为空')
    const id = taskId()
    const timestamp = nowIso(now())
    const normalizedSource = source === 'screenshot' ? 'screenshot' : source === 'page-asset' ? 'page-asset' : 'upload'
    const safeLimits = regionLimits && typeof regionLimits === 'object' ? regionLimits : {}
    const task = {
      id,
      schemaVersion: TASK_SCHEMA_VERSION,
      userId: String(userId),
      canvasId: safeText(canvasId, 200),
      source: normalizedSource,
      sourceAssetId: safeText(sourceAssetId, 200),
      toolNodeId: safeText(toolNodeId, 200),
      mode: mode === 'individual' ? 'individual' : 'source-rect',
      regionLimits: Object.fromEntries(Object.entries(safeLimits).filter(([, v]) => Number.isFinite(Number(v)))),
      screenshot: screenshot && typeof screenshot === 'object'
        ? {
            nonce: safeText(screenshot.nonce, 120),
            viewportWidth: Math.max(0, Math.round(Number(screenshot.viewportWidth) || 0)),
            viewportHeight: Math.max(0, Math.round(Number(screenshot.viewportHeight) || 0)),
          }
        : null,
      status: 'queued',
      progress: 0,
      phase: 'queued',
      regionProgress: null,
      recoveryCount: 0,
      error: null,
      result: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      startedAt: null,
      finishedAt: null,
    }
    const tasks = readAll()
    tasks.push(task)
    writeAll(tasks)
    logger.info('task_enqueued', { taskId: id, userId: userId.slice(0, 8), source, sourceAssetId })
    pump()
    return publicTask(task)
  }

  function get(userId, taskIdValue) {
    const task = findTask(taskIdValue)
    if (!task) {
      const error = new Error('导入任务不存在')
      error.code = 'TASK_NOT_FOUND'
      throw error
    }
    if (String(task.userId) !== String(userId)) {
      const error = new Error('无权访问该导入任务')
      error.code = 'TASK_FORBIDDEN'
      throw error
    }
    return publicTask(task)
  }

  function cancel(userId, taskIdValue) {
    const tasks = readAll()
    const index = tasks.findIndex(task => task.id === String(taskIdValue || ''))
    if (index < 0) {
      const error = new Error('导入任务不存在')
      error.code = 'TASK_NOT_FOUND'
      throw error
    }
    const task = tasks[index]
    if (String(task.userId) !== String(userId)) {
      const error = new Error('无权取消该导入任务')
      error.code = 'TASK_FORBIDDEN'
      throw error
    }
    if (TERMINAL_STATUSES.has(task.status)) return publicTask(task)
    const controller = controllers.get(task.id)
    if (controller && controller.abort) controller.abort()
    task.status = 'cancelled'
    task.phase = 'cancelled'
    task.finishedAt = nowIso(now())
    task.updatedAt = nowIso(now())
    tasks[index] = task
    writeAll(tasks)
    logger.info('task_cancelled', { taskId: task.id, userId: userId.slice(0, 8) })
    return publicTask(task)
  }

  function countActive(userId) {
    return readAll().filter(task => String(task.userId) === String(userId) && ACTIVE_STATUSES.has(task.status)).length
  }

  function patch(id, patch) {
    const tasks = readAll()
    const index = tasks.findIndex(task => task.id === id)
    if (index < 0) return null
    tasks[index] = { ...tasks[index], ...patch, updatedAt: nowIso(now()) }
    writeAll(tasks)
    return tasks[index]
  }

  function claimNext() {
    const tasks = readAll()
    const next = tasks.find(task => task.status === 'queued')
    if (!next) return null
    const controller = new AbortController()
    controllers.set(next.id, controller)
    const running = {
      ...next,
      status: 'running',
      phase: 'preparing',
      startedAt: next.startedAt || nowIso(now()),
    }
    patch(next.id, { status: 'running', phase: 'preparing', startedAt: running.startedAt })
    return { task: running, controller }
  }

  function reportProgress(taskId, progress, phase) {
    const safeProgress = Math.max(0, Math.min(100, Math.round(Number(progress) || 0)))
    patch(taskId, { progress: safeProgress, phase: safeText(phase, 40) || 'processing' })
  }

  /** Report per-region processing progress (已处理 X / Y 个区域). */
  function reportRegionProgress(taskId, processed, total) {
    const processedValue = Math.max(0, Math.round(Number(processed) || 0))
    const totalValue = Math.max(0, Math.round(Number(total) || 0))
    patch(taskId, { regionProgress: { processed: processedValue, total: totalValue } })
  }

  function releaseSlot(taskId) {
    if (!controllers.delete(taskId)) return
    activeCount = Math.max(0, activeCount - 1)
  }

  function complete(taskId, result) {
    const current = findTask(taskId)
    if (!current || current.status === 'cancelled') {
      releaseSlot(taskId)
      pump()
      return
    }
    const finished = nowIso(now())
    patch(taskId, { status: 'completed', phase: 'completed', progress: 100, result, error: null, finishedAt: finished })
    logger.info('task_completed', { taskId, nodeCount: result?.nodes?.length })
    releaseSlot(taskId)
    pump()
  }

  function fail(taskId, error) {
    const current = findTask(taskId)
    if (!current || current.status === 'cancelled') {
      releaseSlot(taskId)
      pump()
      return
    }
    const finished = nowIso(now())
    const message = safeText(error?.message, 500) || '导入失败'
    const code = safeText(error?.code, 80) || 'IMPORT_FAILED'
    patch(taskId, { status: 'failed', phase: 'failed', error: { code, message }, finishedAt: finished })
    logger.warn('task_failed', { taskId, code })
    releaseSlot(taskId)
    pump()
  }

  function pump() {
    if (!handler || workerRunning || activeCount >= concurrency) return
    workerRunning = true
    try {
      while (activeCount < concurrency) {
        const claimed = claimNext()
        if (!claimed) break
        activeCount += 1
        const { task, controller } = claimed
        logger.info('task_started', { taskId: task.id })
        Promise.resolve()
          .then(() => handler({
            task: { ...task },
            signal: controller.signal,
            reportProgress: (progress, phase) => reportProgress(task.id, progress, phase),
          }))
          .then(result => {
            if (result && typeof result === 'object' && result.schemaVersion) complete(task.id, result)
            else throw new Error('导入处理器未返回有效结果')
          })
          .catch(error => {
            if (controller.signal.aborted) {
              patch(task.id, { status: 'cancelled', phase: 'cancelled', finishedAt: nowIso(now()) })
              releaseSlot(task.id)
              pump()
              return
            }
            fail(task.id, error)
          })
      }
    } finally {
      workerRunning = false
    }
  }

  function startWorker(handlerFn) {
    handler = typeof handlerFn === 'function' ? handlerFn : handler
    if (!handler) throw new Error('缺少任务处理器')
    pump()
    return () => stopWorker()
  }

  function stopWorker() {
    for (const [id, controller] of controllers) {
      controller.abort()
    }
    controllers.clear()
    handler = null
    activeCount = 0
    workerRunning = false
  }

  function recoverOnRestart() {
    const tasks = readAll()
    let changed = 0
    for (const task of tasks) {
      if (task.status === 'running' || task.status === 'queued') {
        task.status = 'queued'
        task.phase = 'queued'
        task.progress = 0
        task.startedAt = null
        task.recoveryCount = Number(task.recoveryCount || 0) + 1
        changed += 1
      }
    }
    if (changed) writeAll(tasks)
    logger.info('restart_recovery', { requeued: changed })
    return changed
  }

  function cleanup() {
    const cutoff = Date.now() - Math.max(1, Math.round(Number(retentionDays) || DEFAULT_RETENTION_DAYS)) * 24 * 60 * 60 * 1000
    const tasks = readAll()
    const kept = tasks.filter(task => {
      if (!TERMINAL_STATUSES.has(task.status)) return true
      const finished = Date.parse(task.finishedAt || task.updatedAt || task.createdAt || 0)
      return Number.isFinite(finished) && finished >= cutoff
    })
    if (kept.length !== tasks.length) writeAll(kept)
    return { removed: tasks.length - kept.length }
  }

  function listForUser(userId, { limit = 20 } = {}) {
    const max = Math.min(50, Math.max(1, Number(limit) || 20))
    return readAll()
      .filter(task => String(task.userId) === String(userId))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, max)
      .map(publicTask)
  }

  function countAll() {
    const tasks = readAll()
    const counts = {}
    for (const task of tasks) {
      counts[task.status] = (counts[task.status] || 0) + 1
    }
    return { total: tasks.length, counts }
  }

  return {
    enqueue,
    get,
    cancel,
    countActive,
    startWorker,
    stopWorker,
    recoverOnRestart,
    cleanup,
    listForUser,
    countAll,
    reportProgress,
    reportRegionProgress,
    withSerialStage,
    complete,
    fail,
    file,
  }
}
