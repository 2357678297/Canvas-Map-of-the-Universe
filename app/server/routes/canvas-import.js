/**
 * Canvas-import HTTP routes.
 *
 * Exact API surface:
 *   POST /api/canvas/import-image
 *   POST /api/canvas/import-screenshot
 *   GET  /api/canvas/import-tasks/:taskId
 *   POST /api/canvas/import-tasks/:taskId/cancel
 *
 * Every route is authenticated and ownership-scoped by userId. The source is
 * always addressed by `sourceAssetId` (the existing Canvas OSS asset stream);
 * the backend re-reads the original bytes from OSS at processing time and
 * verifies magic bytes, declared MIME, size, dimensions and pixel decoding.
 * Derived slices are written back into the same Canvas OSS stream and exposed
 * as stable assetIds with same-origin proxy URLs. The API never mutates the
 * canvas project document, never returns base64/blob, and never logs image
 * content, keys or credentials.
 */

import { Router } from 'express'
import net from 'node:net'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'

const MAX_SOURCE_BYTES = 48 * 1024 * 1024
const MAX_SOURCE_DIMENSION = 32768
const MAX_SOURCE_PIXELS = 80_000_000
const MAX_ACTIVE_TASKS_PER_USER = 5
const MAX_PAGE_ASSETS = 30
const MAX_PAGE_ASSET_FETCH_BYTES = 24 * 1024 * 1024
const MAX_PAGE_ASSET_REDIRECTS = 3
const PAGE_ASSET_FETCH_TIMEOUT_MS = 30000
const LOCAL_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'])

function isPrivateIpv4(value) {
  const parts = value.split('.').map(Number)
  return parts[0] === 10
    || parts[0] === 127
    || (parts[0] === 169 && parts[1] === 254)
    || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
    || (parts[0] === 192 && parts[1] === 168)
    || parts[0] === 0
    || (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127)
}

/**
 * Expand an IPv6 address (with an optional dotted IPv4 tail) into a 128-bit
 * BigInt. Returns null when the address cannot be parsed.
 */
function ipv6ToBigInt(address) {
  let s = String(address || '').trim().toLowerCase()
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1)
  if (!net.isIPv6(s)) return null
  const lastColon = s.lastIndexOf(':')
  const tail = s.slice(lastColon + 1)
  if (tail.includes('.')) {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(tail)) return null
    let hex = ''
    for (const octet of tail.split('.')) {
      const n = Number(octet)
      if (n < 0 || n > 255) return null
      hex += n.toString(16).padStart(2, '0')
    }
    s = `${s.slice(0, lastColon + 1)}${hex.slice(0, 4)}:${hex.slice(4)}`
  }
  const doubleColon = s.indexOf('::')
  const left = doubleColon === -1 ? s.split(':') : s.slice(0, doubleColon).split(':')
  const right = doubleColon === -1 ? [] : s.slice(doubleColon + 2).split(':')
  const leftCount = left.length === 1 && left[0] === '' ? 0 : left.length
  const rightCount = right.length === 1 && right[0] === '' ? 0 : right.length
  if (doubleColon === -1 && leftCount !== 8) return null
  if (doubleColon !== -1 && leftCount + rightCount > 7) return null
  const groups = []
  for (let i = 0; i < leftCount; i += 1) {
    const parsed = parseInt(left[i] || '0', 16)
    if (Number.isNaN(parsed)) return null
    groups.push(parsed)
  }
  if (doubleColon !== -1) {
    for (let i = 0; i < 8 - leftCount - rightCount; i += 1) groups.push(0)
  }
  for (let i = 0; i < rightCount; i += 1) {
    const parsed = parseInt(right[i] || '0', 16)
    if (Number.isNaN(parsed)) return null
    groups.push(parsed)
  }
  if (groups.length !== 8) return null
  let value = 0n
  for (const group of groups) value = (value << 16n) | BigInt(group & 0xffff)
  return value
}

