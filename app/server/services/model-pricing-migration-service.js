const IMAGE_RESOLUTIONS = ["1K", "2K", "3K", "4K"]
const IMAGE_QUALITIES = ["low", "medium", "high"]
const MEDIA_DURATIONS = [5, 10, 15, 20, 30]

const literal = value => ({ type: "literal", value })
const variable = name => ({ type: "variable", name })
const binary = (op, left, right) => ({ op, args: [left, right] })
const unary = (op, value) => ({ op, args: [value] })
const add = (left, right) => binary("add", left, right)
const multiply = (left, right) => binary("multiply", left, right)
const equals = (name, value) => binary("==", variable(name), literal(value))
const greaterThan = (name, value) => binary(">", variable(name), literal(value))
const ifThen = (condition, thenValue, elseValue) => ({ op: "if", condition, then: thenValue, else: elseValue })

function asNonNegativeNumber(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

function normalizeResolution(value) {
  const raw = String(value || "").trim()
  if (/^(?:1|2|3|4)\s*k$/i.test(raw)) return `${raw.trim().slice(0, -1)}K`
  if (/^\d{3,5}\s*[x×]\s*\d{3,5}$/i.test(raw)) {
    const [width, height] = raw.toLowerCase().split(/[x×]/).map(item => Number(item.trim()))
    const megapixels = (width * height) / 1_000_000
    if (megapixels <= 1.2) return "1K"
    if (megapixels <= 2.8) return "2K"
    return "4K"
  }
  return raw.toUpperCase()
}

function image2Model(modelId, model) {
  return [modelId, model?.name, model?.label, model?.api?.model, ...(Array.isArray(model?.models) ? model.models : [])]
    .map(value => String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, ""))
    .some(value => value === "image2" || value.includes("gptimage2"))
}

function globalFeatureCost(feature, pricingStore = {}) {
  if (!feature) return null
  const direct = pricingStore[feature]
  if (direct !== undefined) return asNonNegativeNumber(direct)
  const tierValue = pricingStore._tiers?.[feature]?.free
  if (tierValue !== undefined) return asNonNegativeNumber(tierValue)
  return null
}

function legacyImageBase(model, pricingStore) {
  const authority = String(model?.pricingAuthority || "global").toLowerCase()
  const global = authority === "model" ? 0 : globalFeatureCost(model?.pricingFeature, pricingStore)
  if (global === null && authority !== "model") return null
  const modelExtra = String(model?.pricingMode || "").toLowerCase() === "surcharge"
    ? asNonNegativeNumber(model?.costTiers?.free)
    : 0
  return (global || 0) + modelExtra
}

function resolutionEntries(model, pricingStore) {
  const base = legacyImageBase(model, pricingStore)
  if (base === null) return null
  const matrix = model?.qualityResolutionSurcharges && typeof model.qualityResolutionSurcharges === "object"
    ? model.qualityResolutionSurcharges
    : null
  const fallback = model?.resolutionSurcharges && typeof model.resolutionSurcharges === "object" ? model.resolutionSurcharges : {}
  const valueFor = (value, fallbackValue = 0) => asNonNegativeNumber(value && typeof value === "object" ? value.free : value, fallbackValue)
  const surcharge = (quality, resolution) => {
    if (matrix) return valueFor(matrix?.[quality]?.[resolution], valueFor(fallback?.[resolution]))
    return valueFor(fallback?.[resolution])
  }
  const values = {}
  for (const resolution of IMAGE_RESOLUTIONS) {
    values[resolution] = matrix
      ? Object.fromEntries(IMAGE_QUALITIES.map(quality => [quality, base + surcharge(quality, resolution)]))
      : base + surcharge("low", resolution)
  }
  return { base, matrix: Boolean(matrix), values }
}

function nestedEquals(variableName, entries, fallback) {
  return entries.reduceRight((result, [value, expression]) => ifThen(equals(variableName, value), expression, result), fallback)
}

function buildImageRule(modelId, model, pricingStore) {
  const entries = resolutionEntries(model, pricingStore)
  if (!entries) return { status: "manual", reason: "旧模型没有可确定的基础价格来源" }
  const resolutionValues = entries.matrix
    ? IMAGE_QUALITIES.map(quality => [quality, nestedEquals("resolution", IMAGE_RESOLUTIONS.map(resolution => [resolution, literal(entries.values[resolution][quality])]), literal(entries.base))])
    : [["low", nestedEquals("resolution", IMAGE_RESOLUTIONS.map(resolution => [resolution, literal(entries.values[resolution])]), literal(entries.base))]]
  const expression = entries.matrix
    ? nestedEquals("quality", resolutionValues, resolutionValues[0][1])
    : resolutionValues[0][1]
  const flatValues = entries.matrix ? IMAGE_QUALITIES.flatMap(quality => IMAGE_RESOLUTIONS.map(resolution => entries.values[resolution][quality])) : IMAGE_RESOLUTIONS.map(resolution => entries.values[resolution])
  if (flatValues.every(value => value === flatValues[0])) return { status: "ready", rule: { category: "image", mode: "per_request", amount: flatValues[0] }, reason: "旧图片基础价在所有已知参数下相同" }
  return { status: "ready", rule: { category: "image", mode: "formula", expression }, reason: "旧图片基础价、分辨率和质量附加价已转换为等价公式" }
}

