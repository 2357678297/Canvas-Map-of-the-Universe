import { afterEach, describe, expect, it } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createModelRoutingService, resolveRequestTemplate } from "../services/model-routing-service.js"
import { discoverProviderModels, validatePricingRule } from "../services/admin-resource-workspace-service.js"
import { buildGenerationRequestForModel } from "../utils/model-request-adapters.js"
import { buildVolcengineSeedanceRequest, buildVideoGenerationRequest, parseVolcengineSeedanceStatus, parseVolcengineSeedanceSubmit } from "../utils/video-model-runtime.js"
import {
  MODEL_CAPABILITY_TEMPLATES,
  capabilityValidationErrors,
  effectiveCapabilities,
  legacyParameterCapabilities,
  normalizeCapabilitySpec,
  validateModelRequest,
} from "../../shared/model-capability-schema.js"

function fakeResponse(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload }
}

const tempDirs = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe("model capability contract", () => {
  it("keeps GPT Image and Nano Banana fields distinct", () => {
    const gpt = MODEL_CAPABILITY_TEMPLATES["openai.gpt-image"]
    const nano = MODEL_CAPABILITY_TEMPLATES["google.nano-banana"]
    expect(gpt.controls.quality.enabled).toBe(true)
    expect(gpt.controls.background.values).toContain("transparent")
    expect(nano.controls.quality.enabled).toBe(false)
    expect(nano.inputs.referenceImages.max).toBe(14)
  })

  it("keeps an undeclared control undeclared without breaking validation", () => {
    const spec = normalizeCapabilitySpec({
      ...MODEL_CAPABILITY_TEMPLATES["generic.image"],
      controls: {
        ...MODEL_CAPABILITY_TEMPLATES["generic.image"].controls,
        quality: { enabled: false, type: "enum", values: [] },
        thinking: { enabled: false, type: "boolean" },
      },
    }, { profileId: "image-generation" })
    expect(capabilityValidationErrors(spec)).toEqual([])
    const legacy = legacyParameterCapabilities(spec)
    expect(legacy.quality).toBeUndefined()
    const rejected = validateModelRequest(spec, { operation: "text-to-image", prompt: "p", quality: "high" })
    expect(rejected.ok).toBe(false)
    expect(rejected.errors.some(error => error.code === "UNSUPPORTED_FIELD" && error.field === "quality")).toBe(true)
    const accepted = validateModelRequest(spec, { operation: "text-to-image", prompt: "p" })
    expect(accepted.ok).toBe(true)
  })

  it("converts legacy fields without losing declared image/video limits", () => {
    const image = effectiveCapabilities({ id: "legacy-image", role: "generate", supportedResolutions: ["2K"], supportedQualities: ["high"] })
    const video = effectiveCapabilities({
      id: "legacy-video",
      role: "video-generate",
      parameterCapabilities: {
        resolution: { type: "enum", values: ["720p"] },
        ratio: { type: "enum", values: ["16:9"] },
        duration: { type: "number", min: 4, max: 10, step: 2 },
        referenceImageCount: { max: 2 },
      },
    })
    expect(image.outputs.resolution.values).toEqual(["2K"])
    expect(image.controls.quality.values).toEqual(["high"])
    expect(video.family).toBe("video")
    expect(video.outputs.duration.max).toBe(10)
    expect(video.inputs.referenceImages.max).toBe(2)
  })

  it("rejects fields outside the model contract", () => {
    const result = validateModelRequest(MODEL_CAPABILITY_TEMPLATES["google.nano-banana"], {
      operation: "text-to-image",
      prompt: "test",
      quality: "high",
      duration: 5,
    })
    expect(result.ok).toBe(false)
    expect(result.errors.map(error => error.field)).toContain("quality")
    expect(result.errors.map(error => error.field)).toContain("duration")
  })

  it("discovers VelAPI models from the canonical /v1/models endpoint", async () => {
    const result = await discoverProviderModels({
      connection: { id: "velapi", endpoint: "https://api.velapi.cc", authMode: "bearer", apiKey: "test" },
      preset: { id: "custom-json" },
      fetchImpl: async (url, options) => {
        expect(String(url)).toBe("https://api.velapi.cc/v1/models")
        expect(options.headers.Authorization).toBe("Bearer test")
        return fakeResponse({ data: [{ id: "gpt-image2" }, { id: "seedance-2" }] })
      },
    })
    expect(result.candidates.models.map(model => model.id)).toEqual(["gpt-image2", "seedance-2"])
  })

  it("treats a per-model port as an override on top of the supplier protocol", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-port-override-test-"))
    tempDirs.push(dataDir)
    const service = createModelRoutingService({ dataDir, getModelStore: () => ({}) })
    service.saveConnection({ id: "openai", label: "OpenAI", presetId: "openai-chat", capabilityProfileId: "text-generation", endpoint: "https://api.openai.com", authMode: "none", enabled: true })
    const saved = service.saveChannelModel({
      id: "gpt-4o-responses",
      channelId: "openai",
      upstreamModel: "gpt-4o",
      capabilityProfileId: "text-generation",
      capabilitySpec: MODEL_CAPABILITY_TEMPLATES["generic.text"],
      capabilityStatus: "declared",
      capabilitySource: "manual",
      requiresReview: false,
      requestPath: "/v1/responses",
      enabled: true,
    })
    expect(saved.requestPath).toBe("/v1/responses")
    // 端口覆盖不是协议覆盖：channel model 不持有 requestTemplate
    expect(saved.requestTemplate).toBeUndefined()
    const candidate = service.resolveCandidates("gpt-4o-responses", { operation: "chat", prompt: "hello" }).candidates[0]
    // 端口来自模型，body 字段映射仍来自供应商协议预设
    expect(candidate.requestTemplate.path).toBe("/v1/responses")
    expect(candidate.requestTemplate.body.messages).toBe("$messages")
    expect(candidate.requestTemplate.body.model).toBe("$model")
    expect(candidate.requestPath).toBe("/v1/responses")
    // 协议覆盖优先于端口覆盖
    expect(resolveRequestTemplate({ requestTemplate: { path: "/custom", body: { a: 1 } }, requestPath: "/v1/responses" }, { requestTemplate: { path: "/v1/chat/completions" } }).path).toBe("/custom")
    // 供应商协议没有 JSON 模板时不合成空模板（适配器自带协议，端口由适配器读取）
    expect(resolveRequestTemplate({ requestPath: "/v1/images/generations" }, {})).toBeUndefined()
  })

  it("saves a Seedance capability spec on the channel model", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-capability-test-"))
    tempDirs.push(dataDir)
    const service = createModelRoutingService({ dataDir, getModelStore: () => ({}) })
    service.saveConnection({ id: "velapi", label: "VelAPI", presetId: "custom-json", endpoint: "https://api.velapi.cc", authMode: "bearer", enabled: false })
    const saved = service.saveChannelModel({
      id: "seedance-channel-model",
      channelId: "velapi",
      upstreamModel: "seedance-2",
      capabilityProfileId: "video-generation",
      capabilitySpec: MODEL_CAPABILITY_TEMPLATES["volcengine.seedance"],
      capabilityStatus: "declared",
      capabilitySource: "manual",
      enabled: false,
    })
    expect(saved.capabilitySpec.templateId).toBe("volcengine.seedance")
    expect(saved.capabilitySpec.family).toBe("video")
  })

  it("clears capability review when the admin explicitly confirms a channel model", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-review-test-"))
    tempDirs.push(dataDir)
    const service = createModelRoutingService({ dataDir, getModelStore: () => ({}) })
    service.saveConnection({ id: "velapi", label: "VelAPI", presetId: "custom-json", endpoint: "https://api.velapi.cc", authMode: "none", enabled: false })
    service.saveChannelModel({
      id: "candidate-model",
      channelId: "velapi",
      upstreamModel: "candidate-model",
      capabilityProfileId: "image-generation",
      capabilitySpec: { ...MODEL_CAPABILITY_TEMPLATES["google.nano-banana"], capabilityStatus: "unconfigured", capabilitySource: "discovery", requiresReview: true },
      capabilityStatus: "unconfigured",
      capabilitySource: "discovery",
      requiresReview: true,
      enabled: false,
    })
    const saved = service.saveChannelModel({
      id: "candidate-model",
      channelId: "velapi",
      upstreamModel: "candidate-model",
      capabilityProfileId: "image-generation",
      capabilitySpec: { ...MODEL_CAPABILITY_TEMPLATES["google.nano-banana"], capabilityStatus: "declared", capabilitySource: "manual", requiresReview: false },
      capabilityStatus: "declared",
      capabilitySource: "manual",
      requiresReview: false,
      enabled: false,
    })
    expect(saved.requiresReview).toBe(false)
    expect(saved.capabilityStatus).toBe("declared")
  })

  it("publishes a confirmed supplier flow atomically across model, channel, binding, and pricing", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-publish-test-"))
    tempDirs.push(dataDir)
    const modelStore = {}
    const modelsFile = path.join(dataDir, "models.json")
    const service = createModelRoutingService({ dataDir, modelsFile, getModelStore: () => modelStore, validatePricing: validatePricingRule })
    service.saveConnection({ id: "velapi", label: "VelAPI", presetId: "custom-json", endpoint: "https://api.velapi.cc", authMode: "none", enabled: false })
    const result = service.publishSupplierFlow({
      channelId: "velapi",
      models: [{
        upstreamModel: "image-upstream",
        label: "Image Upstream",
        adapterId: "velapi.image",
        capabilityProfileId: "image-generation",
        capabilitySpec: { ...MODEL_CAPABILITY_TEMPLATES["google.nano-banana"], capabilityStatus: "declared", capabilitySource: "manual", requiresReview: false },
        capabilityStatus: "declared",
        capabilitySource: "manual",
        capabilityConfirmed: true,
        logicalModel: { id: "image-logical", label: "Image Logical", role: "generate" },
        supplierPricing: { category: "image", mode: "per_request", amount: 1 },
        userPricing: { category: "image", mode: "per_request", amount: 10 },
      }],
    })
    expect(result.publishedCount).toBe(1)
    const routing = service.listAdmin()
    expect(routing.bindings["image-logical"].channelModelId).toBe(result.published[0].channelModelId)
    expect(modelStore["image-logical"].active).toBe(true)
    expect(modelStore["image-logical"].visible).toBe(true)
    expect(modelStore["image-logical"].resourcePricing.amount).toBe(10)
    const channelModel = routing.channelModels.find(item => item.id === result.published[0].channelModelId)
    expect(channelModel.enabled).toBe(true)
    expect(channelModel.configurationStatus).toBe("published")
    expect(channelModel.supplierPricing.amount).toBe(1)
  })

  it("publishes a batch of confirmed candidates with per-row pricing modes", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-publish-batch-test-"))
    tempDirs.push(dataDir)
    const modelStore = {}
    const service = createModelRoutingService({ dataDir, modelsFile: path.join(dataDir, "models.json"), getModelStore: () => modelStore, validatePricing: validatePricingRule })
    service.saveConnection({ id: "velapi", label: "VelAPI", presetId: "custom-json", endpoint: "https://api.velapi.cc", authMode: "none", enabled: false })
    const confirmed = template => ({ ...MODEL_CAPABILITY_TEMPLATES[template], capabilityStatus: "declared", capabilitySource: "manual", requiresReview: false })
    const rows = [
      {
        upstreamModel: "batch-image",
        capabilityProfileId: "image-generation",
        capabilitySpec: confirmed("generic.image"),
        capabilityConfirmed: true,
        logicalModelId: "batch-image-logical",
        logicalModel: { id: "batch-image-logical", label: "Batch Image" },
        supplierPricing: { category: "image", mode: "per_request", amount: 2 },
        userPricing: { category: "image", mode: "per_request", amount: 20 },
      },
      {
        upstreamModel: "batch-text",
        capabilityProfileId: "text-generation",
        capabilitySpec: confirmed("generic.text"),
        capabilityConfirmed: true,
        logicalModelId: "batch-text-logical",
        logicalModel: { id: "batch-text-logical", label: "Batch Text" },
        supplierPricing: { category: "reasoning", mode: "per_token", inputPer1k: 0.001, outputPer1k: 0.002, cachedPer1k: 0 },
        userPricing: { category: "reasoning", mode: "per_token", inputPer1k: 0.2, outputPer1k: 0.6, cachedPer1k: 0 },
      },
      {
        upstreamModel: "batch-video",
        capabilityProfileId: "video-generation",
        capabilitySpec: confirmed("generic.video"),
        capabilityConfirmed: true,
        logicalModelId: "batch-video-logical",
        logicalModel: { id: "batch-video-logical", label: "Batch Video" },
        supplierPricing: { category: "video", mode: "formula", expression: { op: "multiply", args: [{ type: "literal", value: 0.3 }, { type: "variable", name: "duration" }] } },
        userPricing: { category: "video", mode: "formula", expression: { op: "multiply", args: [{ type: "literal", value: 30 }, { type: "variable", name: "duration" }] } },
      },
    ]
    const result = service.publishSupplierFlow({ channelId: "velapi", models: rows })
    expect(result.publishedCount).toBe(3)
    const routing = service.listAdmin()
    expect(Object.keys(routing.bindings).sort()).toEqual(["batch-image-logical", "batch-text-logical", "batch-video-logical"])
    expect(modelStore["batch-text-logical"].role).toBe("text")
    expect(modelStore["batch-video-logical"].role).toBe("video-generate")
    expect(modelStore["batch-text-logical"].resourcePricing.mode).toBe("per_token")
    expect(modelStore["batch-video-logical"].resourcePricing.variables).toEqual(["duration"])
    const videoChannelModel = routing.channelModels.find(item => item.upstreamModel === "batch-video")
    expect(videoChannelModel.supplierPricing.mode).toBe("formula")
    expect(videoChannelModel.capabilitySpec.capabilityStatus).toBe("declared")
  })

  it("re-publishes an existing channel model without duplicating it", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-republish-test-"))
    tempDirs.push(dataDir)
    const modelStore = {}
    const service = createModelRoutingService({ dataDir, modelsFile: path.join(dataDir, "models.json"), getModelStore: () => modelStore, validatePricing: validatePricingRule })
    service.saveConnection({ id: "velapi", label: "VelAPI", presetId: "custom-json", endpoint: "https://api.velapi.cc", authMode: "none", enabled: true })
    service.saveChannelModel({
      id: "grok-imagine-video",
      channelId: "velapi",
      upstreamModel: "grok-imagine-video",
      capabilityProfileId: "video-generation",
      capabilitySpec: MODEL_CAPABILITY_TEMPLATES["generic.video"],
      capabilityStatus: "declared",
      capabilitySource: "manual",
      requiresReview: false,
      enabled: true,
    })
    const result = service.publishSupplierFlow({
      channelId: "velapi",
      models: [{
        channelModelId: "grok-imagine-video",
        upstreamModel: "grok-imagine-video",
        label: "Happy Horse 1.1",
        capabilityProfileId: "video-generation",
        capabilitySpec: { ...MODEL_CAPABILITY_TEMPLATES["generic.video"], capabilityStatus: "declared", capabilitySource: "manual", requiresReview: false },
        capabilityConfirmed: true,
        logicalModelId: "grok-imagine-video",
        logicalModel: { id: "grok-imagine-video", label: "Happy Horse 1.1" },
        supplierPricing: { category: "video", mode: "per_request", amount: 3 },
        userPricing: { category: "video", mode: "per_request", amount: 30 },
      }],
    })
    expect(result.publishedCount).toBe(1)
    expect(result.published[0].channelModelId).toBe("grok-imagine-video")
    const routing = service.listAdmin()
    expect(routing.channelModels.filter(item => item.upstreamModel === "grok-imagine-video")).toHaveLength(1)
    expect(modelStore["grok-imagine-video"].label).toBe("Happy Horse 1.1")
    expect(modelStore["grok-imagine-video"].resourcePricing.amount).toBe(30)
    expect(routing.bindings["grok-imagine-video"].channelModelId).toBe("grok-imagine-video")
  })

  it("clears an own protocol template when the client explicitly sends null", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-clear-template-test-"))
    tempDirs.push(dataDir)
    const service = createModelRoutingService({ dataDir, getModelStore: () => ({}) })
    service.saveConnection({ id: "openai", label: "OpenAI", presetId: "openai-chat", capabilityProfileId: "text-generation", endpoint: "https://api.openai.com", authMode: "none", enabled: true })
    const base = {
      id: "own-template-model", channelId: "openai", upstreamModel: "gpt-4o", capabilityProfileId: "text-generation",
      capabilitySpec: MODEL_CAPABILITY_TEMPLATES["generic.text"], capabilityStatus: "declared", capabilitySource: "manual", requiresReview: false, enabled: true,
    }
    const withTemplate = service.saveChannelModel({ ...base, requestTemplate: { path: "/v1/responses", body: { model: "$model" } } })
    expect(withTemplate.requestTemplate.path).toBe("/v1/responses")
    // 缺省字段：沿用原模板
    const kept = service.saveChannelModel({ ...base, label: "改名" })
    expect(kept.requestTemplate.path).toBe("/v1/responses")
    // 显式 null：恢复继承渠道协议
    const cleared = service.saveChannelModel({ ...base, requestTemplate: null, responseTemplate: null })
    expect(cleared.requestTemplate).toBeUndefined()
    expect(cleared.responseTemplate).toBeUndefined()
    const candidate = service.resolveCandidates("own-template-model", { operation: "chat", prompt: "hi" }).candidates[0]
    expect(candidate.requestTemplate.path).toBe("/v1/chat/completions")
  })

  it("applies a model port override to the VelAPI video submit path", () => {
    const request = buildVideoGenerationRequest("grok-imagine-video", {
      requestPath: "/video/generations-v2",
      api: { endpoint: "https://api.velapi.cc", model: "grok-imagine-video", apiKey: "k", protocol: "velapi-video-generations" },
      videoCapabilities: { ratios: ["16:9"], resolutions: ["720p"], maxReferenceImages: 0, maxReferenceVideos: 0 },
    }, { prompt: "walk", aspectRatio: "16:9", resolution: "720p", duration: 5 })
    expect(request.url).toBe("https://api.velapi.cc/v1/video/generations-v2")
    const fallback = buildVideoGenerationRequest("grok-imagine-video", {
      api: { endpoint: "https://api.velapi.cc", model: "grok-imagine-video", apiKey: "k", protocol: "velapi-video-generations" },
      videoCapabilities: { ratios: ["16:9"], resolutions: ["720p"], maxReferenceImages: 0, maxReferenceVideos: 0 },
    }, { prompt: "walk", aspectRatio: "16:9", resolution: "720p", duration: 5 })
    expect(fallback.url).toBe("https://api.velapi.cc/v1/video/generations")
  })

  it("deletes a supplier channel with cascade release of route references", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-delete-channel-test-"))
    tempDirs.push(dataDir)
    const modelStore = {}
    const service = createModelRoutingService({ dataDir, modelsFile: path.join(dataDir, "models.json"), getModelStore: () => modelStore, validatePricing: validatePricingRule })
    service.saveConnection({ id: "velapi", label: "VelAPI", presetId: "custom-json", endpoint: "https://api.velapi.cc", authMode: "none", enabled: true })
    const result = service.publishSupplierFlow({
      channelId: "velapi",
      models: [{
        upstreamModel: "video-x",
        capabilityProfileId: "video-generation",
        capabilitySpec: { ...MODEL_CAPABILITY_TEMPLATES["generic.video"], capabilityStatus: "declared", capabilitySource: "manual", requiresReview: false },
        capabilityConfirmed: true,
        logicalModelId: "video-x-logical",
        logicalModel: { id: "video-x-logical", label: "Video X" },
        supplierPricing: { category: "video", mode: "per_request", amount: 1 },
        userPricing: { category: "video", mode: "per_request", amount: 10 },
      }],
    })
    const channelModelId = result.published[0].channelModelId
    service.saveRouteGroup({
      id: "video-group", name: "Video Group", capabilityProfileId: "video-generation", enabled: true,
      members: [{ channelModelId, enabled: true, constraints: {} }],
    })

    const removed = service.deleteConnection("velapi")
    expect(removed.removedChannelModels).toContain(channelModelId)
    const routing = service.listAdmin()
    // 渠道与上游模型一并删除
    expect(routing.channels.find(item => item.id === "velapi")).toBeUndefined()
    expect(routing.channelModels.find(item => item.id === channelModelId)).toBeUndefined()
    // 路由引用级联解除：直连绑定删除、路由组成员移除
    expect(routing.bindings["video-x-logical"]).toBeUndefined()
    const group = routing.routeGroups.find(item => item.id === "video-group")
    expect(group.members).toEqual([])
    // 逻辑模型保留，可重新绑定
    expect(modelStore["video-x-logical"].active).toBe(true)
  })

  it("deletes a single channel model and releases its route references", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-delete-model-test-"))
    tempDirs.push(dataDir)
    const modelStore = {}
    const service = createModelRoutingService({ dataDir, modelsFile: path.join(dataDir, "models.json"), getModelStore: () => modelStore, validatePricing: validatePricingRule })
    service.saveConnection({ id: "velapi", label: "VelAPI", presetId: "custom-json", endpoint: "https://api.velapi.cc", authMode: "none", enabled: true })
    const result = service.publishSupplierFlow({
      channelId: "velapi",
      models: [{
        upstreamModel: "image-x",
        capabilityProfileId: "image-generation",
        capabilitySpec: { ...MODEL_CAPABILITY_TEMPLATES["generic.image"], capabilityStatus: "declared", capabilitySource: "manual", requiresReview: false },
        capabilityConfirmed: true,
        logicalModelId: "image-x-logical",
        logicalModel: { id: "image-x-logical", label: "Image X" },
        supplierPricing: { category: "image", mode: "per_request", amount: 1 },
        userPricing: { category: "image", mode: "per_request", amount: 10 },
      }],
    })
    const channelModelId = result.published[0].channelModelId
    // 加入一个路由组，验证组成员也会被移除
    service.saveRouteGroup({
      id: "img-group", name: "Img Group", capabilityProfileId: "image-generation", enabled: true,
      members: [{ channelModelId, enabled: true, constraints: {} }],
    })

    const removed = service.deleteChannelModel(channelModelId)
    expect(removed.removedChannelModel).toBe(channelModelId)
    const routing = service.listAdmin()
    // 渠道模型已删除
    expect(routing.channelModels.find(item => item.id === channelModelId)).toBeUndefined()
    // 直连绑定已解除
    expect(routing.bindings["image-x-logical"]).toBeUndefined()
    // 路由组成员已移除
    expect(routing.routeGroups.find(item => item.id === "img-group").members).toEqual([])
    // 逻辑模型保留
    expect(modelStore["image-x-logical"].active).toBe(true)
    // 渠道本身仍在
    expect(routing.channels.find(item => item.id === "velapi")).toBeTruthy()
  })

  it("does not publish when capability or pricing confirmation is missing", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-publish-invalid-test-"))
    tempDirs.push(dataDir)
    const service = createModelRoutingService({ dataDir, getModelStore: () => ({}), modelsFile: path.join(dataDir, "models.json"), validatePricing: validatePricingRule })
    service.saveConnection({ id: "velapi", label: "VelAPI", presetId: "custom-json", endpoint: "https://api.velapi.cc", authMode: "none", enabled: false })
    expect(() => service.publishSupplierFlow({
      channelId: "velapi",
      models: [{ upstreamModel: "broken", capabilityProfileId: "image-generation", capabilitySpec: MODEL_CAPABILITY_TEMPLATES["google.nano-banana"], capabilityConfirmed: false }],
    })).toThrow(/尚未确认能力配置/)
  })
  it("builds and parses the Volcengine Seedance task protocol", () => {
    const model = {
      id: "seedance-2",
      role: "video-generate",
      adapterId: "volcengine.seedance",
      api: { endpoint: "https://ark.cn-beijing.volces.com", model: "seedance-2", apiKey: "key" },
      capabilitySpec: MODEL_CAPABILITY_TEMPLATES["volcengine.seedance"],
    }
    const request = buildVolcengineSeedanceRequest("seedance-2", model, { prompt: "turntable", aspectRatio: "16:9", resolution: "720p", duration: 8, imageUrls: ["https://example.com/first.png"] })
    expect(request.url).toBe("https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks")
    expect(request.body.content).toHaveLength(2)
    expect(parseVolcengineSeedanceSubmit({ id: "task-1" })).toBe("task-1")
    expect(parseVolcengineSeedanceStatus({ status: "succeeded", output: { video_url: "https://example.com/out.mp4" } }).status).toBe("finished")
  })

  it("builds image adapter fields only when the capability enables them", () => {
    const request = buildGenerationRequestForModel('openai.gpt-image', {
      prompt: 'product',
      ratio: '16:9',
      resolution: '2K',
      quality: 'high',
      background: 'transparent',
      outputFormat: 'webp',
      outputCompression: 80,
      count: 2,
    }, { endpoint: 'https://api.openai.com', model: 'gpt-image-1', apiKey: 'key', capabilitySpec: MODEL_CAPABILITY_TEMPLATES['openai.gpt-image'] })
    expect(request.url).toBe('https://api.openai.com/v1/images/generations')
    expect(request.body.quality).toBe('high')
    expect(request.body.background).toBe('transparent')
    expect(request.body.output_format).toBe('webp')
    expect(request.body.output_compression).toBe(80)
    expect(request.body.n).toBe(2)
  })

  it('passes the Banana 3 native background only for an explicit selection', () => {
    const upstream = { endpoint: 'https://example.test', model: 'nano-banana-3-c', apiKey: 'key' }
    const build = background => buildGenerationRequestForModel('google.gemini-image', {
      prompt: 'logo', resolution: '4K', ratio: '3:4', background,
    }, upstream).body
    const output = build('transparent')
    expect(output.generationConfig.imageConfig).toEqual({ aspectRatio: '3:4', imageSize: '4K', background: 'TRANSPARENT' })
    expect(output.contents[0].parts[0].text).toBe('logo')
    expect(build('auto').generationConfig.imageConfig).not.toHaveProperty('background')
    expect(build('opaque').generationConfig.imageConfig.background).toBe('OPAQUE')
  })

  it("does not expose image controls from a text model", () => {
    const text = effectiveCapabilities({ id: 'chat-model', role: 'text' })
    expect(text.family).toBe('text')
    expect(text.controls.quality).toBeUndefined()
    expect(text.operations).toContain('chat')
  })

})