function isPrivateAddress(address) {
  if (!address) return true
  const value = String(address).trim().toLowerCase()
  if (net.isIPv4(value)) return isPrivateIpv4(value)
  if (!net.isIPv6(value)) return true
  const v6 = ipv6ToBigInt(value)
  if (v6 === null) return true
  if ((v6 >> 32n) === 0xffffn) {
    const ipv4 = v6 & 0xffffffffn
    const octets = [
      Number((ipv4 >> 24n) & 0xffn),
      Number((ipv4 >> 16n) & 0xffn),
      Number((ipv4 >> 8n) & 0xffn),
      Number(ipv4 & 0xffn),
    ]
    return isPrivateIpv4(octets.join('.'))
  }
  const ULA_START = BigInt('0xfc00') << 112n
  const ULA_END = (BigInt('0xfdff') << 112n) | ((1n << 112n) - 1n)
  const LINK_LOCAL_START = BigInt('0xfe80') << 112n
  const LINK_LOCAL_END = (BigInt('0xfebf') << 112n) | ((1n << 112n) - 1n)
  const SITE_OR_MULTICAST_START = BigInt('0xfec0') << 112n
  const TOP_END = (BigInt('0xffff') << 112n) | ((1n << 112n) - 1n)
  return v6 === 0n
    || v6 === 1n
    || (v6 >= ULA_START && v6 <= ULA_END)
    || (v6 >= LINK_LOCAL_START && v6 <= LINK_LOCAL_END)
    || (v6 >= SITE_OR_MULTICAST_START && v6 <= TOP_END)
}

/**
 * Resolve every address of a host and reject if any resolves to a private,
 * loopback, link-local, or cloud-metadata range (DNS-rebinding guard). The
 * same check is reapplied at every redirect hop. `lookup` is injectable for
 * deterministic tests.
 */
async function assertPublicRemoteUrl(rawUrl, lookup = dns.lookup) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw Object.assign(new Error('网页素材地址无效'), { code: 'PAGE_ASSET_URL_INVALID' })
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw Object.assign(new Error('网页素材仅支持 http/https 地址'), { code: 'PAGE_ASSET_URL_INVALID' })
  }
  if (parsed.port && (parsed.protocol === 'http:' ? parsed.port !== '80' : parsed.port !== '443')) {
    throw Object.assign(new Error('网页素材地址端口不合法'), { code: 'PAGE_ASSET_URL_INVALID' })
  }
  if (parsed.username || parsed.password) {
    throw Object.assign(new Error('网页素材地址不允许包含账号信息'), { code: 'PAGE_ASSET_URL_INVALID' })
  }
  const hostname = parsed.hostname.toLowerCase()
  if (!hostname || hostname === 'localhost' || hostname === 'localhost.localdomain'
    || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')
    || /(^|\.)metadata\.google\.internal$/i.test(hostname) || /^169\.254\.169\.254$/.test(hostname)) {
    throw Object.assign(new Error('网页素材地址指向本机或内部网络，已拒绝'), { code: 'PAGE_ASSET_SSRF_BLOCKED' })
  }
  const bareHost = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
  if (net.isIP(bareHost)) {
    if (isPrivateAddress(bareHost)) {
      throw Object.assign(new Error('网页素材地址指向本机或内部网络，已拒绝'), { code: 'PAGE_ASSET_SSRF_BLOCKED' })
    }
    return {
      parsed,
      addresses: [{ address: bareHost, family: net.isIPv6(bareHost) ? 6 : 4 }],
    }
  }
  let addresses = []
  try {
    addresses = await lookup(parsed.hostname, { all: true, verbatim: true })
  } catch {
    throw Object.assign(new Error('网页素材域名无法解析'), { code: 'PAGE_ASSET_SSRF_BLOCKED' })
  }
  if (!addresses.length || addresses.some(item => isPrivateAddress(item.address))) {
    throw Object.assign(new Error('网页素材域名解析到私网或回环地址，已拒绝'), { code: 'PAGE_ASSET_SSRF_BLOCKED' })
  }
  return {
    parsed,
    addresses: addresses.map(item => ({ address: item.address, family: item.family === 6 ? 6 : 4 })),
  }
}

/**
 * Issue a single GET for a remote image whose connection is pinned to a
 * pre-validated public address. `requestFactory` is injectable for tests and
 * defaults to the built-in https.request / http.request based on the parsed
 * protocol. Resolves to either { kind: 'redirect', status, location } or
 * { kind: 'success', status, bytes, contentType }.
 */
