/**
 * 协议模板 · 表达式 ↔ 可视化表单 同步规则（canonical-first）
 *
 * 本模块是同步规则的唯一实现（前端编辑器与后端校验共用），保证两端行为一致。
 *
 * ── 核心不变量 ─────────────────────────────────────────────
 *  R1 规范源唯一：requestTemplate / responseTemplate 的 JSON 对象是持久化本体，
 *     可视化表单 rows 只是它的投影（projection）。
 *  R2 单模式生效：rows 与 json 任一时刻只有一个编辑模式；进入 json 前把 rows
 *     编译快照写入 json 区，json 是权威。
 *  R3 往返稳定：compile(import(json)) === json（对白名单结构逐字段等价）。
 *  R4 失败保护：非法 json 不得破坏表单 — import 失败保持原 rows，仅暴露错误。
 *  R5 计费一致：表达式同时适用于收费消耗 — 模板 body 的字段引用可推导计费维度
 *     （text→tokens / image→张数 / video→秒数），见 estimateBillingProfile。
 *
 * ── 值引用白名单（body 值 / 插值可用的统一字段）─────────────────
 *   $model          模型 ID
 *   $messages       会话消息（[{role,content,...}]）
 *   $prompt         单提示词（图片/视频/非对话场景；渲染时若缺 messages 可回退）
 *   $maxTokens      输出上限
 *   $stream         是否流式
 *   $temperature    温度
 *   $size / $resolution / $ratio    图片尺寸/分辨率/比例
 *   $duration / $aspectRatio        视频时长/比例
 *   $extra.xxx      透传扩展字段（用户自定义）
 *
 * ── 行为约定 ───────────────────────────────────────────────
 *   · body 值以 "$" 开头 → $引用统一字段；含 "{{...}}" → 插值；其余 → 静态字面量
 *   · 静态字面量优先尝试 JSON.parse（数字/布尔/null/对象/数组），失败按字符串
 *   · stream 默认 true 仅在规范源声明时勾选，保证往返稳定（不注入）
 *   · requestTemplate 省略 method 视为 POST；省略 path 视为 /v1/chat/completions
 *   · responseTemplate 的 sse/content、error.path 均带默认值，导入时不强制显示
 */

"use strict"

export const TEMPLATE_REFS = Object.freeze([
  "model", "messages", "prompt", "maxTokens", "stream", "temperature",
  "size", "resolution", "ratio", "duration", "aspectRatio", "extra.xxx",
])

const DEFAULT_REQUEST_PATH = "/v1/chat/completions"
const DEFAULT_RESPONSE = {
  content: { path: "choices.0.message.content" },
  sse: { contentPath: "choices.0.delta.content", doneMarker: "[DONE]" },
  error: { path: "error.message" },
}

/* ---------- 值解析 ---------- */

export function valueKindOf(value) {
  if (typeof value === "string" && value.startsWith("$")) return "ref"
  if (typeof value === "string" && value.includes("{{")) return "interp"
  return "static"
}

export function normalizeTemplate(raw, fallback) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback
  return raw
}

export function parseValueLiteral(raw) {
  const text = String(raw).trim()
  if (text === "") return ""
  if (text.startsWith("$") || text.includes("{{")) return text
  try {
    const parsed = JSON.parse(text)
    if (parsed !== null && typeof parsed !== "string") return parsed
    if (parsed === null) return null
    if (typeof parsed === "string") return parsed
  } catch {}
  return text
}

/* ---------- 导入：JSON（规范源）→ rows（投影） ---------- */

const defaultRows = () => ({
  path: DEFAULT_REQUEST_PATH,
  method: "POST",
  stream: false,
  body: [],
  resContentPath: DEFAULT_RESPONSE.content.path,
  sseContentPath: DEFAULT_RESPONSE.sse.contentPath,
  sseDoneMarker: DEFAULT_RESPONSE.sse.doneMarker,
  errorPath: DEFAULT_RESPONSE.error.path,
})

