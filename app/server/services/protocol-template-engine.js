/**
 * 协议模板引擎（sub2api 式）
 *
 * 目标：让「自定义协议」能按不同上游的字段结构声明请求映射与响应提取，
 * 替代此前 requestSchema/responseSchema 只存不用的死字段。
 *
 * 统一请求（本系统内部标准字段，OpenAI 兼容约定）：
 *   {
 *     model: string,
 *     messages: [{ role, content, ... }],
 *     maxTokens?: number,
 *     stream?: boolean,
 *     temperature?: number,
 *     extra?: object,          // 透传给上游的附加字段
 *   }
 *
 * preset.requestTemplate 字段映射约定（body 值）：
 *   "$model" / "$messages" / "$maxTokens" / "$stream" / "$temperature"  → 引用统一字段
 *   "$extra.xxx"                                                         → 引用透传字段
 *   普通值（字符串/数字/布尔/数组/对象）                                 → 静态内容原样输出
 *   字符串中含 "{{name}}"                                                 → 模板插值（如端点路径）
 *
 * preset.responseTemplate 约定：
 *   content.path:  "choices.0.message.content"  点路径，数字为数组下标
 *   sse.contentPath / sse.doneMarker            OpenAI 式分行 SSE 解析
 *   error.path:    错误信息提取路径
 */
"use strict"

const UNIFIED_REF = /^\$([a-zA-Z][\w.]*)$/

export function deepPathGet(source, pathValue) {
  if (pathValue == null || pathValue === "") return undefined
  const parts = Array.isArray(pathValue)
    ? pathValue
    : String(pathValue).split(".").map(part => part.trim()).filter(Boolean)
  let cursor = source
  for (const part of parts) {
    if (cursor == null) return undefined
    cursor = cursor[part]
  }
  return cursor
}

function unifiedValue(unified, ref) {
  const key = ref.slice(1) // 去掉 $
  if (!key) return undefined
  const parts = key.split(".")
  let cursor = unified
  for (const part of parts) {
    if (cursor == null) return undefined
    cursor = cursor[part]
  }
  return cursor
}

function interpolate(value, ctx) {
  if (typeof value !== "string") return value
  if (UNIFIED_REF.test(value)) return unifiedValue(ctx.unified, value)
  if (value.includes("{{")) {
    return value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
      const v = unifiedValue(ctx.unified, "$" + key)
      return v == null ? "" : v
    })
  }
  return value
}

function renderBody(templateBody, ctx) {
  if (templateBody == null) return {}
  if (Array.isArray(templateBody)) {
    return templateBody.map(item => renderBody(item, ctx))
  }
  if (typeof templateBody === "object") {
    const out = {}
    for (const [key, value] of Object.entries(templateBody)) {
      out[key] = renderBody(value, ctx)
    }
    return out
  }
  return interpolate(templateBody, ctx)
}

/**
 * 渲染上游请求
 * @returns {{ url: string, method: string, headers: Record<string,string>, body: object }}
 */
