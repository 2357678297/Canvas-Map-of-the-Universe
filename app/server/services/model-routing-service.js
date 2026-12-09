import fs from "fs";
import { createHash } from "crypto";
import { dirname, join } from "path";
import { normalizeVideoResolutionList } from "../../shared/video-pricing.js";
import { IMAGE_QUALITY_KEYS, QUALITY_KEY_ORDER } from "../../shared/image-quality-pricing.js";
import { defaultProtocolForCapability } from "../../shared/capability-protocol-defaults.js";
import {
  capabilitySummary,
  capabilityValidationErrors,
  effectiveCapabilities,
  inferCapabilityTemplateId,
  legacyParameterCapabilities,
  normalizeCapabilitySpec,
  validateModelRequest,
} from "../../shared/model-capability-schema.js";

import { modelProtocolPreset, discoveredModelProfile, suggestModelProtocolId, geminiPresetIdForProfile } from "../../shared/model-protocol-selection.js";

const SCHEMA_VERSION = 2;

export const MODEL_USAGE_SLOTS = Object.freeze({
  "prompt-node": "提示词节点",
  "edit-node": "编辑节点",
  "prompt-reasoning": "提示词推理节点",
  "lalang-chat": "浪浪对话 LLM",
  "canvas-generate": "画布生成",
});

const DEFAULT_USAGE_SLOTS_BY_PROFILE = Object.freeze({
  "image-generation": ["prompt-node", "edit-node", "canvas-generate"],
  "video-generation": ["prompt-node", "canvas-generate"],
  "text-generation": ["prompt-reasoning", "lalang-chat"],
  multimodal: ["prompt-node", "edit-node", "prompt-reasoning", "lalang-chat"],
  segmentation: ["edit-node"],
  "layer-decompose": ["edit-node"],
});

export function normalizeUsageSlots(value, profileId = "") {
  const requested = Array.isArray(value) ? value : [];
  const fallback = DEFAULT_USAGE_SLOTS_BY_PROFILE[canonicalProfileId(profileId)] || [];
  const source = requested.length ? requested : fallback;
  return [...new Set(source.map(item => String(item || "").trim()).filter(item => MODEL_USAGE_SLOTS[item]))];
}

export const MODEL_CAPABILITY_PROFILES = Object.freeze({
  "image-generation": {
    id: "image-generation",
    label: "图片生成",
    role: "generate",
    probeKind: "image-generation",
    operations: ["text-to-image", "image-to-image", "masked-edit"],
  },
  "video-generation": {
    id: "video-generation",
    label: "视频生成",
    role: "video-generate",
    probeKind: "video-generation",
    operations: ["text-to-video", "image-to-video", "reference-to-video"],
  },
  // 对话类模型只有两种：纯文本的「大语言模型」与能读图片/视频/PDF 的「多模态模型」。
  // 图片理解、视频理解、OCR 都是多模态模型的能力项（operation），不再作为并列分类。
  "text-generation": {
    id: "text-generation",
    label: "大语言模型",
    role: "text",
    probeKind: "text",
    operations: ["chat", "completion"],
  },
  "multimodal": {
    id: "multimodal",
    label: "多模态模型",
    role: "multimodal",
    probeKind: "media-understanding",
    operations: ["chat", "image-understanding", "video-understanding", "document-understanding", "ocr"],
  },
  segmentation: { id: "segmentation", label: "目标分割", role: "segment", probeKind: "segmentation", operations: ["segmentation"] },
  "layer-decompose": { id: "layer-decompose", label: "图层分解", role: "segment", probeKind: "layer-decompose", operations: ["layer-decompose"] },
});

/** 历史分类 → 现行分类：图片理解/视频理解/OCR/媒体理解统一并入多模态模型 */
const LEGACY_PROFILE_ALIASES = Object.freeze({
  vision: "multimodal",
  "video-understanding": "multimodal",
  ocr: "multimodal",
  "media-understanding": "multimodal",
});

export const SYSTEM_PROVIDER_PRESETS = Object.freeze({
  // ── 精简协议库（用户指定 2026-08-27）：仅保留 OpenAI 完整端口 + 视频接口 + 自定义载体 ──
  "openai-chat": { id: "openai-chat", label: "OpenAI Chat Completions", adapterId: "qwen-3.7-plus", defaultBaseUrl: "https://api.openai.com", authMode: "bearer", capabilityProfileIds: ["text-generation", "multimodal"], requestTemplate: { path: "/v1/chat/completions", body: { model: "$model", messages: "$messages", max_tokens: "$maxTokens", stream: "$stream", stream_options: { include_usage: true } } }, responseTemplate: { content: { path: "choices.0.message.content" }, sse: { contentPath: "choices.0.delta.content", doneMarker: "[DONE]" }, error: { path: "error.message" } } },
  "openai-images": { id: "openai-images", label: "OpenAI Images", adapterId: "gpt-image2", defaultBaseUrl: "https://api.openai.com", authMode: "bearer", capabilityProfileIds: ["image-generation"], operations: ["text-to-image", "image-to-image", "masked-edit"], requestTemplate: { path: "/v1/images/generations", body: { model: "$model", prompt: "$prompt", n: 1, size: "$size" } }, responseTemplate: { content: { path: "data" } } },
  // Gemini 官方 generateContent：请求形态与 OpenAI 完全不同，用 dialect 做形态转换（见 protocol-template-engine）
  "gemini-generate-content": { id: "gemini-generate-content", label: "Gemini 原生对话与理解", adapterId: "", defaultBaseUrl: "https://generativelanguage.googleapis.com", authMode: "googleApiKey", capabilityProfileIds: ["text-generation", "multimodal"], modelDiscoveryPath: "/v1beta/models", requestTemplate: { dialect: "gemini", path: "/v1beta/models/$model:generateContent", body: { model: "$model", messages: "$messages", temperature: "$temperature", maxTokens: "$maxTokens" } }, responseTemplate: { content: { path: "candidates.0.content.parts" }, sse: { contentPath: "candidates.0.content.parts" }, error: { path: "error.message" } } },
  "gemini-images": { id: "gemini-images", label: "Gemini 原生图片", adapterId: "google.gemini-image", defaultBaseUrl: "https://generativelanguage.googleapis.com", authMode: "googleApiKey", capabilityProfileIds: ["image-generation"], operations: ["text-to-image", "image-to-image", "masked-edit"], modelDiscoveryPath: "/v1beta/models", requestTemplate: { path: "/v1beta/models/$model:generateContent", body: { contents: "$extra.contents", generationConfig: "$extra.generationConfig" } }, responseTemplate: { content: { path: "candidates.0.content.parts" }, error: { path: "error.message" } } },
  "walangx-video-generations": { id: "walangx-video-generations", label: "WalAngX 视频生成", adapterId: "walangx-video", defaultBaseUrl: "https://api.walangx.cn/v1", authMode: "bearer", capabilityProfileIds: ["video-generation"], requestTemplate: { path: "/v1/videos", body: { model: "$model", prompt: "$prompt", aspectRatio: "$aspectRatio", resolution: "$resolution", duration: "$duration" } }, responseTemplate: { sse: { contentPath: "data" } } },
  "custom-json": { id: "custom-json", label: "自定义 JSON（模板引擎）", adapterId: "", defaultBaseUrl: "", authMode: "bearer", capabilityProfileIds: Object.keys(MODEL_CAPABILITY_PROFILES), requestTemplate: { path: "/v1/chat/completions", body: { model: "$model", messages: "$messages" } }, responseTemplate: { content: { path: "choices.0.message.content" }, sse: { contentPath: "choices.0.delta.content", doneMarker: "[DONE]" }, error: { path: "error.message" } } },
  "custom-multipart": { id: "custom-multipart", label: "自定义 Multipart", adapterId: "", defaultBaseUrl: "", authMode: "bearer", capabilityProfileIds: ["image-generation", "ocr", "segmentation", "layer-decompose"] },
  "custom-async-task": { id: "custom-async-task", label: "自定义异步任务", adapterId: "", defaultBaseUrl: "", authMode: "bearer", capabilityProfileIds: ["image-generation", "video-generation"] },
  "velapi-images": { id: "velapi-images", label: "VelAPI 图片", adapterId: "velapi-images", defaultBaseUrl: "https://api.velapi.cc", authMode: "bearer", capabilityProfileIds: ["image-generation"], modelDiscoveryPath: "/v1/models" },
  "velapi-video-generations": { id: "velapi-video-generations", label: "VelAPI 视频", adapterId: "velapi-video-generations", defaultBaseUrl: "https://api.velapi.cc", authMode: "bearer", capabilityProfileIds: ["video-generation"], modelDiscoveryPath: "/v1/models" },
});

/**
 * 请求模板解析（协议来源优先级）：
 *   1. 协议覆盖 requestTemplate —— 该模型自定义了完整请求模板
 *   2. 供应商协议 preset.requestTemplate + 模型级端口覆盖 requestPath
 *   3. 供应商协议 preset.requestTemplate
 * requestPath 只替换端口（path），body 字段映射仍沿用供应商协议。
 */
export function resolveRequestTemplate(connection = {}, preset = {}) {
  if (connection.requestTemplate && typeof connection.requestTemplate === "object") return connection.requestTemplate;
  const base = preset.requestTemplate && typeof preset.requestTemplate === "object" ? preset.requestTemplate : undefined;
  const overridePath = String(connection.requestPath || "").trim();
  // 供应商协议没有 JSON 模板（适配器自带协议）时不合成空模板，端口由适配器读取 requestPath
  if (!overridePath || !base) return base;
  return { ...base, path: overridePath };
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJson(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temp, file);
}

