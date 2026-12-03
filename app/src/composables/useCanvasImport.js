/** Owns the client lifecycle for the independent canvas-import context. */

import { computed, onUnmounted, readonly, ref } from 'vue'
import { createCanvasImagePreview, uploadCanvasFileToSignedUrl } from '../utils/canvasImageCompression.js'
import {
  checkExtensionAvailability,
  computeInsertCenter,
  isSupportedExtensionOrigin,
  mapImportErrorToChinese,
  resultToCanvasNodes,
} from '../utils/canvasImportAdapter.js'

const POLL_INTERVAL_MS = 1500
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled'])
const NONCE_PATTERN = /^[a-zA-Z0-9_-]{32,120}$/

export const CANVAS_IMPORT_BRIDGE_TYPES = Object.freeze({
  ready: 'WALANGX_CANVAS_IMPORT_EXTENSION_READY',
  claim: 'WALANGX_CANVAS_IMPORT_CLAIM',
  captured: 'WALANGX_CANVAS_IMPORT_CAPTURED',
  error: 'WALANGX_CANVAS_IMPORT_ERROR',
  assets: 'WALANGX_CANVAS_IMPORT_ASSETS',
  screenshotRequest: 'WALANGX_CANVAS_IMPORT_SCREENSHOT_REQUEST',
  pageState: 'WALANGX_CANVAS_IMPORT_PAGE_STATE',
})

function statusText(status, phase, progress) {
  if (status === 'queued') return '排队中...'
  if (status === 'running') {
    if (phase === 'reading') return `正在读取原图... ${progress}%`
    if (phase === 'validating') return `正在校验图片... ${progress}%`
    if (phase === 'decomposing') return `正在拆分图片... ${progress}%`
    if (phase === 'cropping') return `正在保存拆分结果... ${progress}%`
    if (phase === 'assembling') return `正在整理结果... ${progress}%`
    return `处理中... ${progress}%`
  }
  if (status === 'completed') return '导入完成'
  if (status === 'cancelled') return '已取消'
  if (status === 'failed') return '导入失败'
  return ''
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

function screenshotBlob(dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/(?:png|jpeg|webp));base64,([a-zA-Z0-9+/=\s]+)$/)
  if (!match) throw new Error('截图数据无效')
  const binary = atob(match[2].replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: match[1] })
}