export function renderProtocolRequest({ preset = {}, endpoint = "", apiKey = "", unified = {}, defaultModel = "" }) {
  const template = preset.requestTemplate || {}
  const baseUrl = String(endpoint || preset.defaultBaseUrl || "").trim().replace(/\/+$/, "")
  const model = unified.model || defaultModel
  // 端口里的变量替换：Gemini 的 /v1beta/models/{model}:generateContent 必须带模型名
  const rawPath = String(template.path || "/v1/chat/completions").trim()
  let path = rawPath
    .replace(/\{\{?\s*model\s*\}?\}/gi, String(model || ""))
    .replace(/\$model\b/g, String(model || ""))
  // Gemini 的流式端点与非流式是两个方法：stream 请求必须走 :streamGenerateContent?alt=sse
  const wantsStream = unified.stream === true
  const geminiDialect = template.dialect === "gemini"
  let geminiSse = false
  if (geminiDialect && wantsStream) {
    geminiSse = true
    path = path.replace(/:generateContent(?=$|[?&])/, ":streamGenerateContent")
    if (path === rawPath.replace(/\{\{?\s*model\s*\}?\}/gi, String(model || "")).replace(/\$model\b/g, String(model || ""))) {
      path = `${path}:streamGenerateContent`
    }
  }
  // 兼容渠道 Endpoint 已带 /v1 或 /v1beta 的写法，避免重复拼接版本段。
  const version = baseUrl.match(/\/(v\d+(?:beta)?)$/i)?.[1]
  const relativePath = version && path.startsWith("/" + version + "/") ? path.slice(version.length + 1) : path
  const url = path.startsWith("http") ? path : baseUrl + (relativePath.startsWith("/") ? relativePath : "/" + relativePath)
  const method = String(template.method || "POST").toUpperCase()
  const auth = template.auth || {}
  const authMode = String(auth.mode || preset.authMode || "bearer").toLowerCase()
  const headers = { ...(template.headers || {}) }
  if (authMode === "x-api-key" || authMode === "xapikey") {
    headers[auth.header || "x-api-key"] = apiKey
  } else if (authMode === "googleapikey" || authMode === "google-api-key" || authMode === "x-goog-api-key") {
    // Gemini 官方：x-goog-api-key（也支持 query ?key=）
    headers[auth.header || "x-goog-api-key"] = apiKey
  } else if (authMode === "query") {
    headers[auth.header || "Authorization"] = "Bearer " + apiKey
    // query 模式下 apiKey 放到 URL（由调用方处理 queryKey）
  } else if (authMode === "none") {
    // 不带鉴权
  } else {
    headers[auth.header || "Authorization"] = (auth.prefix || "Bearer ") + apiKey
  }
  if (!headers["Content-Type"] && !Object.keys(headers).some(k => k.toLowerCase() === "content-type")) {
    headers["Content-Type"] = "application/json"
  }
  const query = authMode === "query"
    ? (url.includes("?") ? "&" : "?") + encodeURIComponent(auth.queryKey || "api_key") + "=" + encodeURIComponent(apiKey)
    : ""
  const sseQuery = geminiSse ? "alt=sse" : ""
  const resolvedUnified = {
    ...unified,
    model,
  }
  const ctx = { unified: resolvedUnified }

  // 方言（dialect）：上游请求形态与 OpenAI 差异过大时用形态转换器，而不是字段映射
  let bodyObject = template.dialect === "gemini"
    ? renderGeminiBody(resolvedUnified)
    : renderBody(template.body, ctx)
  // 允许用 requestTemplate.bodyTemplate 字符串模板（高级）
  if (template.bodyTemplate && typeof template.bodyTemplate === "string" && !Object.keys(bodyObject).length) {
    let rendered = template.bodyTemplate
    for (const [key, value] of Object.entries(resolvedUnified)) {
      if (typeof value !== "object" && value !== undefined) {
        rendered = rendered.split(`{{${key}}}`).join(String(value))
      }
    }
    try { bodyObject = JSON.parse(rendered) } catch { bodyObject = { raw: rendered } }
  }
  return { url: url + query + (sseQuery ? (url.includes("?") || query ? "&" : "?") + sseQuery : ""), method, headers, body: bodyObject }
}

/**
 * Gemini 官方方言：统一消息 → generateContent 的 contents[].parts[]
 *
 * Gemini 没有 messages 数组：文本进 parts[].text，图片/视频/PDF 进
 * parts[].inline_data（base64 内联）或 parts[].file_data（Files API URI），
 * system 角色改走 systemInstruction。附件是否允许由模型能力声明决定，
 * 这里只负责形态转换（与协议无关的通用约定）。
 */
