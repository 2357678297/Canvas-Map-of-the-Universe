import { normalizeVideoResolutionList, normalizeVideoResolutionKey } from '../../shared/video-pricing.js'
import { normalizeMediaPricing } from '../../shared/media-pricing.js'
import { effectiveCapabilities } from '../../shared/model-capability-schema.js'

const VIDEO_GENERATE_ROLE = 'video-generate'
const VIDEO_UNDERSTANDING_ROLE = 'video-understanding'
const VIDEO_DURATION_MIN = 1
const VIDEO_DURATION_MAX = 15
const DASHSCOPE_HAPPYHORSE_PROTOCOL = 'dashscope-happyhorse'
const XHHAI_VIDEO_TASKS_PROTOCOL = 'xhhai-video-tasks'
const VELAPI_VIDEO_GENERATIONS_PROTOCOL = 'velapi-video-generations'
const WALANGX_VIDEO_GENERATIONS_PROTOCOL = 'walangx-video-generations'
const OPENAI_VIDEO_UNDERSTANDING_PROTOCOL = 'openai-video-understanding'
const GRSAI_MEDIA_UNDERSTANDING_PROTOCOL = 'grsai-media-understanding'
const GRSAI_VIDEO_UNDERSTANDING_PROTOCOL = 'grsai-video-understanding'
const VOLCENGINE_SEEDANCE_PROTOCOL = 'volcengine-seedance'
const VELAPI_VIDEO_RATIOS = Object.freeze(['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'])

const HAPPYHORSE_MODES = Object.freeze({
  'happyhorse-1.1-t2v': 't2v',
  'happyhorse-1.1-i2v': 'i2v',
  'happyhorse-1.1-r2v': 'r2v',
})
const HAPPYHORSE_RATIOS = Object.freeze(['16:9', '9:16', '1:1', '4:3', '3:4', '4:5', '5:4', '9:21', '21:9'])
const CN_IMAGE_NUMBERS = Object.freeze(['一', '二', '三', '四', '五', '六', '七', '八', '九'])

function trimSlash(value = '') {
  return String(value || '').replace(/\/+$/, '')
}

function jsonHeaders(apiKey = '', authMode = 'bearer') {
  const headers = { 'Content-Type': 'application/json' }
  if (!apiKey) return headers
  if (['x-api-key', 'xapikey', 'xapikey'].includes(String(authMode).toLowerCase())) headers['x-api-key'] = apiKey
  else headers.Authorization = `Bearer ${apiKey}`
  return headers
}

function booleanSetting(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value === 'string') return !['0', 'false', 'off', 'no'].includes(value.trim().toLowerCase())
  return Boolean(value)
}

export function publicVideoModelConfig(modelId, model = {}) {
  return {
    id: modelId,
    label: model.label || model.name || modelId,
    role: model.role || '',
    protocol: model.protocol || model.api?.protocol || '',
    videoCapabilities: videoCapabilitiesForModel(modelId, model),
    mediaPricing: normalizeMediaPricing(model.mediaPricing || {}),
  }
}

export function happyHorseModeForModel(modelId, model = {}) {
  const configured = String(model.videoMode || model.api?.videoMode || '').trim().toLowerCase()
  if (['t2v', 'i2v', 'r2v'].includes(configured)) return configured
  const upstreamModel = String(model.api?.model || model.name || modelId || '').trim().toLowerCase()
  return HAPPYHORSE_MODES[upstreamModel] || HAPPYHORSE_MODES[String(modelId || '').toLowerCase()] || ''
}

export function videoCapabilitiesForModel(modelId, model = {}) {
  const capabilitySpec = model.capabilitySpec || model.capabilities
  if (capabilitySpec && typeof capabilitySpec === 'object') {
    const spec = effectiveCapabilities({ ...model, capabilitySpec, id: modelId, role: model.role || 'video-generate' })
    const ratio = spec.outputs?.ratio || {}
    const resolution = spec.outputs?.resolution || {}
    const duration = spec.outputs?.duration || {}
    const references = spec.inputs?.referenceImages || {}
    const videos = spec.inputs?.referenceVideos || {}
    const controls = spec.controls || {}
    return {
      configured: spec.configured !== false && model.capabilityStatus !== 'unconfigured' && model.requiresReview !== true,
      mode: model.videoMode || model.api?.videoMode || '',
      ratios: Array.isArray(ratio.values) ? [...new Set(ratio.values.map(value => String(value || '').trim()).filter(Boolean))] : [],
      resolutions: Array.isArray(resolution.values) ? normalizeVideoResolutionList(resolution.values, []) : [],
      durationMin: Number(duration.min || VIDEO_DURATION_MIN),
      durationMax: Number(duration.max || VIDEO_DURATION_MAX),
      durationStep: Number(duration.step || 1),
      durationOptions: Array.isArray(duration.options) ? duration.options.map(Number).filter(Number.isFinite) : [],
      minReferenceImages: Number(spec.inputs?.firstFrame?.min || 0),
      maxReferenceImages: references.enabled === false ? 0 : Number(references.max || 0),
      maxReferenceVideos: videos.enabled === false ? 0 : Number(videos.max || 0),
      ratioMode: ratio.ratioMode || '',
      supportsAudio: controls.generateAudio?.enabled === true && controls.generateAudio.default !== false,
      supportsSeed: controls.seed?.enabled === true,
      supportsWatermark: controls.watermark?.enabled === true,
      supportsCameraFixed: controls.cameraFixed?.enabled === true,
      supportsReturnLastFrame: controls.returnLastFrame?.enabled === true,
    }
  }
  const configured = model.videoCapabilities && typeof model.videoCapabilities === 'object'
    ? model.videoCapabilities
    : null
  if (!configured) return null
  return {
    ...configured,
    ratios: Array.isArray(configured.ratios)
      ? [...new Set(configured.ratios.map(value => String(value || '').trim()).filter(Boolean))]
      : [],
    resolutions: normalizeVideoResolutionList(configured.resolutions, []),
  }
}

function normalizeVideoDurationForRequest(value, modelId, model = {}, fallback = 5) {
  const capabilities = videoCapabilitiesForModel(modelId, model) || {}
  const min = Math.max(1, Math.round(Number(capabilities.durationMin) || 1))
  const max = Math.min(60, Math.max(min, Math.round(Number(capabilities.durationMax) || 15)))
  const step = Math.max(1, Math.round(Number(capabilities.durationStep) || 1))
  const requested = value === '' || value === null || value === undefined
    ? fallback
    : Number.isFinite(Number(value)) ? Math.round(Number(value)) : fallback
  const bounded = Math.min(max, Math.max(min, requested))
  if (Array.isArray(capabilities.durationOptions) && capabilities.durationOptions.length) {
    const options = capabilities.durationOptions
      .map((item) => Math.round(Number(item)))
      .filter((item) => Number.isFinite(item) && item >= min && item <= max)
      .sort((a, b) => a - b)
    if (options.length) return options.reduce((closest, option) => Math.abs(option - bounded) < Math.abs(closest - bounded) ? option : closest, options[0])
  }
  return Math.min(max, Math.max(min, min + Math.round((bounded - min) / step) * step))
}

