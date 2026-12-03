/**
 * 能力分类 → 协议模板默认 JSON
 *
 * 第三步选择「能力分类」后，若尚未自定义协议模板，按分类给出默认的
 * requestTemplate / responseTemplate（路径、Body 字段映射、响应提取路径）。
 * 仅在模板为空或仍等于上一分类默认值时套用，绝不覆盖管理员已改过的模板。
 *
 * 字段引用遵循 shared/protocol-template-sync.js 的白名单：
 *   $model $messages $prompt $maxTokens $stream $temperature
 *   $size $resolution $ratio $duration $aspectRatio $extra.xxx
 */

const CHAT_REQUEST = Object.freeze({
  path: "/v1/chat/completions",
  body: { model: "$model", messages: "$messages", max_tokens: "$maxTokens", stream: "$stream" },
})

const CHAT_RESPONSE = Object.freeze({
  content: { path: "choices.0.message.content" },
  sse: { contentPath: "choices.0.delta.content", doneMarker: "[DONE]" },
  error: { path: "error.message" },
})

const IMAGE_RESPONSE = Object.freeze({
  content: { path: "data" },
  error: { path: "error.message" },
})

export const CAPABILITY_PROTOCOL_DEFAULTS = Object.freeze({
  "image-generation": Object.freeze({
    label: "图片生成 · Images API",
    requestTemplate: { path: "/v1/images/generations", body: { model: "$model", prompt: "$prompt", size: "$size" } },
    responseTemplate: IMAGE_RESPONSE,
  }),
  "video-generation": Object.freeze({
    label: "视频生成 · Videos API",
    requestTemplate: { path: "/v1/videos", body: { model: "$model", prompt: "$prompt", aspect_ratio: "$aspectRatio", resolution: "$resolution", duration: "$duration" } },
    responseTemplate: { content: { path: "data.0.url" }, sse: { contentPath: "data" }, error: { path: "error.message" } },
  }),
  "text-generation": Object.freeze({
    label: "大语言模型 · Chat Completions",
    requestTemplate: CHAT_REQUEST,
    responseTemplate: CHAT_RESPONSE,
  }),
  "multimodal": Object.freeze({
    label: "多模态模型 · 多模态会话",
    requestTemplate: CHAT_REQUEST,
    responseTemplate: CHAT_RESPONSE,
  }),
  vision: Object.freeze({
    label: "多模态模型 · 多模态会话（历史：图片理解）",
    requestTemplate: CHAT_REQUEST,
    responseTemplate: CHAT_RESPONSE,
  }),
  "video-understanding": Object.freeze({
    label: "多模态模型 · 多模态会话（历史：视频理解）",
    requestTemplate: CHAT_REQUEST,
    responseTemplate: CHAT_RESPONSE,
  }),
  ocr: Object.freeze({
    label: "多模态模型 · 会话 + 低温度（历史：OCR）",
    requestTemplate: { path: "/v1/chat/completions", body: { model: "$model", messages: "$messages", temperature: 0 } },
    responseTemplate: CHAT_RESPONSE,
  }),
  segmentation: Object.freeze({
    label: "目标分割 · Images 编辑",
    requestTemplate: { path: "/v1/images/edits", body: { model: "$model", prompt: "$prompt", image: "$extra.image", mask: "$extra.mask" } },
    responseTemplate: IMAGE_RESPONSE,
  }),
  "layer-decompose": Object.freeze({
    label: "图层分解 · Images 编辑",
    requestTemplate: { path: "/v1/images/edits", body: { model: "$model", prompt: "$prompt", image: "$extra.image" } },
    responseTemplate: IMAGE_RESPONSE,
  }),
})

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

export function defaultProtocolForCapability(profileId) {
  const entry = CAPABILITY_PROTOCOL_DEFAULTS[String(profileId || "").trim()]
  const fallback = CAPABILITY_PROTOCOL_DEFAULTS["text-generation"]
  const source = entry || fallback
  return {
    label: source.label,
    requestTemplate: clone(source.requestTemplate),
    responseTemplate: clone(source.responseTemplate),
  }
}

export function isEmptyRequestTemplate(requestTemplate) {
  if (!requestTemplate || typeof requestTemplate !== "object") return true
  const body = requestTemplate.body
  const hasBody = body && typeof body === "object" && Object.keys(body).length > 0
  return !String(requestTemplate.path || "").trim() && !hasBody
}

export function isCapabilityDefaultTemplate(requestTemplate, profileId) {
  if (isEmptyRequestTemplate(requestTemplate)) return true
  const { requestTemplate: expected } = defaultProtocolForCapability(profileId)
  return JSON.stringify(requestTemplate) === JSON.stringify(expected)
}
