/**
 * Canvas-import decomposition service.
 *
 * Provider-neutral orchestration for turning one source image into a set of
 * canvas-import slices. It never touches the legacy segmentation stack
 * (/api/segment-image, /api/gpt-semantic, Qwen layered, SAM3, temp-segment,
 * PSD/ZIP, runSegmentTool). Instead it routes through a DecompositionProvider
 * interface; the built-in provider uses the existing model routing store to
 * find a vision / media-understanding connection and ask for a JSON
 * structured-output description of image regions.
 *
 * If no provider is available or the provider call fails, the service degrades
 * to a single full-image slice so uploads always complete. Derived image crops
 * are persisted server-side into the existing Canvas OSS stream and returned as
 * stable assetIds with same-origin proxy URLs (never base64/blob).
 */

import { fullImageSlice, slicesToImportResult, filterImportSlices, createBlankRegionChecker } from './canvas-import-slice-core.js'
import { isCanvasImportResult } from '../../shared/canvas-import-schema.js'
import fs from 'node:fs'
import { spawn } from 'node:child_process'

function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function safeText(value, max = 300) {
  return String(value || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max)
}

async function loadSharp() {
  try {
    const mod = await import('sharp')
    return mod.default || mod
  } catch {
    return null
  }
}

function cropWithFfmpeg(sourceBytes, { left, top, width, height }, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const executable = process.env.FFMPEG_PATH
      || (process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg')
    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-i', 'pipe:0',
      '-vf', `crop=${width}:${height}:${left}:${top}`,
      '-frames:v', '1',
      '-f', 'image2pipe',
      '-vcodec', 'png',
      'pipe:1',
    ]
    const child = spawn(executable, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const output = []
    let outputBytes = 0
    let stderr = ''
    let settled = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(value)
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish(new Error('ffmpeg crop timeout'))
    }, timeoutMs)
    child.on('error', error => finish(error))
    child.stdout.on('data', chunk => {
      outputBytes += chunk.length
      if (outputBytes > 48 * 1024 * 1024) {
        child.kill('SIGKILL')
        finish(new Error('ffmpeg crop output too large'))
        return
      }
      output.push(chunk)
    })
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString('utf8')).slice(-2000) })
    child.on('close', code => {
      if (settled) return
      const buffer = Buffer.concat(output)
      if (code !== 0 || buffer.length < 8 || buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
        finish(new Error(`ffmpeg crop failed (${code ?? 'unknown'})${stderr ? `: ${stderr.slice(-240)}` : ''}`))
        return
      }
      finish(null, buffer)
    })
    child.stdin.on('error', () => {})
    child.stdin.end(sourceBytes)
  })
}

function imageMagicMatches(mime, buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return false
  const head = buffer.subarray(0, 16).toString('hex').toLowerCase()
  if (mime === 'image/png') return head.startsWith('89504e470d0a1a0a')
  if (mime === 'image/jpeg') return head.startsWith('ffd8')
  if (mime === 'image/webp') return head.startsWith('52494646') && head.slice(8, 16) === '57454250'
  if (mime === 'image/gif') return head.startsWith('47494638')
  if (mime === 'image/bmp') return head.startsWith('424d')
  return false
}

function safeImageMeta(meta) {
  return {
    width: Math.max(0, Math.round(finite(meta?.width))),
    height: Math.max(0, Math.round(finite(meta?.height))),
    mime: safeText(meta?.mime, 60),
    size: Math.max(0, Math.round(finite(meta?.size))),
    label: safeText(meta?.label, 120),
    sourceAssetId: safeText(meta?.sourceAssetId, 200),
    proxyUrl: safeText(meta?.proxyUrl, 500),
    originalUrl: safeText(meta?.originalUrl, 500),
  }
}

/**
 * DecompositionProvider contract:
 *   { id, label, canHandle(input), analyze(input) }
 * analyze returns Promise<{ slices: Array<sliceCandidate>, warnings?: Array<{code,message}> }>
 * or null to signal "cannot produce slices".
 */