export function resolveVideoProtocol(model = {}) {
  const configured = String(model.protocol || model.api?.protocol || '').trim().toLowerCase()
  const adapterId = String(model.adapterId || model.api?.adapterId || '').trim().toLowerCase()
  if (configured === 'volcengine.seedance' || adapterId === 'volcengine.seedance') return VOLCENGINE_SEEDANCE_PROTOCOL
  if (configured === GRSAI_VIDEO_UNDERSTANDING_PROTOCOL) return GRSAI_MEDIA_UNDERSTANDING_PROTOCOL
  if (configured) return configured
  if (model.role === VIDEO_GENERATE_ROLE) return 'poyo-seedance'
  if (model.role === VIDEO_UNDERSTANDING_ROLE) return OPENAI_VIDEO_UNDERSTANDING_PROTOCOL
  return ''
}

const VIDEO_GENERATION_MEDIA_FIELDS = Object.freeze([
  ['imageUrls', 'image_urls'],
  ['referenceImageUrls', 'reference_image_urls'],
  ['referenceVideoUrls', 'reference_video_urls'],
])

/** Resolve every supplier-facing media reference before building a video request. */
export async function resolveVideoGenerationMediaUrls(input = {}, resolveUrl) {
  if (typeof resolveUrl !== 'function') throw new Error('视频参考媒体解析器不可用')
  const resolvedInput = { ...input }
  for (const [field, legacyField] of VIDEO_GENERATION_MEDIA_FIELDS) {
    const values = uniqueUrls(Array.isArray(input[field]) ? input[field] : input[legacyField] || [])
    const resolvedValues = []
    for (const value of values) {
      const result = await resolveUrl(value, { field })
      const url = String(result?.url || result || '').trim()
      if (!/^https?:\/\//i.test(url)) {
        throw new Error('参考媒体不存在、已过期或无权访问，请重新上传后再试')
      }
      resolvedValues.push(url)
    }
    resolvedInput[field] = uniqueUrls(resolvedValues)
  }
  return resolvedInput
}

function videoUnderstandingUrl(endpoint = '', protocol = '') {
  const configured = trimSlash(endpoint)
  if (!configured) throw new Error('视频理解模型未配置接口地址')
  if (/\/v1\/chat\/completions$/i.test(configured) || /\/chat\/completions$/i.test(configured)) return configured
  if (protocol === GRSAI_MEDIA_UNDERSTANDING_PROTOCOL) {
    return /\/v1$/i.test(configured) ? `${configured}/chat/completions` : `${configured}/v1/chat/completions`
  }
  return `${configured}/chat/completions`
}

export function buildPoyoSeedanceRequest(modelId, model = {}, input = {}) {
  const api = model.api || {}
  const endpoint = trimSlash(api.endpoint || model.endpoint || 'https://api.poyo.ai')
  const upstreamModel = api.model || model.name || modelId
  return {
    url: `${endpoint}/api/generate/submit`,
    statusBaseUrl: `${endpoint}/api/generate/status`,
    headers: jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer'),
    body: {
      model: upstreamModel,
      input: {
        prompt: String(input.prompt || '').trim(),
        aspect_ratio: String(input.aspectRatio || input.aspect_ratio || '16:9'),
        resolution: normalizeVideoResolutionKey(input.resolution, '720p'),
        duration: normalizeVideoDurationForRequest(input.duration, modelId, model),
        generate_audio: input.generateAudio !== false && input.generate_audio !== false,
        image_urls: (input.imageUrls || input.image_urls || []).filter(Boolean).slice(0, 2),
        reference_image_urls: (input.referenceImageUrls || input.reference_image_urls || []).filter(Boolean).slice(0, 9),
        reference_video_urls: (input.referenceVideoUrls || input.reference_video_urls || []).filter(Boolean).slice(0, 3),
      },
    },
  }
}

function xhhaiVideoTasksUrl(endpoint = '') {
  const configured = trimSlash(endpoint)
  if (!configured) throw new Error('XHHAI 视频供应商未配置接口地址')
  if (/\/video\/generation\/tasks$/i.test(configured)) return configured
  return `${configured}/video/generation/tasks`
}

function xhhaiVideoResolution(value = '') {
  const normalized = normalizeVideoResolutionKey(value, '720p')
  return normalized === '4k' ? '4K' : normalized
}

function xhhaiVideoContent(input = {}) {
  const content = []
  const prompt = String(input.prompt || '').trim()
  if (prompt) content.push({ type: 'text', text: prompt })

  const firstFrameUrls = uniqueUrls(input.imageUrls || input.image_urls || []).slice(0, 2)
  firstFrameUrls.forEach((url, index) => {
    content.push({
      type: 'image_url',
      image_url: { url },
      role: index === 0 ? 'first_frame' : 'last_frame',
    })
  })

  const firstFrameSet = new Set(firstFrameUrls)
  uniqueUrls(input.referenceImageUrls || input.reference_image_urls || [])
    .filter((url) => !firstFrameSet.has(url))
    .slice(0, 9)
    .forEach((url) => content.push({ type: 'image_url', image_url: { url }, role: 'reference_image' }))

  uniqueUrls(input.referenceVideoUrls || input.reference_video_urls || [])
    .slice(0, 3)
    .forEach((url) => content.push({ type: 'video_url', video_url: { url }, role: 'reference_video' }))

  return content
}

export function buildXhhaiVideoRequest(modelId, model = {}, input = {}) {
  const api = model.api || {}
  const tasksUrl = xhhaiVideoTasksUrl(api.endpoint || model.endpoint || '')
  const headers = jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer')
  const idempotencyKey = String(input.idempotencyKey || input.idempotency_key || '').trim()
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
  const body = {
    model: api.model || model.name || modelId,
    content: xhhaiVideoContent(input),
    resolution: xhhaiVideoResolution(input.resolution),
    ratio: String(input.aspectRatio || input.aspect_ratio || '16:9'),
    duration: normalizeVideoDurationForRequest(input.duration, modelId, model),
    generate_audio: input.generateAudio !== false && input.generate_audio !== false,
    watermark: input.watermark === true,
  }
  if (Number.isInteger(Number(input.seed)) && Number(input.seed) >= 0 && Number(input.seed) <= 2147483647) {
    body.seed = Number(input.seed)
  }
  if (typeof input.cameraFixed === 'boolean' || typeof input.camera_fixed === 'boolean') {
    body.camera_fixed = input.cameraFixed === true || input.camera_fixed === true
  }
  return { url: tasksUrl, statusBaseUrl: tasksUrl, headers, body }
}

function velApiVideoBaseUrl(endpoint = '') {
  const configured = trimSlash(endpoint)
  if (!configured) throw new Error('VelAPI 视频供应商未配置接口地址')
  if (/\/videos\/generations$/i.test(configured)) return configured.replace(/\/videos\/generations$/i, '')
  if (/\/v1$/i.test(configured)) return configured
  return `${configured}/v1`
}

function velApiImageReference(url = '') {
  return { url: String(url || '').trim() }
}