function requestPinnedRemoteImage(parsed, pinned, requestFactory = null) {
  return new Promise((resolve, reject) => {
    const useTls = parsed.protocol === 'https:'
    const hostname = String(parsed.hostname || '').replace(/^\[|\]$/g, '')
    const options = {
      protocol: parsed.protocol,
      hostname,
      port: parsed.port ? Number(parsed.port) : useTls ? 443 : 80,
      method: 'GET',
      path: `${parsed.pathname}${parsed.search}`,
      headers: {
        Accept: 'image/*',
        'User-Agent': 'WalAngX-Canvas-Import/1.0',
      },
      lookup: (_hostname, _options, callback) => callback(null, pinned.address, pinned.family),
    }
    if (useTls && !net.isIP(hostname)) options.servername = hostname
    let settled = false
    const requester = typeof requestFactory === 'function' ? requestFactory : (useTls ? https.request : http.request)
    const req = requester(options, response => {
      const status = response.statusCode || 0
      if (status >= 300 && status < 400) {
        response.resume()
        settled = true
        clearTimeout(timer)
        resolve({ kind: 'redirect', status, location: String(response.headers.location || '') })
        return
      }
      if (status < 200 || status >= 300) {
        response.resume()
        settled = true
        clearTimeout(timer)
        const error = new Error(`网页素材请求失败（HTTP ${status}）`)
        error.code = 'PAGE_ASSET_FETCH_FAILED'
        error.status = status
        reject(error)
        return
      }
      const declaredLength = Number(response.headers['content-length'])
      if (Number.isFinite(declaredLength) && declaredLength > MAX_PAGE_ASSET_FETCH_BYTES) {
        settled = true
        clearTimeout(timer)
        response.destroy()
        const error = new Error('网页素材超过大小限制')
        error.code = 'PAGE_ASSET_TOO_LARGE'
        reject(error)
        return
      }
      const chunks = []
      let total = 0
      response.on('data', chunk => {
        if (settled) return
        total += chunk.length
        if (total > MAX_PAGE_ASSET_FETCH_BYTES) {
          settled = true
          clearTimeout(timer)
          response.destroy()
          const error = new Error('网页素材超过大小限制')
          error.code = 'PAGE_ASSET_TOO_LARGE'
          reject(error)
          return
        }
        chunks.push(chunk)
      })
      response.on('end', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({
          kind: 'success',
          status,
          bytes: Buffer.concat(chunks),
          contentType: String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase(),
        })
      })
      response.on('error', err => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      })
      response.on('aborted', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        const error = new Error('网页素材请求被中断')
        error.code = 'PAGE_ASSET_FETCH_ABORTED'
        reject(error)
      })
    })
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      req.destroy()
      const error = new Error('网页素材请求超时')
      error.code = 'PAGE_ASSET_TIMEOUT'
      reject(error)
    }, PAGE_ASSET_FETCH_TIMEOUT_MS)
    req.on('error', err => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(err)
    })
  })
}

async function fetchSafeRemoteImage(rawUrl, lookup = dns.lookup, requestFactory = null) {
  let current = String(rawUrl || '').trim().slice(0, 4000)
  for (let attempt = 0; attempt <= MAX_PAGE_ASSET_REDIRECTS; attempt += 1) {
    const validated = await assertPublicRemoteUrl(current, lookup)
    const pinned = validated.addresses[0]
    const outcome = await requestPinnedRemoteImage(validated.parsed, pinned, requestFactory)
    if (outcome.kind === 'redirect') {
      if (!outcome.location || attempt === MAX_PAGE_ASSET_REDIRECTS) {
        throw Object.assign(new Error('网页素材重定向过多或缺少跳转地址'), { code: 'PAGE_ASSET_REDIRECT_LIMIT' })
      }
      current = new URL(outcome.location, current).toString()
      continue
    }
    return {
      bytes: outcome.bytes,
      contentType: outcome.contentType,
      finalUrl: current,
      status: outcome.status,
    }
  }
  throw Object.assign(new Error('网页素材重定向过多'), { code: 'PAGE_ASSET_REDIRECT_LIMIT' })
}

function safeText(value, max = 300) {
  return String(value || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max)
}

function asHttpError(error, fallback = '导入失败') {
  const message = error?.message || fallback
  const code = error?.code || ''
  if (error?.status) return { status: error.status, body: { error: message, code: error.code || '' } }
  if (code === 'TASK_NOT_FOUND') return { status: 404, body: { error: message, code } }
  if (code === 'TASK_FORBIDDEN') return { status: 403, body: { error: message, code } }
  if (code === 'TASK_CAP_REACHED') return { status: 429, body: { error: message, code } }
  if (/源图片为空|格式不支持|类型不匹配|magic|太大|过大|大小|MIME|尺寸|像素/i.test(message)) {
    return { status: 400, body: { error: message, code: code || 'SOURCE_INVALID' } }
  }
  return { status: 500, body: { error: message, code: code || 'INTERNAL' } }
}

