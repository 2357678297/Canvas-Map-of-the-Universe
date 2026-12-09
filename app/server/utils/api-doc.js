/**
 * API Doc — 解析 .md API 文档配置，按模板拼装请求并执行
 *
 * 文档格式示例：
 *
 * ## Endpoint
 * POST https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions
 *
 * ## 鉴权
 * Authorization: Bearer {apiKey}
 *
 * ## 请求体
 * ```json
 * {
 *   "model": "{modelName}",
 *   "messages": [
 *     { "role": "system", "content": "{systemPrompt}" },
 *     { "role": "user", "content": [{ "type": "text", "text": "{userPrompt}" }, {images}]
 *   ],
 *   "max_tokens": 4096
 * }
 * ```
 *
 * ## 响应解析
 * path: choices[0].message.content
 *
 * ## 图片格式
 * type: image_url
 */

function parseApiDoc(mdContent) {
  const cfg = {}
  const ep = mdContent.match(/## Endpoint\s*(POST|GET|PUT|DELETE)\s+(https?:\/\/\S+)/)
  if (ep) { cfg.method = ep[1]; cfg.url = ep[2].replace(/\/+$/, '') }
  const auth = mdContent.match(/## 鉴权\s*(.+)/)
  if (auth) cfg.auth = auth[1].trim()
  const body = mdContent.match(/## 请求体\s*```(?:json)?\s*([\s\S]*?)```/)
  if (body) cfg.bodyTemplate = body[1].trim()
  const rp = mdContent.match(/## 响应解析\s*path:\s*(.+)/)
  if (rp) cfg.responsePath = rp[1].trim()
  const it = mdContent.match(/## 图片格式\s*type:\s*(.+)/)
  if (it) cfg.imageType = it[1].trim()
  return cfg
}

async function executeApiDoc(cfg, modelConfig, { systemPrompt, userPrompt, images }) {
  if (!cfg.bodyTemplate) throw new Error('API 文档缺少请求体模板')
  let imagesBlock = ''
  if (images && images.length > 0 && cfg.imageType) {
    const items = images.map(img => {
      const url = `data:image/png;base64,${img.base64}`
      return JSON.stringify({ type: cfg.imageType, image_url: { url } })
    })
    imagesBlock = items.join(',\n')
  }
  let bodyStr = cfg.bodyTemplate
    .replace(/\{systemPrompt\}/g, systemPrompt)
    .replace(/\{userPrompt\}/g, userPrompt)
    .replace(/\{modelName\}/g, modelConfig.api?.model || 'model')
    .replace(/\{images\}/g, imagesBlock)
  let parsedBody
  try { parsedBody = JSON.parse(bodyStr) } catch (e) {
    throw new Error('请求体模板 JSON 解析失败: ' + e.message)
  }
  const headers = { 'Content-Type': 'application/json' }
  if (cfg.auth) {
    const filled = cfg.auth.replace(/\{apiKey\}/g, modelConfig.api?.apiKey || '')
    const colonIdx = filled.indexOf(':')
    if (colonIdx > 0) {
      headers[filled.substring(0, colonIdx).trim()] = filled.substring(colonIdx + 1).trim()
    }
  }
  const resp = await fetch(cfg.url || '', {
    method: cfg.method || 'POST',
    headers, body: JSON.stringify(parsedBody), signal: AbortSignal.timeout(120000),
  })
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '')
    throw new Error(`API 返回 ${resp.status}: ${errText.substring(0, 500)}`)
  }
  const data = await resp.json()
  if (cfg.responsePath) {
    const val = getByPath(data, cfg.responsePath)
    return val !== undefined && val !== null ? val : JSON.stringify(data)
  }
  return typeof data === 'string' ? data : JSON.stringify(data)
}

function getByPath(obj, path) {
  const parts = path.split('.')
  let cur = obj
  for (const part of parts) {
    const arr = part.match(/^(\w+)\[(\d+)\]$/)
    if (arr) cur = cur?.[arr[1]]?.[Number(arr[2])]
    else cur = cur?.[part]
    if (cur === undefined || cur === null) return undefined
  }
  return typeof cur === 'string' ? cur : JSON.stringify(cur, null, 2)
}

export { parseApiDoc, executeApiDoc }