export function buildVelApiVideoRequest(modelId, model = {}, input = {}) {
  const api = model.api || {}
  const baseUrl = velApiVideoBaseUrl(api.endpoint || model.endpoint || 'https://velapi.cc/v1')
  const firstFrameUrls = uniqueUrls(input.imageUrls || input.image_urls || [])
  const referenceImageUrls = uniqueUrls(input.referenceImageUrls || input.reference_image_urls || [])
  const referenceVideoUrls = uniqueUrls(input.referenceVideoUrls || input.reference_video_urls || [])
  const capabilities = videoCapabilitiesForModel(modelId, model) || {}
  const maxReferenceImages = capabilities.maxReferenceImages === undefined
    ? 8
    : Math.max(0, Number(capabilities.maxReferenceImages) || 0)
  const maxReferenceVideos = Math.min(1, Math.max(0, Number(capabilities.maxReferenceVideos) || 0))
  if (firstFrameUrls.length > 1) throw new Error('VelAPI 首帧图生视频只能连接 1 张图片')
  if (firstFrameUrls.length && referenceImageUrls.length) throw new Error('VelAPI 的首帧图片不能与参考图片同时使用')
  if (referenceImageUrls.length > maxReferenceImages) {
    throw new Error(maxReferenceImages
      ? `VelAPI 视频生成最多接受 ${maxReferenceImages} 张参考图片`
      : 'VelAPI 当前渠道未开启参考图片输入')
  }
  if (referenceVideoUrls.length > maxReferenceVideos) {
    throw new Error(maxReferenceVideos ? 'VelAPI 视频生成最多接受 1 个参考视频' : 'VelAPI 当前渠道未开启参考视频输入')
  }

  const aspectRatio = String(input.aspectRatio || input.aspect_ratio || '16:9')
  const configuredRatios = Array.isArray(capabilities.ratios) && capabilities.ratios.length
    ? capabilities.ratios.map(value => String(value || '').trim()).filter(Boolean)
    : VELAPI_VIDEO_RATIOS
  if (!configuredRatios.includes(aspectRatio)) throw new Error(`VelAPI 不支持视频比例：${aspectRatio}`)
  const upstreamModel = String(api.model || model.name || modelId)
  const configuredResolutions = normalizeVideoResolutionList(
    capabilities.resolutions,
    upstreamModel === 'grok-imagine-video-1.5' ? ['720p', '1080p'] : ['720p'],
  )
  const rawResolution = String(input.resolution || configuredResolutions[0]).trim()
  const resolution = normalizeVideoResolutionKey(rawResolution)
  if (!Array.isArray(capabilities.resolutions) && resolution === '1080p' && upstreamModel !== 'grok-imagine-video-1.5') {
    throw new Error(`${upstreamModel} 不支持 1080p`)
  }
  if (!Array.isArray(capabilities.resolutions) && resolution === '1080p' && referenceImageUrls.length) {
    throw new Error('VelAPI 参考图视频最高支持 720p')
  }
  if (!resolution || !configuredResolutions.includes(resolution)) throw new Error(`VelAPI 不支持视频分辨率：${rawResolution}`)

  const body = {
    model: upstreamModel,
    prompt: String(input.prompt || '').trim(),
    duration: normalizeVideoDurationForRequest(input.duration, modelId, model),
    aspect_ratio: aspectRatio,
    resolution,
  }
  if (firstFrameUrls.length) body.image = String(firstFrameUrls[0]).trim()
  if (referenceImageUrls.length) body.images = referenceImageUrls
  if (referenceVideoUrls.length) body.video_url = referenceVideoUrls[0]

  return {
    url: `${baseUrl}${String(model.requestPath || api.requestPath || '').trim() || '/video/generations'}`,
    statusBaseUrl: `${baseUrl}/videos`,
    headers: jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer'),
    body,
  }
}

export function parseVelApiVideoSubmit(payload = {}) {
  const taskId = payload?.request_id || ''
  if (!taskId) throw new Error(String(payload?.error?.message || payload?.error || payload?.message || 'VelAPI 未返回 request_id'))
  return String(taskId)
}

export function parseVelApiVideoStatus(payload = {}) {
  const rawStatus = String(payload?.status || '').trim().toLowerCase()
  const urlFromData = Array.isArray(payload?.data)
    ? (payload.data.find((item) => item && typeof item === 'object' && String(item.url || '').trim())?.url || '')
    : ''
  const videoUrl = String(payload?.video?.url || urlFromData || payload?.url || '').trim()
  const failed = rawStatus === 'failed' || rawStatus === 'error' || rawStatus === 'fail' || rawStatus === 'cancelled' || rawStatus === 'canceled'
  const done = ['done', 'completed', 'complete', 'succeed', 'success', 'succeeded', 'finished', 'ok'].includes(rawStatus)
  return {
    status: failed ? 'failed' : (done && !videoUrl) ? 'failed' : done ? 'finished' : 'processing',
    urls: done && videoUrl ? [videoUrl] : [],
    error: failed
      ? String(payload?.error?.message || payload?.error || payload?.message || 'VelAPI 视频生成失败')
      : done && !videoUrl ? 'VelAPI 任务已完成，但未返回视频 URL' : '',
    progress: Number(payload?.progress || 0) || 0,
  }
}

function walangxVideoBaseUrl(endpoint = '') {
  const configured = trimSlash(endpoint)
  if (!configured) throw new Error('WalAngX 视频供应商未配置接口地址')
  if (/\/video\/generations$/i.test(configured)) return configured.replace(/\/video\/generations$/i, '')
  if (/\/v1$/i.test(configured)) return configured
  return `${configured}/v1`
}

function configuredVideoValues(values, fallback = []) {
  return Array.isArray(values) && values.length
    ? values.map((value) => String(value || '').trim()).filter(Boolean)
    : fallback
}