async function loadSharp() {
  try {
    const mod = await import('sharp')
    return mod.default || mod
  } catch {
    return null
  }
}

function magicMatches(mime, buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return false
  const head = buffer.subarray(0, 16).toString('hex').toLowerCase()
  if (mime === 'image/png') return head.startsWith('89504e470d0a1a0a')
  if (mime === 'image/jpeg') return head.startsWith('ffd8')
  if (mime === 'image/webp') return head.startsWith('52494646') && head.slice(8, 16) === '57454250'
  if (mime === 'image/gif') return head.startsWith('47494638')
  if (mime === 'image/bmp') return head.startsWith('424d')
  return false
}

function detectImageMime(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return ''
  const head = buffer.subarray(0, 16).toString('hex').toLowerCase()
  if (head.startsWith('89504e470d0a1a0a')) return 'image/png'
  if (head.startsWith('ffd8')) return 'image/jpeg'
  if (head.startsWith('52494646') && head.slice(8, 16) === '57454250') return 'image/webp'
  if (head.startsWith('47494638')) return 'image/gif'
  if (head.startsWith('424d')) return 'image/bmp'
  return ''
}

function readUInt24LE(buffer, offset) {
  return buffer[offset] | (buffer[offset + 1] << 8) | (buffer[offset + 2] << 16)
}

function readJpegDimensions(buffer) {
  let offset = 2
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) { offset += 1; continue }
    const marker = buffer[offset + 1]
    if (marker === 0xd8 || marker === 0xd9) { offset += 2; continue }
    const length = buffer.readUInt16BE(offset + 2)
    if (length < 2 || offset + 2 + length > buffer.length) break
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) }
    }
    offset += 2 + length
  }
  return null
}

export function readImageDimensions(mime, buffer) {
  if (!Buffer.isBuffer(buffer)) return null
  try {
    if (mime === 'image/png' && buffer.length >= 24) return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
    if (mime === 'image/gif' && buffer.length >= 10) return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) }
    if (mime === 'image/bmp' && buffer.length >= 26) return { width: Math.abs(buffer.readInt32LE(18)), height: Math.abs(buffer.readInt32LE(22)) }
    if (mime === 'image/jpeg') return readJpegDimensions(buffer)
    if (mime === 'image/webp' && buffer.length >= 30) {
      const chunk = buffer.subarray(12, 16).toString('ascii')
      if (chunk === 'VP8X') return { width: 1 + readUInt24LE(buffer, 24), height: 1 + readUInt24LE(buffer, 27) }
      if (chunk === 'VP8 ' && buffer.subarray(23, 26).toString('hex') === '9d012a') {
        return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff }
      }
      if (chunk === 'VP8L' && buffer[20] === 0x2f) {
        const b1 = buffer[21], b2 = buffer[22], b3 = buffer[23], b4 = buffer[24]
        return { width: 1 + (((b2 & 0x3f) << 8) | b1), height: 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6)) }
      }
    }
  } catch {}
  return null
}

