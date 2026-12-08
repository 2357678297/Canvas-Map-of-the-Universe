import { authenticatedFetch } from './authSession.js'
import { isDesktopStudio } from './desktopStudio.js'

export const CANVAS_IMAGE_TARGET_BYTES = 8 * 1024 * 1024
export const CANVAS_IMAGE_MAX_BYTES = 48 * 1024 * 1024
export const CANVAS_IMAGE_MAX_SOURCE_BYTES = 48 * 1024 * 1024
export const CANVAS_PREVIEW_MAX_EDGE = 2048
export const CANVAS_PREVIEW_QUALITY = 0.82

export async function prepareCanvasImageForStorage(file, options = {}) {
  const maxBytes = Number(options.maxBytes || CANVAS_IMAGE_MAX_BYTES)
  const maxSourceBytes = Number(options.maxSourceBytes || CANVAS_IMAGE_MAX_SOURCE_BYTES)
  if (!file || !String(file.type || '').startsWith('image/')) return file
  if (file.size > maxSourceBytes) throw new Error(`图片源文件最大 ${Math.round(maxSourceBytes / 1024 / 1024)}MB`)
  if (file.size > maxBytes) throw new Error(`图片源文件最大 ${Math.round(maxBytes / 1024 / 1024)}MB`)
  // Keep original bytes untouched; a separate WebP is generated only for canvas display.
  return file
}

export async function createCanvasImagePreview(file, options = {}) {
  const looksLikeImage = String(file?.type || '').startsWith('image/')
    || /\.(png|jpe?g|webp|gif)$/i.test(String(file?.name || ''))
  if (!file || !looksLikeImage) return null
  const maxEdge = Math.max(256, Number(options.maxEdge || CANVAS_PREVIEW_MAX_EDGE))
  const quality = Math.min(0.95, Math.max(0.5, Number(options.quality || CANVAS_PREVIEW_QUALITY)))
  const bitmap = await createImageBitmap(file)
  try {
    const sourceWidth = Math.max(1, Number(bitmap.width) || 1)
    const sourceHeight = Math.max(1, Number(bitmap.height) || 1)
    const scale = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight))
    const width = Math.max(1, Math.round(sourceWidth * scale))
    const height = Math.max(1, Math.round(sourceHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { alpha: true })
    if (!context) throw new Error('浏览器无法创建图片预览')
    context.drawImage(bitmap, 0, 0, width, height)
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (value) => value ? resolve(value) : reject(new Error('图片预览编码失败')),
        'image/webp',
        quality,
      )
    })
    canvas.width = 1
    canvas.height = 1
    return new File([blob], 'preview.webp', { type: 'image/webp', lastModified: Date.now() })
  } finally {
    bitmap.close?.()
  }
}

export async function uploadCanvasFileToSignedUrl(file, signedUrl, options = {}) {
  if (!file || !signedUrl) throw new Error('上传参数不完整')
  if (isDesktopStudio) {
    // Only the desktop service may receive these files. The custom protocol adds
    // its own local session header; a web bearer token must not be used here.
    if (options.provider !== 'desktop' || typeof signedUrl !== 'string'
      || !/^\/api\/canvas\/images\/direct-upload\/blob\/[a-f0-9-]{36}\/(original|preview)$/.test(signedUrl)) {
      throw new Error('本地素材保存地址无效')
    }
    const response = await fetch(signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': options.mime || file.type || 'application/octet-stream' },
      body: file,
      credentials: 'omit',
      redirect: 'error',
    })
    if (!response.ok) {
      const result = await response.json().catch(() => null)
      throw new Error(result?.error || `本地素材保存失败（${response.status}）`)
    }
    return
  }
  if (options.provider === 'aliyun-oss' || options.mode === 'server-proxy') {
    const response = await authenticatedFetch(signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': file.type || options.mime || 'application/octet-stream' },
      body: file,
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`OSS 上传失败 (${response.status})${detail ? `：${detail.slice(0, 160)}` : ''}`)
    }
    return
  }
  const form = new FormData()
  form.append('cacheControl', '31536000')
  form.append('', file)
  const response = await fetch(signedUrl, {
    method: 'PUT',
    headers: { 'x-upsert': 'false' },
    body: form,
  })
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`Supabase 上传失败 (${response.status})${detail ? `：${detail.slice(0, 160)}` : ''}`)
  }
}