export function useCanvasImport(options = {}) {
  const { http, canUpload = true, enableExtension = true } = options
  const panelOpen = ref(false)
  const busy = ref(false)
  const task = ref(null)
  const errorMessage = ref('')
  const result = ref(null)
  const lastInsertion = ref(null)
  const pendingNonce = ref('')
  const extensionState = ref({ installed: false, originSupported: true, ready: false })
  const fileInputKey = ref(0)

  let pollTimer = null
  let disposeBridge = null

  const isRunning = computed(() => Boolean(task.value) && !TERMINAL_STATUSES.has(task.value.status))
  const progress = computed(() => Number(task.value?.progress || 0))
  const phase = computed(() => String(task.value?.phase || 'queued'))
  const status = computed(() => String(task.value?.status || 'queued'))
  const statusLabel = computed(() => statusText(status.value, phase.value, progress.value))
  const warnings = computed(() => (result.value?.warnings || []).map(warning => warning?.message).filter(Boolean))
  const insertedCount = computed(() => lastInsertion.value?.cardIds?.length || 0)
  const canUndo = computed(() => insertedCount.value > 0)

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

  function nonceFromUrl() {
    const { locationRef } = refs()
    if (!locationRef?.href) return ''
    try {
      const nonce = new URL(locationRef.href).searchParams.get('canvasImportNonce') || ''
      return NONCE_PATTERN.test(nonce) ? nonce : ''
    } catch {
      return ''
    }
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

  function openPanel() {
    panelOpen.value = true
    refreshExtensionState()
    if (enableExtension) startBridge()
  }

  function closePanel() {
    panelOpen.value = false
  }

  function setTask(next) {
    task.value = next || null
    if (next?.status === 'failed') errorMessage.value = mapImportErrorToChinese(next.error)
    else if (next?.status === 'cancelled') errorMessage.value = '导入已取消'
    else errorMessage.value = ''
  }

  async function pollTask() {
    if (!task.value?.id) return
    try {
      const data = await http('GET', `/api/canvas/import-tasks/${encodeURIComponent(task.value.id)}`)
      setTask(data?.task)
      if (data?.task?.status === 'completed' && data?.task?.result) result.value = data.task.result
      if (TERMINAL_STATUSES.has(data?.task?.status)) {
        busy.value = false
        stopPolling()
      }
    } catch (error) {
      errorMessage.value = mapImportErrorToChinese(error)
      busy.value = false
      stopPolling()
    }
  }

  function startPolling() {
    stopPolling()
    void pollTask()
    pollTimer = setInterval(() => { void pollTask() }, POLL_INTERVAL_MS)
  }

  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
  }

  async function startImport({ sourceAssetId, source = 'upload', canvasId = '', screenshot = null } = {}) {
    const targetCanvasId = String(canvasId || currentCanvasId()).trim()
    if (!canUpload) throw new Error('当前环境不支持上传')
    if (!sourceAssetId) throw new Error('缺少源图片')
    if (!targetCanvasId) throw Object.assign(new Error('请先打开一个画布项目'), { code: 'CANVAS_REQUIRED' })
    errorMessage.value = ''
    busy.value = true
    result.value = null
    lastInsertion.value = null
    const path = source === 'screenshot' ? '/api/canvas/import-screenshot' : '/api/canvas/import-image'
    try {
      const data = await http('POST', path, {
        sourceAssetId,
        canvasId: targetCanvasId,
        ...(source === 'screenshot' ? { screenshot } : {}),
      })
      if (!data?.ok || !data?.task) throw new Error(data?.error || '任务创建失败')
      setTask(data.task)
      startPolling()
      return data.task
    } catch (error) {
      busy.value = false
      errorMessage.value = mapImportErrorToChinese(error)
      return null
    }
  }

  async function submitImage(file) {
    if (!file) return null
    if (!/^image\/(png|jpeg|webp|gif|bmp)$/i.test(String(file.type || ''))) {
      errorMessage.value = '导入仅支持 PNG、JPEG、WebP、GIF 或 BMP 图片'
      return null
    }
    if (file.size > 48 * 1024 * 1024) {
      errorMessage.value = '图片过大，请选择 48MB 以内的图片'
      return null
    }
    busy.value = true
    errorMessage.value = ''
    try {
      if (!currentCanvasId()) throw Object.assign(new Error('请先打开一个画布项目'), { code: 'CANVAS_REQUIRED' })
      const { assetId } = await uploadImageToCanvas(file, { http, uploadFile: options.uploadFile })
      return await startImport({ sourceAssetId: assetId, source: 'upload' })
    } catch (error) {
      busy.value = false
      errorMessage.value = mapImportErrorToChinese(error)
      return null
    } finally {
      fileInputKey.value += 1
    }
  }

  async function submitScreenshot({ nonce, imageDataUrl, width, height } = {}) {
    if (!NONCE_PATTERN.test(String(nonce || '')) || !imageDataUrl) {
      errorMessage.value = '未收到有效的扩展截图'
      return null
    }
    busy.value = true
    errorMessage.value = ''
    try {
      if (!currentCanvasId()) throw Object.assign(new Error('请先打开一个画布项目'), { code: 'CANVAS_REQUIRED' })
      const blob = screenshotBlob(imageDataUrl)
      const extension = blob.type === 'image/jpeg' ? 'jpg' : 'png'
      const file = new File([blob], `screenshot-${Date.now()}.${extension}`, { type: blob.type || 'image/png' })
      const { assetId } = await uploadImageToCanvas(file, { http, uploadFile: options.uploadFile })
      return await startImport({
        sourceAssetId: assetId,
        source: 'screenshot',
        screenshot: {
          nonce: String(nonce),
          viewportWidth: Math.max(0, Math.round(Number(width) || 0)),
          viewportHeight: Math.max(0, Math.round(Number(height) || 0)),
        },
      })
    } catch (error) {
      busy.value = false
      errorMessage.value = mapImportErrorToChinese(error)
      return null
    }
  }

  async function cancel() {
    if (!task.value?.id) return
    try {
      const data = await http('POST', `/api/canvas/import-tasks/${encodeURIComponent(task.value.id)}/cancel`)
      setTask(data?.task)
    } catch (error) {
      errorMessage.value = mapImportErrorToChinese(error)
    } finally {
      stopPolling()
      busy.value = false
    }
  }

  async function insertResult() {
    if (!result.value) return 0
    const viewport = options.getViewport?.() || { left: 0, top: 0, width: 800, height: 600 }
    const camera = options.getCamera?.() || { x: 0, y: 0, scale: 1 }
    const center = computeInsertCenter(viewport, camera)
    const converted = resultToCanvasNodes(result.value, {
      centerX: center.x,
      centerY: center.y,
      existingIds: options.getExistingIds?.() || [],
      zBase: options.getZBase?.() || 5,
    })
    const inserted = await options.onInsertBatch?.(converted)
    if (inserted === false) return 0
    lastInsertion.value = {
      batchId: converted.batchId,
      cardIds: inserted?.cardIds || converted.cards.map(card => card.id),
      groupIds: inserted?.groupIds || converted.groups.map(group => group.id),
    }
    return lastInsertion.value.cardIds.length
  }

  async function undoInsert() {
    const insertion = lastInsertion.value
    if (!insertion?.cardIds?.length) return 0
    const removed = await options.onUndoBatch?.(insertion)
    if (removed === false) return 0
    lastInsertion.value = null
    return insertion.cardIds.length
  }

  function claimNonce(nonce = nonceFromUrl()) {
    const { windowRef, locationRef } = refs()
    if (!windowRef || !locationRef || !NONCE_PATTERN.test(String(nonce || ''))) return false
    if (!isSupportedExtensionOrigin(locationRef.origin)) return false
    pendingNonce.value = String(nonce)
    windowRef.postMessage({ type: CANVAS_IMPORT_BRIDGE_TYPES.claim, nonce: pendingNonce.value }, locationRef.origin)
    return true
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
      if (announcedNonce) panelOpen.value = true
      if (announcedNonce || pendingNonce.value || nonceFromUrl()) claimNonce(announcedNonce || pendingNonce.value || nonceFromUrl())
      return
    }
    if (payload.type === CANVAS_IMPORT_BRIDGE_TYPES.captured) {
      const nonce = String(payload.nonce || '')
      if (!NONCE_PATTERN.test(nonce) || nonce !== pendingNonce.value) return
      pendingNonce.value = ''
      clearNonceFromUrl()
      panelOpen.value = true
      void submitScreenshot({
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
      pendingNonce.value = ''
      clearNonceFromUrl()
      panelOpen.value = true
      errorMessage.value = String(payload.message || '扩展截图读取失败，请重新截图').slice(0, 240)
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
      panelOpen.value = true
      claimNonce(nonce)
    }
  }

  function stopBridge() {
    disposeBridge?.()
    disposeBridge = null
    pendingNonce.value = ''
  }

  onUnmounted(() => {
    stopPolling()
    stopBridge()
  })

  return {
    panelOpen,
    busy,
    task,
    errorMessage,
    result,
    lastInsertion,
    extensionState,
    fileInputKey,
    pendingNonce,
    isRunning,
    progress,
    phase,
    status,
    statusLabel,
    warnings,
    insertedCount,
    canUndo,
    openPanel,
    closePanel,
    submitImage,
    submitScreenshot,
    cancel,
    insertResult,
    undoInsert,
    refreshExtension: refreshExtensionState,
    claimNonce,
    startBridge,
    stopBridge,
    startPolling,
    stopPolling,
    readonlyResult: readonly(result),
  }
}