export function createSourceValidator() {
  let sharpPromise = null
  function sharpModule() {
    if (!sharpPromise) sharpPromise = loadSharp()
    return sharpPromise
  }

  /**
   * Read and verify the original bytes of a user-owned canvas asset.
   * Returns { bytes, mime, width, height, size, proxyUrl, originalUrl }.
   */
  async function readAndValidateSource({ asset, userId, readBytes }) {
    if (!asset) {
      const error = new Error('源图片不存在或已过期')
      error.code = 'SOURCE_MISSING'
      throw error
    }
    if (String(asset.userId) !== String(userId)) {
      const error = new Error('无权访问该源图片')
      error.code = 'TASK_FORBIDDEN'
      throw error
    }
    const declaredMime = String(asset.mime || '').toLowerCase()
    if (!LOCAL_IMAGE_MIMES.has(declaredMime)) {
      const error = new Error('导入仅支持 PNG、JPEG、WebP、GIF 或 BMP 图片')
      error.code = 'SOURCE_MIME_UNSUPPORTED'
      throw error
    }
    const bytes = await readBytes(asset)
    if (!Buffer.isBuffer(bytes) || !bytes.length) {
      const error = new Error('无法读取源图片原始内容')
      error.code = 'SOURCE_READ_FAILED'
      throw error
    }
    if (bytes.length > MAX_SOURCE_BYTES) {
      const error = new Error(`源图片过大，最大 ${Math.round(MAX_SOURCE_BYTES / 1024 / 1024)}MB`)
      error.code = 'SOURCE_TOO_LARGE'
      throw error
    }
    const detectedMime = detectImageMime(bytes)
    if (!LOCAL_IMAGE_MIMES.has(detectedMime)) {
      const error = new Error('源图片类型与声明不一致，已拒绝')
      error.code = 'SOURCE_MAGIC_MISMATCH'
      throw error
    }
    const parsed = readImageDimensions(detectedMime, bytes)
    let width = Math.max(0, Math.round(Number(parsed?.width) || 0))
    let height = Math.max(0, Math.round(Number(parsed?.height) || 0))
    if (!(width > 0 && height > 0)) {
      const error = new Error('无法读取源图片尺寸，图片可能已损坏')
      error.code = 'SOURCE_DIMENSIONS_INVALID'
      throw error
    }
    if (width > MAX_SOURCE_DIMENSION || height > MAX_SOURCE_DIMENSION || width * height > MAX_SOURCE_PIXELS) {
      const error = new Error('源图片尺寸或总像素超过导入限制')
      error.code = 'SOURCE_PIXEL_LIMIT'
      throw error
    }
    const sharp = await sharpModule()
    if (typeof sharp === 'function') {
      try {
        const metadata = await sharp(bytes).metadata()
        width = Math.max(0, Math.round(Number(metadata.width) || 0))
        height = Math.max(0, Math.round(Number(metadata.height) || 0))
        const decoded = await sharp(bytes).rotate().resize({ width: 4, height: 4, fit: 'fill' }).toBuffer()
        if (!decoded || decoded.length < 4 * 4) throw new Error('pixel decode empty')
      } catch {
        const invalid = new Error('源图片像素解码失败，图片可能已损坏')
        invalid.code = 'SOURCE_PIXEL_INVALID'
        throw invalid
      }
    }
    return {
      bytes,
      mime: detectedMime,
      width,
      height,
      size: bytes.length,
      sourceAssetId: String(asset.id || ''),
      proxyUrl: `/api/canvas/images/${encodeURIComponent(String(asset.id))}/preview`,
      originalUrl: `/api/canvas/images/${encodeURIComponent(String(asset.id))}`,
    }
  }

  return { readAndValidateSource }
}