export function createCanvasImportDecompositionService({
  dataDir,
  logger = console,
  providers = [],
  sharp = null,
} = {}) {
  const registry = []

  function registerProvider(provider) {
    if (!provider || typeof provider.analyze !== 'function') return false
    if (registry.some(item => item.id === provider.id)) return false
    registry.push(provider)
    return true
  }

  for (const provider of providers) registerProvider(provider)

  async function resolveSharp() {
    if (sharp) return sharp
    return loadSharp()
  }

  /**
   * Decode a small raw RGBA sample of the source so blank-region detection is
   * cheap and deterministic. Returns null when sharp is unavailable (blank
   * filtering is then skipped, geometry/dedup/cap rules still apply).
   */
  async function loadDownscaledRawSample(sourceBytes, maxSampleSide = 256) {
    const sharpModule = await resolveSharp()
    if (typeof sharpModule !== 'function') return null
    try {
      const { data, info } = await sharpModule(sourceBytes)
        .resize({ width: maxSampleSide, height: maxSampleSide, fit: 'inside', withoutEnlargement: true })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
      return { width: info.width, height: info.height, channels: 4, data }
    } catch {
      return null
    }
  }

  function pickProvider(input) {
    for (const provider of registry) {
      if (typeof provider.canHandle === 'function' && !provider.canHandle(input)) continue
      return provider
    }
    return null
  }

  /**
   * Crop each image slice that is a real sub-region of the source and persist
   * the derived image server-side into the Canvas OSS stream. Returns a map of
   * sliceId -> saved asset and an assets array.
   */
  async function persistDerivedAssets({ sourceBytes, slices, sourceMeta, userId, saveCanvasImage }) {
    const sharpModule = await resolveSharp()
    const assetsBySlice = new Map()
    const assets = []
    if (sourceMeta.sourceAssetId) {
      assets.push({
        assetId: sourceMeta.sourceAssetId,
        mime: sourceMeta.mime,
        width: sourceMeta.width,
        height: sourceMeta.height,
        size: sourceMeta.size,
        proxyUrl: sourceMeta.proxyUrl,
        originalUrl: sourceMeta.originalUrl,
      })
    }
    let cropFailures = 0
    const fullTolerance = 0.02
    const isFullSource = slice => (
      Math.abs(slice.x - 0) <= sourceMeta.width * fullTolerance
      && Math.abs(slice.y - 0) <= sourceMeta.height * fullTolerance
      && Math.abs(slice.w - sourceMeta.width) <= sourceMeta.width * fullTolerance
      && Math.abs(slice.h - sourceMeta.height) <= sourceMeta.height * fullTolerance
    )
    for (const slice of slices) {
      if (slice?.type !== 'image') continue
      if (isFullSource(slice)) {
        assetsBySlice.set(String(slice.id || ''), sourceMeta.sourceAssetId)
        continue
      }
      const left = Math.max(0, Math.round(finite(slice.x, 0)))
      const top = Math.max(0, Math.round(finite(slice.y, 0)))
      const width = Math.max(1, Math.round(finite(slice.w, 0)))
      const height = Math.max(1, Math.round(finite(slice.h, 0)))
      try {
        const crop = {
          left: Math.min(left, sourceMeta.width - 1),
          top: Math.min(top, sourceMeta.height - 1),
          width: Math.min(width, sourceMeta.width - left),
          height: Math.min(height, sourceMeta.height - top),
        }
        const cropped = typeof sharpModule === 'function'
          ? await sharpModule(sourceBytes).extract(crop).png().toBuffer()
          : await cropWithFfmpeg(sourceBytes, crop)
        const saved = await saveCanvasImage({
          userId,
          base64: cropped.toString('base64'),
          name: `import-slice-${String(slice.id || 'x').replace(/[^a-zA-Z0-9_-]/g, '')}.png`,
          mime: 'image/png',
          source: 'canvas-import',
        })
        if (saved?.id) {
          assetsBySlice.set(String(slice.id || ''), saved.id)
          assets.push({
            assetId: saved.id,
            mime: saved.mime || 'image/png',
            width: Math.round(finite(slice.w, 0)),
            height: Math.round(finite(slice.h, 0)),
            size: Number(saved.size) || 0,
            proxyUrl: `/api/canvas/images/${encodeURIComponent(saved.id)}/preview`,
            originalUrl: `/api/canvas/images/${encodeURIComponent(saved.id)}`,
          })
        } else {
          assetsBySlice.set(String(slice.id || ''), sourceMeta.sourceAssetId)
        }
      } catch (error) {
        logger?.warn?.('[canvas-import] slice crop failed:', error?.message || error)
        cropFailures += 1
        assetsBySlice.set(String(slice.id || ''), sourceMeta.sourceAssetId)
      }
    }
    return { assetsBySlice, assets, cropFailures }
  }

  /**
   * Main entry: produce an immutable import result from a source image.
   * `mode` selects source-rect (default, shared atlas, no per-rect OSS writes)
   * vs individual (one derived asset per rectangle, the rollback mode).
   * `regionLimits` tunes region filtering; `onRegionProgress(processed, total)`
   * drives the 55%-80% "已处理 X / Y 个区域" band. `runSerial` serializes the
   * OSS/local persistence stage across all tasks.
   */
  async function decompose({
    userId,
    sourceBytes,
    sourceMeta = {},
    canvasId = '',
    importTaskId = '',
    source = 'upload',
    sourceImageUrl = '',
    signal = null,
    onProgress = null,
    onRegionProgress = null,
    saveCanvasImage = null,
    provider = null,
    mode = 'source-rect',
    regionLimits = {},
    runSerial = null,
  } = {}) {
    if (!userId) throw new Error('userId 不能为空')
    if (!Buffer.isBuffer(sourceBytes) || !sourceBytes.length) throw new Error('源图片为空')
    const meta = safeImageMeta(sourceMeta)
    const normalizedMode = mode === 'individual' ? 'individual' : 'source-rect'
    const progress = (value, phase) => {
      if (typeof onProgress === 'function') onProgress(value, phase)
    }
    const regionProgress = (processed, total) => {
      if (typeof onRegionProgress === 'function') onRegionProgress(processed, total)
    }

    progress(10, 'validating')
    const resolvedProvider = provider || pickProvider({ meta, sourceBytes })
    let slices = []
    const warnings = []

    if (resolvedProvider) {
      progress(35, 'decomposing')
      try {
        const outcome = await resolvedProvider.analyze({
          sourceBytes,
          meta,
          signal,
          imageUrl: sourceImageUrl,
        })
        if (outcome && Array.isArray(outcome.slices)) {
          slices = outcome.slices
          for (const warning of outcome.warnings || []) {
            warnings.push({ code: safeText(warning.code, 80), message: safeText(warning.message, 500), nodeId: safeText(warning.nodeId, 120) })
          }
        }
      } catch (error) {
        if (signal?.aborted) throw error
        warnings.push({
          code: 'provider_degraded',
          message: '视觉分解服务暂不可用，已按整图导入',
        })
        slices = []
      }
    } else {
      warnings.push({
        code: 'no_provider',
        message: '未配置视觉分解模型，已按整图导入',
      })
    }

    if (!slices.length) {
      slices = [fullImageSlice(meta)]
      if (!warnings.some(w => w.code === 'no_provider' || w.code === 'provider_degraded')) {
        warnings.push({ code: 'full_image', message: '已按整图导入' })
      }
    }

    // ── region filtering: max regions, min width/height/area, blank, dup,
    //    meaningless-fragment removal. Runs once over the candidates. ──
    progress(55, 'filtering')
    const rawSample = await loadDownscaledRawSample(sourceBytes)
    const blankChecker = createBlankRegionChecker(rawSample)
    const filtered = filterImportSlices(slices, {
      sourceWidth: meta.width,
      sourceHeight: meta.height,
      maxRegions: regionLimits.maxRegions,
      minWidth: regionLimits.minWidth,
      minHeight: regionLimits.minHeight,
      minArea: regionLimits.minArea,
      maxAspect: regionLimits.maxAspect,
      minConfidence: regionLimits.minConfidence,
      minSideRatio: regionLimits.minSideRatio,
      minAreaRatio: regionLimits.minAreaRatio,
      blankChecker,
      warnings,
    })
    slices = filtered.slices
    if (filtered.dropped.tooSmall > 0 || filtered.dropped.meaningless > 0 || filtered.dropped.blank > 0) {
      const total = filtered.dropped.tooSmall + filtered.dropped.meaningless + filtered.dropped.blank
      warnings.push({
        code: 'region_filtered',
        message: `已过滤 ${total} 个过小、空白或无意义区域`,
      })
    }
    if (filtered.dropped.lowConfidence > 0 || filtered.dropped.redundant > 0) {
      warnings.push({
        code: 'semantic_region_filtered',
        message: `已过滤 ${filtered.dropped.lowConfidence + filtered.dropped.redundant} 个低置信度或非独立语义区域`,
      })
    }

    // ── 55%→80% per-region progress (已处理 X / Y 个区域) ──
    const totalRegions = Math.max(1, slices.length)
    let processedRegions = 0
    const advanceRegion = () => {
      processedRegions += 1
      const safeTotal = Math.max(processedRegions, totalRegions)
      regionProgress(processedRegions, safeTotal)
      progress(Math.min(80, 55 + Math.round(25 * processedRegions / safeTotal)), 'cropping')
    }

    slices = slices.map(slice => {
      const uncertain = (slice?.type === 'text' || slice?.type === 'shape')
        && (slice.uncertain === true || slice.confidence == null || Number(slice.confidence) < 0.5)
      if (!uncertain) return slice
      warnings.push({
        code: 'type_fallback_to_image',
        message: `区域 ${safeText(slice.id, 120) || '未命名'} 类型不确定，已按图片区域导入`,
        nodeId: safeText(slice.id, 120),
      })
      return { ...slice, type: 'image', uncertain: false, payload: { ...(slice.payload || {}) } }
    })

    let assetResult = { assetsBySlice: new Map(), assets: [], cropFailures: 0 }
    if (normalizedMode === 'individual') {
      // Rollback mode: crop each rectangle into its own derived OSS asset. The
      // whole persistence pass runs through the shared serial stage so heavy
      // writes are globally serialized.
      const persist = async () => persistDerivedAssets({
        sourceBytes,
        slices,
        sourceMeta: meta,
        userId,
        saveCanvasImage,
      })
      assetResult = runSerial ? await runSerial(persist) : await persist()
      if (assetResult.cropFailures > 0) {
        warnings.push({
          code: 'slice_crop_degraded',
          message: `${assetResult.cropFailures} 个图片区域无法独立保存，已回退为原图引用`,
        })
      }
    }

    // Per-region accounting drives the 55-80% band in both modes.
    for (const slice of slices) advanceRegion()

    const finalSlices = slices.map((slice, index) => {
      const next = { ...slice }
      if (normalizedMode === 'individual' && next.type === 'image' && assetResult.assetsBySlice.has(String(next.id || ''))) {
        next.payload = { ...(next.payload || {}), assetId: assetResult.assetsBySlice.get(String(next.id || '')) }
      }
      return next
    })

    progress(80, 'assembling')
    const { result } = slicesToImportResult(finalSlices, {
      canvasId,
      importTaskId,
      source,
      sourceAssetId: meta.sourceAssetId,
      sourceMeta: meta,
      warnings,
      extraAssets: normalizedMode === 'individual' ? assetResult.assets : [],
      mode: normalizedMode,
    })

    if (!isCanvasImportResult(result)) throw new Error('分解结果校验失败')
    progress(100, 'completed')
    return { result, meta, providerId: resolvedProvider?.id || '', mode: normalizedMode }
  }

  return {
    decompose,
    registerProvider,
    listProviders: () => registry.map(provider => ({ id: provider.id, label: provider.label || provider.id })),
  }
}