export function templateToRows(requestTemplateInput, responseTemplateInput) {
  const request = normalizeTemplate(requestTemplateInput, {}) || {}
  const response = normalizeTemplate(responseTemplateInput, {}) || {}
  const requestTpl = normalizeTemplate(request.requestTemplate, request)
  const responseTpl = normalizeTemplate(response.responseTemplate, response)
  const rows = defaultRows()
  rows.path = String(requestTpl.path || DEFAULT_REQUEST_PATH)
  rows.method = String(requestTpl.method || "POST").toUpperCase()
  // R3：stream 精确反映规范源（仅有显式 true 时勾选），保证 compile(import(json)) === json
  rows.stream = requestTpl.stream === true || requestTpl.body?.stream === true
  rows.body = Object.entries(requestTpl.body || {})
    .map(([key, value]) => ({
      key,
      kind: valueKindOf(value),
      value: typeof value === "object" ? JSON.stringify(value) : String(value),
    }))
  rows.resContentPath = String(responseTpl.content?.path || responseTpl.contentPath || DEFAULT_RESPONSE.content.path)
  rows.sseContentPath = String(responseTpl.sse?.contentPath || DEFAULT_RESPONSE.sse.contentPath)
  rows.sseDoneMarker = String(responseTpl.sse?.doneMarker || DEFAULT_RESPONSE.sse.doneMarker)
  rows.errorPath = String(responseTpl.error?.path || responseTpl.errorPath || DEFAULT_RESPONSE.error.path)
  return rows
}

/* ---------- 编译：rows → JSON ---------- */

export function rowsToTemplates(rowsInput) {
  const rows = rowsInput || defaultRows()
  const body = {}
  for (const row of rows.body || []) {
    const key = String(row?.key || "").trim()
    if (!key) continue
    const value = row.kind === "ref"
      ? String(row.value || "").trim().replace(/\s+/g, "")
      : row.kind === "interp"
        ? String(row.value || "")
        : parseValueLiteral(row.value)
    if (value === "" || value === undefined) continue
    body[key] = value
  }
  // 无显式 stream 行且复选框开启时，注入默认 true；显式行（$stream/false/true）优先
  if (!("stream" in body) && rows.stream) body.stream = true
  const requestTemplate = {
    path: String(rows.path || DEFAULT_REQUEST_PATH).trim(),
    ...(rows.method && rows.method !== "POST" ? { method: rows.method } : {}),
    body,
  }
  const sse = {}
  if (rows.sseContentPath && rows.sseContentPath !== DEFAULT_RESPONSE.sse.contentPath) sse.contentPath = rows.sseContentPath
  if (rows.sseDoneMarker && rows.sseDoneMarker !== DEFAULT_RESPONSE.sse.doneMarker) sse.doneMarker = rows.sseDoneMarker
  const responseTemplate = {
    ...(rows.resContentPath && rows.resContentPath !== DEFAULT_RESPONSE.content.path ? { content: { path: rows.resContentPath } } : {}),
    ...(Object.keys(sse).length ? { sse } : {}),
    ...(rows.errorPath && rows.errorPath !== DEFAULT_RESPONSE.error.path ? { error: { path: rows.errorPath } } : {}),
  }
  return { requestTemplate, responseTemplate, normalizedResponse: responseTemplate }
}

/* ---------- 校验 ---------- */

export function validateTemplateRefs(requestTemplate = {}) {
  const problems = []
  const body = requestTemplate.body || {}
  for (const [key, value] of Object.entries(body)) {
    if (typeof value === "string" && value.startsWith("$")) {
      const ref = value.replace(/\s+/g, "")
      const base = ref.split(".")[0].slice(1)
      if (ref === "$extra.xxx" || base === "extra") continue
      if (!TEMPLATE_REFS.includes(base) && !(base === "extra")) {
        problems.push({ key, ref, message: `未知引用 ${ref}（白名单：${TEMPLATE_REFS.join(" / ")}）` })
      }
    }
  }
  return problems
}

/* ---------- 计费维度推导（表达式同时适用于收费消耗） ---------- */

export function estimateBillingProfile(requestTemplate = {}) {
  const body = requestTemplate.body || {}
  const values = []
  const collect = source => {
    if (source == null) return
    if (typeof source === "string") values.push(source)
    else if (Array.isArray(source)) source.forEach(collect)
    else if (typeof source === "object") Object.values(source).forEach(collect)
  }
  collect(body)
  const refs = values.filter(v => typeof v === "string" && v.startsWith("$")).map(v => v.replace(/\s+/g, ""))
  const has = ref => refs.some(v => v === ref || v.startsWith(ref + "."))
  return {
    kind: has("$messages") || has("$prompt") ? (has("$size") || has("$resolution") ? "image-with-text" : "text") : has("$duration") || has("$aspectRatio") ? "video" : has("$size") || has("$resolution") || has("$ratio") ? "image" : "text",
    inputTokens: has("$messages") || has("$prompt"),
    outputTokens: has("$maxTokens"),
    imageBased: has("$size") || has("$resolution") || has("$ratio"),
    videoBased: has("$duration") || has("$aspectRatio"),
  }
}

export const protocolTemplateSync = {
  TEMPLATE_REFS,
  valueKindOf,
  normalizeTemplate,
  parseValueLiteral,
  templateToRows,
  rowsToTemplates,
  validateTemplateRefs,
  estimateBillingProfile,
}