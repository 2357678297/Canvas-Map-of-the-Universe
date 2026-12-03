/**
 * Owns the canvas-import-tool node lifecycle and the page-assets extension
 * bridge. A tool node is a persistent canvas card that accepts uploaded
 * images, connected canvas media, 浪浪 input, or webpage assets extracted by
 * the browser extension, then runs the existing asynchronous decomposition
 * tasks and places result cards linked with named "拆解输入 / 拆解结果" links.
 *
 * Direct canvas operations never write to the chat; only a 浪浪-initiated
 * action (canvas-agent-action) syncs a message. The current camera is always
 * preserved and fitCanvas is never invoked.
 */

import { onUnmounted, readonly, ref } from 'vue'
import { createCanvasImagePreview, uploadCanvasFileToSignedUrl } from '../utils/canvasImageCompression.js'
import {
  buildPageAssetsPayload,
  buildMattingCard,
  checkExtensionAvailability,
  computeInsertCenter,
  importEnOnlyTag,
  isSupportedExtensionOrigin,
  mapImportErrorToChinese,
  normalizePageAssets,
  resultToCanvasNodes,
} from '../utils/canvasImportAdapter.js'
import { CANVAS_IMPORT_BRIDGE_TYPES } from './useCanvasImport.js'

const POLL_INTERVAL_MS = 1500
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled'])
const CARD_TERMINAL_STATUSES = new Set(['completed', 'failed', 'partial', 'cancelled'])
const NONCE_PATTERN = /^[a-zA-Z0-9_-]{32,120}$/
const CAPTURE_ARM_BRIDGE_TYPE = 'WALANGX_CANVAS_IMPORT_CAPTURE_ARM'
const ARMED_BRIDGE_TYPE = 'WALANGX_CANVAS_IMPORT_ARMED'

function statusText(status, phase, progress, regionProgress) {
  if (status === 'queued') return '排队中...'
  if (status === 'running') {
    if (phase === 'reading') return `正在读取原图... ${progress}%`
    if (phase === 'validating') return `正在校验图片... ${progress}%`
    if (phase === 'decomposing') return `正在拆分图片... ${progress}%`
    if (phase === 'cropping' || phase === 'filtering') {
      if (regionProgress && Number(regionProgress.total) > 0 && Number(regionProgress.processed) > 0) {
        return `已处理 ${Number(regionProgress.processed)} / ${Number(regionProgress.total)} 个区域`
      }
      return `正在保存拆分结果... ${progress}%`
    }
    if (phase === 'assembling') return `正在整理结果... ${progress}%`
    return `处理中... ${progress}%`
  }
  if (status === 'completed') return '导入完成'
  if (status === 'cancelled') return '已取消'
  if (status === 'failed') return '导入失败'
  return ''
}

function isImageFile(file) {
  return /^image\/(png|jpeg|webp|gif|bmp)$/i.test(String(file?.type || ''))
}

async function uploadImageToCanvas(file, { http, uploadFile = uploadCanvasFileToSignedUrl } = {}) {
  if (!file) throw new Error('请选择图片')
  const init = await http('POST', '/api/canvas/images/direct-upload/init', {
    name: file.name || 'import.png',
    mime: file.type || 'image/png',
    size: file.size,
  })
  const upload = init?.upload
  if (!init?.ok || !upload?.id || !upload?.original?.signedUrl) throw new Error(init?.error || '上传初始化失败')
  const previewFile = await createCanvasImagePreview(file)
  const uploadOptions = {
    provider: upload.provider,
    mode: upload.uploadMode,
    mime: upload.mime || file.type,
  }
  const transfers = [uploadFile(file, upload.original.signedUrl, uploadOptions)]
  if (previewFile && upload.preview?.signedUrl) {
    transfers.push(uploadFile(previewFile, upload.preview.signedUrl, {
      ...uploadOptions,
      mime: upload.preview.mime || previewFile.type,
    }))
  }
  await Promise.all(transfers)
  const previewUploaded = Boolean(previewFile && upload.preview?.signedUrl)
  const completed = await http('POST', '/api/canvas/images/direct-upload/complete', {
    id: upload.id,
    name: upload.name,
    mime: upload.mime,
    size: file.size,
    previewUploaded,
  })
  const item = completed?.item
  if (!completed?.ok || !item?.id) throw new Error(completed?.error || '上传确认失败')
  return { assetId: item.id, item }
}

