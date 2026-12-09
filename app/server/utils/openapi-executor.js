import yaml from "js-yaml"
import { join, dirname } from "path"
import { fileURLToPath } from "url"
import fs from "fs"

const __dirname = dirname(fileURLToPath(import.meta.url))
const CONFIG_DIR = join(__dirname, "..", "data", "openapi-configs")

export function parseOpenApiSpec(rawText) {
  let text = rawText.trim()
  text = text.replace(/^```(?:ya?ml|json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  let spec
  try { spec = JSON.parse(text) } catch {
    try { spec = yaml.load(text) } catch (e) {
      throw new Error("无法解析文档: " + e.message)
    }
  }
  const paths = spec.paths || {}
  let endpointPath = null, method = null, pathObj = null
  for (const [p, methods] of Object.entries(paths)) {
    if (methods.post) { endpointPath = p; method = "POST"; pathObj = methods.post; break }
  }
  if (!endpointPath) throw new Error("未找到 POST 接口")
  let baseUrl = ""
  const desc = pathObj.description || ""
  const urlMatch = desc.match(/https?:\/\/[^\s)]+/)
  if (urlMatch) baseUrl = urlMatch[0].replace(/\/+$/, "")
  if (!baseUrl && spec.servers?.length > 0) baseUrl = spec.servers[0].url.replace(/\/+$/, "")
  const fullUrl = baseUrl ? baseUrl + endpointPath : endpointPath
  let authTemplate = ""
  const params = pathObj.parameters || []
  for (const p of params) {
    if (p.in === "header" && (p.name || "").toLowerCase().includes("auth")) {
      authTemplate = (p.example || p.schema?.example || "Bearer {apiKey}").replace(/sk-[^\s]+/, "{apiKey}")
    }
  }
  if (!authTemplate) authTemplate = "Bearer {apiKey}"
  const reqBody = pathObj.requestBody?.content?.["application/json"]?.schema || {}
  const props = reqBody.properties || {}
  const example = pathObj.requestBody?.content?.["application/json"]?.example || {}
  const respSchema = pathObj.responses?.["200"]?.content?.["application/json"]?.schema || {}
  const respProps = respSchema.properties || {}
  const fields = {}
  for (const [name, prop] of Object.entries(props)) {
    fields[name] = { type: prop.type || typeof example[name], required: reqBody.required?.includes(name), description: (prop.description || "").substring(0, 100) }
  }
  const respFields = {}
  for (const [name, prop] of Object.entries(respProps)) {
    respFields[name] = { type: prop.type, description: (prop.description || "").substring(0, 100) }
  }
  return { spec: rawText, endpoint: fullUrl, method, authTemplate, fields, respFields, example, respExample: {} }
}

export async function executeOpenApi(cfg, modelConfig, { prompt, systemPrompt, images, ratio, resolution, mode, modelName }) {
  if (!cfg.fieldMapping) throw new Error("未配置字段映射")
  const mapping = cfg.fieldMapping
  const body = {}
  if (mapping.prompt) body[mapping.prompt] = prompt || ""
  if (mapping.systemPrompt && systemPrompt) body[mapping.systemPrompt] = systemPrompt
  if (mapping.model) body[mapping.model] = modelName || modelConfig.api?.model || "default"
  if (mapping.ratio) body[mapping.ratio] = ratio || "1:1"
  if (mapping.imageSize) body[mapping.imageSize] = resolution?.startsWith("1024") ? "1K" : resolution?.startsWith("2048") ? "2K" : "1K"
  if (mapping.images) {
    if (images?.length > 0) {
      body[mapping.images] = images.map(img => img.base64)
    } else { body[mapping.images] = [] }
  }
  if (cfg.extraFields) {
    for (const [k, v] of Object.entries(cfg.extraFields)) { if (v) body[k] = v }
  }
  const headers = { "Content-Type": "application/json" }
  if (cfg.authTemplate) {
    const auth = cfg.authTemplate.replace(/\{apiKey\}/g, modelConfig.api?.apiKey || "")
    const idx = auth.indexOf(":")
    if (idx > 0) headers[auth.substring(0, idx).trim()] = auth.substring(idx + 1).trim()
  }
  if (!cfg.endpoint) throw new Error("未配置 Endpoint")
  const resp = await fetch(cfg.endpoint, {
    method: cfg.method || "POST", headers,
    body: JSON.stringify(body), signal: AbortSignal.timeout(120000),
  })
  if (!resp.ok) { const err = await resp.text().catch(()=>""); throw new Error(`API 返回 ${resp.status}: ${err.substring(0, 500)}`) }
  const data = await resp.json()
  let text = null, imgUrl = null
  if (mode === "edit" && cfg.imagePath) imgUrl = getValueByPath(data, cfg.imagePath)
  if (!imgUrl && cfg.textPath) text = getValueByPath(data, cfg.textPath)
  if (!text && !imgUrl) text = JSON.stringify(data)
  return { text: text || "", imgUrl }
}

function getValueByPath(obj, path) {
  if (!path) return undefined
  const parts = path.split(".")
  let cur = obj
  for (const part of parts) {
    const m = part.match(/^(\w+)\[(\d+)\]$/)
    if (m) cur = cur?.[m[1]]?.[Number(m[2])]
    else cur = cur?.[part]
    if (cur === undefined || cur === null) return undefined
  }
  return cur
}

export function saveOpenApiConfig(modelId, cfg) {
  fs.mkdirSync(join(CONFIG_DIR, modelId), { recursive: true })
  fs.writeFileSync(join(CONFIG_DIR, modelId, "config.json"), JSON.stringify(cfg, null, 2), "utf-8")
}
export function loadOpenApiConfig(modelId) {
  const p = join(CONFIG_DIR, modelId, "config.json")
  if (!fs.existsSync(p)) return null
  return JSON.parse(fs.readFileSync(p, "utf-8"))
}
export function deleteOpenApiConfig(modelId) {
  const dir = join(CONFIG_DIR, modelId)
  fs.rmSync(dir, { recursive: true, force: true })
}
export function hasOpenApiConfig(modelId) {
  return fs.existsSync(join(CONFIG_DIR, modelId, "config.json"))
}