export function renderGeminiContents(messages = []) {
  const contents = []
  const systemTexts = []
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message) continue
    const role = String(message.role || "user").toLowerCase()
    const parts = []
    const collect = content => {
      if (content == null) return
      if (typeof content === "string") {
        if (content.trim()) parts.push({ text: content })
        return
      }
      if (!Array.isArray(content)) {
        if (content.text) parts.push({ text: String(content.text) })
        return
      }
      for (const item of content) {
        if (!item) continue
        if (typeof item === "string") {
          if (item.trim()) parts.push({ text: item })
          continue
        }
        if (item.type === "text" && typeof item.text === "string") {
          parts.push({ text: item.text })
          continue
        }
        const mediaUrl = item.image_url?.url || item.file_url || item.url || item.file_data?.url || item.file_uri || ""
        const mediaMime = item.mime_type || item.mimeType || item.image_url?.mime_type || item.file_data?.mime_type || ""
        if (mediaUrl) {
          const part = geminiMediaPart(mediaUrl, mediaMime)
          if (part) { parts.push(part); continue }
        }
        if (typeof item.text === "string" && item.text) parts.push({ text: item.text })
      }
    }
    collect(message.content ?? message.text)
    if (!parts.length) continue
    if (role === "system") {
      for (const part of parts) if (part.text) systemTexts.push(part.text)
      continue
    }
    contents.push({ role: role === "assistant" || role === "model" ? "model" : "user", parts })
  }
  return { contents, systemText: systemTexts.join("\n\n") }
}

function geminiMediaPart(url, mime) {
  const text = String(url || "").trim()
  if (!text) return null
  const inline = text.match(/^data:([^;]+);base64,(.+)$/)
  if (inline) return { inline_data: { mime_type: mime || inline[1], data: inline[2] } }
  if (/^https?:\/\//i.test(text) || text.startsWith("files/")) {
    return { file_data: { mime_type: mime || "application/octet-stream", file_uri: text } }
  }
  const base64 = text.replace(/^data:[^;]+;base64,/, "")
  if (base64.length > 64 && /^[A-Za-z0-9+/=\r\n]+$/.test(base64)) {
    return { inline_data: { mime_type: mime || "application/octet-stream", data: base64 } }
  }
  return null
}

/** 按 Gemini 官方 generateContent 结构组装请求体 */
export function renderGeminiBody(unified = {}) {
  const { contents, systemText } = renderGeminiContents(unified.messages)
  const generationConfig = {}
  if (Number.isFinite(Number(unified.temperature))) generationConfig.temperature = Number(unified.temperature)
  if (Number.isFinite(Number(unified.maxTokens)) && Number(unified.maxTokens) > 0) generationConfig.maxOutputTokens = Number(unified.maxTokens)
  const extra = unified.extra && typeof unified.extra === "object" ? unified.extra : {}
  if (extra.responseMimeType) generationConfig.responseMimeType = String(extra.responseMimeType)
  const fallbackText = String(unified.prompt || "")
  return {
    ...(contents.length ? { contents } : { contents: [{ role: "user", parts: [{ text: fallbackText }] }] }),
    ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
    ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
    ...(extra.safetySettings ? { safetySettings: extra.safetySettings } : {}),
  }
}

/**
 * 从上游响应提取文本内容
 */
export function extractResponseContent({ preset = {}, payload = {} }) {
  const template = preset.responseTemplate || {}
  const contentPath = template.content?.path || template.contentPath
  if (contentPath) {
    const value = extractContentByPath(payload, contentPath)
    if (value) return value
  }
  // 兜底：常见 OpenAI 形态
  const fallback = deepPathGet(payload, "choices.0.message.content")
  if (typeof fallback === "string" && fallback) return fallback
  // 推理模型常见形态：正文在 reasoning_content 时也当作可用回复
  const reasoning = deepPathGet(payload, "choices.0.message.reasoning_content")
  if (typeof reasoning === "string" && reasoning) return reasoning
  return ""
}

/**
 * 从上游响应提取错误信息
 */
export function extractResponseError({ preset = {}, payload = {} }) {
  const template = preset.responseTemplate || {}
  if (template.error?.path) {
    const value = deepPathGet(payload, template.error.path)
    if (value) return String(value)
  }
  const fallback = deepPathGet(payload, "error.message")
  if (fallback) return String(fallback)
  return ""
}