export function buildWalangxVideoRequest(modelId, model = {}, input = {}) {
  const api = model.api || {}
  const baseUrl = walangxVideoBaseUrl(api.endpoint || model.endpoint || 'https://api.walangx.cn/v1')
  const configuredCapabilities = model.videoCapabilities && typeof model.videoCapabilities === 'object'
    ? model.videoCapabilities
    : null
  const configuredDurationOptions = Array.isArray(configuredCapabilities?.durationOptions)
    ? configuredCapabilities.durationOptions.map(Number).filter((value) => Number.isFinite(value) && value > 0)
    : []
  const hasConfiguredDurationRange = Number.isFinite(Number(configuredCapabilities?.durationMin))
    && Number.isFinite(Number(configuredCapabilities?.durationMax))
  if (!configuredCapabilities
    || !Array.isArray(configuredCapabilities.resolutions) || !configuredCapabilities.resolutions.length
    || !Array.isArray(configuredCapabilities.ratios) || !configuredCapabilities.ratios.length
    || (!configuredDurationOptions.length && !hasConfiguredDurationRange)) {
    throw new Error('WalAngX 当前模型档案的视频分辨率、比例或时长能力不完整，请先同步或填写供应商实际参数')
  }
  const capabilities = videoCapabilitiesForModel(modelId, model) || {}
  const imageUrls = uniqueUrls(input.imageUrls || input.image_urls || [])
  const referenceImageUrls = uniqueUrls(input.referenceImageUrls || input.reference_image_urls || [])
  const referenceVideoUrls = uniqueUrls(input.referenceVideoUrls || input.reference_video_urls || [])
  const maxReferenceImages = Math.max(0, Number(capabilities.maxReferenceImages) || 0)
  const maxReferenceVideos = Math.min(1, Math.max(0, Number(capabilities.maxReferenceVideos) || 0))
  if (imageUrls.length + referenceImageUrls.length > maxReferenceImages) {
    throw new Error(maxReferenceImages
      ? `WalAngX 视频生成最多接受 ${maxReferenceImages} 张参考图片`
      : 'WalAngX 当前模型档案未开启参考图片输入')
  }
  if (referenceVideoUrls.length > maxReferenceVideos) {
    throw new Error(maxReferenceVideos
      ? `WalAngX 视频生成最多接受 ${maxReferenceVideos} 个参考视频`
      : 'WalAngX 当前模型档案未开启参考视频输入')
  }

  const ratios = configuredVideoValues(capabilities.ratios, [])
  const aspectRatio = String(input.aspectRatio || input.aspect_ratio || ratios[0] || '').trim()
  if (!ratios.includes(aspectRatio)) throw new Error(`WalAngX 当前模型档案不支持视频比例：${aspectRatio}`)
  const resolutions = normalizeVideoResolutionList(capabilities.resolutions, [])
  const rawResolution = String(input.resolution || input.size || resolutions[0] || '').trim()
  const resolution = normalizeVideoResolutionKey(rawResolution)
  if (!resolution || !resolutions.includes(resolution)) throw new Error(`WalAngX 当前模型档案不支持视频分辨率：${rawResolution || '未选择'}`)

  const body = {
    model: String(api.model || model.name || modelId).trim(),
    prompt: String(input.prompt || '').trim(),
    aspect_ratio: aspectRatio,
    resolution,
    duration: normalizeVideoDurationForRequest(input.duration, modelId, model, Number(capabilities.durationMin) || configuredDurationOptions[0] || 5),
    async: true,
  }
  const clientTaskId = String(input.clientTaskId || input.client_task_id || input._taskId || input.idempotencyKey || '').trim()
  if (clientTaskId) body.client_task_id = clientTaskId
  if (imageUrls.length) body.image_urls = imageUrls
  if (referenceImageUrls.length) body.reference_image_urls = referenceImageUrls
  if (referenceVideoUrls.length) body.video_url = referenceVideoUrls[0]
  if (capabilities.supportsAudio && (input.generateAudio !== undefined || input.generate_audio !== undefined)) {
    body.generate_audio = input.generateAudio === true || input.generate_audio === true
  }
  return {
    url: `${baseUrl}/video/generations`,
    statusBaseUrl: `${baseUrl}/video/generations`,
    headers: jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer'),
    body,
  }
}

function walangxPayloadData(payload = {}) {
  return payload?.data && typeof payload.data === 'object' ? payload.data : payload
}

export function parseWalangxVideoSubmit(payload = {}) {
  const data = walangxPayloadData(payload)
  const taskId = data?.generation_id || data?.id || data?.request_id || data?.task_id
    || payload?.generation_id || payload?.id || payload?.request_id || payload?.task_id || ''
  if (!taskId) throw new Error(String(data?.error?.message || data?.error || data?.message || payload?.error?.message || payload?.error || payload?.message || 'WalAngX 未返回视频任务 ID'))
  return String(taskId)
}

function collectWalangxVideoUrls(payload = {}) {
  const urls = []
  const visit = (value, allowDirectUrl = false) => {
    if (!value) return
    if (typeof value === 'string') {
      if (allowDirectUrl && /^https?:\/\//i.test(value.trim())) urls.push(value.trim())
      return
    }
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, true))
      return
    }
    if (typeof value !== 'object') return
    for (const [key, item] of Object.entries(value)) {
      const normalized = key.toLowerCase()
      if (['url', 'video_url', 'download_url'].includes(normalized)) visit(item, true)
      else if (['video', 'videos', 'output', 'outputs', 'result', 'results', 'data'].includes(normalized)) visit(item, true)
    }
  }
  visit(payload)
  return [...new Set(urls)]
}

export function parseWalangxVideoStatus(payload = {}) {
  const data = walangxPayloadData(payload)
  const rawStatus = String(data?.status || data?.state || data?.task_status || payload?.status || payload?.state || '').trim().toLowerCase()
  const failed = ['failed', 'error', 'cancelled', 'canceled', 'expired'].includes(rawStatus)
  const done = ['completed', 'succeeded', 'success', 'finished', 'done'].includes(rawStatus)
  const urls = collectWalangxVideoUrls(payload)
  const rawProgress = Number(data?.progress ?? payload?.progress ?? 0)
  const progress = Number.isFinite(rawProgress) && rawProgress > 0 && rawProgress <= 1
    ? Math.round(rawProgress * 100)
    : Number.isFinite(rawProgress) ? Math.max(0, Math.min(100, Math.round(rawProgress))) : 0
  return {
    status: failed || (done && !urls.length) ? 'failed' : done ? 'finished' : 'processing',
    urls: done ? urls : [],
    error: failed
      ? String(data?.error?.message || data?.error || data?.message || payload?.error?.message || payload?.error || payload?.message || 'WalAngX 视频生成失败')
      : done && !urls.length ? 'WalAngX 任务已完成，但未返回视频地址' : '',
    progress,
  }
}

function xhhaiPayloadData(payload = {}) {
  const rawCode = payload?.code
  if (rawCode !== undefined && rawCode !== null && ![0, 200].includes(Number(rawCode))) {
    throw new Error(String(payload?.msg || payload?.message || payload?.error || `XHHAI 业务请求失败 (${rawCode})`))
  }
  return payload?.data && typeof payload.data === 'object' ? payload.data : payload
}

export function parseXhhaiVideoSubmit(payload = {}) {
  const data = xhhaiPayloadData(payload)
  const taskId = data?.id || data?.task_id || data?.taskId || data?.data?.id || data?.data?.task_id || ''
  if (!taskId) throw new Error(String(data?.message || payload?.msg || 'XHHAI 视频供应商未返回任务 ID'))
  return String(taskId)
}

export function parseXhhaiVideoStatus(payload = {}) {
  const data = xhhaiPayloadData(payload)
  const rawStatus = String(data?.status || data?.task_status || data?.taskStatus || data?.state || '').toLowerCase()
  const videoUrl = String(
    data?.content?.video_url
    || data?.content?.videoUrl
    || data?.output?.video_url
    || data?.output?.videoUrl
    || data?.result?.video_url
    || data?.result?.videoUrl
    || data?.video_url
    || data?.videoUrl
    || '',
  ).trim()
  const failed = ['failed', 'error', 'cancelled', 'canceled', 'expired'].includes(rawStatus)
  const succeeded = ['succeeded', 'success', 'completed', 'finished'].includes(rawStatus)
  return {
    status: failed || (succeeded && !videoUrl) ? 'failed' : succeeded ? 'finished' : 'processing',
    urls: succeeded && videoUrl ? [videoUrl] : [],
    error: failed
      ? String(data?.error?.message || data?.error || data?.message || payload?.msg || `视频任务${rawStatus || '失败'}`)
      : succeeded && !videoUrl ? '视频任务已完成，但供应商未返回视频地址' : '',
    progress: Number(data?.progress || 0) || 0,
  }
}

function happyHorseSubmitUrl(endpoint = '') {
  const configured = trimSlash(endpoint)
  if (!configured) throw new Error('HappyHorse 未配置接口地址')
  if (/\/api\/v1\/services\/aigc\/video-generation\/video-synthesis$/i.test(configured)) return configured
  return `${new URL(configured).origin}/api/v1/services/aigc/video-generation/video-synthesis`
}

function happyHorseStatusBaseUrl(endpoint = '') {
  const configured = trimSlash(endpoint)
  if (!configured) throw new Error('HappyHorse 未配置接口地址')
  return `${new URL(configured).origin}/api/v1/tasks`
}

