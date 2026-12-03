export const CANVAS_IMAGE_TO_PROMPT_MAX = 20
export const CANVAS_IMAGE_TO_PROMPT_CONCURRENCY = 2

function firstText(...values) {
  return values.find((value) => typeof value === 'string' && value.trim())?.trim() || ''
}

function resolveSourceUrl(raw, origin = '') {
  if (!raw) return ''
  if (/^(?:data:|blob:|https?:\/\/)/i.test(raw)) return raw
  if (!origin) return raw
  try {
    return new URL(raw, origin).toString()
  } catch {
    return raw
  }
}

export function resolveCanvasImageSource(card, origin = '') {
  return resolveSourceUrl(firstText(
    card?.originalUrl,
    card?._originalUrl,
    card?._publicUrl,
    card?._req?.originalUrl,
    card?._req?.publicUrl,
    card?.url,
  ), origin)
}

export function resolveCanvasVideoSource(card, origin = '') {
  return resolveSourceUrl(firstText(
    card?.previewUrl,
    card?._previewUrl,
    card?.url,
    card?.originalUrl,
    card?._originalUrl,
    card?._publicUrl,
  ), origin)
}

export function buildCanvasMediaDescriptionPayload(mediaUrl, mediaType, modelId, idempotencyKey, duration) {
  return {
    modelId,
    mediaType: mediaType === 'video' ? 'video' : 'image',
    mediaUrl,
    idempotencyKey,
    ...(mediaType === 'video' ? { duration: Math.max(1, Math.ceil(Number(duration) || 5)) } : {}),
  }
}

export function buildCanvasImageToPromptPayload(image, idempotencyKey, modelId = 'gemini-3.1-pro') {
  return buildCanvasMediaDescriptionPayload(image, 'image', modelId, idempotencyKey)
}

export async function mapWithConcurrency(items, worker, concurrency = CANVAS_IMAGE_TO_PROMPT_CONCURRENCY) {
  const list = Array.from(items || []).slice(0, CANVAS_IMAGE_TO_PROMPT_MAX)
  const results = new Array(list.length)
  let cursor = 0
  const run = async () => {
    while (cursor < list.length) {
      const index = cursor++
      try {
        results[index] = { ok: true, value: await worker(list[index], index) }
      } catch (error) {
        results[index] = { ok: false, error }
      }
    }
  }
  const count = Math.max(1, Math.min(list.length || 1, Number(concurrency) || 1))
  await Promise.all(Array.from({ length: count }, run))
  return results
}