/**
 * Built-in DecompositionProvider: routes to a vision / media-understanding
 * connection from the existing model routing store and asks for a strict JSON
 * structured output of image regions. Never falls back to segmentation.
 */
export function createVisionJsonProvider({ routingService, fetchImpl = null, logger = console }) {
  function findVisionCandidates() {
    if (!routingService || typeof routingService.listAdmin !== 'function' || typeof routingService.resolveCandidates !== 'function') return []
    const admin = routingService.listAdmin() || {}
    const connections = admin.connections || []
    const connectionById = new Map(connections.map(connection => [String(connection.id), connection]))
    const groupById = new Map((admin.routeGroups || []).map(group => [String(group.id), group]))
    const candidates = []
    const seen = new Set()
    const publicModelIds = []
    for (const [publicModelId, binding] of Object.entries(admin.bindings || {})) {
      const profileId = binding?.mode === 'group'
        ? groupById.get(String(binding.routeGroupId))?.capabilityProfileId
        : connectionById.get(String(binding?.connectionId || publicModelId))?.capabilityProfileId
      if (['vision', 'media-understanding'].includes(profileId)) publicModelIds.push(publicModelId)
    }
    // A fresh local setup may not have explicit bindings yet. In that case,
    // direct vision connections are still canonical candidates.
    if (!publicModelIds.length) {
      for (const connection of connections) {
        if (connection?.enabled === true && ['vision', 'media-understanding'].includes(connection?.capabilityProfileId)) {
          publicModelIds.push(String(connection.id))
        }
      }
    }
    for (const publicModelId of publicModelIds) {
      const routed = routingService.resolveCandidates(publicModelId, {
        operation: 'image-understanding',
        referenceImageCount: 1,
        source: 'canvas-import',
      })
      for (const candidate of routed?.candidates || []) {
        if (!['vision', 'media-understanding'].includes(candidate?.capabilityProfileId)) continue
        if (!candidate?.endpoint || !candidate?.model || !candidate?.apiKey || seen.has(candidate.modelId)) continue
        seen.add(candidate.modelId)
        candidates.push(candidate)
      }
    }
    return candidates
  }

  function buildPrompt(width, height) {
    return [
      '你是图片语义对象分解器。给定一张源图（宽' + width + '高' + height + '），只输出可独立复用的完整语义对象或完整设计区域，不得虚构。',
      '输出必须是 JSON 对象，格式如下：',
      '{"slices":[{"id":"s1","type":"image|text|shape","x":0,"y":0,"w":0,"h":0,"label":"简短中文标签","confidence":0.95,"semanticRole":"subject|supporting-object|background|design-region","reusable":true,"groupId":"可选","payload":{}}]}',
      '规则：',
      '1. 所有坐标与尺寸是源图像素，x/y 为区域左上角，0 <= x,y < 宽高，区域不超出源图。',
      '2. 图片区域 type 必须为 image。纯文字区域 type 为 text，payload 填 {"text":"文字内容","fontSize":像素}。几何图形（矩形/圆角框/线/图标底）type 为 shape，payload 填 {"kind":"rect|ellipse|line","fill":"#hex或transparent","stroke":"#hex"}。',
      '3. 一个对象只输出一个尽量贴合其完整轮廓的矩形。禁止把同一对象拆成局部纹理块；禁止单独输出阴影、墙面空白、模糊边缘、反光、地面纹理或被大对象包含且没有独立用途的小片。',
      '4. 主商品标为 subject；可单独复用的道具标为 supporting-object；完整场景背景最多输出一条并标为 background。背景内部的窗帘、墙面、地面、光影不再重复输出。',
      '5. reusable 仅在该区域脱离当前画面后仍可独立使用时为 true。无法确定是文字还是形状时，type 必须为 image。',
      '6. 只输出 JSON，不要输出任何其他内容或代码块标记。',
    ].join('\n')
  }

  function chatCompletionsUrl(candidate) {
    const endpoint = String(candidate.endpoint || '').replace(/\/+$/, '')
    if (/\/chat\/completions$/i.test(endpoint)) return endpoint
    if (/\/v1$/i.test(endpoint) || /\/compatible-mode\/v1$/i.test(endpoint)) return `${endpoint}/chat/completions`
    return `${endpoint}/v1/chat/completions`
  }

  function requestHeaders(candidate) {
    const headers = { 'Content-Type': 'application/json' }
    if (candidate.authMode === 'x-api-key') headers['x-api-key'] = candidate.apiKey
    else headers.Authorization = `Bearer ${candidate.apiKey}`
    return headers
  }

  async function requestVision(candidate, imageUrl, width, height, signal) {
    if (!/^https?:\/\//i.test(String(imageUrl || '')) && !/^data:image\//i.test(String(imageUrl || ''))) {
      throw new Error('vision provider 缺少可读取的源图地址')
    }
    const timeoutMs = Math.max(15000, Math.min(180000, Number(candidate.timeoutSeconds || 90) * 1000))
    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const requestSignal = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSignal]) : (signal || timeoutSignal)
    const response = await (fetchImpl || fetch)(chatCompletionsUrl(candidate), {
      method: 'POST',
      headers: requestHeaders(candidate),
      body: JSON.stringify({
        model: candidate.model,
        temperature: 0,
        max_tokens: 4096,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildPrompt(width, height) },
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: imageUrl } },
              { type: 'text', text: '请解析这张图的全部视觉区域。' },
            ],
          },
        ],
      }),
      signal: requestSignal,
    })
    if (!response.ok) throw new Error(`vision provider status ${response.status}`)
    const payload = await response.json()
    const content = payload?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || !content.trim()) throw new Error('vision provider 无返回内容')
    return content
  }

  function parseJsonContent(content) {
    let text = String(content || '').trim()
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/)
    if (fence) text = fence[1].trim()
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) throw new Error('vision provider 未返回 JSON')
    const candidate = text.slice(start, end + 1)
    try {
      return JSON.parse(candidate)
    } catch {
      return JSON.parse(candidate.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/,\s*([}\]])/g, '$1'))
    }
  }

  function normalizeSlices(parsed, meta) {
    const rawSlices = Array.isArray(parsed?.slices) ? parsed.slices : []
    const slices = []
    for (const [index, raw] of rawSlices.slice(0, 120).entries()) {
      if (!raw || typeof raw !== 'object') continue
      const width = finite(raw.w, 0)
      const height = finite(raw.h, 0)
      if (width <= 0 || height <= 0) continue
      const type = ['image', 'text', 'shape'].includes(String(raw.type || '')) ? String(raw.type) : 'image'
      slices.push({
        id: String(raw.id || `s${index + 1}`).slice(0, 120),
        type,
        x: finite(raw.x, 0),
        y: finite(raw.y, 0),
        w: width,
        h: height,
        label: String(raw.label || '').trim().slice(0, 120),
        confidence: Number.isFinite(Number(raw.confidence)) ? Number(raw.confidence) : null,
        semanticRole: String(raw.semanticRole || '').trim().slice(0, 40),
        reusable: raw.reusable === true ? true : raw.reusable === false ? false : null,
        groupId: String(raw.groupId || '').slice(0, 120),
        uncertain: type === 'text' || type === 'shape' ? (raw.uncertain === true || Number(raw.confidence) < 0.5) : false,
        payload: raw.payload && typeof raw.payload === 'object' ? raw.payload : {},
      })
    }
    return slices
  }

  return {
    id: 'vision-json',
    label: '视觉 JSON 结构化输出',
    canHandle(input) {
      return Boolean(input?.meta && input?.meta.width > 0 && input?.meta.height > 0)
    },
    async analyze({ meta, signal, imageUrl = '' }) {
      const candidates = findVisionCandidates()
      if (!candidates.length) return null
      const width = Math.max(1, Math.round(meta.width || 0))
      const height = Math.max(1, Math.round(meta.height || 0))
      const lastError = []
      for (const candidate of candidates) {
        try {
          if (signal?.aborted) return null
          const content = await requestVision(candidate, imageUrl, width, height, signal)
          const parsed = parseJsonContent(content)
          const slices = normalizeSlices(parsed, meta)
          if (!slices.length) throw new Error('vision provider 未解析出区域')
          logger?.info?.('[canvas-import] vision slices', { providerId: candidate.providerId, count: slices.length })
          return { slices }
        } catch (error) {
          if (signal?.aborted) return null
          lastError.push(error?.message || 'vision call failed')
        }
      }
      logger?.warn?.('[canvas-import] vision provider unavailable', { errors: lastError.slice(0, 2) })
      return null
    },
  }
}

export { imageMagicMatches, safeImageMeta }