function uniqueUrls(values = []) {
  return [...new Set((values || []).map((value) => String(value || '').trim()).filter(Boolean))]
}

function normalizeHappyHorseResolution(value = '') {
  return String(value || '').toUpperCase() === '1080P' ? '1080P' : '720P'
}

function normalizeHappyHorseRatio(value = '') {
  const ratio = String(value || '16:9')
  return HAPPYHORSE_RATIOS.includes(ratio) ? ratio : '16:9'
}

function happyHorseReferencePrompt(prompt = '', referenceCount = 0) {
  return String(prompt || '').replace(/@图([一二三四五六七八九]|\d{1,2})/gu, (token, raw) => {
    const numeric = /^\d+$/.test(raw) ? Number(raw) : CN_IMAGE_NUMBERS.indexOf(raw) + 1
    return numeric >= 1 && numeric <= referenceCount ? `[Image ${numeric}]` : token
  })
}

export function buildDashScopeHappyHorseRequest(modelId, model = {}, input = {}) {
  const api = model.api || {}
  const mode = happyHorseModeForModel(modelId, model)
  if (!mode) throw new Error('无法识别 HappyHorse 视频生成模式')
  const prompt = String(input.prompt || '').trim()
  if (!prompt) throw new Error('缺少视频提示词')

  const imageUrls = uniqueUrls([
    ...(input.imageUrls || input.image_urls || []),
    ...(input.referenceImageUrls || input.reference_image_urls || []),
  ])
  const videoUrls = uniqueUrls(input.referenceVideoUrls || input.reference_video_urls || [])
  if (videoUrls.length) throw new Error('HappyHorse 暂不接受参考视频')
  if (mode === 't2v' && imageUrls.length) throw new Error('HappyHorse 文生视频不接受参考图')
  if (mode === 'i2v' && imageUrls.length !== 1) throw new Error('HappyHorse 首帧图生视频必须连接且仅连接 1 张图片')
  if (mode === 'r2v' && (imageUrls.length < 1 || imageUrls.length > 9)) throw new Error('HappyHorse 参考生视频需要连接 1 至 9 张图片')

  const mediaType = mode === 'i2v' ? 'first_frame' : 'reference_image'
  const providerPrompt = mode === 'r2v' ? happyHorseReferencePrompt(prompt, imageUrls.length) : prompt
  const body = {
    model: api.model || model.name || modelId,
    input: {
      prompt: providerPrompt,
      ...(imageUrls.length ? { media: imageUrls.map((url) => ({ type: mediaType, url })) } : {}),
    },
    parameters: {
      resolution: normalizeHappyHorseResolution(input.resolution),
      duration: normalizeVideoDurationForRequest(input.duration, modelId, model),
      watermark: false,
    },
  }
  if (mode !== 'i2v') body.parameters.ratio = normalizeHappyHorseRatio(input.aspectRatio || input.aspect_ratio)
  if (Number.isInteger(Number(input.seed)) && Number(input.seed) >= 0 && Number(input.seed) <= 2147483647) {
    body.parameters.seed = Number(input.seed)
  }

  return {
    url: happyHorseSubmitUrl(api.endpoint || model.endpoint || ''),
    statusBaseUrl: happyHorseStatusBaseUrl(api.endpoint || model.endpoint || ''),
    headers: {
      ...jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer'),
      'X-DashScope-Async': 'enable',
    },
    body,
  }
}

export function parseDashScopeVideoSubmit(payload = {}) {
  const taskId = payload?.output?.task_id || payload?.output?.taskId || ''
  if (!taskId) throw new Error(payload?.message || payload?.error?.message || payload?.code || 'DashScope 未返回任务 ID')
  return String(taskId)
}

export function parseDashScopeVideoStatus(payload = {}) {
  const output = payload?.output || {}
  const rawStatus = String(output.task_status || output.taskStatus || '').toUpperCase()
  const failed = ['FAILED', 'CANCELED', 'UNKNOWN'].includes(rawStatus)
  const url = String(output.video_url || output.videoUrl || '').trim()
  const finished = rawStatus === 'SUCCEEDED' && !!url
  return {
    status: failed ? 'failed' : finished ? 'finished' : 'processing',
    urls: finished ? [url] : [],
    error: failed ? String(output.message || payload.message || payload.code || `视频任务${rawStatus || '失败'}`) : '',
    progress: 0,
  }
}

function volcengineSeedanceTasksUrl(endpoint = '') {
  const configured = trimSlash(endpoint)
  if (!configured) throw new Error('火山引擎 Seedance 未配置接口地址')
  if (/\/api\/v3\/contents\/generations\/tasks$/i.test(configured)) return configured
  if (/\/api\/v3$/i.test(configured)) return `${configured}/contents/generations/tasks`
  return `${configured}/api/v3/contents/generations/tasks`
}

function volcengineSeedanceContent(input = {}) {
  const content = []
  const prompt = String(input.prompt || '').trim()
  if (prompt) content.push({ type: 'text', text: prompt })
  const firstFrames = uniqueUrls(input.imageUrls || input.image_urls || []).slice(0, 2)
  firstFrames.forEach((url, index) => content.push({ type: 'image_url', image_url: { url }, role: index === 0 ? 'first_frame' : 'last_frame' }))
  const firstFrameSet = new Set(firstFrames)
  uniqueUrls(input.referenceImageUrls || input.reference_image_urls || [])
    .filter(url => !firstFrameSet.has(url))
    .forEach(url => content.push({ type: 'image_url', image_url: { url }, role: 'reference_image' }))
  uniqueUrls(input.referenceVideoUrls || input.reference_video_urls || [])
    .forEach(url => content.push({ type: 'video_url', video_url: { url }, role: 'reference_video' }))
  uniqueUrls(input.referenceAudioUrls || input.reference_audio_urls || [])
    .forEach(url => content.push({ type: 'audio_url', audio_url: { url }, role: 'reference_audio' }))
  return content
}

export function buildVolcengineSeedanceRequest(modelId, model = {}, input = {}) {
  const api = model.api || {}
  const tasksUrl = volcengineSeedanceTasksUrl(api.endpoint || model.endpoint || '')
  const capabilities = videoCapabilitiesForModel(modelId, model) || {}
  const requestedRatio = String(input.aspectRatio || input.aspect_ratio || '').trim()
  const ratio = requestedRatio || (capabilities.ratioMode === 'source' ? 'adaptive' : '16:9')
  const body = {
    model: api.model || model.name || modelId,
    content: volcengineSeedanceContent(input),
    ratio,
    resolution: normalizeVideoResolutionKey(input.resolution, capabilities.resolutions?.[0] || '720p'),
    duration: normalizeVideoDurationForRequest(input.duration, modelId, model, Number(capabilities.durationMin) || 5),
    generate_audio: input.generateAudio !== false && input.generate_audio !== false,
    watermark: input.watermark === true,
  }
  if (Number.isInteger(Number(input.seed)) && Number(input.seed) >= 0 && Number(input.seed) <= 2147483647) body.seed = Number(input.seed)
  if (typeof input.cameraFixed === 'boolean' || typeof input.camera_fixed === 'boolean') body.camera_fixed = input.cameraFixed === true || input.camera_fixed === true
  if (typeof input.returnLastFrame === 'boolean' || typeof input.return_last_frame === 'boolean') body.return_last_frame = input.returnLastFrame === true || input.return_last_frame === true
  return {
    url: tasksUrl,
    statusBaseUrl: tasksUrl,
    headers: jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer'),
    body,
  }
}