/**
 * 从请求模板推导计费参数（与 chat.js estimateChatPricingParameters 结构兼容）
 *
 * 设计动机：表达式（requestTemplate）同时适用于「请求生成」与「收费消耗」——
 * 同一个 `$model/$messages/$maxTokens/$prompt/$size/duration` 引用，既要渲染成
 * 上游请求，也要参与计费估算。本函数扫描模板 body 的字段值：
 *   - 引用 $messages / $prompt 的存在 → 该模板是文本/理解类（按 tokens 计费）
 *   - 引用 $maxTokens → 输出上限（参与预扣上限）
 *   - 引用 $size / $resolution（$extra 里）→ 图片生成类
 *   - 引用 $duration / $aspectRatio → 视频生成类（按秒计费）
 * 返回统一计费参数对象；上游真实 usage 到达后仍以 normalizeChatUpstreamUsage 覆盖。
 */
export function estimateBillingFromTemplate({ preset = {}, unified = {}, replyLength = 0, fallbackTextTokens = 0 } = {}) {
  const template = preset.requestTemplate || {}
  const body = template.body || {}
  const values = []
  const collect = source => {
    if (source == null) return
    if (typeof source === "string") values.push(source)
    else if (Array.isArray(source)) source.forEach(collect)
    else if (typeof source === "object") Object.values(source).forEach(collect)
  }
  collect(body)
  const refs = values.filter(value => typeof value === "string" && value.startsWith("$")).map(value => value.replace(/\s+/g, ""))
  const has = ref => refs.some(value => value === ref || value.startsWith(ref + "."))
  const messagesRef = has("$messages") || has("$prompt") || (unified.messages !== undefined)
  const maxTokensRef = has("$maxTokens")
  const imageRef = has("$size") || has("$resolution") || has("$ratio")
  const videoRef = has("$duration") || has("$aspectRatio") || has("$videoDuration")

  let inputTokens = 0
  let imageCount = 0
  let videoSeconds = 0
  if (messagesRef) {
    const messages = Array.isArray(unified.messages) ? unified.messages : []
    for (const message of messages) {
      inputTokens += 4
      const content = message?.content
      if (Array.isArray(content)) {
        for (const part of content) {
          if (part?.type === "image_url" || part?.image_url) imageCount += 1
          else inputTokens += (part?.text || part?.content || "").length >> 2
        }
      } else {
        inputTokens += String(content || "").length >> 2
      }
      if (message?.media?.kind === "video") videoSeconds += Math.max(0, Number(message.media.duration || 0))
    }
    if (inputTokens === 0 && fallbackTextTokens > 0) inputTokens = fallbackTextTokens
  }
  if (imageRef && inputTokens === 0) imageCount = Math.max(1, imageCount)
  if (videoRef && videoSeconds === 0) videoSeconds = Math.max(1, Number(unified.duration || 0) || 1)
  const outputTokens = maxTokensRef ? Math.min(16384, Math.max(1, Number(unified.maxTokens) || 0) || 0) : Math.max(0, Math.floor((replyLength || 0) / 3))

  return {
    count: 1,
    inputTokens,
    outputTokens,
    cachedTokens: 0,
    imageCount,
    videoSeconds,
    audioSeconds: 0,
    templateDriven: true,
  }
}
function extractContentByPath(payload, contentPath) {
  const value = deepPathGet(payload, contentPath)
  if (typeof value === "string") return value
  if (Array.isArray(value)) {
    // Gemini 等形态：parts 是数组，跳过思维链片段只取正文
    return value
      .filter(item => !(item && typeof item === "object" && (item.thought === true || item.thought === "true")))
      .map(item => (typeof item === "string" ? item : item?.text || item?.content || ""))
      .filter(Boolean)
      .join("")
  }
  return ""
}

export function parseSseChunk({ preset = {}, line = "" }) {
  const template = preset.responseTemplate || {}
  const sse = template.sse || {}
  const doneMarker = sse.doneMarker || "[DONE]"
  const contentPath = sse.contentPath || "choices.0.delta.content"
  if (!line.startsWith("data:")) return { content: "", done: false }
  const data = line.slice(5).trim()
  if (data === doneMarker) return { content: "", done: true }
  try {
    const parsed = JSON.parse(data)
    return { content: extractContentByPath(parsed, contentPath), done: false }
  } catch {
    return { content: "", done: false }
  }
}

export const protocolTemplateEngine = {
  renderProtocolRequest,
  extractResponseContent,
  extractResponseError,
  parseSseChunk,
  deepPathGet,
  estimateBillingFromTemplate,
}