// 多文件原子写：先写全部临时文件，全部就绪后再逐一 rename，避免出现半状态。
function writeJsonStaged(writes) {
  const temps = [];
  try {
    for (const item of writes) {
      fs.mkdirSync(dirname(item.file), { recursive: true });
      const temp = `${item.file}.${process.pid}.${Date.now()}.${temps.length}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(item.value, null, 2), "utf8");
      temps.push({ temp, target: item.file });
    }
    for (const entry of temps) fs.renameSync(entry.temp, entry.target);
  } catch (error) {
    for (const entry of temps) {
      try { fs.unlinkSync(entry.temp); } catch { /* noop */ }
    }
    throw error;
  }
}

function cleanId(value) {
  // Provider model IDs may contain a namespace slash (for example
  // `leonardo/flux-3-video`). Keep it intact so a save updates the same
  // connection instead of silently creating a hyphenated duplicate.
  return String(value || "").trim().replace(/[^a-zA-Z0-9._:\/-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

export function buildImportedChannelModelId(sourceConnectionId, upstreamModel) {
  const readable = cleanId(`${sourceConnectionId}-${upstreamModel}`).replace(/\/+/g, "-").slice(0, 100) || "imported-model";
  const digest = createHash("sha256").update(`${sourceConnectionId}\0${upstreamModel}`).digest("hex").slice(0, 12);
  return `${readable}-${digest}`;
}

function mergeChannelModel(resourceStore = {}, channelModel = {}, normalizeModel) {
  const channel = resourceStore.channels?.[channelModel.channelId];
  if (!channel) return null;
  channelModel = normalizeModel(channelModel, channel);
  const ready = Boolean(channel.endpoint && channelModel.upstreamModel);
  return {
    ...channel,
    ...channelModel,
    id: channelModel.id,
    channelId: channel.id,
    channelLabel: channel.label || channel.id,
    presetId: channelModel.protocolPresetId || channel.presetId,
    adapterId: channelModel.adapterId || (channelModel.protocolPresetId && channelModel.protocolPresetId !== channel.presetId ? "" : channel.adapterId),
    requestTemplate: channelModel.requestTemplate || (!channelModel.protocolPresetId || channelModel.protocolPresetId === channel.presetId ? channel.requestTemplate : undefined),
    responseTemplate: channelModel.responseTemplate || (!channelModel.protocolPresetId || channelModel.protocolPresetId === channel.presetId ? channel.responseTemplate : undefined),
    enabled: channel.enabled !== false && channelModel.enabled === true,
    configurationStatus: ready ? channelModel.configurationStatus === "unassigned" ? "unassigned" : "ready" : "draft",
    channelEnabled: channel.enabled !== false,
    channelConfigurationStatus: channel.configurationStatus,
  };
}

const MODEL_ID_ALIASES = Object.freeze({
  // These historical public IDs still exist in persisted canvas cards and
  // must resolve to the current image2 route owner.
  "gpt-image2": "image2",
  "gpt-image-2": "image2",
  "poyo-gpt-image2": "image2",
  "happyhorse-1.1": "happy-horse-1.1",
  "happyhorse-1.1-t2v": "happy-horse-1.1",
  "happyhorse-1.1-i2v": "happy-horse-1.1",
  "happyhorse-1.1-r2v": "happy-horse-1.1",
});

function canonicalPublicModelId(modelId) {
  const key = String(modelId || "").trim();
  if (!key) return key;
  return MODEL_ID_ALIASES[key] || MODEL_ID_ALIASES[key.toLowerCase()] || key;
}

function normalizeQualityList(value) {
  if (!Array.isArray(value)) return [];
  // 档位以声明为准：不再裁剪到默认三档，auto / xhigh / max 同样透传
  return [...new Set(value.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean))];
}

function qualityValuesFromCapabilities(capabilities = {}, fallback = []) {
  const quality = capabilities && typeof capabilities === "object" && !Array.isArray(capabilities)
    ? capabilities.quality
    : null;
  return normalizeQualityList(quality?.values ?? quality?.options ?? fallback);
}

function normalizeParameterCapabilities(input, fallback = {}) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const previous = fallback && typeof fallback === "object" && !Array.isArray(fallback) ? fallback : {};
  const next = { ...previous, ...source };
  const qualities = qualityValuesFromCapabilities(source, qualityValuesFromCapabilities(previous));
  if (qualities.length) next.quality = { ...(previous.quality || {}), ...(source.quality || {}), type: "enum", values: qualities };
  else delete next.quality;
  return Object.keys(next).length ? next : null;
}

/** 把历史分类 ID 归一化到现行分类（图片理解/视频理解/OCR/媒体理解 → 多模态模型） */
export function canonicalProfileId(profileId = "") {
  const key = String(profileId || "").trim();
  if (MODEL_CAPABILITY_PROFILES[key]) return key;
  return LEGACY_PROFILE_ALIASES[key] || key;
}

/** 取现行分类定义；历史 ID 自动落到对应现行分类 */
export function profileFor(profileId = "") {
  return MODEL_CAPABILITY_PROFILES[canonicalProfileId(profileId)] || null;
}

function capabilityFamilyForProfile(profileId = "") {
  const id = canonicalProfileId(profileId);
  if (id === "video-generation") return "video";
  if (id === "text-generation") return "text";
  if (id === "multimodal") return "multimodal";
  return "image";
}

function capabilityRoleForProfile(profileId = "") {
  const profile = profileFor(profileId);
  if (profile?.role) return profile.role;
  const family = capabilityFamilyForProfile(profileId);
  return family === "video" ? "video-generate" : family === "text" ? "text" : family === "multimodal" ? "multimodal" : "generate";
}

/** 协议与模型类型不兼容时的可操作提示：说明是哪个协议、哪个类型，以及该协议支持哪些类型 */
function incompatibleProfileMessage(presetId, preset = {}, capabilityProfileId = "") {
  const supported = (preset.capabilityProfileIds || [])
    .map(id => MODEL_CAPABILITY_PROFILES[id]?.label || id)
    .filter(Boolean)
    .join("、") || "无";
  const current = profileFor(capabilityProfileId)?.label || capabilityProfileId;
  return `渠道协议「${preset.label || presetId}」不支持模型类型「${current}」，该协议仅支持：${supported}`;
}

/**
 * 协议实际请求端口：管理端按端点识别协议，这里给出各协议真实使用的路径。
 * 与适配器实现保持一致（视频链路的协议端口表见 utils/video-model-runtime.js）。
 */
const PROTOCOL_ENDPOINT_PATHS = Object.freeze({
  "openai-chat": "/v1/chat/completions",
  "openai-images": "/v1/images/generations",
  "gemini-generate-content": "/v1beta/models/{model}:generateContent",
  "gemini-images": "/v1beta/models/{model}:generateContent",
  "custom-json": "/v1/chat/completions",
  "walangx-video-generations": "/v1/video/generations",
  "velapi-images": "/v1/images/generations",
  "velapi-video-generations": "/v1/video/generations",
});

/** 协议端口：真实端口映射 → 协议自带请求模板 → 该协议首个能力分类的默认协议端口 */
function protocolEndpointPath(preset = {}) {
  const mapped = PROTOCOL_ENDPOINT_PATHS[String(preset?.id || "")];
  if (mapped) return mapped;
  const template = String(preset?.requestTemplate?.path || "").trim();
  if (template) return template;
  const profileIds = Array.isArray(preset?.capabilityProfileIds) ? preset.capabilityProfileIds : [];
  const profileId = String(profileIds[0] || "").trim();
  if (profileId) return String(defaultProtocolForCapability(profileId).requestTemplate?.path || "").trim();
  return "";
}

/** OpenAI 兼容官方标准协议：同端点重复时保留它们 */
const OPENAI_STANDARD_PRESET_IDS = Object.freeze(["openai-chat", "openai-images"]);

function adapterForCapabilityTemplate(templateId = "") {
  return ({
    "openai.gpt-image": "openai.gpt-image",
    "google.nano-banana": "google.nano-banana",
    "volcengine.seedream": "volcengine.seedream",
    "volcengine.seedance": "volcengine.seedance",
    "velapi.image": "velapi.image",
    "velapi.video": "velapi-video-generations",
  })[String(templateId || "").trim()] || "";
}

function importedModelDefaults(source = {}, upstreamModel = "") {
  const value = String(upstreamModel || "").toLowerCase();
  const endpoint = String(source.endpoint || "");
  const isVelApi = /(^|\/\/)(api\.)?velapi\.cc(?:[/:]|$)/i.test(endpoint);
  const isVideo = /video|seedance|veo|kling|hailuo|wan[-_ ]?\d|sora|luma|runway|happy[-_ ]?horse|grok[-_ ]?imagine[-_ ]?video/.test(value);
  const profileId = discoveredModelProfile(upstreamModel, source.defaultCapabilityProfileId);
  const family = capabilityFamilyForProfile(profileId);
  const role = capabilityRoleForProfile(profileId);
  const templateId = isVelApi && ["image", "video"].includes(family)
    ? (isVideo ? "velapi.video" : "velapi.image")
    : inferCapabilityTemplateId({
        modelId: upstreamModel,
        upstreamModel,
        adapterId: source.adapterId,
        protocol: source.presetId,
        role,
        family,
      });
  const adapterId = ["text", "multimodal"].includes(family) ? "" : source.adapterId || (isVelApi ? (isVideo ? "velapi-video-generations" : "velapi-images") : "");
  const capabilitySpec = normalizeCapabilitySpec({}, { templateId, family, role, profileId });
  return {
    adapterId,
    capabilityProfileId: profileId,
    capabilitySpec: { ...capabilitySpec, capabilityStatus: "unconfigured", capabilitySource: "discovery", requiresReview: true },
    capabilityStatus: "unconfigured",
    capabilitySource: "discovery",
    requiresReview: true,
  };
}

function normalizedCapabilities(model = {}, options = {}) {
  const source = model && typeof model === "object" ? model : {};
  const profileId = options.profileId || source.capabilityProfileId || "";
  const role = options.role || source.role || capabilityRoleForProfile(profileId);
  return effectiveCapabilities({
    ...source,
    id: options.modelId || source.id,
    role,
    capabilityProfileId: profileId,
    capabilitySpec: source.capabilitySpec || source.capabilities,
  });
}

function capabilityState(model = {}, options = {}) {
  const spec = normalizedCapabilities(model, options);
  const errors = capabilityValidationErrors(spec);
  return {
    ...spec,
    summary: capabilitySummary(spec),
    capabilityStatus: model.capabilityStatus || (model.capabilitySpec ? "declared" : "legacy"),
    capabilitySource: model.capabilitySource || (model.capabilitySpec ? "manual" : "legacy"),
    requiresReview: model.requiresReview === true || model.capabilityStatus === "unconfigured",
    validationErrors: errors,
  };
}

function qualityCapabilitiesFor(connection = {}, member = {}) {
  // 能力声明是档位真源：parameterCapabilities 里存的可能是早期归一化后的旧值
  const declared = connection?.capabilitySpec?.controls?.quality;
  const declaredQualities = declared && declared.enabled !== false && Array.isArray(declared.values)
    ? normalizeQualityList(declared.values)
    : [];
  const connectionQualities = declaredQualities.length
    ? declaredQualities
    : qualityValuesFromCapabilities(connection.parameterCapabilities);
  const memberQualities = normalizeQualityList(member.constraints?.qualities);
  if (connectionQualities.length && memberQualities.length) {
    return connectionQualities.filter((key) => memberQualities.includes(key));
  }
  // 路由成员约束只能收窄供应商已经声明的能力，不能在供应商未确认时
  // 反向授予 Medium/High。否则前端会显示可用，实际请求却没有可靠线路。
  return connectionQualities;
}

function constraintsMatch(constraints = {}, request = {}) {
  const includes = (key, value) => !Array.isArray(constraints[key]) || !constraints[key].length || !value || constraints[key].map(String).includes(String(value));
  if (!includes("operations", request.operation)) return false;
  if (!includes("resolutions", request.resolution)) return false;
  if (!includes("qualities", request.quality)) return false;
  if (!includes("ratios", request.ratio)) return false;
  const duration = Number(request.duration || 0);
  if (duration && Number(constraints.durationMin || 0) && duration < Number(constraints.durationMin)) return false;
  if (duration && Number(constraints.durationMax || 0) && duration > Number(constraints.durationMax)) return false;
  const refImages = Number(request.referenceImageCount || 0);
  if (Number.isFinite(Number(constraints.maxReferenceImages)) && refImages > Number(constraints.maxReferenceImages)) return false;
  const refVideos = Number(request.referenceVideoCount || 0);
  if (Number.isFinite(Number(constraints.maxReferenceVideos)) && refVideos > Number(constraints.maxReferenceVideos)) return false;
  return true;
}

function publicConnection(connection = {}) {
  return {
    ...connection,
    apiKey: connection.apiKey ? "***" : "",
    credentialConfigured: Boolean(connection.apiKey),
    endpointConfigured: Boolean(connection.endpoint),
  };
}

function normalizeConnectionVideoCapabilities(input = {}, fallback = {}) {
  const source = input && typeof input === "object" ? input : {};
  const previous = fallback && typeof fallback === "object" ? fallback : {};
  const resolutions = normalizeVideoResolutionList(source.resolutions, previous.resolutions || []);
  const ratios = Array.isArray(source.ratios)
    ? [...new Set(source.ratios.map(value => String(value || "").trim()).filter(Boolean))]
    : Array.isArray(previous.ratios) ? previous.ratios : [];
  const durationOptionsSource = Array.isArray(source.durationOptions) ? source.durationOptions : previous.durationOptions;
  const durationOptions = Array.isArray(durationOptionsSource)
    ? [...new Set(durationOptionsSource.map(Number).filter(value => Number.isFinite(value) && value >= 1 && value <= 60).map(Math.round))].sort((left, right) => left - right)
    : [];
  const referenceLimits = {};
  for (const key of ["minReferenceImages", "maxReferenceImages", "maxReferenceVideos"]) {
    if (source[key] === undefined && previous[key] === undefined) continue;
    const value = Number(source[key] ?? previous[key]);
    referenceLimits[key] = Math.max(0, Number.isFinite(value) ? Math.round(value) : 0);
  }
  const hasDuration = ["durationMin", "durationMax", "durationStep"]
    .some(key => (source[key] !== undefined && source[key] !== "") || (previous[key] !== undefined && previous[key] !== ""));
  if (!hasDuration && !durationOptions.length) return { ...previous, ...source, resolutions, ratios, ...referenceLimits };
  const rawMin = Number(source.durationMin ?? previous.durationMin ?? durationOptions[0] ?? 1);
  const rawMax = Number(source.durationMax ?? previous.durationMax ?? durationOptions.at(-1) ?? 15);
  const durationMin = Math.min(60, Math.max(1, Number.isFinite(rawMin) ? Math.round(rawMin) : 1));
  const durationMax = Math.max(durationMin, Math.min(60, Number.isFinite(rawMax) ? Math.round(rawMax) : 15));
  const rawStep = Number(source.durationStep ?? previous.durationStep ?? 1);
  const durationStep = Math.min(durationMax - durationMin || 1, Math.max(1, Number.isFinite(rawStep) ? Math.round(rawStep) : 1));
  return { ...previous, ...source, resolutions, ratios, ...referenceLimits, durationMin, durationMax, durationStep, ...(durationOptions.length ? { durationOptions } : {}) };
}

function videoCapabilitiesForRuntime(connection = {}) {
  const declaredSpec = connection.capabilitySpec || connection.capabilities;
  if (!declaredSpec && !connection.parameterCapabilities) return {};
  if (declaredSpec) {
    const spec = normalizedCapabilities(connection, { profileId: connection.capabilityProfileId, role: "video-generate" });
    const outputs = spec.outputs || {};
    const inputs = spec.inputs || {};
    const controls = spec.controls || {};
    const duration = outputs.duration || {};
    const ratio = outputs.ratio || {};
    const resolution = outputs.resolution || {};
    const references = inputs.referenceImages || {};
    const videos = inputs.referenceVideos || {};
    return {
      resolutions: Array.isArray(resolution.values) ? resolution.values.map(String) : [],
      ratios: Array.isArray(ratio.values) ? ratio.values.map(String) : [],
      ...(duration.min !== undefined ? { durationMin: Number(duration.min) } : {}),
      ...(duration.max !== undefined ? { durationMax: Number(duration.max) } : {}),
      ...(duration.step !== undefined ? { durationStep: Number(duration.step) } : {}),
      ...(Array.isArray(duration.options) && duration.options.length ? { durationOptions: duration.options.map(Number).filter(Number.isFinite) } : {}),
      maxReferenceImages: references.enabled === false ? 0 : Math.max(0, Number(references.max || 0)),
      maxReferenceVideos: videos.enabled === false ? 0 : Math.max(0, Number(videos.max || 0)),
      ratioMode: ratio.ratioMode || "select",
      supportsAudio: controls.generateAudio?.enabled === true,
      supportsSeed: controls.seed?.enabled === true,
      supportsWatermark: controls.watermark?.enabled === true,
      supportsCameraFixed: controls.cameraFixed?.enabled === true,
      supportsReturnLastFrame: controls.returnLastFrame?.enabled === true,
    };
  }
  const parameters = connection.parameterCapabilities;
  const values = (name) => {
    const item = parameters?.[name];
    return Array.isArray(item) ? item : item?.values || item?.options || [];
  };
  const number = (name, key) => {
    const value = parameters?.[name]?.[key];
    return value === undefined || value === "" ? undefined : Number(value);
  };
  const duration = parameters?.duration || {};
  const referenceImageCount = parameters?.referenceImageCount || {};
  const referenceVideoCount = parameters?.referenceVideoCount || {};
  return {
    resolutions: normalizeVideoResolutionList(values("resolution"), []),
    ratios: [...new Set(values("ratio").map(value => String(value || "").trim()).filter(Boolean))],
    ...(number("duration", "min") !== undefined ? { durationMin: number("duration", "min") } : {}),
    ...(number("duration", "max") !== undefined ? { durationMax: number("duration", "max") } : {}),
    ...(number("duration", "step") !== undefined ? { durationStep: number("duration", "step") } : {}),
    ...(Array.isArray(duration.options) ? { durationOptions: duration.options.map(Number).filter(Number.isFinite) } : {}),
    maxReferenceImages: Math.max(0, Number(referenceImageCount.max ?? 0)),
    maxReferenceVideos: Math.max(0, Number(referenceVideoCount.max ?? 0)),
  };
}

function hasExplicitVideoCapabilities(connection = {}) {
  if (connection.capabilityStatus === "unconfigured" || connection.requiresReview === true) return false;
  const capabilities = videoCapabilitiesForRuntime(connection);
  if (!capabilities || typeof capabilities !== "object") return false;
  const hasDuration = (Array.isArray(capabilities.durationOptions) && capabilities.durationOptions.length)
    || (Number.isFinite(Number(capabilities.durationMin)) && Number.isFinite(Number(capabilities.durationMax)));
  const hasRatio = capabilities.ratioMode === "source"
    || (Array.isArray(capabilities.ratios) && capabilities.ratios.length > 0);
  return Array.isArray(capabilities.resolutions) && capabilities.resolutions.length > 0 && hasRatio && hasDuration;
}

function videoCapabilitiesMatch(connection = {}, request = {}) {
  const capabilities = videoCapabilitiesForRuntime(connection);
  if (!hasExplicitVideoCapabilities(connection)) return false;
  const includes = (values, value) => !value || !Array.isArray(values) || !values.length || values.map(String).includes(String(value));
  if (!includes(capabilities.resolutions, request.resolution)) return false;
  if (capabilities.ratioMode !== "source" && !includes(capabilities.ratios, request.ratio)) return false;
  const duration = Number(request.duration || 0);
  if (duration && Number.isFinite(Number(capabilities.durationMin)) && duration < Number(capabilities.durationMin)) return false;
  if (duration && Number.isFinite(Number(capabilities.durationMax)) && duration > Number(capabilities.durationMax)) return false;
  if (duration && Array.isArray(capabilities.durationOptions) && capabilities.durationOptions.length
    && !capabilities.durationOptions.map(Number).includes(duration)) return false;
  const referenceImages = Number(request.referenceImageCount || 0);
  const referenceVideos = Number(request.referenceVideoCount || 0);
  if (referenceImages > Number(capabilities.maxReferenceImages || 0)) return false;
  if (referenceVideos > Number(capabilities.maxReferenceVideos || 0)) return false;
  return true;
}

export function createModelRoutingService({ dataDir, getModelStore, modelsFile = join(dataDir, "models.json"), validatePricing = null }) {
  const connectionsFile = join(dataDir, "provider-connections.json");
  const routesFile = join(dataDir, "route-groups.json");
  const customPresetsFile = join(dataDir, "provider-presets.json");

  function stores() {
    return {
      connections: readJson(connectionsFile, { schemaVersion: SCHEMA_VERSION, channels: {}, channelModels: {} }),
      routes: readJson(routesFile, { schemaVersion: SCHEMA_VERSION, bindings: {}, groups: {} }),
      customPresets: readJson(customPresetsFile, { schemaVersion: SCHEMA_VERSION, presets: {}, deletedSystemPresetIds: [] }),
    };
  }

  function connectionRouteOwnership(connectionId, routeStore = stores().routes) {
    const key = cleanId(connectionId);
    const memberGroups = Object.values(routeStore.groups || {}).filter(group =>
      (group?.members || []).some(member => member.channelModelId === key));
    const publicBindings = Object.entries(routeStore.bindings || {})
      .filter(([, binding]) => binding?.mode === "direct" && binding.channelModelId === key)
      .map(([publicModelId]) => publicModelId);
    return { memberGroups, publicBindings };
  }

  function presets() {
    const data = stores().customPresets;
    const deleted = new Set((Array.isArray(data.deletedSystemPresetIds) ? data.deletedSystemPresetIds : [])
      .map(cleanId)
      .filter(id => SYSTEM_PROVIDER_PRESETS[id]));
    const custom = Object.fromEntries(Object.entries(data.presets || {}).filter(([id]) => !SYSTEM_PROVIDER_PRESETS[id]));
    const system = Object.fromEntries(Object.entries(SYSTEM_PROVIDER_PRESETS).filter(([id]) => !deleted.has(id)));
    return { ...custom, ...system };
  }

  function normalizeGeminiModel(model, channel) {
    const selected = model.protocolPresetId || channel?.presetId;
    const compatible = geminiPresetIdForProfile(selected, model.capabilityProfileId);
    if (compatible === selected) return model;
    const preset = presets()[compatible];
    return preset ? { ...model, protocolPresetId: preset.id, adapterId: preset.adapterId } : model;
  }

  function mergedConnection(resourceStore, channelModel) {
    return mergeChannelModel(resourceStore, channelModel, normalizeGeminiModel);
  }

  function derivedConnections(resourceStore) {
    return Object.fromEntries(Object.values(resourceStore.channelModels || {})
      .map(model => [model.id, mergedConnection(resourceStore, model)])
      .filter(([, connection]) => connection));
  }

  /**
   * 展示用协议列表：同一端口的系统预设只保留一条，避免出现同端点重复选项。
   * 保留优先级：OpenAI 兼容官方标准 → 当前渠道正在引用的协议 → 定义顺序靠前者。
   * 自定义协议始终可见；服务端校验与既有渠道解析仍使用完整协议表，被折叠的协议随时可以放回列表。
   */
  function displayPresets() {
    const all = presets();
    const usedPresetIds = new Set(Object.values(stores().connections.channels || {}).map(channel => String(channel?.presetId || "")));
    const rank = preset => (OPENAI_STANDARD_PRESET_IDS.includes(preset.id) ? 0 : usedPresetIds.has(preset.id) ? 1 : 2);
    const winnerByEndpoint = new Map();
    for (const preset of Object.values(all)) {
      if (!SYSTEM_PROVIDER_PRESETS[preset.id]) continue;
      const path = protocolEndpointPath(preset);
      const endpoint = path && (preset.id === 'gemini-images' ? `${path}|image-generation` : path);
      if (!endpoint) continue;
      const current = winnerByEndpoint.get(endpoint);
      if (!current || rank(preset) < rank(current)) winnerByEndpoint.set(endpoint, preset);
    }
    const keptSystemIds = new Set([...winnerByEndpoint.values()].map(preset => preset.id));
    return Object.values(all).filter(preset => !SYSTEM_PROVIDER_PRESETS[preset.id] || keptSystemIds.has(preset.id));
  }

  function savePreset(input = {}) {
    const data = stores().customPresets;
    const id = cleanId(input.id);
    if (!id) throw new Error("协议 ID 不能为空");
    if (SYSTEM_PROVIDER_PRESETS[id]) throw new Error("系统协议只读，请先复制为自定义协议");
    const previous = data.presets?.[id] || {};
    const capabilityProfileIds = Array.isArray(input.capabilityProfileIds)
      ? [...new Set(input.capabilityProfileIds.map(value => canonicalProfileId(value)).filter(value => MODEL_CAPABILITY_PROFILES[value]))]
      : previous.capabilityProfileIds || [];
    if (!capabilityProfileIds.length) throw new Error("自定义协议至少需要一个模型能力分类");
    const authMode = String(input.authMode ?? previous.authMode ?? "bearer");
    if (!["bearer", "xApiKey", "query", "none"].includes(authMode)) throw new Error("协议鉴权模式不受支持");
      const next = {
      id,
      label: String(input.label ?? previous.label ?? id).trim() || id,
      adapterId: String(input.adapterId ?? previous.adapterId ?? "").trim(),
      defaultBaseUrl: String(input.defaultBaseUrl ?? previous.defaultBaseUrl ?? "").trim().replace(/\/+$/, ""),
      authMode,
      capabilityProfileIds,
      modelDiscoveryPath: String(input.modelDiscoveryPath ?? previous.modelDiscoveryPath ?? "").trim(),
      // sub2api 式协议模板：请求字段映射 + 响应提取（此前 requestSchema/responseSchema 零消费，现由 protocol-template-engine 驱动）
      requestTemplate: input.requestTemplate && typeof input.requestTemplate === "object"
        ? input.requestTemplate
        : previous.requestTemplate || undefined,
      responseTemplate: input.responseTemplate && typeof input.responseTemplate === "object"
        ? input.responseTemplate
        : previous.responseTemplate || undefined,
      updatedAt: new Date().toISOString(),
    };
    data.presets ||= {};
    data.presets[id] = next;
    writeJson(customPresetsFile, data);
    return { ...next, system: false };
  }

  function deletePreset(id) {
    const key = cleanId(id);
    const all = stores();
    const isSystem = Boolean(SYSTEM_PROVIDER_PRESETS[key]);
    const isCustom = Boolean(all.customPresets.presets?.[key]) && !isSystem;
    if (!isSystem && !isCustom) throw new Error("协议不存在");
    const dependencies = Object.values(all.connections.channels || {})
      .filter(channel => channel.presetId === key)
      .map(channel => channel.id);
    const modelDependencies = Object.values(all.connections.channelModels || {}).filter(model => model.protocolPresetId === key).map(model => model.id);
    if (dependencies.length || modelDependencies.length) throw new Error(`协议仍被供应商渠道或模型引用：${[...dependencies, ...modelDependencies].join("、")}`);
    if (isSystem) {
      const deleted = (Array.isArray(all.customPresets.deletedSystemPresetIds) ? all.customPresets.deletedSystemPresetIds : [])
        .map(cleanId)
        .filter(item => SYSTEM_PROVIDER_PRESETS[item]);
      all.customPresets.deletedSystemPresetIds = [...new Set([...deleted, key])];
      if (all.customPresets.presets?.[key]) delete all.customPresets.presets[key];
    } else {
      delete all.customPresets.presets[key];
    }
    writeJson(customPresetsFile, all.customPresets);
    return { id: key, system: isSystem, permanent: isSystem };
  }

  function connectionForServer(id) {
    const resourceStore = stores().connections;
    const key = cleanId(id);
    const connection = mergedConnection(resourceStore, resourceStore.channelModels?.[key]);
    return connection ? { ...connection } : null;
  }

  function channelForServer(id) {
    const channel = stores().connections.channels?.[cleanId(id)];
    return channel ? { ...channel } : null;
  }

  function listAdmin() {
    const { connections, routes } = stores();
    const merged = derivedConnections(connections);
    return {
      capabilityProfiles: Object.values(MODEL_CAPABILITY_PROFILES),
      presets: displayPresets().map(item => ({ ...item, system: Boolean(SYSTEM_PROVIDER_PRESETS[item.id]), endpointPath: protocolEndpointPath(item) })),
      channels: Object.values(connections.channels || {}).map(publicConnection),
      channelModels: Object.values(connections.channelModels || {}).map(channelModel => {
        channelModel = normalizeGeminiModel(channelModel, connections.channels?.[channelModel.channelId]);
        const capability = capabilityState(channelModel, { modelId: channelModel.id, profileId: channelModel.capabilityProfileId, role: capabilityRoleForProfile(channelModel.capabilityProfileId) });
        return { ...channelModel, capabilitySpec: capability, capabilitySummary: capability.summary, capabilityStatus: capability.capabilityStatus, capabilitySource: capability.capabilitySource, requiresReview: capability.requiresReview };
      }),
      connections: Object.values(merged).map(publicConnection),
      routeGroups: Object.values(routes.groups || {}),
      bindings: routes.bindings || {},
    };
  }

  /** 一卡一key：返回渠道密钥的脱敏形式（前 6 后 4），完整密钥永不出服务端 */
  function maskedApiKeyForChannel(id) {
    const key = String(stores().connections.channels?.[cleanId(id)]?.apiKey || "").trim();
    if (!key) return "";
    if (key.length <= 8) return `${key.slice(0, 2)}…`;
    return `${key.slice(0, 6)}…${key.slice(-4)}`;
  }

  function saveConnection(input = {}) {
    const data = stores().connections;
    const id = cleanId(input.id);
    if (!id) throw new Error("供应商连接 ID 不能为空");
    const previous = data.channels[id] || {};
    const presetId = String(input.presetId ?? previous.presetId ?? "custom-json");
    const preset = presets()[presetId];
    if (!preset) throw new Error("协议预设不存在");
    const capabilityProfileId = canonicalProfileId(String(input.capabilityProfileId ?? previous.capabilityProfileId ?? "image-generation"));
    if (!MODEL_CAPABILITY_PROFILES[capabilityProfileId]) throw new Error("模型档案不存在");
    if (!preset.capabilityProfileIds.includes(capabilityProfileId)) {
      const compatibleId = geminiPresetIdForProfile(presetId, capabilityProfileId);
      const legacyGeminiChannel = presetId === previous.presetId
        && capabilityProfileId === previous.defaultCapabilityProfileId
        && presets()[compatibleId]?.capabilityProfileIds.includes(capabilityProfileId);
      if (!legacyGeminiChannel) throw new Error(incompatibleProfileMessage(presetId, preset, capabilityProfileId));
    }
    const endpoint = String(input.endpoint ?? previous.endpoint ?? preset.defaultBaseUrl ?? "").trim().replace(/\/+$/, "");
    const apiKey = input.apiKey && input.apiKey !== "***" ? String(input.apiKey) : String(previous.apiKey || "");
    const ready = Boolean(endpoint);
    if (input.enabled === true && !ready) throw new Error("启用渠道前必须配置接口地址");
    const presetChanged = Boolean(previous.presetId && previous.presetId !== presetId);
    const reviewProvided = Object.prototype.hasOwnProperty.call(input, "requiresReview");
    const next = {
      ...previous,
      ...input,
      id,
      label: String(input.label ?? previous.label ?? id).trim() || id,
      presetId,
      adapterId: String(input.adapterId ?? (presetChanged ? preset.adapterId : previous.adapterId) ?? preset.adapterId ?? ""),
      defaultCapabilityProfileId: capabilityProfileId,
      endpoint,
      apiKey,
      authMode: String(input.authMode ?? previous.authMode ?? preset.authMode ?? "bearer"),
      enabled: ready && (input.enabled ?? previous.enabled ?? false) === true,
      configurationStatus: ready ? "ready" : "draft",
      managedBy: "routing",
      updatedAt: new Date().toISOString(),
    };
    delete next.upstreamModel;
    delete next.capabilityProfileId;
    delete next.publicationMode;
    delete next.videoCapabilities;
    delete next.supportedQualities;
    data.channels[id] = next;
    let channelModel = data.channelModels[id] || null;
    if (input.upstreamModel !== undefined || channelModel) {
      const upstreamModel = String(input.upstreamModel ?? channelModel?.upstreamModel ?? "").trim();
      if (Object.prototype.hasOwnProperty.call(input, "videoCapabilities")
        || Object.prototype.hasOwnProperty.call(input, "supportedQualities")
        || Object.prototype.hasOwnProperty.call(input, "supportedResolutions")) {
        throw new Error("渠道模型能力必须通过 parameterCapabilities 保存");
      }
      const capabilityInput = input.capabilitySpec || input.capabilities || channelModel?.capabilitySpec || null;
      const capabilitySpec = normalizeCapabilitySpec(capabilityInput || {}, {
        modelId: id,
        upstreamModel,
        adapterId: input.adapterId || channelModel?.adapterId,
        protocol: input.protocol || channelModel?.protocol || presetId,
        profileId: capabilityProfileId,
        role: capabilityRoleForProfile(capabilityProfileId),
        family: capabilityFamilyForProfile(capabilityProfileId),
      });
      const capabilityErrors = capabilityValidationErrors(capabilitySpec);
      if (capabilityErrors.length) throw new Error(`能力配置无效：${capabilityErrors[0].message}`);
      const capabilityAdapterId = String(input.adapterId || channelModel?.adapterId || adapterForCapabilityTemplate(capabilitySpec.templateId));
      const modelCapabilityStatus = String(input.capabilityStatus || channelModel?.capabilityStatus || "unconfigured");
      const modelCapabilitySource = String(input.capabilitySource || channelModel?.capabilitySource || (capabilityInput ? "manual" : "discovery"));
      const parameterCapabilities = normalizeParameterCapabilities(
        { ...(input.parameterCapabilities || {}), ...legacyParameterCapabilities(capabilitySpec) },
        channelModel?.parameterCapabilities || {},
      );
      if (input.enabled === true && !upstreamModel) throw new Error("启用渠道模型前必须配置上游模型 ID");
      channelModel = {
        ...(channelModel || {}),
        id,
        channelId: id,
        label: String(input.modelLabel ?? channelModel?.label ?? upstreamModel ?? id).trim() || id,
        upstreamModel,
        capabilityProfileId,
        adapterId: capabilityAdapterId,
        capabilitySpec,
        capabilityStatus: modelCapabilityStatus,
        capabilitySource: modelCapabilitySource,
        requiresReview: reviewProvided ? input.requiresReview === true : channelModel?.requiresReview === true || modelCapabilityStatus === "unconfigured",
        capabilityRevision: Number(channelModel?.capabilityRevision || 0) + (capabilityInput ? 1 : 0),
        enabled: input.enabled === true && Boolean(upstreamModel),
        configurationStatus: upstreamModel ? "ready" : "draft",
        managedBy: "routing",
        ...(parameterCapabilities ? { parameterCapabilities } : {}),
      };
      delete channelModel.publicationMode;
      delete channelModel.videoCapabilities;
      delete channelModel.supportedQualities;
      delete channelModel.supportedResolutions;
      if (!channelModel.parameterCapabilities) delete channelModel.parameterCapabilities;
      data.channelModels[id] = channelModel;
    }
    writeJson(connectionsFile, data);
    const saved = channelModel ? mergedConnection(data, channelModel) : next;
    return publicConnection(saved);
  }

  function importModelsFromConnection(sourceConnectionId, modelIds) {
    const all = stores();
    const sourceId = cleanId(sourceConnectionId);
    const source = all.connections.channels?.[sourceId];
    if (!source) throw new Error("来源供应商渠道不存在");
    const preset = presets()[source.presetId];
    if (!preset) throw new Error("来源渠道协议不存在");
    if (!source.endpoint) throw new Error("请先配置来源渠道 Endpoint");
    if (source.authMode !== "none" && !source.apiKey) throw new Error("请先配置来源渠道凭证");
    if (!Array.isArray(modelIds)) throw new Error("上游模型列表格式无效");
    const selected = [...new Set(modelIds.map(item => String(item || "").trim()).filter(Boolean))];
    if (!selected.length) throw new Error("请至少选择一个上游模型");
    if (selected.length > 200) throw new Error("单次最多导入 200 个上游模型");

    const existingModels = Object.values(all.connections.channelModels || {});
    const created = [];
    const skipped = [];
    const importedAt = new Date().toISOString();
    for (const upstreamModel of selected) {
      const duplicate = existingModels.find(channelModel => channelModel.channelId === sourceId
        && String(channelModel.upstreamModel || "").trim() === upstreamModel);
      if (duplicate) {
        skipped.push({ modelId: upstreamModel, channelModelId: duplicate.id, reason: "already_exists" });
        continue;
      }
      const id = buildImportedChannelModelId(sourceId, upstreamModel);
      if (all.connections.channelModels[id]) {
        skipped.push({ modelId: upstreamModel, channelModelId: id, reason: "id_conflict" });
        continue;
      }
      const imported = importedModelDefaults(source, upstreamModel);
      const channelModel = {
        id,
        channelId: sourceId,
        label: upstreamModel,
        upstreamModel,
        ...imported,
        protocolPresetId: suggestModelProtocolId(presets()[source.presetId], imported.capabilityProfileId, presets()),
        enabled: false,
        configurationStatus: "unassigned",
        syncStatus: "imported",
        importedAt,
      };
      all.connections.channelModels[id] = channelModel;
      existingModels.push(channelModel);
      created.push(channelModel);
    }
    if (created.length) writeJson(connectionsFile, all.connections);
    return {
      sourceConnectionId: sourceId,
      requestedCount: selected.length,
      createdCount: created.length,
      skippedCount: skipped.length,
      created,
      skipped,
    };
  }

  function deleteConnection(id) {
    const key = cleanId(id);
    const all = stores();
    if (!all.connections.channels[key]) throw new Error("供应商渠道不存在");
    const channelModelIds = Object.values(all.connections.channelModels || {}).filter(item => item.channelId === key).map(item => item.id);
    const channelModelSet = new Set(channelModelIds);
    const nextConnections = {
      ...all.connections,
      channels: { ...(all.connections.channels || {}) },
      channelModels: { ...(all.connections.channelModels || {}) },
    };
    for (const channelModelId of channelModelIds) delete nextConnections.channelModels[channelModelId];
    delete nextConnections.channels[key];
    // 级联解除路由引用（渠道删除会连带其上游模型）：
    //   直连绑定 → 删除；路由组成员 → 移除该渠道的模型；逻辑模型保留，可重新绑定或另行删除
    const nextRoutes = {
      ...all.routes,
      bindings: { ...(all.routes.bindings || {}) },
      groups: { ...(all.routes.groups || {}) },
    };
    for (const [publicModelId, binding] of Object.entries(nextRoutes.bindings)) {
      if (binding?.mode === "direct" && channelModelSet.has(binding.channelModelId || binding.connectionId)) delete nextRoutes.bindings[publicModelId];
    }
    for (const group of Object.values(nextRoutes.groups)) {
      if (!Array.isArray(group.members)) continue;
      group.members = group.members.filter(member => !channelModelSet.has(member.channelModelId || member.connectionId));
    }
    writeJsonStaged([
      { file: connectionsFile, value: nextConnections },
      { file: routesFile, value: nextRoutes },
    ]);
    return { removedChannelModels: channelModelIds };
  }

  /** 删除单个渠道模型（第三步「一卡一删除」）：解除其直连绑定与路由组成员，逻辑模型保留可重新绑定 */
  function deleteChannelModel(id) {
    const key = cleanId(id);
    const all = stores();
    if (!all.connections.channelModels?.[key]) throw new Error("渠道模型不存在");
    const nextConnections = {
      ...all.connections,
      channelModels: { ...(all.connections.channelModels || {}) },
    };
    delete nextConnections.channelModels[key];
    const nextRoutes = {
      ...all.routes,
      bindings: { ...(all.routes.bindings || {}) },
      groups: { ...(all.routes.groups || {}) },
    };
    for (const [publicModelId, binding] of Object.entries(nextRoutes.bindings)) {
      if (binding?.mode === "direct" && (binding.channelModelId || binding.connectionId) === key) delete nextRoutes.bindings[publicModelId];
    }
    for (const group of Object.values(nextRoutes.groups)) {
      if (!Array.isArray(group.members)) continue;
      group.members = group.members.filter(member => (member.channelModelId || member.connectionId) !== key);
    }
    writeJsonStaged([
      { file: connectionsFile, value: nextConnections },
      { file: routesFile, value: nextRoutes },
    ]);
    return { removedChannelModel: key };
  }

  function saveChannelModel(input = {}) {
    const data = stores().connections;
    const id = cleanId(input.id);
    const channelId = cleanId(input.channelId);
    if (!id) throw new Error("渠道模型 ID 不能为空");
    if (!data.channels[channelId]) throw new Error("供应商渠道不存在");
    const previous = data.channelModels[id] || {};
    if (Object.prototype.hasOwnProperty.call(input, "videoCapabilities")
      || Object.prototype.hasOwnProperty.call(input, "supportedQualities")
      || Object.prototype.hasOwnProperty.call(input, "supportedResolutions")) {
      throw new Error("渠道模型能力必须通过 parameterCapabilities 保存");
    }
    const capabilityProfileId = canonicalProfileId(String(input.capabilityProfileId ?? previous.capabilityProfileId ?? data.channels[channelId].defaultCapabilityProfileId ?? "image-generation"));
    if (!MODEL_CAPABILITY_PROFILES[capabilityProfileId]) throw new Error("模型能力分类不存在");
    const requestedProtocolId = String(input.protocolPresetId ?? previous.protocolPresetId ?? "").trim();
    const channel = data.channels[channelId];
    const modelPreset = modelProtocolPreset({ protocolPresetId: requestedProtocolId, capabilityProfileId }, channel, presets());
    const protocolCorrected = modelPreset.id !== (requestedProtocolId || channel.presetId);
    const protocolPresetId = protocolCorrected ? modelPreset.id : requestedProtocolId;
    const upstreamModel = String(input.upstreamModel ?? previous.upstreamModel ?? "").trim();
    if (!upstreamModel) throw new Error("上游模型 ID 不能为空");
    const rawCapabilitySpec = input.capabilitySpec || input.capabilities || previous.capabilitySpec || null;
    const capabilityOptions = {
      modelId: id,
      upstreamModel,
      adapterId: input.adapterId || previous.adapterId,
      protocol: input.protocol || previous.protocol || modelPreset.id,
      profileId: capabilityProfileId,
      role: capabilityRoleForProfile(capabilityProfileId),
      family: capabilityFamilyForProfile(capabilityProfileId),
    };
    const capabilitySpec = rawCapabilitySpec
      ? normalizeCapabilitySpec(rawCapabilitySpec, capabilityOptions)
      : effectiveCapabilities({ ...previous, ...input, ...capabilityOptions });
    const capabilityErrors = capabilityValidationErrors(capabilitySpec);
    if (capabilityErrors.length) throw new Error(`能力配置无效：${capabilityErrors[0].message}`);
    const expectedFamily = capabilityFamilyForProfile(capabilityProfileId);
    if (capabilitySpec.family !== expectedFamily) throw new Error(`能力模板与 ${capabilityProfileId} 分类不匹配`);
    const capabilityAdapterId = protocolCorrected ? modelPreset.adapterId : String(input.adapterId ?? (protocolPresetId !== (previous.protocolPresetId || "") ? "" : previous.adapterId) ?? adapterForCapabilityTemplate(capabilitySpec.templateId));
    const legacyCapabilities = rawCapabilitySpec ? legacyParameterCapabilities(capabilitySpec) : {};
    const parameterCapabilities = normalizeParameterCapabilities(
      { ...(input.parameterCapabilities || {}), ...legacyCapabilities },
      previous.parameterCapabilities || {},
    );
    const capabilityStatus = String(input.capabilityStatus || previous.capabilityStatus || (
      rawCapabilitySpec
        ? "declared"
        : Object.keys(input.parameterCapabilities || previous.parameterCapabilities || {}).length ? "legacy" : "unconfigured"
    ));
    const capabilitySource = String(input.capabilitySource || previous.capabilitySource || (rawCapabilitySpec ? "manual" : Object.keys(input.parameterCapabilities || previous.parameterCapabilities || {}).length ? "legacy" : "discovery"));
    const reviewProvided = Object.prototype.hasOwnProperty.call(input, "requiresReview");
    const next = {
      ...previous,
      ...input,
      id,
      channelId,
      label: String(input.label ?? previous.label ?? upstreamModel).trim() || upstreamModel,
      upstreamModel,
      capabilityProfileId,
      adapterId: capabilityAdapterId,
      protocolPresetId,
      requestPath: String(input.requestPath ?? previous.requestPath ?? "").trim(),
      // 协议模板：显式传 null 表示「恢复继承渠道协议」，缺省则沿用原值
      requestTemplate: input.requestTemplate === null
        ? undefined
        : input.requestTemplate && typeof input.requestTemplate === "object"
          ? input.requestTemplate
          : previous.requestTemplate || undefined,
      responseTemplate: input.responseTemplate === null
        ? undefined
        : input.responseTemplate && typeof input.responseTemplate === "object"
          ? input.responseTemplate
          : previous.responseTemplate || undefined,
      capabilitySpec,
      capabilityStatus,
      capabilitySource,
      usageSlots: normalizeUsageSlots(input.usageSlots ?? previous.usageSlots, capabilityProfileId),
      requiresReview: reviewProvided ? input.requiresReview === true : previous.requiresReview === true || capabilityStatus === "unconfigured",
      capabilityRevision: Number(previous.capabilityRevision || 0) + (rawCapabilitySpec ? 1 : 0),
      enabled: input.enabled === true,
      configurationStatus: String(input.logicalModelId || previous.logicalModelId || "").trim() ? "mapped" : "unassigned",
      ...(parameterCapabilities ? { parameterCapabilities } : {}),
      updatedAt: new Date().toISOString(),
    };
    delete next.publicationMode;
    delete next.videoCapabilities;
    delete next.supportedQualities;
    delete next.supportedResolutions;
    if (!next.parameterCapabilities) delete next.parameterCapabilities;
    data.channelModels[id] = next;
    writeJson(connectionsFile, data);
    return next;
  }

  function saveRouteGroup(input = {}) {
    const data = stores().routes;
    const resourceStore = stores().connections;
    const id = cleanId(input.id);
    if (!id) throw new Error("路由组 ID 不能为空");
    const previous = data.groups[id] || {};
    const capabilityProfileId = canonicalProfileId(String(input.capabilityProfileId ?? previous.capabilityProfileId ?? "image-generation"));
    if (!MODEL_CAPABILITY_PROFILES[capabilityProfileId]) throw new Error("模型档案不存在");
    const members = Array.isArray(input.members) ? input.members : (previous.members || []);
    const seen = new Set();
    const normalizedMembers = members.map(member => {
      const channelModelId = cleanId(member.channelModelId || member.connectionId);
      const channelModel = resourceStore.channelModels[channelModelId];
      if (!channelModel) throw new Error(`渠道模型不存在：${channelModelId}`);
      if (channelModel.capabilityProfileId !== capabilityProfileId) throw new Error(`渠道模型 ${channelModelId} 的能力分类与路由组不一致`);
      if (seen.has(channelModelId)) throw new Error(`渠道模型重复：${channelModelId}`);
      seen.add(channelModelId);
      return { channelModelId, enabled: member.enabled !== false, constraints: member.constraints && typeof member.constraints === "object" ? member.constraints : {} };
    });
    const next = {
      id,
      name: String(input.name ?? previous.name ?? id).trim() || id,
      capabilityProfileId,
      enabled: input.enabled !== false,
      members: normalizedMembers,
    };
    data.groups[id] = next;
    writeJson(routesFile, data);
    return next;
  }

  function deleteRouteGroup(id) {
    const key = cleanId(id);
    const data = stores().routes;
    delete data.groups[key];
    for (const [modelId, binding] of Object.entries(data.bindings || {})) if (binding.routeGroupId === key) delete data.bindings[modelId];
    writeJson(routesFile, data);
  }

  // 只读模型依赖审计：识别同 ID/legacy connection、direct binding、共享连接绑定、
  // group binding、group member、最后一个有效 member。
  function auditModelDependencies(modelId) {
    const key = cleanId(modelId);
    const all = stores();
    const modelStore = getModelStore() || {};
    const dependency = {
      modelId: key,
      hasModel: Object.prototype.hasOwnProperty.call(modelStore, key),
      hasConnection: Boolean(all.connections.channelModels?.[key]),
      directBinding: null,
      sharedConnectionBinding: null,
      groupBindings: [],
      memberOfGroups: [],
      lastEnabledMemberOf: [],
      blocking: [],
    };
    for (const [publicModelId, binding] of Object.entries(all.routes.bindings || {})) {
      if (binding?.mode === "direct") {
        if (binding.channelModelId === key && binding.channelModelId !== publicModelId) {
          dependency.sharedConnectionBinding = { publicModelId, binding };
        } else if (binding.channelModelId === key || publicModelId === key) {
          dependency.directBinding = { publicModelId, binding };
        }
      } else if (binding?.mode === "group") {
        if (publicModelId === key) {
          dependency.groupBindings.push({ publicModelId, binding, groupId: binding.routeGroupId });
        }
      }
    }
    for (const [groupId, group] of Object.entries(all.routes.groups || {})) {
      const members = group?.members || [];
      if (members.some(member => member.channelModelId === key)) {
        dependency.memberOfGroups.push({ groupId, group });
        const remainingEnabled = members.filter(member =>
          member.channelModelId !== key &&
          member.enabled !== false &&
          mergedConnection(all.connections, all.connections.channelModels?.[member.channelModelId])?.enabled !== false);
        if (!remainingEnabled.length) dependency.lastEnabledMemberOf.push(groupId);
      }
    }
    if (dependency.lastEnabledMemberOf.length) {
      dependency.blocking.push({
        code: "GROUP_WOULD_LOSE_LAST_MEMBER",
        message: `删除模型 ${key} 会让路由组 ${dependency.lastEnabledMemberOf.join("、")} 失去最后一个有效成员，删除前请先添加其他供应商或移除该路由组`,
      });
    }
    return dependency;
  }

  // 安全删除模型：一次明确删除同步清理 models.json、provider-connections.json、
  // route-groups.json 的 direct binding 与 group member，多文件原子写。
  // 被其他路由复用的供应商连接保留；删除会让组失去最后有效成员时抛 409。
  function deleteModel(modelId, options = {}) {
    const key = cleanId(modelId);
    const all = stores();
    const modelStore = getModelStore() || {};
    const audit = auditModelDependencies(key);
    if (audit.blocking.length) {
      const error = new Error(audit.blocking.map(item => item.message).join("；"));
      error.code = "MODEL_DELETE_DEPENDENCY";
      error.statusCode = 409;
      error.details = audit.blocking.map(item => ({ code: item.code, message: item.message }));
      throw error;
    }
    const nextModels = { ...modelStore };
    delete nextModels[key];
    if (Array.isArray(nextModels._modelOrder)) nextModels._modelOrder = nextModels._modelOrder.filter(id => id !== key);
    const nextConnections = { ...all.connections, channelModels: { ...(all.connections.channelModels || {}) } };
    const preserveSharedRoute = Boolean(
      audit.sharedConnectionBinding ||
      modelStore[key]?.billingModelId === "self" ||
      modelStore[key]?.billingModelId === key,
    );
    const nextRoutes = {
      ...all.routes,
      bindings: { ...(all.routes.bindings || {}) },
      groups: { ...(all.routes.groups || {}) },
    };
    for (const [publicModelId, binding] of Object.entries(nextRoutes.bindings)) {
      if (publicModelId === key || (binding.mode === "direct" && !preserveSharedRoute && binding.channelModelId === key)) delete nextRoutes.bindings[publicModelId];
    }
    for (const group of Object.values(nextRoutes.groups)) {
      if (preserveSharedRoute) continue;
      if (!Array.isArray(group.members)) continue;
      group.members = group.members.filter(member => member.channelModelId !== key);
    }
    const connectionStillReferenced = Object.entries(nextRoutes.bindings || {}).some(([, binding]) =>
      binding?.mode === "direct" && binding.channelModelId === key,
    ) || Object.values(nextRoutes.groups || {}).some(group =>
      (group?.members || []).some(member => member.channelModelId === key),
    );
    if (!connectionStillReferenced) delete nextConnections.channelModels[key];
    const writes = [
      { file: connectionsFile, value: nextConnections },
      { file: routesFile, value: nextRoutes },
    ];
    if (options.modelsFile) writes.unshift({ file: options.modelsFile, value: nextModels });
    writeJsonStaged(writes);
    return {
      deleted: {
        model: Object.prototype.hasOwnProperty.call(modelStore, key),
        connection: audit.hasConnection && !connectionStillReferenced,
        directBinding: Boolean(audit.directBinding),
        groupMembers: audit.memberOfGroups.map(item => item.groupId),
        order: Array.isArray(modelStore._modelOrder) && modelStore._modelOrder.includes(key),
      },
      dependencies: audit,
    };
  }

  // 只读路由完整性审计：识别 missing model/connection/group/member/binding 与孤儿连接。
  function auditRoutingIntegrity() {
    const all = stores();
    const modelStore = getModelStore() || {};
    const modelIds = new Set(Object.keys(modelStore).filter(id => !String(id).startsWith("_")));
    const issues = [];
    for (const [channelModelId, channelModel] of Object.entries(all.connections.channelModels || {})) {
      const connection = mergedConnection(all.connections, channelModel);
      const referencedByRoute = Object.values(all.routes.bindings || {}).some(binding =>
        (binding.mode === "direct" && binding.channelModelId === channelModelId) ||
        (binding.mode === "group" && all.routes.groups?.[binding.routeGroupId]?.members?.some(member => member.channelModelId === channelModelId)),
      );
      if (!channelModel.logicalModelId && !modelIds.has(channelModelId) && !referencedByRoute) issues.push({ type: "channel_model_unassigned", channelModelId });
      if (!connection?.endpoint || !connection.upstreamModel) issues.push({ type: "channel_model_incomplete", channelModelId });
    }
    for (const [publicModelId, binding] of Object.entries(all.routes.bindings || {})) {
      if (binding.mode === "direct") {
        if (!all.connections.channelModels?.[binding.channelModelId]) issues.push({ type: "binding_missing_channel_model", publicModelId, channelModelId: binding.channelModelId });
      } else if (binding.mode === "group") {
        if (!all.routes.groups?.[binding.routeGroupId]) issues.push({ type: "binding_missing_group", publicModelId, routeGroupId: binding.routeGroupId });
      }
    }
    for (const [groupId, group] of Object.entries(all.routes.groups || {})) {
      for (const member of group?.members || []) {
        if (!all.connections.channelModels?.[member.channelModelId]) issues.push({ type: "group_member_missing_channel_model", groupId, channelModelId: member.channelModelId });
      }
    }
    for (const [channelModelId] of Object.entries(all.connections.channelModels || {})) {
      const referenced = Object.values(all.routes.bindings || {}).some(binding =>
        (binding.mode === "direct" && binding.channelModelId === channelModelId) ||
        (binding.mode === "group" && all.routes.groups?.[binding.routeGroupId]?.members?.some(member => member.channelModelId === channelModelId)));
      if (!referenced) issues.push({ type: "orphan_channel_model", channelModelId });
    }
    return { ok: issues.length === 0, issues };
  }

  function saveBinding(publicModelId, input = {}) {
    const data = stores().routes;
    const modelId = cleanId(canonicalPublicModelId(publicModelId));
    const mode = input.mode === "group" ? "group" : "direct";
    if (mode === "group" && !data.groups[input.routeGroupId]) throw new Error("路由组不存在");
    const channelModelId = cleanId(input.channelModelId || input.connectionId);
    if (mode === "direct" && !stores().connections.channelModels[channelModelId]) throw new Error("渠道模型不存在");
    data.bindings[modelId] = { mode, channelModelId: mode === "direct" ? channelModelId : "", routeGroupId: mode === "group" ? cleanId(input.routeGroupId) : "" };
    writeJson(routesFile, data);
    return data.bindings[modelId];
  }

  function publishSupplierFlow(input = {}) {
    if (typeof validatePricing !== "function") throw new Error("定价校验服务未就绪");
    const all = stores();
    const channelId = cleanId(input.channelId || input.sourceChannelId);
    const source = all.connections.channels?.[channelId];
    if (!source) throw new Error("供应商渠道不存在");
    const preset = presets()[source.presetId];
    if (!preset) throw new Error("来源渠道协议不存在");
    if (!source.endpoint) throw new Error("请先配置供应商 Endpoint");
    if (source.authMode !== "none" && !source.apiKey) throw new Error("请先配置供应商凭证");
    const rows = Array.isArray(input.models) ? input.models : [];
    if (!rows.length) throw new Error("请先确认至少一个上游模型");
    if (rows.length > 200) throw new Error("单次最多发布 200 个模型");

    const clone = value => JSON.parse(JSON.stringify(value));
    const nextConnections = clone(all.connections);
    const nextRoutes = clone(all.routes);
    const modelStore = getModelStore() || {};
    const nextModels = clone(modelStore);
    const published = [];
    const logicalRules = new Map();
    const channelModelsByUpstream = Object.values(nextConnections.channelModels || {})
      .filter(item => item.channelId === channelId)
      .reduce((map, item) => map.set(String(item.upstreamModel || "").trim(), item), new Map());

    for (const row of rows) {
      const upstreamModel = String(row?.upstreamModel || row?.id || "").trim();
      if (!upstreamModel) throw new Error("上游模型 ID 不能为空");
      const capabilityProfileId = canonicalProfileId(String(row?.capabilityProfileId || source.defaultCapabilityProfileId || "image-generation"));
      const profile = MODEL_CAPABILITY_PROFILES[capabilityProfileId];
      if (!profile) throw new Error(`模型能力分类不存在：${capabilityProfileId}`);
      const previousModel = channelModelsByUpstream.get(upstreamModel) || {};
      const requestedProtocolId = String(row?.protocolPresetId ?? previousModel.protocolPresetId ?? "").trim();
      const modelPreset = modelProtocolPreset({ protocolPresetId: requestedProtocolId, capabilityProfileId }, source, presets());
      const protocolCorrected = modelPreset.id !== (requestedProtocolId || source.presetId);
      const protocolPresetId = protocolCorrected ? modelPreset.id : requestedProtocolId;
      const rawCapabilitySpec = row?.capabilitySpec || row?.capabilities;
      if (!rawCapabilitySpec || typeof rawCapabilitySpec !== "object") throw new Error(`${upstreamModel} 尚未确认能力配置`);
      const capabilitySpec = normalizeCapabilitySpec(rawCapabilitySpec, {
        modelId: row?.channelModelId || upstreamModel,
        upstreamModel,
        adapterId: row?.adapterId || (protocolPresetId ? modelPreset.adapterId : source.adapterId),
        protocol: modelPreset.id,
        profileId: capabilityProfileId,
        role: profile.role,
        family: capabilityFamilyForProfile(capabilityProfileId),
      });
      const capabilityErrors = capabilityValidationErrors(capabilitySpec);
      if (capabilityErrors.length) throw new Error(`${upstreamModel} 能力配置无效：${capabilityErrors[0].message}`);
      const capabilityConfirmed = row?.capabilityConfirmed === true
        || row?.capabilityStatus === "declared"
        || capabilitySpec.capabilityStatus === "declared";
      if (!capabilityConfirmed || row?.requiresReview === true) {
        throw new Error(`${upstreamModel} 尚未确认能力配置`);
      }

      const category = capabilityFamilyForProfile(capabilityProfileId) === "video"
        ? "video"
        : capabilityFamilyForProfile(capabilityProfileId) === "text"
          ? "reasoning"
          : ["multimodal"].includes(capabilityFamilyForProfile(capabilityProfileId)) ? "multimodal" : "image";
      let supplierPricing;
      let userPricing;
      try {
        // 已确认的能力类型决定分类；历史定价仅保留金额、模式和表达式。
        // 先同步分类再校验，公式仍须满足目标分类的变量约束。
        supplierPricing = validatePricing({ ...row?.supplierPricing, category }, category);
        userPricing = validatePricing({ ...row?.userPricing, category }, category);
      } catch (error) {
        throw new Error(`${upstreamModel} 定价无效：${error.message}`);
      }
      if (supplierPricing.category !== category || userPricing.category !== category) throw new Error(`${upstreamModel} 定价分类必须是 ${category}`);

      const logicalInput = row?.logicalModel && typeof row.logicalModel === "object" ? row.logicalModel : {};
      const logicalModelId = cleanId(logicalInput.id || row?.logicalModelId || upstreamModel);
      if (!logicalModelId) throw new Error(`${upstreamModel} 无法生成逻辑模型 ID`);
      const previousLogical = nextModels[logicalModelId];
      const previousRule = logicalRules.get(logicalModelId);
      if (previousRule && JSON.stringify(previousRule) !== JSON.stringify(userPricing)) throw new Error(`逻辑模型 ${logicalModelId} 的用户价格不一致`);
      logicalRules.set(logicalModelId, userPricing);
      // 发布声明即权威分类：逻辑模型旧分类与本次声明不同（如 text → multimodal）时按声明重分类，
      // 下方写入处会覆盖 role/type/usageSlots；跨渠道占用仍由 binding 守卫拦截，此处不再阻断合法重分类。

      const existing = channelModelsByUpstream.get(upstreamModel);
      const requestedChannelModelId = String(row?.channelModelId || '').trim();
       const channelModelId = requestedChannelModelId && !requestedChannelModelId.startsWith('candidate:')
         ? cleanId(requestedChannelModelId)
         : (existing?.id || buildImportedChannelModelId(channelId, upstreamModel));
      const previousChannel = nextConnections.channelModels[channelModelId] || existing || {};
      const parameterCapabilities = normalizeParameterCapabilities(
        { ...(row?.parameterCapabilities || {}), ...legacyParameterCapabilities(capabilitySpec) },
        previousChannel.parameterCapabilities || {},
      );
      const adapterId = protocolCorrected ? modelPreset.adapterId : String(row?.adapterId ?? (protocolPresetId !== (previousChannel.protocolPresetId || "") ? modelPreset.adapterId : previousChannel.adapterId) ?? (protocolPresetId ? modelPreset.adapterId : source.adapterId) ?? adapterForCapabilityTemplate(capabilitySpec.templateId));
      const channelModel = {
        ...previousChannel,
        id: channelModelId,
        channelId,
        label: String(row?.label || logicalInput.label || upstreamModel).trim() || upstreamModel,
        upstreamModel,
        capabilityProfileId,
        protocolPresetId,
        adapterId,
        capabilitySpec: { ...capabilitySpec, capabilityStatus: "declared", capabilitySource: "manual", requiresReview: false },
         usageSlots: normalizeUsageSlots(row?.usageSlots ?? previousChannel.usageSlots, capabilityProfileId),
        capabilityStatus: "declared",
        capabilitySource: "manual",
        requiresReview: false,
        capabilityRevision: Number(previousChannel.capabilityRevision || 0) + 1,
        enabled: true,
        configurationStatus: "published",
        requestPath: String(row?.requestPath ?? previousChannel.requestPath ?? "").trim(),
        requestTemplate: row?.requestTemplate === null
          ? undefined
          : row?.requestTemplate || previousChannel.requestTemplate || undefined,
        responseTemplate: row?.responseTemplate === null
          ? undefined
          : row?.responseTemplate || previousChannel.responseTemplate || undefined,
        supplierPricing,
        logicalModelId,
        managedBy: "routing",
        updatedAt: new Date().toISOString(),
        ...(parameterCapabilities ? { parameterCapabilities } : {}),
      };
      delete channelModel.publicationMode;
      delete channelModel.videoCapabilities;
      delete channelModel.supportedQualities;
      delete channelModel.supportedResolutions;
      nextConnections.channelModels[channelModelId] = channelModel;
      channelModelsByUpstream.set(upstreamModel, channelModel);

      const role = profile.role;
      const type = capabilityFamilyForProfile(capabilityProfileId) === "video"
        ? "video"
        : capabilityFamilyForProfile(capabilityProfileId) === "text"
          ? "reasoning"
          : capabilityFamilyForProfile(capabilityProfileId) === "multimodal" ? "multimodal" : "image";
      const existingBinding = nextRoutes.bindings[logicalModelId];
      if (existingBinding && existingBinding.mode === "direct" && existingBinding.channelModelId !== channelModelId) {
        throw new Error(`逻辑模型 ${logicalModelId} 已绑定其他供应商线路，请先选择该线路或配置路由组`);
      }
      // 渠道模型显式声明的质量档位同步到逻辑模型：用户端质量选择只认模型自身的声明
      const declaredQuality = channelModel?.capabilitySpec?.controls?.quality;
      const declaredQualities = declaredQuality && declaredQuality.enabled !== false && Array.isArray(declaredQuality.values)
        ? [...new Set(declaredQuality.values.map(String).filter(Boolean))]
        : [];
      const previousQualities = Array.isArray(previousLogical?.supportedQualities) ? previousLogical.supportedQualities : [];
      nextModels[logicalModelId] = {
        ...(previousLogical || {}),
        name: logicalModelId,
        label: String(logicalInput.label || row?.label || logicalModelId).trim() || logicalModelId,
        type,
        role,
         usageSlots: normalizeUsageSlots(row?.usageSlots ?? previousLogical?.usageSlots, capabilityProfileId),
        active: true,
        visible: true,
        minTier: String(logicalInput.minTier || previousLogical?.minTier || "free"),
        resourcePricing: userPricing,
        ...(declaredQualities.length && !previousQualities.length ? { supportedQualities: declaredQualities } : {}),
        updatedAt: new Date().toISOString(),
      };
      nextRoutes.bindings[logicalModelId] = { mode: "direct", channelModelId, routeGroupId: "" };
      published.push({ channelModelId, logicalModelId, upstreamModel });
    }

    nextConnections.channels[channelId] = {
      ...nextConnections.channels[channelId],
      enabled: true,
      configurationStatus: "ready",
      updatedAt: new Date().toISOString(),
    };
    if (Array.isArray(nextModels._modelOrder)) {
      const order = nextModels._modelOrder.filter(id => !published.some(item => item.logicalModelId === id));
      nextModels._modelOrder = [...order, ...published.map(item => item.logicalModelId)];
    }
    writeJsonStaged([
      { file: modelsFile, value: nextModels },
      { file: connectionsFile, value: nextConnections },
      { file: routesFile, value: nextRoutes },
    ]);
    for (const key of Object.keys(modelStore)) delete modelStore[key];
    Object.assign(modelStore, nextModels);
    return { channelId, published, publishedCount: published.length };
  }

  function candidate(connection, publicModelId, groupId = "") {
    const preset = presets()[connection.presetId] || {};
    const protocol = connection.adapterId === "volcengine.seedance"
      ? "volcengine-seedance"
      : connection.adapterId === "volcengine.seedream"
        ? "volcano-seedream"
        : connection.adapterId === "velapi-video-generations"
          ? "velapi-video-generations"
          : connection.adapterId === "velapi-images"
            ? "velapi-images"
            : connection.presetId;
    const capability = capabilityState(connection, { modelId: connection.id, profileId: connection.capabilityProfileId, role: capabilityRoleForProfile(connection.capabilityProfileId) });
    return {
      modelId: connection.id,
      channelModelId: connection.id,
      connectionId: connection.id,
      channelId: connection.channelId,
      providerId: `model:${connection.id}`,
      providerName: connection.label || connection.id,
      adapterId: connection.adapterId || preset.adapterId || connection.id,
      model: connection.upstreamModel,
      endpoint: connection.endpoint,
      apiKey: connection.apiKey,
      authMode: connection.authMode || preset.authMode || "bearer",
      template: connection.presetId === "grsai-nano-banana" ? "grsai-generate" : connection.presetId,
      protocol,
      // 协议来源：协议覆盖 > 供应商协议 + 模型级端口覆盖 > 供应商协议
      requestPath: String(connection.requestPath || "").trim(),
      requestTemplate: resolveRequestTemplate(connection, preset),
      responseTemplate: connection.responseTemplate || preset.responseTemplate || undefined,
      generationPath: connection.generationPath || "",
      timeoutSeconds: connection.timeoutSeconds || 0,
      pollIntervalMs: connection.pollIntervalMs || 0,
      routeGroupId: groupId,
      publicModelId,
      capabilityProfileId: connection.capabilityProfileId,
      presetId: connection.presetId,
      capabilitySpec: capability,
      capabilitySummary: capability.summary,
      capabilityStatus: capability.capabilityStatus,
      capabilitySource: capability.capabilitySource,
      requiresReview: capability.requiresReview,
      supportedQualities: normalizeQualityList(connection.supportedQualities),
      videoCapabilities: connection.capabilityProfileId === "video-generation"
        ? videoCapabilitiesForRuntime(connection)
        : null,
    };
  }

  // 共享候选评估器：resolveCandidates 与 previewRouteGroup 复用同一套过滤/拼接逻辑
  function evaluateMembers({ members = [], all, publicModelId = "", groupId = "", request = {} }) {
    const candidates = [];
    const skipped = [];
    for (const member of members) {
      const channelModelId = member.channelModelId;
      const connection = mergedConnection(all.connections, all.connections.channelModels?.[channelModelId]);
      if (!connection) { skipped.push({ channelModelId, reason: "channel_model_missing" }); continue; }
      if (member.enabled === false || connection.enabled === false) { skipped.push({ channelModelId, reason: "channel_or_model_disabled" }); continue; }
      if (!connection.endpoint || !connection.upstreamModel) { skipped.push({ channelModelId, reason: "configuration_incomplete" }); continue; }
      if (connection.capabilitySpec) {
        if (connection.capabilityStatus === "unconfigured" || connection.requiresReview === true) {
          skipped.push({ channelModelId, reason: "capability_review_required" });
          continue;
        }
        const capabilityRequest = {
          ...request,
          referenceImages: request.referenceImages || Array(Math.max(0, Number(request.referenceImageCount || 0))).fill("reference"),
          referenceVideos: request.referenceVideos || Array(Math.max(0, Number(request.referenceVideoCount || 0))).fill("reference"),
          referenceAudios: request.referenceAudios || Array(Math.max(0, Number(request.referenceAudioCount || 0))).fill("reference"),
        };
        // 选线路只看能力维度：解析线路时提示词可能还没进入请求上下文（内容加工在后续阶段），
        // 缺失时用占位符，避免把「缺少提示词」误判成线路不可用。
        if (!String(capabilityRequest.prompt || "").trim()) capabilityRequest.prompt = "route-eligibility-probe";
        // 未声明质量能力的渠道不该因默认档 low 被判为能力不匹配（与下方 quality_capability_unconfigured 的约定一致）
        const declaredQuality = connection.capabilitySpec.controls?.quality;
        const declaredQualities = declaredQuality && declaredQuality.enabled !== false && Array.isArray(declaredQuality.values)
          ? declaredQuality.values
          : [];
        if (!declaredQualities.length && String(capabilityRequest.quality || "").trim().toLowerCase() === "low") {
          delete capabilityRequest.quality;
        }
        const capabilityResult = validateModelRequest(connection.capabilitySpec, capabilityRequest);
        if (!capabilityResult.ok) {
          skipped.push({ channelModelId, reason: "capability_mismatch", detail: capabilityResult.errors[0]?.message || "模型能力不匹配" });
          continue;
        }
      }
      if (connection.capabilityProfileId === "video-generation" && !hasExplicitVideoCapabilities(connection)) {
        skipped.push({ channelModelId, reason: "video_capability_unconfigured" });
        continue;
      }
      if (connection.capabilityProfileId === "video-generation" && !videoCapabilitiesMatch(connection, request)) {
        skipped.push({ channelModelId, reason: "video_capability_mismatch" });
        continue;
      }
      const preset = presets()[connection.presetId] || {};
      const connectionConstraints = {
        ...(connection.constraints || {}),
        ...(Array.isArray(preset.operations) && preset.operations.length && !connection.constraints?.operations
          ? { operations: preset.operations }
          : {}),
      };
      const memberPrefix = publicModelId ? publicModelId : "";
      if (!constraintsMatch(member.constraints || {}, request) || !constraintsMatch(connectionConstraints, request)) { skipped.push({ channelModelId, reason: "request_constraints_mismatch" }); continue; }
      if (request.quality) {
        const qualities = qualityCapabilitiesFor(connection, member);
        if (qualities.length && !qualities.includes(String(request.quality).toLowerCase())) { skipped.push({ channelModelId, reason: "quality_capability_mismatch" }); continue; }
        if (!qualities.length && request.quality !== "low") { skipped.push({ channelModelId, reason: "quality_capability_unconfigured" }); continue; }
      }
      candidates.push(candidate(connection, memberPrefix || publicModelId, groupId));
    }
    return { candidates, skipped };
  }

  function resolveCandidates(publicModelId, request = {}) {
    publicModelId = canonicalPublicModelId(publicModelId);
    const all = stores();
    const binding = all.routes.bindings?.[publicModelId] || { mode: "direct", channelModelId: publicModelId, routeGroupId: "" };
    let members = [];
    let groupId = "";
    if (binding.mode === "group") {
      const group = all.routes.groups?.[binding.routeGroupId];
      groupId = group?.id || binding.routeGroupId;
      if (!group || group.enabled === false) return { binding, group: group || null, candidates: [], skipped: [{ reason: "route_group_disabled_or_missing" }] };
      members = group.members || [];
    } else {
      members = [{ channelModelId: binding.channelModelId || publicModelId, enabled: true, constraints: {} }];
    }
    const { candidates, skipped } = evaluateMembers({ members, all, publicModelId, groupId, request });
    return { binding, group: groupId ? all.routes.groups[groupId] : null, candidates, skipped };
  }

  function preview(publicModelId, request = {}) {
    const result = resolveCandidates(publicModelId, request);
    return { ...result, candidates: result.candidates.map(({ apiKey, ...item }) => item) };
  }

  function previewRouteGroup(routeGroupId, request = {}) {
    const all = stores();
    const group = all.routes.groups?.[cleanId(routeGroupId)];
    if (!group) throw new Error("路由组不存在");
    if (group.enabled === false) return { binding: null, group, candidates: [], skipped: [{ reason: "route_group_disabled_or_missing" }] };
    const { candidates, skipped } = evaluateMembers({ members: group.members || [], all, groupId: group.id, request });
    return { binding: null, group, candidates: candidates.map(({ apiKey, ...item }) => item), skipped };
  }

  function healthModelStore(modelStore = getModelStore() || {}) {
    const result = Object.fromEntries(Object.entries(modelStore).map(([id, model]) => {
      if (!model || typeof model !== "object" || id.startsWith("_")) return [id, model];
      return [id, model];
    }));
    const resourceStore = stores().connections;
    for (const connection of Object.values(derivedConnections(resourceStore))) {
      const profile = profileFor(connection.capabilityProfileId) || MODEL_CAPABILITY_PROFILES["image-generation"];
      const capability = capabilityState(connection, { modelId: connection.id, role: profile.role });
      const protocol = connection.adapterId === "volcengine.seedance"
        ? "volcengine-seedance"
        : connection.adapterId === "volcengine.seedream"
          ? "volcano-seedream"
          : connection.adapterId === "velapi-video-generations"
            ? "velapi-video-generations"
            : connection.adapterId === "velapi-images"
              ? "velapi-images"
              : connection.presetId;
      result[connection.id] = {
        ...(result[connection.id] || {}),
        name: connection.upstreamModel,
        label: connection.label,
        role: profile.role,
        capabilityProfileId: connection.capabilityProfileId,
        active: connection.enabled,
        template: connection.presetId,
        protocol,
        adapterId: connection.adapterId || "",
        requestTemplate: resolveRequestTemplate(connection, presets()[connection.presetId] || {}),
        responseTemplate: connection.responseTemplate || presets()[connection.presetId]?.responseTemplate,
        // 模型级端口覆盖：只替换请求端口，body/响应按模型协议
        requestPath: String(connection.requestPath || "").trim(),
        capabilitySpec: capability,
        capabilityStatus: capability.capabilityStatus,
        capabilitySource: capability.capabilitySource,
        requiresReview: capability.requiresReview,
        parameterCapabilities: legacyParameterCapabilities(capability),
        ...(Array.isArray(connection.supportedQualities) && connection.supportedQualities.length
          ? { supportedQualities: [...connection.supportedQualities] }
          : {}),
        ...(connection.capabilityProfileId === "video-generation"
          ? { videoCapabilities: videoCapabilitiesForRuntime(connection) }
          : {}),
        api: {
          ...(result[connection.id]?.api || {}),
          endpoint: connection.endpoint,
          apiKey: connection.apiKey,
          model: connection.upstreamModel,
          authMode: connection.authMode,
          timeoutSeconds: connection.timeoutSeconds,
          pollIntervalMs: connection.pollIntervalMs,
        },
      };
    }
    return result;
  }

  function publicModelIdForConnection(connectionId) {
    const all = stores();
    for (const [publicModelId, binding] of Object.entries(all.routes.bindings || {})) {
      if (binding.mode === "direct" && binding.channelModelId === connectionId) return publicModelId;
    }
    return "";
  }

  function qualityCapabilities(publicModelId) {
    publicModelId = canonicalPublicModelId(publicModelId);
    const all = stores();
    const binding = all.routes.bindings?.[publicModelId] || { mode: "direct", channelModelId: publicModelId, routeGroupId: "" };
    const members = binding.mode === "group"
      ? (all.routes.groups?.[binding.routeGroupId]?.members || [])
      : [{ channelModelId: binding.channelModelId || publicModelId, enabled: true, constraints: {} }];
    const qualities = new Set();
    let configured = false;
    for (const member of members) {
      const connection = mergedConnection(all.connections, all.connections.channelModels?.[member.channelModelId]);
      if (!connection || member.enabled === false || connection.enabled === false || !connection.endpoint || !connection.upstreamModel) continue;
      const values = qualityCapabilitiesFor(connection, member);
      if (values.length) configured = true;
      values.forEach((value) => qualities.add(value));
      if (!values.length) {
        const memberQualities = normalizeQualityList(member.constraints?.qualities);
        if (!memberQualities.length || memberQualities.includes("low")) qualities.add("low");
      }
    }
    // 档位以声明为准：只按展示顺序排序，不再裁剪到默认三档
    const ordered = [
      ...QUALITY_KEY_ORDER.filter((key) => qualities.has(key)),
      ...[...qualities].filter((key) => !QUALITY_KEY_ORDER.includes(key)),
    ];
    return { configured, qualities: ordered };
  }

  function publicVideoCapabilities(publicModelId) {
    const values = resolveCandidates(publicModelId, {}).candidates
      .map(candidate => candidate.videoCapabilities)
      .filter(capabilities => capabilities && typeof capabilities === "object");
    if (!values.length) return null;
    if (values.length === 1) return { ...values[0] };
    const numeric = (key, fallback, reducer) => {
      const numbers = values.map(item => Number(item[key])).filter(Number.isFinite);
      return numbers.length ? reducer(...numbers) : fallback;
    };
    return {
      mode: "mixed",
      minReferenceImages: numeric("minReferenceImages", 0, Math.min),
      maxReferenceImages: numeric("maxReferenceImages", 0, Math.max),
      maxReferenceVideos: numeric("maxReferenceVideos", 0, Math.max),
      ratioMode: "select",
      ratios: [...new Set(values.flatMap(item => Array.isArray(item.ratios) ? item.ratios : []))],
      resolutions: [...new Set(values.flatMap(item => Array.isArray(item.resolutions) ? item.resolutions : []))],
      durationMin: numeric("durationMin", 1, Math.min),
      durationMax: numeric("durationMax", 15, Math.max),
      durationStep: numeric("durationStep", 1, Math.min),
      supportsAudio: values.some(item => item.supportsAudio === true),
    };
  }

  function intersectFieldSpecs(fields, type = "output") {
    const sources = fields.filter(Boolean);
    if (!sources.length) return { enabled: false, type: "unknown", values: [] };
    const result = { ...sources[0] };
    result.enabled = sources.every(field => field.enabled !== false);
    if (sources.some(field => field.type === "enum")) {
      const lists = sources.map(field => Array.isArray(field.values) ? field.values.map(String) : []);
      result.values = lists.slice(1).reduce((current, list) => current.filter(value => list.includes(value)), lists[0] || []);
      result.type = "enum";
      if (result.default && !result.values.includes(String(result.default))) result.default = result.values[0] || "";
    }
    const numeric = sources.filter(field => field.type === "number");
    if (numeric.length) {
      result.type = "number";
      result.min = Math.max(...numeric.map(field => Number(field.min ?? 0)));
      result.max = Math.min(...numeric.map(field => Number(field.max ?? Number.MAX_SAFE_INTEGER)));
      result.step = Math.max(...numeric.map(field => Number(field.step ?? 1)));
      if (result.max < result.min) result.enabled = false;
      if (Array.isArray(numeric[0].options)) {
        const lists = numeric.map(field => Array.isArray(field.options) ? field.options.map(Number) : []);
        result.options = lists.slice(1).reduce((current, list) => current.filter(value => list.includes(value)), lists[0] || []);
      }
    }
    if (type === "input" && sources.some(field => field.type === "media-list")) {
      result.type = "media-list";
      result.min = Math.max(...sources.map(field => Number(field.min || 0)));
      result.max = Math.min(...sources.map(field => Number(field.max ?? 0)));
      result.roles = [...new Set(sources.flatMap(field => Array.isArray(field.roles) ? field.roles : []))];
      if (result.max < result.min) result.enabled = false;
    }
    return result;
  }

  function intersectCapabilitySpecs(specs = []) {
    const values = specs.filter(Boolean).map(spec => normalizeCapabilitySpec(spec));
    if (!values.length) return null;
    if (values.length === 1) return { ...values[0], routeMode: "single" };
    const family = values.every(spec => spec.family === values[0].family) ? values[0].family : "mixed";
    const operations = values.slice(1).reduce((current, spec) => current.filter(operation => spec.operations.includes(operation)), [...values[0].operations]);
    const groups = ["inputs", "outputs", "controls"];
    const result = { ...values[0], family, operations, routeMode: "intersection", source: "route-intersection" };
    for (const group of groups) {
      result[group] = {};
      for (const key of new Set(values.flatMap(spec => Object.keys(spec[group] || {})))) {
        result[group][key] = intersectFieldSpecs(values.map(spec => spec[group]?.[key]), group === "inputs" ? "input" : "output");
      }
    }
    return result;
  }

  function publicCapabilities(publicModelId) {
    const candidates = resolveCandidates(publicModelId, {}).candidates;
    return intersectCapabilitySpecs(candidates.map(candidateItem => candidateItem.capabilitySpec));
  }

  function logicalModelIdForConnection(connectionId) {
    const all = stores();
    if (!all.connections.channelModels?.[connectionId]) return "";
    return publicModelIdForConnection(connectionId) || connectionId;
  }

  return { listAdmin, presets, savePreset, deletePreset, connectionForServer, channelForServer, maskedApiKeyForChannel, saveConnection, saveChannelModel, deleteChannelModel, importModelsFromConnection, publishSupplierFlow, deleteConnection, saveRouteGroup, deleteRouteGroup, saveBinding, resolveCandidates, preview, previewRouteGroup, healthModelStore, qualityCapabilities, publicVideoCapabilities, publicCapabilities, publicModelIdForConnection, logicalModelIdForConnection, auditModelDependencies, deleteModel, auditRoutingIntegrity, files: { connectionsFile, routesFile, customPresetsFile } };
}

export function resolveModelRouteFromFiles(dataDir, publicModelId, request = {}, modelStore = {}) {
  const service = createModelRoutingService({ dataDir, getModelStore: () => modelStore });
  return service.resolveCandidates(publicModelId, request);
}