export function parseVolcengineSeedanceSubmit(payload = {}) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload
  const taskId = data?.id || data?.task_id || data?.taskId || data?.request_id || payload?.request_id || ''
  if (!taskId) throw new Error(String(data?.error?.message || data?.error || data?.message || '火山引擎 Seedance 未返回任务 ID'))
  return String(taskId)
}

function volcengineSeedanceUrls(payload = {}) {
  const urls = []
  const visit = value => {
    if (!value) return
    if (typeof value === 'string') { if (/^https?:\/\//i.test(value.trim())) urls.push(value.trim()); return }
    if (Array.isArray(value)) { value.forEach(visit); return }
    if (typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      if (/url$/i.test(key) || ['video', 'videos', 'output', 'outputs', 'result', 'results', 'data', 'content'].includes(key.toLowerCase())) visit(child)
    }
  }
  visit(payload)
  return [...new Set(urls)]
}

export function parseVolcengineSeedanceStatus(payload = {}) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload
  const rawStatus = String(data?.status || data?.state || data?.task_status || '').trim().toLowerCase()
  const failed = ['failed', 'error', 'cancelled', 'canceled', 'expired'].includes(rawStatus)
  const done = ['succeeded', 'success', 'completed', 'finished', 'done'].includes(rawStatus)
  const urls = volcengineSeedanceUrls(payload)
  return {
    status: failed || (done && !urls.length) ? 'failed' : done ? 'finished' : 'processing',
    urls: done ? urls : [],
    error: failed ? String(data?.error?.message || data?.error || data?.message || '火山引擎 Seedance 生成失败') : done && !urls.length ? '火山引擎任务完成但未返回视频地址' : '',
    progress: Number(data?.progress || payload?.progress || 0) || 0,
  }
}

export function buildVideoGenerationRequest(modelId, model = {}, input = {}) {
  const protocol = resolveVideoProtocol(model)
  if (protocol === VOLCENGINE_SEEDANCE_PROTOCOL) return buildVolcengineSeedanceRequest(modelId, model, input)
  if (protocol === 'poyo-seedance') return buildPoyoSeedanceRequest(modelId, model, input)
  if (protocol === XHHAI_VIDEO_TASKS_PROTOCOL) return buildXhhaiVideoRequest(modelId, model, input)
  if (protocol === DASHSCOPE_HAPPYHORSE_PROTOCOL) return buildDashScopeHappyHorseRequest(modelId, model, input)
  if (protocol === VELAPI_VIDEO_GENERATIONS_PROTOCOL) return buildVelApiVideoRequest(modelId, model, input)
  if (protocol === WALANGX_VIDEO_GENERATIONS_PROTOCOL) return buildWalangxVideoRequest(modelId, model, input)
  throw new Error(`暂不支持的视频生成协议：${protocol || '未配置'}`)
}

export function summarizeVideoGenerationRequest(request = {}, input = {}, context = {}) {
  const body = request?.body && typeof request.body === 'object' ? request.body : {}
  const payload = body.input && typeof body.input === 'object' ? body.input : body
  const parameters = body.parameters && typeof body.parameters === 'object' ? body.parameters : {}
  const content = Array.isArray(body.content) ? body.content : []
  const media = Array.isArray(payload.media) ? payload.media : []
  const protocol = String(context.protocol || '').trim().toLowerCase()
  const requestPath = ({
    [VOLCENGINE_SEEDANCE_PROTOCOL]: '/api/v3/contents/generations/tasks',
    'poyo-seedance': '/api/generate/submit',
    [XHHAI_VIDEO_TASKS_PROTOCOL]: '/video/generation/tasks',
    [DASHSCOPE_HAPPYHORSE_PROTOCOL]: '/api/v1/services/aigc/video-generation/video-synthesis',
    [VELAPI_VIDEO_GENERATIONS_PROTOCOL]: '/v1/video/generations',
    [WALANGX_VIDEO_GENERATIONS_PROTOCOL]: '/v1/video/generations',
  })[protocol] || ''
  const firstFrameCount = Array.isArray(payload.image_urls)
    ? payload.image_urls.filter(Boolean).length
    : body.image ? 1
      : content.filter(item => item?.type === 'image_url' && ['first_frame', 'last_frame'].includes(item?.role)).length
        || media.filter(item => item?.type === 'first_frame').length
  const referenceImageCount = Array.isArray(payload.reference_image_urls)
    ? payload.reference_image_urls.filter(Boolean).length
    : Array.isArray(body.images) ? body.images.filter(Boolean).length
      : Array.isArray(body.reference_images) ? body.reference_images.filter(Boolean).length
      : content.filter(item => item?.type === 'image_url' && item?.role === 'reference_image').length
        || media.filter(item => item?.type === 'reference_image').length
  const referenceVideoCount = Array.isArray(payload.reference_video_urls)
    ? payload.reference_video_urls.filter(Boolean).length
    : payload.video_url ? 1
      : content.filter(item => item?.type === 'video_url' && item?.role === 'reference_video').length
  const prompt = String(
    payload.prompt
      || body.prompt
      || content.find(item => item?.type === 'text')?.text
      || '',
  )
  const generateAudio = payload.generate_audio ?? body.generate_audio
  const watermark = parameters.watermark ?? payload.watermark ?? body.watermark
  const asyncRequest = body.async ?? payload.async
    ?? (String(request?.headers?.['X-DashScope-Async'] || request?.headers?.['x-dashscope-async'] || '').toLowerCase() === 'enable' ? true : null)
  return {
    source: String(context.source || 'user'),
    protocol,
    providerModelId: String(context.providerModelId || ''),
    upstreamModel: String(payload.model || body.model || context.upstreamModel || ''),
    requestPath,
    resolution: String(parameters.resolution || payload.resolution || payload.size || ''),
    ratio: String(parameters.ratio || payload.aspect_ratio || payload.ratio || ''),
    duration: Number.isFinite(Number(parameters.duration ?? payload.duration)) ? Number(parameters.duration ?? payload.duration) : null,
    generateAudio: typeof generateAudio === 'boolean' ? generateAudio : null,
    watermark: typeof watermark === 'boolean' ? watermark : null,
    async: typeof asyncRequest === 'boolean' ? asyncRequest : null,
    firstFrameCount,
    referenceImageCount,
    referenceVideoCount,
    promptLength: prompt.length,
  }
}

export function parseVideoGenerationSubmit(model = {}, payload = {}) {
  const protocol = resolveVideoProtocol(model)
  if (protocol === VOLCENGINE_SEEDANCE_PROTOCOL) return parseVolcengineSeedanceSubmit(payload)
  if (protocol === 'poyo-seedance') return parsePoyoVideoSubmit(payload)
  if (protocol === XHHAI_VIDEO_TASKS_PROTOCOL) return parseXhhaiVideoSubmit(payload)
  if (protocol === DASHSCOPE_HAPPYHORSE_PROTOCOL) return parseDashScopeVideoSubmit(payload)
  if (protocol === VELAPI_VIDEO_GENERATIONS_PROTOCOL) return parseVelApiVideoSubmit(payload)
  if (protocol === WALANGX_VIDEO_GENERATIONS_PROTOCOL) return parseWalangxVideoSubmit(payload)
  throw new Error(`暂不支持的视频生成协议：${protocol || '未配置'}`)
}

export function buildVideoGenerationStatusRequest(modelId, model = {}, upstreamTaskId = '') {
  const protocol = resolveVideoProtocol(model)
  if (protocol === VOLCENGINE_SEEDANCE_PROTOCOL) {
    const request = buildVolcengineSeedanceRequest(modelId, model, {})
    return { method: 'GET', url: `${request.statusBaseUrl}/${encodeURIComponent(upstreamTaskId)}`, headers: request.headers }
  }
  if (protocol === XHHAI_VIDEO_TASKS_PROTOCOL) {
    const request = buildXhhaiVideoRequest(modelId, model, {})
    return {
      method: 'GET',
      url: `${request.statusBaseUrl}/${encodeURIComponent(upstreamTaskId)}`,
      headers: request.headers,
    }
  }
  if (protocol === DASHSCOPE_HAPPYHORSE_PROTOCOL) {
    const api = model.api || {}
    return {
      method: 'GET',
      url: `${happyHorseStatusBaseUrl(api.endpoint || model.endpoint || '')}/${encodeURIComponent(upstreamTaskId)}`,
      headers: jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer'),
    }
  }
  if (protocol === VELAPI_VIDEO_GENERATIONS_PROTOCOL) {
    const request = buildVelApiVideoRequest(modelId, model, {})
    return {
      method: 'GET',
      url: `${request.statusBaseUrl}/${encodeURIComponent(upstreamTaskId)}`,
      headers: request.headers,
    }
  }
  if (protocol === WALANGX_VIDEO_GENERATIONS_PROTOCOL) {
    const request = buildWalangxVideoRequest(modelId, model, {})
    return {
      method: 'GET',
      url: `${request.statusBaseUrl}/${encodeURIComponent(upstreamTaskId)}`,
      headers: request.headers,
    }
  }
  if (protocol !== 'poyo-seedance') throw new Error(`暂不支持的视频生成协议：${protocol || '未配置'}`)
  const request = buildPoyoSeedanceRequest(modelId, model, {})
  return {
    method: 'GET',
    url: `${String(request.statusBaseUrl || '').replace(/\/+$/, '')}/${encodeURIComponent(upstreamTaskId)}`,
    headers: request.headers,
  }
}

export function buildVideoGenerationResultRequest(modelId, model = {}, upstreamTaskId = '', resultUrl = '') {
  const protocol = resolveVideoProtocol(model)
  if (protocol === VELAPI_VIDEO_GENERATIONS_PROTOCOL) {
    const api = model.api || {}
    const baseUrl = velApiVideoBaseUrl(api.endpoint || model.endpoint || 'https://velapi.cc/v1')
    const url = String(resultUrl || '').trim()
    if (/^https?:\/\//i.test(url)) {
      let sameOrigin = false
      try { sameOrigin = new URL(url).origin === new URL(baseUrl).origin } catch { /* invalid URL stays unauthenticated */ }
      return {
        method: 'GET',
        url,
        // Public result URLs must not receive the provider key on another origin.
        headers: sameOrigin ? jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer') : {},
      }
    }
    return {
      method: 'GET',
      url: `${baseUrl}/videos/${encodeURIComponent(upstreamTaskId)}/content`,
      headers: jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer'),
    }
  }
  if (protocol === WALANGX_VIDEO_GENERATIONS_PROTOCOL) {
    const api = model.api || {}
    const baseUrl = walangxVideoBaseUrl(api.endpoint || model.endpoint || 'https://api.walangx.cn/v1')
    const url = String(resultUrl || '').trim()
    let sameOrigin = false
    try { sameOrigin = new URL(url).origin === new URL(baseUrl).origin } catch { /* invalid URL stays unauthenticated */ }
    return {
      method: 'GET',
      url,
      headers: sameOrigin ? jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer') : {},
    }
  }
  return { method: 'GET', url: String(resultUrl || '').trim(), headers: {} }
}

export function parseVideoGenerationStatus(model = {}, payload = {}) {
  const protocol = resolveVideoProtocol(model)
  if (protocol === VOLCENGINE_SEEDANCE_PROTOCOL) return parseVolcengineSeedanceStatus(payload)
  if (protocol === 'poyo-seedance') return parsePoyoVideoStatus(payload)
  if (protocol === XHHAI_VIDEO_TASKS_PROTOCOL) return parseXhhaiVideoStatus(payload)
  if (protocol === DASHSCOPE_HAPPYHORSE_PROTOCOL) return parseDashScopeVideoStatus(payload)
  if (protocol === VELAPI_VIDEO_GENERATIONS_PROTOCOL) return parseVelApiVideoStatus(payload)
  if (protocol === WALANGX_VIDEO_GENERATIONS_PROTOCOL) return parseWalangxVideoStatus(payload)
  throw new Error(`暂不支持的视频生成协议：${protocol || '未配置'}`)
}

export function buildVideoGenerationCancelRequest(modelId, model = {}, upstreamTaskId = '') {
  const protocol = resolveVideoProtocol(model)
  if (protocol !== XHHAI_VIDEO_TASKS_PROTOCOL) throw new Error(`当前视频供应商不支持取消任务：${protocol || '未配置'}`)
  const request = buildXhhaiVideoRequest(modelId, model, {})
  return {
    method: 'DELETE',
    url: `${request.statusBaseUrl}/${encodeURIComponent(upstreamTaskId)}`,
    headers: request.headers,
  }
}

export function parseVideoGenerationCancel(model = {}, payload = {}) {
  const protocol = resolveVideoProtocol(model)
  if (protocol !== XHHAI_VIDEO_TASKS_PROTOCOL) throw new Error(`当前视频供应商不支持取消任务：${protocol || '未配置'}`)
  xhhaiPayloadData(payload)
  return true
}

export function parsePoyoVideoSubmit(payload = {}) {
  const taskId = payload?.data?.task_id || payload?.data?.taskId || payload?.task_id || payload?.taskId || ''
  if (!taskId) throw new Error(payload?.message || payload?.error || '视频供应商未返回任务 ID')
  return String(taskId)
}

export function parsePoyoVideoStatus(payload = {}) {
  const data = payload?.data || payload || {}
  const rawStatus = String(data.status || payload.status || '').toLowerCase()
  const files = Array.isArray(data.files) ? data.files : []
  const urls = files
    .filter((file) => !file?.file_type || String(file.file_type).toLowerCase() === 'video')
    .map((file) => file?.file_url || file?.url || '')
    .filter(Boolean)
  const failed = ['failed', 'error', 'cancelled', 'canceled'].includes(rawStatus)
  const finished = ['finished', 'completed', 'success', 'succeeded'].includes(rawStatus) && urls.length > 0
  return {
    status: failed ? 'failed' : finished ? 'finished' : 'processing',
    urls,
    error: failed ? String(data.error || data.message || payload.error || '视频生成失败') : '',
    progress: Number(data.progress || payload.progress || 0) || 0,
  }
}

export function defaultMediaDescriptionPrompt(mediaType = 'image') {
  return mediaType === 'image'
    ? '完整描述图片中的主体、环境、构图、光线、色彩、材质、文字和视觉风格，输出一段可直接用于 AI 图片生成的中文提示词。只输出提示词正文。'
    : '请你以分镜师的身份，详细分析视频画面，分为：时段-画面内容（含光影、结构、灯光、色调、风格）-是否有角色外观-是否场景设定，补充摄影机-摄影方式-镜头。只根据这个真实视频中实际可见、可听的内容回答，禁止编造画面外的人物、场景或事件。若能读取视频，第一行只输出 VIDEO_OK，随后严格按上述结构输出可编辑的中文视频分析；若无法读取或解码视频，只输出 VIDEO_UNREADABLE。'
}

export function buildMediaDescriptionRequest(modelId, model = {}, input = {}) {
  const api = model.api || {}
  const endpoint = trimSlash(api.endpoint || model.endpoint || '')
  const protocol = resolveVideoProtocol(model)
  const upstreamModel = api.model || model.name || modelId
  const mediaType = String(input.mediaType || (input.imageUrl ? 'image' : 'video')).toLowerCase() === 'image' ? 'image' : 'video'
  const mediaUrl = String(input.mediaUrl || (mediaType === 'image' ? input.imageUrl : input.videoUrl) || '').trim()
  const prompt = String(input.prompt || defaultMediaDescriptionPrompt(mediaType)).trim()
  const normalizedModelId = String(modelId || '').trim().toLowerCase()
  const modelDefaultsToStream = protocol === GRSAI_MEDIA_UNDERSTANDING_PROTOCOL
    && ['gemini-3.1-pro', 'gemini-3.5-flash'].includes(normalizedModelId)
  const stream = booleanSetting(
    input.stream ?? api.stream ?? model.stream,
    modelDefaultsToStream,
  )
  if (!endpoint || !mediaUrl) throw new Error(!endpoint ? 'AI 描述模型未配置接口地址' : '媒体地址不可用')
  const mediaContent = mediaType === 'image' || protocol === GRSAI_MEDIA_UNDERSTANDING_PROTOCOL
    ? { type: 'image_url', image_url: { url: mediaUrl } }
    : { type: 'video_url', video_url: { url: mediaUrl } }
  return {
    url: videoUnderstandingUrl(endpoint, protocol),
    headers: jsonHeaders(api.apiKey || model.apiKey || '', api.authMode || model.authMode || 'bearer'),
    body: {
      model: upstreamModel,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          mediaContent,
        ],
      }],
      stream,
    },
  }
}