export function createCanvasImportRoutes({
  taskService,
  decompositionService,
  canvasImageStore,
  canvasProjectService,
  ossStorage,
  authenticate = null,
  logger = console,
  dataDir = '',
  dnsLookup = null,
  remoteRequestFactory = null,
} = {}) {
  const router = Router()
  const protect = typeof authenticate === 'function'
    ? authenticate
    : (_req, _res, next) => next()
  const resolveDns = typeof dnsLookup === 'function' ? dnsLookup : dns.lookup
  const sourceValidator = createSourceValidator()
  const getCanvasImage = typeof canvasImageStore?.getCanvasImage === 'function'
    ? canvasImageStore.getCanvasImage
    : () => null
  const readBytes = async asset => {
    if (asset?.ossPath && ossStorage && typeof ossStorage.getOssObjectBuffer === 'function') {
      return ossStorage.getOssObjectBuffer(asset.ossPath)
    }
    if (asset?.base64) return Buffer.from(String(asset.base64), 'base64')
    return null
  }
  const saveCanvasImage = typeof canvasImageStore?.saveCanvasImage === 'function'
    ? canvasImageStore.saveCanvasImage
    : null

  const stopWorker = taskService.startWorker(async ({ task, signal, reportProgress }) => {
    const asset = getCanvasImage(task.sourceAssetId)
    if (signal.aborted) {
      const error = new Error('任务已取消')
      error.code = 'CANCELLED'
      throw error
    }
    const validated = await sourceValidator.readAndValidateSource({
      asset,
      userId: task.userId,
      readBytes,
    })
    if (signal.aborted) {
      const error = new Error('任务已取消')
      error.code = 'CANCELLED'
      throw error
    }
    reportProgress(8, 'reading')
    let imageUrl = validated.proxyUrl
    if (ossStorage?.getOssSignedObjectUrl && asset?.ossPath) {
      try {
        imageUrl = ossStorage.getOssSignedObjectUrl(asset.ossPath, { expiresInSeconds: 900 })
      } catch {}
    }
    if (!/^https?:\/\//i.test(String(imageUrl || ''))) {
      imageUrl = `data:${validated.mime};base64,${validated.bytes.toString('base64')}`
    }
    const regionProgress = (processed, total) => {
      if (typeof taskService.reportRegionProgress === 'function') {
        taskService.reportRegionProgress(task.id, processed, total)
      }
    }
    const outcome = await decompositionService.decompose({
      userId: task.userId,
      sourceBytes: validated.bytes,
      sourceMeta: {
        width: validated.width,
        height: validated.height,
        mime: validated.mime,
        size: validated.size,
        label: asset?.name || '导入图片',
        sourceAssetId: validated.sourceAssetId,
        proxyUrl: validated.proxyUrl,
        originalUrl: validated.originalUrl,
      },
      canvasId: task.canvasId || '',
      importTaskId: task.id,
      source: task.source,
      sourceImageUrl: imageUrl,
      signal,
      onProgress: reportProgress,
      onRegionProgress: regionProgress,
      saveCanvasImage,
      provider: null,
      mode: task.mode === 'individual' ? 'individual' : 'source-rect',
      regionLimits: task.regionLimits || {},
      runSerial: typeof taskService.withSerialStage === 'function'
        ? run => taskService.withSerialStage(run)
        : null,
    })
    return outcome.result
  })

  async function enqueueSource(req, res, sourceType) {
    const userId = req.user?.id
    if (!userId) return res.status(401).json({ error: '请先登录' })
    const sourceAssetId = safeText(req.body?.sourceAssetId, 200)
    if (!sourceAssetId) return res.status(400).json({ error: '缺少 sourceAssetId' })
    if (taskService.countActive(userId) >= MAX_ACTIVE_TASKS_PER_USER) {
      return res.status(429).json({ error: '导入任务过多，请等待当前任务完成后重试', code: 'TASK_CAP_REACHED' })
    }
    const asset = getCanvasImage(sourceAssetId)
    if (!asset) return res.status(400).json({ error: '源图片不存在或已过期', code: 'SOURCE_MISSING' })
    if (String(asset.userId) !== String(userId)) {
      return res.status(403).json({ error: '无权使用该源图片', code: 'TASK_FORBIDDEN' })
    }
    const canvasId = safeText(req.body?.canvasId, 200)
    if (!canvasId) return res.status(400).json({ error: '缺少 canvasId', code: 'CANVAS_REQUIRED' })
    if (!canvasProjectService || typeof canvasProjectService.get !== 'function') {
      return res.status(503).json({ error: '画布项目服务不可用', code: 'CANVAS_SERVICE_UNAVAILABLE' })
    }
    const project = await canvasProjectService.get(userId, canvasId)
    if (!project) return res.status(404).json({ error: '画布项目不存在或无权访问', code: 'CANVAS_NOT_FOUND' })
    const screenshot = sourceType === 'screenshot' && req.body?.screenshot && typeof req.body.screenshot === 'object'
      ? {
          nonce: safeText(req.body.screenshot.nonce, 120),
          viewportWidth: Math.max(0, Math.round(Number(req.body.screenshot.viewportWidth) || 0)),
          viewportHeight: Math.max(0, Math.round(Number(req.body.screenshot.viewportHeight) || 0)),
        }
      : null
    if (sourceType === 'screenshot' && !/^[a-zA-Z0-9_-]{32,120}$/.test(screenshot?.nonce || '')) {
      return res.status(400).json({ error: '截图凭证无效或已过期', code: 'SCREENSHOT_NONCE_INVALID' })
    }
    try {
      const task = taskService.enqueue({
        userId,
        canvasId,
        source: sourceType,
        sourceAssetId,
        toolNodeId: safeText(req.body?.toolNodeId, 200),
        mode: req.body?.mode === 'individual' ? 'individual' : 'source-rect',
        regionLimits: req.body?.regionLimits && typeof req.body.regionLimits === 'object' ? req.body.regionLimits : {},
        screenshot,
      })
      logger?.info?.('[canvas-import] enqueued', { taskId: task.id, userId: userId.slice(0, 8), source: sourceType, mode: task.mode })
      return res.status(202).json({ ok: true, task })
    } catch (error) {
      const http = asHttpError(error)
      return res.status(http.status).json(http.body)
    }
  }

  router.post('/import-image', protect, (req, res) => { void enqueueSource(req, res, 'upload').catch(error => {
    const http = asHttpError(error)
    res.status(http.status).json(http.body)
  }) })
  router.post('/import-screenshot', protect, (req, res) => { void enqueueSource(req, res, 'screenshot').catch(error => {
    const http = asHttpError(error)
    res.status(http.status).json(http.body)
  }) })

  /**
   * POST /api/canvas/import-page-assets
   * Body: { canvasId, toolNodeId, assets: [{ url, width?, height?, alt?, index? }] }
   * The extension collects public image URLs from the user's current page and
   * hands them to this authenticated endpoint. Each URL is fetched with per-hop
   * SSRF validation (private / loopback / link-local / cloud-metadata / DNS
   * rebinding), MIME / dimension / pixel / size limits and no user cookies or
   * keys. Valid assets are persisted into the existing Canvas OSS stream and
   * each one enters the existing async decomposition task queue bound to the
   * tool node.
   */
  router.post('/import-page-assets', protect, (req, res) => {
    void (async () => {
      const userId = req.user?.id
      if (!userId) return res.status(401).json({ error: '请先登录' })
      const canvasId = safeText(req.body?.canvasId, 200)
      const toolNodeId = safeText(req.body?.toolNodeId, 200)
      if (!canvasId) return res.status(400).json({ error: '缺少 canvasId', code: 'CANVAS_REQUIRED' })
      if (!toolNodeId) return res.status(400).json({ error: '缺少 toolNodeId', code: 'TOOL_NODE_REQUIRED' })
      if (!canvasProjectService || typeof canvasProjectService.get !== 'function') {
        return res.status(503).json({ error: '画布项目服务不可用', code: 'CANVAS_SERVICE_UNAVAILABLE' })
      }
      const project = await canvasProjectService.get(userId, canvasId)
      if (!project) return res.status(404).json({ error: '画布项目不存在或无权访问', code: 'CANVAS_NOT_FOUND' })
      const projectNodes = Array.isArray(project.document?.nodes) ? project.document.nodes : []
      const toolNode = projectNodes.find(node => String(node?.id) === toolNodeId && node?.kind === 'canvas-import-tool')
      if (!toolNode) {
        return res.status(404).json({ error: '画布工具节点不存在或无权访问', code: 'TOOL_NODE_NOT_FOUND' })
      }
      if (taskService.countActive(userId) >= MAX_ACTIVE_TASKS_PER_USER) {
        return res.status(429).json({ error: '导入任务过多，请等待当前任务完成后重试', code: 'TASK_CAP_REACHED' })
      }
      const rawAssets = Array.isArray(req.body?.assets) ? req.body.assets.slice(0, MAX_PAGE_ASSETS) : []
      if (!rawAssets.length) return res.status(400).json({ error: '缺少网页素材列表', code: 'PAGE_ASSETS_REQUIRED' })
      const seen = new Set()
      const assets = []
      for (const raw of rawAssets) {
        if (!raw || typeof raw !== 'object') continue
        const url = String(raw.url || '').trim().slice(0, 4000)
        if (!url) continue
        if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
          const scheme = url.slice(0, url.indexOf(':')).toLowerCase()
          if (scheme === 'data' || scheme === 'blob' || scheme === 'javascript') continue
        }
        if (/\/api\/canvas\/images\//i.test(url)) continue
        let normalized
        try {
          const parsed = new URL(url)
          parsed.hash = ''
          normalized = parsed.toString()
        } catch {
          continue
        }
        if (seen.has(normalized)) continue
        seen.add(normalized)
        assets.push({
          url: normalized,
          width: Math.max(0, Math.round(Number(raw.width) || 0)),
          height: Math.max(0, Math.round(Number(raw.height) || 0)),
          alt: safeText(raw.alt, 240),
          index: Number(raw.index) || 0,
        })
      }
      if (!assets.length) return res.status(400).json({ error: '没有可导入的网页素材', code: 'PAGE_ASSETS_EMPTY' })
      logger?.info?.('[canvas-import] page assets', { userId: userId.slice(0, 8), canvasId, toolNodeId, count: assets.length })
      const tasks = []
      const items = []
      const warnings = []
      for (let index = 0; index < assets.length; index += 1) {
        const asset = assets[index]
        try {
          const fetched = await fetchSafeRemoteImage(asset.url, resolveDns, remoteRequestFactory)
          const mime = LOCAL_IMAGE_MIMES.has(fetched.contentType) ? fetched.contentType : detectImageMime(fetched.bytes)
          if (!LOCAL_IMAGE_MIMES.has(mime)) {
            warnings.push({ url: asset.url, code: 'PAGE_ASSET_MIME_UNSUPPORTED', message: `网页素材不是支持的图片格式（${fetched.contentType || '未知'}）` })
            continue
          }
          if (!magicMatches(mime, fetched.bytes)) {
            warnings.push({ url: asset.url, code: 'PAGE_ASSET_MAGIC_MISMATCH', message: '网页素材内容与格式声明不一致，已跳过' })
            continue
          }
          if (fetched.bytes.length > MAX_SOURCE_BYTES) {
            warnings.push({ url: asset.url, code: 'PAGE_ASSET_TOO_LARGE', message: '网页素材超过大小限制，已跳过' })
            continue
          }
          const parsed = readImageDimensions(mime, fetched.bytes)
          const width = Math.max(0, Math.round(Number(parsed?.width) || 0))
          const height = Math.max(0, Math.round(Number(parsed?.height) || 0))
          if (!(width > 0 && height > 0)) {
            warnings.push({ url: asset.url, code: 'PAGE_ASSET_DIMENSIONS_INVALID', message: '无法读取网页素材尺寸，已跳过' })
            continue
          }
          if (width > MAX_SOURCE_DIMENSION || height > MAX_SOURCE_DIMENSION || width * height > MAX_SOURCE_PIXELS) {
            warnings.push({ url: asset.url, code: 'PAGE_ASSET_PIXEL_LIMIT', message: '网页素材尺寸或总像素超过限制，已跳过' })
            continue
          }
          const saved = await saveCanvasImage({
            userId,
            base64: fetched.bytes.toString('base64'),
            name: `page-asset-${index + 1}.${mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1] || 'png'}`,
            mime,
            source: 'canvas-import',
          })
          if (!saved?.id) {
            warnings.push({ url: asset.url, code: 'PAGE_ASSET_SAVE_FAILED', message: '网页素材保存失败，已跳过' })
            continue
          }
          const task = taskService.enqueue({
            userId,
            canvasId,
            source: 'page-asset',
            sourceAssetId: saved.id,
            toolNodeId,
          })
          tasks.push(task)
          items.push({
            url: asset.url,
            alt: asset.alt,
            width,
            height,
            assetId: saved.id,
            taskId: task.id,
          })
        } catch (error) {
          warnings.push({
            url: asset.url,
            code: String(error?.code || 'PAGE_ASSET_FETCH_FAILED'),
            message: String(error?.message || '网页素材获取失败，已跳过').slice(0, 300),
          })
        }
      }
      if (!tasks.length) {
        return res.status(400).json({ error: '所有网页素材均导入失败', code: 'PAGE_ASSETS_ALL_FAILED', warnings })
      }
      return res.status(202).json({ ok: true, tasks, items, warnings })
    })().catch(error => {
      const http = asHttpError(error)
      res.status(http.status).json(http.body)
    })
  })

  router.get('/import-tasks/:taskId', protect, (req, res) => {
    try {
      const task = taskService.get(req.user?.id, req.params.taskId)
      if (!task) return res.status(404).json({ error: '导入任务不存在', code: 'TASK_NOT_FOUND' })
      return res.json({ ok: true, task })
    } catch (error) {
      const http = asHttpError(error)
      return res.status(http.status).json(http.body)
    }
  })

  router.post('/import-tasks/:taskId/cancel', protect, (req, res) => {
    try {
      const task = taskService.cancel(req.user?.id, req.params.taskId)
      if (!task) return res.status(404).json({ error: '导入任务不存在', code: 'TASK_NOT_FOUND' })
      return res.json({ ok: true, task })
    } catch (error) {
      const http = asHttpError(error)
      return res.status(http.status).json(http.body)
    }
  })

  return { router, stopWorker }
}