export function useCanvasImportTool(options = {}) {
  const { http, canUpload = true, enableExtension = true } = options
  const busy = ref(false)
  const errorMessage = ref('')
  const pendingNonce = ref('')
  const armedScreenshot = ref(false)
  const extensionState = ref({ installed: false, originSupported: true, ready: false })
  const activeCard = ref(null)

  let pollTimer = null
  let pollTimerToken = 0
  let pollEpoch = 0 // bumped on stop/cancel/unmount; stale poll responses must not write
  let pollInFlight = false // single-flight guard: only one poll round runs at a time
  let pollRestartRequested = false
  let disposeBridge = null
  const cardTasks = new Map() // toolNodeId -> Map<taskId, { task, source, assetUrl, inserted }>
  const claimedNonces = new Set()

  function refs() {
    return {
      windowRef: options.windowRef || (typeof window !== 'undefined' ? window : null),
      locationRef: options.locationRef || (typeof location !== 'undefined' ? location : null),
      documentRef: options.documentRef || (typeof document !== 'undefined' ? document : null),
    }
  }

  function currentCanvasId() {
    return String(options.getCanvasId?.() || '').trim()
  }

  function toolCardFor(value) {
    if (value?.kind === 'canvas-import-tool') return value
    if (value?.id && options.getActiveToolCard) {
      const card = options.getActiveToolCard()
      return String(card?.id) === String(value.id) ? card : null
    }
    return options.getActiveToolCard?.() || null
  }

  function resolveLiveToolCard(value) {
    const id = String(value?.id || value || '')
    if (id && typeof options.getAllToolCards === 'function') {
      const live = (options.getAllToolCards() || []).find(card => card?.kind === 'canvas-import-tool' && String(card.id) === id)
      if (live) return live
    }
    return toolCardFor(value)
  }

  function touch(card) {
    if (options.onTouchCard && card) options.onTouchCard(card)
  }

  function setToolStatus(card, patch) {
    if (!card) return
    Object.assign(card, patch)
    touch(card)
  }

  /** Explicitly persist durable bookkeeping (terminal state, task ids, result
   *  ids) through the host; progress ticks never call this. */
  function persistToolState(card) {
    if (!card) return
    if (typeof options.onToolPersist === 'function') options.onToolPersist(card)
    else touch(card)
  }

  function setToolError(card, message) {
    if (!card) return
    setToolStatus(card, { status: 'failed', phase: 'failed', loading: false, error: String(message || '导入失败').slice(0, 240) })
  }

  function recordTaskOutcome(card, taskId, outcome) {
    if (!card?.id || !taskId) return
    const key = outcome === 'completed' ? 'completedTaskIds' : outcome === 'failed' ? 'failedTaskIds' : 'cancelledTaskIds'
    if (Array.isArray(card[key]) && card[key].includes(String(taskId))) return
    card[key] = [...new Set([...(Array.isArray(card[key]) ? card[key] : []), String(taskId)])]
  }

  function resultIdPrefixForTask(taskId) {
    const safeTaskId = String(taskId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100) || 'node'
    return `ci-ci-import-${safeTaskId}-`
  }

  function hasPersistedResultForTask(card, taskId, existingIds = null) {
    const resultIds = (Array.isArray(card?.resultCardIds) ? card.resultCardIds : []).map(String)
    if (!resultIds.length || !taskId) return false
    const liveIds = existingIds instanceof Set ? resultIds.filter(id => existingIds.has(id)) : resultIds
    const deterministicPrefix = resultIdPrefixForTask(taskId)
    if (liveIds.some(id => id.startsWith(deterministicPrefix))) return true
    const completedIds = (Array.isArray(card?.completedTaskIds) ? card.completedTaskIds : []).map(String)
    // Earliest single-task projects did not persist deterministic result ids.
    return liveIds.length > 0 && completedIds.length === 1 && completedIds[0] === String(taskId)
  }

  function hasDiscardedResultForTask(card, taskId) {
    if (!taskId) return false
    const prefix = resultIdPrefixForTask(taskId)
    return (Array.isArray(card?.discardedResultIds) ? card.discardedResultIds : [])
      .map(String)
      .some(id => id.startsWith(prefix))
  }

  function tasksFor(card) {
    if (!card?.id) return new Map()
    if (!cardTasks.has(String(card.id))) cardTasks.set(String(card.id), new Map())
    return cardTasks.get(String(card.id))
  }

  function refreshExtensionState() {
    const { documentRef, locationRef } = refs()
    const detected = checkExtensionAvailability({ documentRef, locationRef })
    extensionState.value = {
      ...detected,
      installed: extensionState.value.installed || detected.installed,
      ready: extensionState.value.ready || detected.ready,
    }
    return extensionState.value
  }

  function syncPageStateAttributes(card) {
    const { documentRef } = refs()
    const element = documentRef?.documentElement
    if (!element) return
    // Only the extension content script may set walangxCanvasImport=ready.
    // This function only reflects the tool/session state the extension may
    // observe for binding decisions.
    const hasActiveTool = Boolean(card && card.kind === 'canvas-import-tool')
    element.dataset.walangxCanvasImportTool = hasActiveTool ? 'active' : ''
    element.dataset.walangxCanvasImportSession = currentCanvasId() ? '1' : ''
  }

  function nonceFromUrl() {
    const { locationRef } = refs()
    if (!locationRef?.href) return ''
    try {
      const nonce = new URL(locationRef.href).searchParams.get('canvasImportNonce') || ''
      return NONCE_PATTERN.test(nonce) ? nonce : ''
    } catch { return '' }
  }

  function clearNonceFromUrl() {
    const { windowRef, locationRef } = refs()
    if (!windowRef?.history?.replaceState || !locationRef?.href) return
    try {
      const url = new URL(locationRef.href)
      if (!url.searchParams.has('canvasImportNonce')) return
      url.searchParams.delete('canvasImportNonce')
      windowRef.history.replaceState(windowRef.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    } catch {}
  }

  function claimNonce(nonce = nonceFromUrl()) {
    const { windowRef, locationRef } = refs()
    if (!windowRef || !locationRef || !NONCE_PATTERN.test(String(nonce || ''))) return false
    if (!isSupportedExtensionOrigin(locationRef.origin)) return false
    if (claimedNonces.has(String(nonce))) return false
    claimedNonces.add(String(nonce))
    if (pendingNonce.value && String(nonce) !== pendingNonce.value) armedScreenshot.value = false
    pendingNonce.value = String(nonce)
    windowRef.postMessage({ type: CANVAS_IMPORT_BRIDGE_TYPES.claim, nonce: pendingNonce.value }, locationRef.origin)
    return true
  }

  async function submitImage(file, card) {
    const target = toolCardFor(card)
    if (!file || !target) return null
    if (!isImageFile(file)) {
      setToolError(target, '导入仅支持 PNG、JPEG、WebP、GIF 或 BMP 图片')
      return null
    }
    if (file.size > 48 * 1024 * 1024) {
      setToolError(target, '图片过大，请选择 48MB 以内的图片')
      return null
    }
    if (!currentCanvasId()) {
      setToolError(target, '请先打开一个画布项目')
      return null
    }
    busy.value = true
    errorMessage.value = ''
    // A fresh run never aggregates previous runs' outcomes; single-image upload
    // resets the current-run set exactly like batch/page-asset runs.
    if (target) target.currentRunTaskIds = []
    setToolStatus(target, { status: 'running', phase: 'reading', progress: 0, loading: true, error: '', source: 'upload' })
    try {
      const { assetId } = await uploadImageToCanvas(file, { http, uploadFile: options.uploadFile })
      return await runImport(target, { sourceAssetId: assetId, source: 'upload' })
    } catch (error) {
      setToolError(target, mapImportErrorToChinese(error))
      return null
    } finally {
      busy.value = false
    }
  }

  async function runImport(card, { sourceAssetId, source = 'upload', screenshot = null, label = '' } = {}) {
    const target = toolCardFor(card)
    if (!target) return null
    if (!sourceAssetId) {
      setToolError(target, '缺少源图片')
      return null
    }
    if (!currentCanvasId()) {
      setToolError(target, '请先打开一个画布项目')
      return null
    }
    const path = source === 'screenshot' ? '/api/canvas/import-screenshot' : '/api/canvas/import-image'
    setToolStatus(target, {
      status: 'running',
      phase: 'reading',
      progress: 0,
      loading: true,
      error: '',
      source: source === 'screenshot' ? 'screenshot' : 'upload',
    })
    try {
      const data = await http('POST', path, {
        sourceAssetId,
        canvasId: currentCanvasId(),
        toolNodeId: target.id,
        ...(source === 'screenshot' ? { screenshot } : {}),
      })
      if (!data?.ok || !data?.task) throw new Error(data?.error || '任务创建失败')
      const taskMap = tasksFor(target)
      taskMap.set(String(data.task.id), { task: data.task, source, assetUrl: label || '', inserted: false })
      target.importTaskIds = [...new Set([...(target.importTaskIds || []), String(data.task.id)])]
      target.currentRunTaskIds = [...new Set([...(target.currentRunTaskIds || []), String(data.task.id)])]
      target.lastRunTaskIds = [...new Set([...(target.currentRunTaskIds || []), String(data.task.id)])]
      persistToolState(target)
      startPolling()
      return data.task
    } catch (error) {
      setToolError(target, mapImportErrorToChinese(error))
      return null
    }
  }

  async function runImportBatch(card, sources = []) {
    const target = toolCardFor(card)
    if (!target) return []
    const usable = (Array.isArray(sources) ? sources : []).filter(source => source && source.assetId)
    if (!usable.length) {
      setToolError(target, '没有可拆解的图片，请先选择或连接画布图片')
      return []
    }
    if (!currentCanvasId()) {
      setToolError(target, '请先打开一个画布项目')
      return []
    }
    setToolStatus(target, {
      status: 'running',
      phase: 'reading',
      progress: 0,
      loading: true,
      error: '',
      source: 'upload',
    })
    // A fresh run must never aggregate previous runs' task outcomes. History
    // stays on importTaskIds/completedTaskIds/… for tracing only.
    target.currentRunTaskIds = []
    const results = []
    for (const source of usable) {
      // Independent async task per source; a failure on one never skips the rest.
      const task = await runImport(target, {
        sourceAssetId: source.assetId,
        source: 'upload',
        label: source.label || '画布媒体',
      })
      results.push(task)
    }
    return results.filter(Boolean)
  }

  async function submitScreenshot(card, { nonce, imageDataUrl, width, height } = {}) {
    const target = toolCardFor(card)
    if (!target || !NONCE_PATTERN.test(String(nonce || '')) || !imageDataUrl) {
      if (target) setToolError(target, '未收到有效的扩展截图')
      return null
    }
    busy.value = true
    if (target) target.currentRunTaskIds = []
    try {
      if (!currentCanvasId()) throw Object.assign(new Error('请先打开一个画布项目'), { code: 'CANVAS_REQUIRED' })
      const match = String(imageDataUrl || '').match(/^data:(image\/(?:png|jpeg|webp));base64,([a-zA-Z0-9+/=\s]+)$/)
      if (!match) throw new Error('截图数据无效')
      const binary = atob(match[2].replace(/\s/g, ''))
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
      const blob = new Blob([bytes], { type: match[1] })
      const extension = blob.type === 'image/jpeg' ? 'jpg' : 'png'
      const file = new File([blob], `screenshot-${Date.now()}.${extension}`, { type: blob.type || 'image/png' })
      const { assetId } = await uploadImageToCanvas(file, { http, uploadFile: options.uploadFile })
      return await runImport(target, {
        sourceAssetId: assetId,
        source: 'screenshot',
        screenshot: {
          nonce: String(nonce),
          viewportWidth: Math.max(0, Math.round(Number(width) || 0)),
          viewportHeight: Math.max(0, Math.round(Number(height) || 0)),
        },
      })
    } catch (error) {
      setToolError(target, mapImportErrorToChinese(error))
      return null
    } finally {
      busy.value = false
    }
  }

  async function runPageAssets(card, assets) {
    const target = toolCardFor(card)
    if (!target) return null
    const payload = buildPageAssetsPayload({ canvasId: currentCanvasId(), toolNodeId: target.id, assets })
    if (!payload) {
      setToolError(target, '没有可导入的网页素材')
      return null
    }
    if (!currentCanvasId()) {
      setToolError(target, '请先打开一个画布项目并登录')
      return null
    }
    busy.value = true
    errorMessage.value = ''
    setToolStatus(target, {
      status: 'running',
      phase: 'reading',
      progress: 0,
      loading: true,
      error: '',
      source: 'page-assets',
    })
    target.currentRunTaskIds = []
    try {
      const data = await http('POST', '/api/canvas/import-page-assets', payload)
      if (!data?.ok || !Array.isArray(data?.tasks) || !data.tasks.length) {
        const warning = (Array.isArray(data?.warnings) ? data.warnings : [])[0]?.message
        const error = new Error(warning || data?.error || '网页素材导入失败')
        error.code = String(data?.code || 'PAGE_ASSETS_ALL_FAILED')
        throw error
      }
      const taskMap = tasksFor(target)
      for (const task of data.tasks) {
        if (!task?.id) continue
        taskMap.set(String(task.id), { task, source: 'page-asset', inserted: false })
        target.importTaskIds = [...new Set([...(target.importTaskIds || []), String(task.id)])]
        target.currentRunTaskIds = [...new Set([...(target.currentRunTaskIds || []), String(task.id)])]
        target.lastRunTaskIds = [...new Set([...(target.currentRunTaskIds || []), String(task.id)])]
      }
      const failedItems = (Array.isArray(data.warnings) ? data.warnings : []).length
      if (failedItems) errorMessage.value = `${failedItems} 个素材未通过校验，其余正在拆解`
      else errorMessage.value = ''
      persistToolState(target)
      startPolling()
      return data.tasks
    } catch (error) {
      setToolError(target, mapImportErrorToChinese(error))
      return null
    } finally {
      busy.value = false
    }
  }

  async function insertResult(card, taskEntry) {
    let target = resolveLiveToolCard(card)
    const task = taskEntry?.task
    const taskId = String(task?.id || '')
    const alreadyInserted = taskId && Array.isArray(target?.insertedTaskIds) && target.insertedTaskIds.includes(taskId)
    if (taskEntry.inserted || alreadyInserted) return { resolved: true, inserted: false }
    if (!target || !task?.result) return { resolved: false, error: '拆解任务已完成，但暂时无法读取结果' }
    const viewport = options.getViewport?.() || { left: 0, top: 0, width: 800, height: 600 }
    const camera = options.getCamera?.() || { x: 0, y: 0, scale: 1 }
    const center = computeInsertCenter(viewport, camera)
    const existingIds = options.getExistingIds?.() || []
    // Deterministic batch id so a crash between insertion and save never
    // duplicates the same task's result cards after a refresh. The batch is
    // built with an empty id set so a re-insert produces identical card ids,
    // which we then compare against the live canvas for conflict recovery.
    const batchId = `ci-import-${taskId}`
    const converted = resultToCanvasNodes(task.result, {
      centerX: center.x,
      centerY: center.y,
      existingIds: [],
      zBase: Math.max(5, Math.round(Number(options.getZBase?.() || 5))),
      batchId,
      layoutMode: 'grid',
    })
    const discardedResultIds = new Set((Array.isArray(target.discardedResultIds) ? target.discardedResultIds : []).map(String))
    converted.cards = converted.cards.filter(card => !discardedResultIds.has(String(card.id)))
    if (!converted.cards.length) {
      taskEntry.inserted = true
      target.completedTaskIds = [...new Set([...(target.completedTaskIds || []), taskId])]
      target.insertedTaskIds = [...new Set([...(target.insertedTaskIds || []), taskId])]
      target.emptyResultTaskIds = [...new Set([...(target.emptyResultTaskIds || []), taskId])]
      persistToolState(target)
      return { resolved: true, inserted: false, empty: true }
    }
    const existingIdSet = new Set(existingIds.map(String))
    const conflicts = converted.cards.filter(card => existingIdSet.has(String(card.id)))
    if (conflicts.length === converted.cards.length) {
      // Every result card already exists: a previous session inserted this
      // task. Recover bookkeeping without creating duplicates.
      target = resolveLiveToolCard(target)
      taskEntry.inserted = true
      if (taskId) target.completedTaskIds = [...new Set([...(target.completedTaskIds || []), taskId])]
      if (taskId) target.insertedTaskIds = [...new Set([...(target.insertedTaskIds || []), taskId])]
      const resultIds = converted.cards.map(card => card.id)
      canvasLinksToolResult(target, resultIds)
      const prev = new Set(target.resultCardIds || [])
      for (const id of resultIds) prev.add(String(id))
      target.resultCardIds = [...prev]
      target.totalNodes = Math.max(Number(target.totalNodes || 0), Number(prev.size))
      persistToolState(target)
      return { resolved: true, inserted: false, recovered: true }
    }
    if (conflicts.length) return { resolved: false, error: '拆解结果与画布现有节点冲突，请刷新后重试' }
    const inserted = await options.onInsertBatch?.(converted)
    if (inserted === false) return { resolved: false, error: '拆解已完成，但结果写入画布失败，请刷新后重试' }
    // Hosts may normalize the canvas by cloning every node while inserting the
    // result batch. Rebind before writing durable state so it reaches the card
    // currently rendered and persisted by the canvas.
    target = resolveLiveToolCard(target)
    if (!target) return { resolved: false, error: '拆解已完成，但工具节点状态同步失败，请刷新后重试' }
    taskEntry.inserted = true
    if (taskId) target.completedTaskIds = [...new Set([...(target.completedTaskIds || []), taskId])]
    if (taskId) target.insertedTaskIds = [...new Set([...(target.insertedTaskIds || []), taskId])]
    const resultIds = inserted?.cardIds?.length ? inserted.cardIds : converted.cards.map(card => card.id)
    canvasLinksToolResult(target, resultIds)
    const prev = new Set(target.resultCardIds || [])
    for (const id of resultIds) prev.add(String(id))
    target.resultCardIds = [...prev]
    target.totalNodes = Number(target.totalNodes || 0) + resultIds.length
    persistToolState(target)
    return { resolved: true, inserted: true }
  }

  function canvasLinksToolResult(toolCard, resultIds) {
    const links = options.onLinkResult?.(toolCard, resultIds)
    if (links) return links
    return null
  }

  function applyMonotonicSnapshot(entry, next) {
    if (!entry || !next || typeof next !== 'object') return false
    const prevStatus = String(entry.task?.status || '')
    const nextStatus = String(next.status || '')
    // Terminal snapshots are authoritative and must never regress to running.
    if (TERMINAL_STATUSES.has(prevStatus)) {
      if (prevStatus === nextStatus) {
        entry.task = { ...entry.task, ...next }
        return true
      }
      return false
    }
    // Monotonic by server updatedAt: a stale (older) response may not overwrite
    // a newer snapshot already applied for this task.
    const prevAt = String(entry.task?.updatedAt || '')
    const nextAt = String(next.updatedAt || '')
    if (prevAt && nextAt && String(nextAt) < String(prevAt)) return false
    entry.task = next
    return true
  }

  async function pollCard(card, epoch) {
    let target = resolveLiveToolCard(card)
    if (!target) return false
    if (epoch !== pollEpoch) return false
    const taskMap = tasksFor(target)
    if (!taskMap.size) return false
    // Only tasks belonging to the current run drive aggregation. Historical
    // task ids stay on the card (completedTaskIds/failedTaskIds/…) for tracing
    // but never pollute a fresh run's status/progress.
    const runIds = new Set((Array.isArray(target.currentRunTaskIds) ? target.currentRunTaskIds : []).map(String))
    const isCurrentRunTask = (id) => !runIds.size || runIds.has(String(id))
    const entries = [...taskMap.values()]
    let anyActive = false
    let completedCount = 0
    let failedCount = 0
    let cancelledCount = 0
    let lastProgress = 0
    let lastPhase = 'queued'
    let lastStatus = 'queued'
    let lastRegionProgress = null
    let firstError = ''
    let terminalSnapshot = null
    for (const entry of entries) {
      const taskId = String(entry.task?.id || '')
      if (!taskId) continue
      if (epoch !== pollEpoch) return false
      // Historical tasks from earlier runs never participate in aggregation;
      // they are retained on the card for tracing only.
      if (!isCurrentRunTask(taskId)) continue
      if (TERMINAL_STATUSES.has(entry.task?.status)) {
        if (entry.task.status === 'completed') {
          const insertion = await insertResult(target, entry)
          target = resolveLiveToolCard(target)
          if (insertion.resolved) completedCount += 1
          else {
            failedCount += 1
            if (!firstError) firstError = insertion.error
          }
        } else if (entry.task.status === 'failed') {
          recordTaskOutcome(target, taskId, 'failed')
          failedCount += 1
          if (!firstError) firstError = entry.task.error?.message || ''
        } else {
          recordTaskOutcome(target, taskId, 'cancelled')
          cancelledCount += 1
        }
        continue
      }
      try {
        const data = await http('GET', `/api/canvas/import-tasks/${encodeURIComponent(taskId)}`)
        const next = data?.task
        const applied = applyMonotonicSnapshot(entry, next)
        if (epoch !== pollEpoch) return false
        const current = entry.task
        if (applied && TERMINAL_STATUSES.has(current?.status)) {
          if (current.status === 'completed') {
            const insertion = await insertResult(target, entry)
            target = resolveLiveToolCard(target)
            if (insertion.resolved) completedCount += 1
            else {
              failedCount += 1
              if (!firstError) firstError = insertion.error
            }
          } else if (current.status === 'failed') {
            recordTaskOutcome(target, taskId, 'failed')
            failedCount += 1
            if (!firstError) firstError = current.error?.message || ''
          } else {
            recordTaskOutcome(target, taskId, 'cancelled')
            cancelledCount += 1
          }
          continue
        }
        if (!applied) {
          // Stale response for a still-running task: keep polling without
          // regressing the applied snapshot.
          anyActive = true
          continue
        }
        lastProgress = Math.max(lastProgress, Number(current?.progress || 0))
        lastPhase = String(current?.phase || lastPhase)
        lastStatus = String(current?.status || lastStatus)
        if (current?.regionProgress && Number(current.regionProgress.total) > 0) {
          lastRegionProgress = current.regionProgress
        }
        entry.task = current || entry.task
        anyActive = true
        touch(target)
      } catch (error) {
        firstError = mapImportErrorToChinese(error)
        anyActive = true
      }
    }
    if (epoch !== pollEpoch) return false
    target = resolveLiveToolCard(target)
    if (!target) return false
    if (!anyActive) {
      if (completedCount && !failedCount && !cancelledCount) {
        terminalSnapshot = { status: 'completed', phase: 'completed', progress: 100, loading: false, error: '' }
      } else if (failedCount || cancelledCount) {
        terminalSnapshot = {
          status: failedCount && completedCount ? 'partial' : failedCount ? 'failed' : 'cancelled',
          phase: 'failed',
          loading: false,
          error: firstError || (failedCount ? '部分拆解失败' : '导入已取消'),
        }
      }
      if (terminalSnapshot) {
        target.lastRunTaskIds = [...runIds]
        setToolStatus(target, terminalSnapshot)
        persistToolState(target)
      }
      if (typeof options.onToolTerminal === 'function') options.onToolTerminal(target)
      return false
    }
    // Never regress a terminal card back to running from a stale round.
    if (!CARD_TERMINAL_STATUSES.has(target.status)) {
      setToolStatus(target, {
        status: 'running',
        phase: lastPhase,
        progress: lastProgress,
        regionProgress: lastRegionProgress,
        loading: true,
        error: '',
      })
    }
    if (typeof options.onToolProgress === 'function') {
      options.onToolProgress(target, { progress: lastProgress, phase: lastPhase, regionProgress: lastRegionProgress })
    }
    return true
  }

  function collectToolCards() {
    if (typeof options.getAllToolCards === 'function') {
      return (options.getAllToolCards() || []).filter(card => card && card.kind === 'canvas-import-tool')
    }
    const active = toolCardFor(activeCard.value) || options.getActiveToolCard?.() || null
    return active ? [active] : []
  }

  async function pollAll() {
    // Always run one fresh round when directly awaited. If a round is already
    // in flight, note that a follow-up is wanted and let the current round
    // schedule it; the single-flight timer never starts a second concurrent
    // round on its own.
    if (pollInFlight) {
      pollRestartRequested = true
      return false
    }
    pollInFlight = true
    const epoch = pollEpoch
    try {
      const cards = collectToolCards()
      let anyActive = false
      for (const card of cards) {
        if (epoch !== pollEpoch) break
        const active = await pollCard(card, epoch)
        if (active) anyActive = true
      }
      if (epoch === pollEpoch && anyActive) schedulePollRound()
      return anyActive
    } finally {
      pollInFlight = false
      if (pollRestartRequested) {
        pollRestartRequested = false
        if (epoch === pollEpoch) schedulePollRound()
        else void pollAll()
      }
    }
  }

  function schedulePollRound(delay = POLL_INTERVAL_MS) {
    if (pollTimer) return
    const token = ++pollTimerToken
    pollTimer = setTimeout(() => {
      if (token !== pollTimerToken) return // superseded by a newer timer
      pollTimer = null
      void pollAll()
    }, delay)
  }

  function startPolling() {
    if (pollTimer || pollInFlight) {
      pollRestartRequested = true
      return
    }
    // Defer the first round so callers can still drive explicit pollAll()
    // rounds (tests, cancel) without colliding with an in-flight round.
    schedulePollRound(0)
  }

  function stopPolling() {
    pollEpoch += 1
    pollTimerToken += 1
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
    pollRestartRequested = false
  }

  async function cancel(card) {
    const target = toolCardFor(card)
    if (!target) return
    // Invalidate any in-flight poll round so a stale running snapshot cannot
    // overwrite the cancelled terminal state.
    pollEpoch += 1
    const taskMap = tasksFor(target)
    const ids = [...taskMap.keys()]
    await Promise.all(ids.map(async (taskId) => {
      try {
        const data = await http('POST', `/api/canvas/import-tasks/${encodeURIComponent(taskId)}/cancel`)
        if (data?.task) taskMap.set(taskId, { ...taskMap.get(taskId), task: data.task })
        else {
          const current = taskMap.get(taskId)
          if (current) current.task = { ...current.task, status: 'cancelled', phase: 'cancelled' }
        }
      } catch {
        const current = taskMap.get(taskId)
        if (current) current.task = { ...current.task, status: 'cancelled', phase: 'cancelled' }
      }
      const current = taskMap.get(taskId)
      if (current) recordTaskOutcome(target, taskId, String(current.task?.status || 'cancelled'))
    }))
    setToolStatus(target, {
      status: 'cancelled',
      phase: 'cancelled',
      loading: false,
      error: Array.isArray(target.resultCardIds) && target.resultCardIds.length ? '' : '导入已取消',
    })
    persistToolState(target)
    if (typeof options.onToolTerminal === 'function') options.onToolTerminal(target)
    // Keep polling other tool nodes; only re-evaluate after this card stops.
    await pollAll()
  }

  function resumeCard(card) {
    const target = toolCardFor(card)
    if (!target) return
    const taskMap = tasksFor(target)
    const statusById = new Map()
    for (const id of target.completedTaskIds || []) statusById.set(String(id), 'completed')
    for (const id of target.failedTaskIds || []) statusById.set(String(id), 'failed')
    for (const id of target.cancelledTaskIds || []) statusById.set(String(id), 'cancelled')
    const existingIds = new Set((options.getExistingIds?.() || []).map(String))
    const removedTaskIds = new Set((Array.isArray(target.discardedTaskIds) ? target.discardedTaskIds : []).map(String))
    const discardedResultIds = new Set((Array.isArray(target.discardedResultIds) ? target.discardedResultIds : []).map(String))
    const emptyTaskIds = new Set((Array.isArray(target.emptyResultTaskIds) ? target.emptyResultTaskIds : []).map(String))
    const previousResultIds = (Array.isArray(target.resultCardIds) ? target.resultCardIds : []).map(String)
    const liveResultIds = previousResultIds.filter(id => existingIds.has(id) && !discardedResultIds.has(id))
    const insertedIds = new Set((Array.isArray(target.insertedTaskIds) ? target.insertedTaskIds : []).map(String))
    let repairedStaleReceipts = liveResultIds.length !== previousResultIds.length
    target.resultCardIds = liveResultIds
    target.totalNodes = liveResultIds.length
    for (const taskId of [...insertedIds]) {
      if (removedTaskIds.has(taskId) || emptyTaskIds.has(taskId) || hasDiscardedResultForTask(target, taskId)) continue
      if (!hasPersistedResultForTask(target, taskId, existingIds)) {
        insertedIds.delete(taskId)
        repairedStaleReceipts = true
      }
    }
    let migratedInsertionReceipts = false
    for (const taskId of target.completedTaskIds || []) {
      if (!insertedIds.has(String(taskId)) && hasPersistedResultForTask(target, taskId, existingIds)) {
        insertedIds.add(String(taskId))
        migratedInsertionReceipts = true
      }
    }
    target.insertedTaskIds = [...insertedIds]
    if (migratedInsertionReceipts || repairedStaleReceipts) persistToolState(target)
    // Restore judgment is owned by the most recent run only: lastRunTaskIds
    // when present, otherwise (old cards) the latest importTaskIds task.
    // Historical failures from earlier runs stay on failedTaskIds for tracing
    // but never re-enter the current run, so a card holding both a historical
    // failure and a recent success is restored as completed/100%, never as
    // partial or with historical failure copy. Result nodes and links for all
    // historical tasks remain intact on resultCardIds/completedTaskIds. Only
    // the latest run's tasks are counted; a latest task still awaiting server
    // truth stays in the current run for polling and does not finalize here.
    const importIds = (Array.isArray(target.importTaskIds) ? target.importTaskIds : []).map(String)
    const lastRunIds = (Array.isArray(target.lastRunTaskIds) ? target.lastRunTaskIds : []).map(String)
    const latestRunIds = lastRunIds.length
      ? lastRunIds
      : (importIds.length ? [importIds[importIds.length - 1]] : [])
    const latestOutcomes = latestRunIds.map(id => statusById.get(String(id)))
    const allLatestTerminal = latestRunIds.length > 0
      && latestOutcomes.every(status => status === 'completed' || status === 'failed' || status === 'cancelled')
    if (allLatestTerminal) {
      const completedCount = latestOutcomes.filter(status => status === 'completed').length
      const failedCount = latestOutcomes.filter(status => status === 'failed').length
      const cancelledCount = latestOutcomes.filter(status => status === 'cancelled').length
      if (completedCount === latestRunIds.length) {
        // Latest run fully succeeded: restore completed/100% with no error even
        // when historical importTaskIds runs recorded failures.
        setToolStatus(target, { status: 'completed', phase: 'completed', progress: 100, loading: false, error: '' })
      } else if (failedCount || cancelledCount) {
        setToolStatus(target, {
          status: failedCount && completedCount ? 'partial' : failedCount ? 'failed' : 'cancelled',
          phase: 'failed',
          loading: false,
          error: target.error || (failedCount ? '部分拆解失败' : '导入已取消'),
        })
      }
      persistToolState(target)
    }
    // Rebuild the current-run set from persisted state: only tasks that are not
    // yet recorded terminal belong to the run still awaiting server truth. Old
    // cards persisted as running/decomposing/35 heal from this: their tasks are
    // still in the current run, so polling compares against the server and
    // converges to the real terminal state instead of trusting the stale card.
    const persistedRunIds = (Array.isArray(target.currentRunTaskIds) ? target.currentRunTaskIds : []).map(String)
    const needsRecovery = id => {
      const known = statusById.get(String(id))
      return !known || (known === 'completed' && !insertedIds.has(String(id)) && !removedTaskIds.has(String(id)))
    }
    const currentRunIds = [...new Set([
      ...persistedRunIds,
      ...importIds.filter(needsRecovery),
    ])].filter(needsRecovery)
    target.currentRunTaskIds = currentRunIds
    for (const taskId of target.importTaskIds || []) {
      if (taskMap.has(String(taskId))) continue
      const known = statusById.get(String(taskId))
      if (known) {
        const inserted = known === 'completed' && (insertedIds.has(String(taskId)) || removedTaskIds.has(String(taskId)))
        // A completed server task without an insertion receipt must be fetched
        // again so its deterministic result cards can be restored after refresh.
        taskMap.set(String(taskId), {
          task: inserted || known !== 'completed'
            ? { id: taskId, status: known }
            : { id: taskId, status: 'queued' },
          inserted,
        })
      } else {
        taskMap.set(String(taskId), { task: { id: taskId, status: 'queued' }, inserted: false })
      }
    }
    if (currentRunIds.length) startPolling()
  }

  function bindCard(card) {
    activeCard.value = toolCardFor(card) || null
    if (activeCard.value) syncPageStateAttributes(activeCard.value)
    if (enableExtension) startBridge()
  }

  function unbindCard(card) {
    if (card && activeCard.value && String(card.id) === String(activeCard.value.id)) {
      activeCard.value = null
    }
    syncPageStateAttributes(null)
  }

  function ensureToolCard() {
    if (typeof options.ensureToolNode === 'function') {
      const created = options.ensureToolNode()
      if (created) {
        activeCard.value = toolCardFor(created)
        syncPageStateAttributes(activeCard.value)
      }
      return created
    }
    return null
  }

  function requestRegionScreenshot() {
    const { windowRef, locationRef } = refs()
    if (!windowRef || !locationRef || !isSupportedExtensionOrigin(locationRef.origin)) {
      errorMessage.value = '当前环境无法使用截图兜底'
      return
    }
    const bytes = globalThis.crypto?.getRandomValues?.(new Uint8Array(16))
      || Array.from({ length: 16 }, () => Math.floor(Math.random() * 256))
    const nonce = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
    pendingNonce.value = nonce
    armedScreenshot.value = false
    windowRef.postMessage({ type: CAPTURE_ARM_BRIDGE_TYPE, nonce }, locationRef.origin)
  }

  function handleBridgeMessage(event) {
    const { windowRef, locationRef, documentRef } = refs()
    if (!windowRef || !locationRef || event.source !== windowRef || event.origin !== locationRef.origin) return
    if (!isSupportedExtensionOrigin(event.origin) || !event.data || typeof event.data !== 'object') return
    const payload = event.data
    if (payload.type === CANVAS_IMPORT_BRIDGE_TYPES.ready) {
      if (documentRef?.documentElement) documentRef.documentElement.dataset.walangxCanvasImport = 'ready'
      extensionState.value = { installed: true, originSupported: true, ready: true }
      const announcedNonce = NONCE_PATTERN.test(String(payload.nonce || '')) ? String(payload.nonce) : ''
      if (announcedNonce || pendingNonce.value || nonceFromUrl()) claimNonce(announcedNonce || pendingNonce.value || nonceFromUrl())
      return
    }
    if (payload.type === CANVAS_IMPORT_BRIDGE_TYPES.assets) {
      const nonce = String(payload.nonce || '')
      if (!NONCE_PATTERN.test(nonce) || nonce !== pendingNonce.value) return
      armedScreenshot.value = false
      pendingNonce.value = ''
      clearNonceFromUrl()
      let card = toolCardFor(activeCard.value)
      if (!card) card = ensureToolCard()
      if (!card) {
        errorMessage.value = '请先打开画布并添加“图片拆解”工具节点'
        return
      }
      if (payload.focusOnly === true) {
        errorMessage.value = '已切换到画布，请点击扩展图标提取网页素材'
        return
      }
      if (!currentCanvasId()) {
        setToolError(card, '请先打开画布项目并登录，再点击扩展导入网页素材')
        return
      }
      const assets = normalizePageAssets(payload.assets)
      if (!assets.length) {
        setToolError(card, '当前页面没有可导入的图片素材，可尝试“区域截图兜底”')
        return
      }
      void runPageAssets(card, assets)
      return
    }
    if (payload.type === CANVAS_IMPORT_BRIDGE_TYPES.captured) {
      const nonce = String(payload.nonce || '')
      if (!NONCE_PATTERN.test(nonce) || nonce !== pendingNonce.value) return
      armedScreenshot.value = false
      pendingNonce.value = ''
      clearNonceFromUrl()
      const card = toolCardFor(activeCard.value) || ensureToolCard()
      if (!card) {
        errorMessage.value = '请先添加“图片拆解”工具节点'
        return
      }
      void submitScreenshot(card, {
        nonce,
        imageDataUrl: String(payload.imageDataUrl || ''),
        width: payload.width,
        height: payload.height,
      })
      return
    }
    if (payload.type === CANVAS_IMPORT_BRIDGE_TYPES.error) {
      const nonce = String(payload.nonce || '')
      if (nonce && nonce !== pendingNonce.value) return
      armedScreenshot.value = false
      pendingNonce.value = ''
      clearNonceFromUrl()
      errorMessage.value = String(payload.message || '扩展读取失败，请重新截图').slice(0, 240)
      return
    }
    if (payload.type === ARMED_BRIDGE_TYPE) {
      const nonce = String(payload.nonce || '')
      if (!NONCE_PATTERN.test(nonce) || nonce !== pendingNonce.value) return
      armedScreenshot.value = true
      errorMessage.value = '已授权截图：请切换到目标网页后点击扩展图标完成截图'
    }
  }

  function startBridge() {
    if (!enableExtension || disposeBridge) return
    const { windowRef } = refs()
    if (!windowRef) return
    windowRef.addEventListener('message', handleBridgeMessage)
    disposeBridge = () => windowRef.removeEventListener('message', handleBridgeMessage)
    refreshExtensionState()
    const nonce = nonceFromUrl()
    if (nonce) {
      pendingNonce.value = nonce
      claimNonce(nonce)
    }
  }

  function stopBridge() {
    disposeBridge?.()
    disposeBridge = null
    pendingNonce.value = ''
    armedScreenshot.value = false
  }

  /**
   * 透明抠图：对选中的 image 拆解结果执行真实 SAM3 alpha 抠图（复用现有
   * /api/segment-image 路由与计费/日志/RLE/alpha 链路）。每个返回的透明层都
   * 写成新媒体节点（overrideAssetId 记录原结果引用），原结果节点不被覆盖。
   * 进入独立的串行限流队列（服务端 mattingQueue）。
   */
  async function runMatting(card, targets = [], { modelId = '', onProgress = null } = {}) {
    const target = toolCardFor(card)
    if (!target) return []
    const usable = (Array.isArray(targets) ? targets : [])
      .filter(item => item && item.id && (item.assetId || item.atlasAssetId) && item._importType === 'image')
    if (!usable.length) {
      setToolError(target, '请先选择图片拆解结果节点')
      return []
    }
    if (!currentCanvasId()) {
      setToolError(target, '请先打开一个画布项目')
      return []
    }
    const resolvedDefault = typeof options.defaultMattingModelId === 'function'
      ? options.defaultMattingModelId()
      : options.defaultMattingModelId
    const mattingModelId = String(modelId || resolvedDefault || 'sam3').trim() || 'sam3'
    const rawRequest = typeof options.rawRequest === 'function'
      ? options.rawRequest
      : (url, init) => fetch(url, init)
    setToolStatus(target, {
      status: 'running',
      phase: 'matting',
      progress: 5,
      loading: true,
      error: '',
      source: 'matting',
    })
    const createdIds = []
    let done = 0
    try {
      for (const source of usable) {
        const atlasId = String(source.atlasAssetId || source.assetId || '')
        const fd = new FormData()
        fd.append('canvasAssetId', atlasId)
        if (source.sourceRect) fd.append('canvasRect', JSON.stringify({
          x: source.sourceRect.x,
          y: source.sourceRect.y,
          width: source.sourceRect.width,
          height: source.sourceRect.height,
        }))
        fd.append('modelId', mattingModelId)
        const label = String(source.label || '').trim()
        const enTag = importEnOnlyTag(label) || 'product'
        fd.append('tags', JSON.stringify([enTag]))
        fd.append('mode', 'whole')
        fd.append('persistMatting', 'true')
        const resp = await rawRequest('/api/segment-image', { method: 'POST', body: fd })
        const data = await resp.json().catch(() => ({}))
        if (!resp.ok) {
          const error = new Error(data.error || data.message || data.detail || '抠图失败')
          error.code = String(data.code || 'MATTING_FAILED')
          throw error
        }
        const layers = (Array.isArray(data.layers) ? data.layers : []).filter(layer => layer && layer.assetId)
        if (!layers.length) {
          const error = new Error(data.message || data.detail || '抠图未返回透明结果')
          error.code = 'MATTING_EMPTY_RESULT'
          throw error
        }
        done += 1
        if (typeof onProgress === 'function') onProgress({ done, total: usable.length, created: createdIds.length })
        const inserted = await insertMattingCards(target, source, layers)
        createdIds.push(...inserted)
      }
      setToolStatus(target, { status: 'idle', phase: 'idle', progress: 0, loading: false, error: '' })
      if (typeof options.onToolTerminal === 'function') options.onToolTerminal(target)
      return createdIds
    } catch (error) {
      setToolError(target, mapImportErrorToChinese(error))
      return createdIds
    }
  }

  async function insertMattingCards(tool, source, layers) {
    const zBase = Math.max(5, Math.round(Number(options.getZBase?.() || 5)))
    const viewport = options.getViewport?.() || { left: 0, top: 0, width: 800, height: 600 }
    const camera = options.getCamera?.() || { x: 0, y: 0, scale: 1 }
    const existingIds = options.getExistingIds?.() || []
    const used = new Set(existingIds.map(String))
    const batchId = `ci-matting-${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const baseX = Number(source.cx) + 220
    const baseY = Number(source.cy) + 40
    const cards = layers.map((layer, index) => {
      let id = `cimat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
      while (used.has(id)) id = `cimat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
      used.add(id)
      return buildMattingCard({
        id,
        source,
        layer,
        zBase,
        x: baseX + (index % 4) * 40,
        y: baseY + Math.floor(index / 4) * 40,
        label: `抠图结果 ${index + 1}`,
      })
    })
    const inserted = await options.onInsertBatch?.({ batchId, cards, groups: [] })
    if (inserted === false) return []
    const resultIds = inserted?.cardIds?.length ? inserted.cardIds : cards.map(card => card.id)
    if (typeof options.onLinkMatting === 'function') {
      for (const id of resultIds) {
        options.onLinkMatting(tool, source, id)
      }
    }
    touch(tool)
    return resultIds
  }

  /**
   * 导出切图包：把工具的拆解结果按需打包成 ZIP（manifest + 各矩形 PNG），
   * 仅作为下载归档，不写入画布 assetUrl。source-rect 区域由服务端按矩形实时
   * 裁剪原图，individual 区域复用已保存派生资产。
   */
  async function exportSlicePack(card) {
    const target = toolCardFor(card)
    if (!target) return null
    const resultIds = Array.isArray(target.resultCardIds) ? target.resultCardIds : []
    if (!resultIds.length) {
      setToolError(target, '暂无可导出的拆解结果')
      return null
    }
    const findCard = typeof options.findCard === 'function' ? options.findCard : () => null
    const resultCards = resultIds.map(id => findCard(id)).filter(Boolean)
    const imageResults = resultCards.filter(item => item && item._importType === 'image' && (item.assetId || item.atlasAssetId))
    if (!imageResults.length) {
      setToolError(target, '暂无可导出的图片区域')
      return null
    }
    const atlasAssetId = String(imageResults[0].atlasAssetId || imageResults[0].assetId || '')
    const nodes = imageResults.map((item, index) => ({
      id: String(item.id),
      type: 'image',
      label: String(item.label || `slice_${index + 1}`),
      sourceRect: item.sourceRect || null,
      assetId: item.sourceRect ? null : String(item.assetId || ''),
      x: item.sourceRect?.x ?? 0,
      y: item.sourceRect?.y ?? 0,
      width: Math.max(1, Math.round(Number(item.sourceRect?.width || item._pixelW || 1))),
      height: Math.max(1, Math.round(Number(item.sourceRect?.height || item._pixelH || 1))),
      zIndex: 0,
      groupId: String(item.groupId || ''),
      text: '',
    }))
    const rawRequest = typeof options.rawRequest === 'function'
      ? options.rawRequest
      : (url, init) => fetch(url, init)
    setToolStatus(target, { status: 'running', phase: 'exporting', progress: 10, loading: true, error: '' })
    try {
      const resp = await rawRequest('/api/canvas/import-export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          canvasId: currentCanvasId(),
          importTaskId: String(target.importTaskIds?.[0] || ''),
          toolNodeId: String(target.id || ''),
          mode: imageResults[0].sourceRect ? 'source-rect' : 'individual',
          sourceAssetId: atlasAssetId,
          atlasAssetId,
          provenance: {
            toolNodeId: String(target.id || ''),
            importTaskIds: target.importTaskIds || [],
            count: nodes.length,
          },
          nodes,
        }),
      })
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}))
        const error = new Error(data.error || data.message || '导出失败')
        error.code = String(data.code || 'EXPORT_FAILED')
        throw error
      }
      const blob = await resp.blob()
      const filename = String(resp.headers.get('content-disposition') || '').match(/filename="?([^"]+)"?/i)?.[1]
        || `import-slices-${String(target.importTaskIds?.[0] || Date.now()).slice(0, 24)}.zip`
      triggerDownload(blob, filename)
      setToolStatus(target, { status: 'idle', phase: 'idle', progress: 0, loading: false, error: '' })
      return filename
    } catch (error) {
      setToolError(target, mapImportErrorToChinese(error))
      return null
    }
  }

  function triggerDownload(blob, filename) {
    const { windowRef, documentRef } = refs()
    if (!windowRef || !documentRef) return
    const url = windowRef.URL?.createObjectURL?.(blob)
    if (!url) return
    const anchor = documentRef.createElement('a')
    anchor.href = url
    anchor.download = filename
    documentRef.body.appendChild(anchor)
    anchor.click()
    documentRef.body.removeChild(anchor)
    windowRef.URL.revokeObjectURL(url)
  }

  onUnmounted(() => {
    stopPolling()
    stopBridge()
    claimedNonces.clear()
    cardTasks.clear()
    activeCard.value = null
  })

  return {
    busy,
    errorMessage,
    extensionState,
    pendingNonce,
    armed: armedScreenshot,
    activeCard,
    statusText,
    submitImage,
    submitScreenshot,
    runImport,
    runImportBatch,
    runPageAssets,
    runMatting,
    exportSlicePack,
    cancel,
    resumeCard,
    bindCard,
    unbindCard,
    ensureToolCard,
    refreshExtension: refreshExtensionState,
    requestRegionScreenshot,
    startBridge,
    stopBridge,
    startPolling,
    stopPolling,
    pollAll,
    claimNonce,
    syncPageStateAttributes,
    readonlyError: readonly(errorMessage),
  }
}