export function buildVideoUnderstandingRequest(modelId, model = {}, input = {}) {
  return buildMediaDescriptionRequest(modelId, model, {
    ...input,
    mediaType: 'video',
    mediaUrl: input.mediaUrl || input.videoUrl,
  })
}

export function extractVideoUnderstandingText(payload = {}) {
  const content = payload?.choices?.[0]?.message?.content ?? payload?.output_text ?? payload?.text ?? payload?.data?.text ?? ''
  if (typeof content === 'string') return content.trim()
  if (Array.isArray(content)) {
    return content.map((item) => item?.text || item?.content || '').filter(Boolean).join('\n').trim()
  }
  return ''
}

export function isVideoUnderstandingUnreadable(text = '') {
  return /^VIDEO_UNREADABLE(?:\b|\s|[：:。.!！?？-])/i.test(String(text || '').trim())
}

export function stripVideoUnderstandingMarker(text = '') {
  return String(text || '').trim().replace(/^VIDEO_OK\s*(?:[：:-]\s*)?/i, '').trim()
}

async function readCompletionBody(response) {
  const contentType = response.headers?.get?.('content-type') || ''
  if (!/text\/event-stream/i.test(contentType) || !response.body?.getReader) {
    return response.text().catch(() => '')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let raw = ''
  let pending = ''
  let terminal = false
  try {
    while (!terminal) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = decoder.decode(value, { stream: true })
      raw += chunk
      pending += chunk
      const lines = pending.split(/\r?\n/)
      pending = lines.pop() || ''
      for (const line of lines) {
        const matched = line.match(/^\s*data\s*:\s*(.*)$/i)
        if (!matched) continue
        const data = matched[1].trim()
        if (data === '[DONE]') { terminal = true; break }
        try {
          const event = JSON.parse(data)
          if (event?.choices?.some?.(choice => choice?.finish_reason)) { terminal = true; break }
        } catch {}
      }
    }
  } catch (error) {
    const buffered = raw + decoder.decode()
    const partial = parseCompletionResponse(buffered, contentType)
    if (extractVideoUnderstandingText(partial)) return buffered
    if (!error.code && error.cause?.code) error.code = error.cause.code
    throw error
  } finally {
    if (terminal) await reader.cancel('completion received').catch(() => {})
  }
  return raw + decoder.decode()
}