function normalizeMediaPricing(model) {
  const pricing = model?.mediaPricing
  if (!pricing || typeof pricing !== "object") return null
  const imageCredits = pricing.imageCredits === null || pricing.imageCredits === undefined ? null : asNonNegativeNumber(pricing.imageCredits)
  const durationOptions = Array.isArray(pricing.durationOptions) && pricing.durationOptions.length
    ? [...new Set(pricing.durationOptions.map(Number).filter(value => MEDIA_DURATIONS.includes(value)))].sort((a, b) => a - b)
    : MEDIA_DURATIONS
  const costs = Object.fromEntries(durationOptions.map(duration => [duration, pricing.videoCreditsByDuration?.[duration] ?? pricing.videoCreditsByDuration?.[String(duration)]]))
  if (imageCredits === null && Object.values(costs).some(value => value === undefined)) return null
  if (imageCredits === null || Object.values(costs).some(value => !Number.isFinite(Number(value)))) return null
  return { imageCredits, durationOptions, costs, maxDuration: Number(pricing.maxVideoSeconds) || durationOptions.at(-1) }
}

function buildMediaVideoExpression(media) {
  const maxDuration = media.maxDuration
  const requested = unary("ceil", binary("max", variable("videoSeconds"), literal(1)))
  const completeSegments = unary("floor", binary("divide", binary("subtract", requested, literal(1)), literal(maxDuration)))
  const remainder = binary("subtract", requested, multiply(completeSegments, literal(maxDuration)))
  const remainderCost = media.durationOptions.reduceRight((result, duration) => ifThen(binary("<=", remainder, literal(duration)), literal(asNonNegativeNumber(media.costs[duration])), result), literal(asNonNegativeNumber(media.costs[media.durationOptions.at(-1)])))
  return add(multiply(completeSegments, literal(asNonNegativeNumber(media.costs[maxDuration]))), remainderCost)
}

function buildMultimodalRule(model) {
  const media = normalizeMediaPricing(model)
  if (!media) return { status: "manual", reason: "旧多模态价格不完整，无法保证图片与视频参数都等价" }
  return {
    status: "ready",
    rule: {
      category: "multimodal",
      mode: "formula",
      expression: ifThen(greaterThan("imageCount", 0), literal(media.imageCredits), buildMediaVideoExpression(media)),
    },
    reason: "旧多模态图片单价和视频分段价已转换为等价公式",
  }
}

export function legacyPricingCategory(model = {}) {
  const role = String(model.role || "").toLowerCase()
  if (role === "video-generate") return "video"
  if (role === "video-understanding" || role === "vision") return "multimodal"
  if (role === "text") return "reasoning"
  if (role === "generate") return "image"
  return null
}

export function isImagePricingMigrationCandidate(model = {}) {
  return legacyPricingCategory(model) === "image"
}

export function buildLegacyPricingMigration(modelId, model = {}, pricingStore = {}) {
  if (model.resourcePricing) return { status: "already_template", category: model.resourcePricing.category, rule: model.resourcePricing, reason: "模型已经使用显性定价模板" }
  const category = legacyPricingCategory(model)
  if (category === "image") return { modelId, category, ...buildImageRule(modelId, model, pricingStore) }
  if (category === "video") return { modelId, category, status: "manual", reason: "视频价格已统一迁移到显性定价模板，禁止从旧字段回退" }
  if (category === "multimodal" && model.mediaPricing) return { modelId, category, ...buildMultimodalRule(model) }
  if (category === "reasoning") return { modelId, category, status: "manual", reason: "旧聊天价格按回复长度结算，不等同于上游 Token 用量，不能猜成 Token 单价" }
  if (category === "multimodal") return { modelId, category, status: "manual", reason: "该视觉模型没有完整的图片/视频旧价格" }
  return { modelId, category: category || "unknown", status: "manual", reason: "该模型属于非模型资源工具，价格由原工作流所有者维护" }
}

export function buildLegacyPricingMigrationReport(models = {}, pricingStore = {}) {
  const items = Object.entries(models)
    .filter(([id, model]) => !id.startsWith("_") && model && typeof model === "object")
    .map(([id, model]) => buildLegacyPricingMigration(id, model, pricingStore))
  return {
    total: items.length,
    ready: items.filter(item => item.status === "ready").length,
    manual: items.filter(item => item.status === "manual").length,
    alreadyTemplate: items.filter(item => item.status === "already_template").length,
    items,
  }
}

export function quoteLegacyPricing(modelId, model = {}, pricingStore = {}, parameters = {}) {
  const category = legacyPricingCategory(model)
  if (category === "image") {
    const entries = resolutionEntries(model, pricingStore)
    if (!entries) return null
    const resolution = normalizeResolution(parameters.resolution || parameters.size || "")
    const quality = IMAGE_QUALITIES.includes(String(parameters.quality || "").toLowerCase()) ? String(parameters.quality).toLowerCase() : "low"
    if (entries.matrix) return entries.values[resolution]?.[quality] ?? entries.base
    return entries.values[resolution] ?? entries.base
  }
  if (category === "video") return null
  if (category === "multimodal" && model.mediaPricing) {
    const media = normalizeMediaPricing(model)
    if (!media) return null
    if (String(parameters.mediaType || "image").toLowerCase() === "image") return media.imageCredits
    const requested = Math.max(1, Math.ceil(Number(parameters.duration || 1) || 1))
    const maxDuration = media.maxDuration
    const completeSegments = Math.floor((requested - 1) / maxDuration)
    const remainder = requested - completeSegments * maxDuration
    const remainderDuration = media.durationOptions.find(duration => duration >= remainder) || media.durationOptions.at(-1)
    return completeSegments * Number(media.costs[maxDuration]) + Number(media.costs[remainderDuration])
  }
  return null
}