export async function requestJson(fetchImpl, request, timeoutMs = 120000) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const signal = request.signal && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([request.signal, timeoutSignal])
    : (request.signal || timeoutSignal)
  const response = await fetchImpl(request.url, {
    method: request.method || 'POST',
    headers: request.headers,
    body: request.body === undefined ? undefined : JSON.stringify(request.body),
    signal,
  })
  const raw = await readCompletionBody(response)
  const payload = parseCompletionResponse(raw, response.headers?.get?.('content-type') || '')
  if (!response.ok) {
    throw new Error(payload?.error?.message || payload?.error || payload?.message || `上游请求失败 (${response.status})`)
  }
  return payload
}

function parseCompletionResponse(raw = '', contentType = '') {
  const text = String(raw || '').trim()
  const isEventStream = /text\/event-stream/i.test(String(contentType || ''))
    || /(?:^|\n)\s*data\s*:/i.test(text)
  if (!isEventStream) {
    try { return text ? JSON.parse(text) : {} } catch { return { raw: text.slice(0, 1000) } }
  }

  const events = []
  for (const line of text.split(/\r?\n/)) {
    const matched = line.match(/^\s*data\s*:\s*(.*)$/i)
    if (!matched) continue
    const value = matched[1].trim()
    if (!value || value === '[DONE]') continue
    try { events.push(JSON.parse(value)) } catch {}
  }
  if (!events.length) return { raw: text.slice(0, 1000) }

  const content = events.map((event) => {
    const choice = event?.choices?.[0] || {}
    return choice?.delta?.content ?? choice?.message?.content ?? ''
  }).map((value) => typeof value === 'string' ? value : '').join('')
  const last = events[events.length - 1] || {}
  const lastChoice = [...events].reverse().map((event) => event?.choices?.[0]).find(Boolean) || {}
  return {
    ...last,
    choices: [{
      index: Number(lastChoice.index || 0),
      message: { role: 'assistant', content },
      finish_reason: lastChoice.finish_reason ?? null,
    }],
    usage: [...events].reverse().map((event) => event?.usage).find(Boolean) || last.usage,
    streamEvents: events.length,
  }
}

export {
  DASHSCOPE_HAPPYHORSE_PROTOCOL,
  GRSAI_MEDIA_UNDERSTANDING_PROTOCOL,
  GRSAI_VIDEO_UNDERSTANDING_PROTOCOL,
  OPENAI_VIDEO_UNDERSTANDING_PROTOCOL,
  VIDEO_GENERATE_ROLE,
  VIDEO_UNDERSTANDING_ROLE,
  XHHAI_VIDEO_TASKS_PROTOCOL,
}
