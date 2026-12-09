import fs from "node:fs";
import { dirname, join } from "node:path";
import { publicModelLabel } from "../../shared/model-catalog.js";

/**
 * 功能路由：把「某个前台功能」显式绑定到「某个已发布的逻辑模型」。
 *
 * 以前这些绑定散落在代码里（写死的模型 ID），管理员既看不到也改不了；
 * 现在每个功能只有一处事实来源：
 *   - media-description / image-to-prompt：存于 DATA_DIR/function-routes.json
 *   - lalang-chat：沿用既有的浪浪模型配置（agent-config.json 的 chatModelId），这里只是统一展示与修改入口
 *
 * 解析顺序（不会悄悄换成别的模型）：管理员指定 → 功能默认模型 → 无（明确显示未配置）。
 */

const STORE_VERSION = 1;

export const FUNCTION_ROUTES = Object.freeze({
  "media-description": Object.freeze({
    key: "media-description",
    label: "AI 描述",
    surface: "画布 · 图片卡「AI 描述」",
    description: "读取图片，写出可直接编辑的中文提示词。",
    requirement: "多模态模型（需具备图片理解能力）",
    operation: "image-understanding",
    referenceImages: 1,
    profiles: ["multimodal"],
    // 每次调用只能按「次 / 参数公式」计费：按 Token 计价拿不到用量，会被算成 0 积分
    pricingModes: ["per_request", "formula"],
    defaultModelId: "gemini-3.1-pro",
    storage: "file",
  }),
  "image-to-prompt": Object.freeze({
    key: "image-to-prompt",
    label: "图片转提示词",
    surface: "AI 提示词页 · 上传图片反推",
    description: "把上传的图片反推成提示词。",
    requirement: "大语言模型或多模态模型，且渠道需允许图片输入",
    operation: "chat",
    referenceImages: 1,
    profiles: ["multimodal", "text-generation"],
    defaultModelId: "qwen-3.7-plus",
    storage: "file",
  }),
  "lalang-image": Object.freeze({
    key: "lalang-image",
    label: "浪浪对话生图",
    surface: "左侧「浪浪」对话 · 文字生成图片",
    fallbackToAnyReady: true,
    description: "在浪浪对话框里直接把文字描述生成图片（用户确认后才会提交扣费）。",
    requirement: "生图模型",
    operation: "text-to-image",
    referenceImages: 0,
    profiles: ["image-generation"],
    defaultModelId: "nano-banana-2",
    storage: "file",
  }),
  "image-edit": Object.freeze({
    key: "image-edit", label: "全图编辑", surface: "画布 · 图片编辑 · 全图",
    description: "按指令修改参考图，前台只展示当前有编辑线路的已发布模型。", requirement: "支持图片编辑的生图模型",
    operation: "image-to-image", referenceImages: 1, profiles: ["image-generation"],
    defaultModelId: "", fallbackToAnyReady: true, strictConfigured: true, storage: "file",
  }),
  "image-local-edit": Object.freeze({
    key: "image-local-edit", label: "局部编辑", surface: "画布 · 图片编辑 · 涂抹 / 框选",
    description: "按选区精修图片，需具备可用的蒙版编辑线路。", requirement: "支持蒙版编辑的生图模型",
    operation: "masked-edit", referenceImages: 1, profiles: ["image-generation"],
    defaultModelId: "", fallbackToAnyReady: true, strictConfigured: true, storage: "file",
  }),
  "image-compose": Object.freeze({
    key: "image-compose", label: "多图融合", surface: "画布 · 图片编辑 · 多图融合",
    description: "使用多张参考图生成融合结果，需支持多参考图输入。", requirement: "支持多参考图的生图模型",
    operation: "image-to-image", referenceImages: 2, profiles: ["image-generation"],
    defaultModelId: "", fallbackToAnyReady: true, strictConfigured: true, storage: "file",
  }),
  "lalang-chat": Object.freeze({
    key: "lalang-chat",
    label: "浪浪对话",
    surface: "左侧「浪浪」对话窗口",
    description: "浪浪聊天回复所用的大语言模型。",
    requirement: "大语言模型或多模态模型",
    operation: "chat",
    referenceImages: 0,
    profiles: ["text-generation", "multimodal"],
    defaultModelId: "gemini-3.8-flash",
    // 浪浪对话沿用既有行为：指定与默认都不可用时，自动使用第一个有线路的模型
    fallbackToAnyReady: true,
    storage: "agent",
  }),
  "video-generate": Object.freeze({
    key: "video-generate",
    label: "视频生成",
    surface: "画布 · 视频提示词卡",
    description: "使用文字、参考图片或参考视频生成视频，前台只展示已勾选且线路可用的模型。",
    requirement: "视频生成模型",
    operation: "text-to-video",
    previewRequests: [
      { operation: "text-to-video", referenceImageCount: 0, referenceVideoCount: 0 },
      { operation: "image-to-video", referenceImageCount: 1, referenceVideoCount: 0 },
      { operation: "reference-to-video", referenceImageCount: 0, referenceVideoCount: 1 },
    ],
    referenceImages: 0,
    profiles: ["video-generation"],
    defaultModelId: "",
    fallbackToAnyReady: true,
    strictConfigured: true,
    storage: "file",
  }),
});

const ROLE_TO_PROFILE = Object.freeze({
  generate: "image-generation",
  "video-generate": "video-generation",
  text: "text-generation",
  "selling-points": "text-generation",
  multimodal: "multimodal",
  // 历史角色统一并入多模态
  vision: "multimodal",
  "video-understanding": "multimodal",
  "media-understanding": "multimodal",
  ocr: "multimodal",
  segment: "segmentation",
});

const PROFILE_LABELS = Object.freeze({
  "image-generation": "生图模型",
  "video-generation": "生视频模型",
  "text-generation": "大语言模型",
  multimodal: "多模态模型",
  segmentation: "目标分割",
  "layer-decompose": "图层分解",
});

const PREVIEW_OPERATION = Object.freeze({
  "image-generation": "text-to-image",
  "video-generation": "text-to-video",
  "text-generation": "chat",
  multimodal: "chat",
});

const SKIP_REASONS = Object.freeze({
  channel_model_missing: "渠道模型不存在",
  channel_or_model_disabled: "渠道或渠道模型已停用",
  configuration_incomplete: "配置不完整（缺少 Endpoint 或上游模型 ID）",
  capability_review_required: "能力尚未确认",
  route_group_disabled_or_missing: "路由组已停用或不存在",
  capability_mismatch: "渠道能力与请求不匹配",
  video_capability_unconfigured: "视频能力尚未配置",
  video_capability_mismatch: "视频能力与请求不匹配",
  quality_capability_mismatch: "质量档位与请求不匹配",
  quality_capability_unconfigured: "未声明质量档位",
  request_constraints_mismatch: "不满足路由约束",
});

/** 路由文件里管理员指定的模型 ID（未指定返回空串）。供不持有服务实例的路由模块使用。 */
export function readConfiguredFunctionModelId(dataDir, key) {
  return readFunctionModelSelection(dataDir, key).defaultModelId;
}

function uniqueModelIds(values) {
  return [...new Set(values.map(value => String(value || '').trim()).filter(Boolean))];
}

/** Legacy scalar choices remain readable; an explicit modelIds list limits the function's model pool. */
export function readFunctionModelSelection(dataDir, key) {
  const row = readJson(join(dataDir, "function-routes.json"), null)?.routes?.[key];
  const restricted = Array.isArray(row?.modelIds);
  const modelIds = uniqueModelIds(restricted ? row.modelIds : [row?.modelId]);
  return { restricted, modelIds, defaultModelId: String(row?.defaultModelId || row?.modelId || modelIds[0] || '').trim() };
}

export function profileOfModel(model = {}) {
  const explicit = String(model.capabilityProfileId || "").trim();
  if (PROFILE_LABELS[explicit]) return explicit;
  return ROLE_TO_PROFILE[String(model.role || "").trim().toLowerCase()] || "";
}

function hostOf(endpoint) {
  try { return new URL(String(endpoint || "")).host; } catch { return ""; }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temp, file);
}

function candidateView(candidate) {
  return {
    channelModelId: candidate.channelModelId || candidate.modelId || "",
    channelLabel: candidate.providerName || candidate.channelId || "",
    host: hostOf(candidate.endpoint),
    upstreamModel: candidate.model || "",
    protocol: candidate.presetId || candidate.protocol || "",
    state: "ready",
    reason: "",
  };
}

function skipText(skipped) {
  const code = String(skipped?.reason || "");
  const base = SKIP_REASONS[code] || code || "不可用";
  const detail = String(skipped?.detail || "").trim();
  return detail ? `${base}：${detail}` : base;
}

function skippedView(skipped) {
  return {
    channelModelId: skipped?.channelModelId || "",
    channelLabel: "",
    host: "",
    upstreamModel: "",
    protocol: "",
    state: "skipped",
    reason: skipText(skipped),
  };
}

/**
 * @param {object} deps
 * @param {string} deps.dataDir
 * @param {() => object} deps.getModelStore            实时读取逻辑模型表
 * @param {(modelId: string, request: object) => object} deps.previewRoute  返回 { binding, group, candidates, skipped }（候选不得含密钥）
 * @param {() => string} deps.getLalangChatModelId
 * @param {(modelId: string) => void} deps.saveLalangChatModelId
 */
export function createFunctionRouteService({ dataDir, getModelStore, previewRoute, getLalangChatModelId, saveLalangChatModelId }) {
  const file = join(dataDir, "function-routes.json");

  function readStore() {
    const data = readJson(file, null);
    return data && typeof data === "object" && data.routes && typeof data.routes === "object"
      ? data
      : { version: STORE_VERSION, routes: {} };
  }

  function definition(key) {
    const def = FUNCTION_ROUTES[String(key || "")];
    if (!def) throw new Error("未知功能");
    return def;
  }

  function configuredId(def) {
    const selection = readFunctionModelSelection(dataDir, def.key);
    if (selection.restricted) return selection.defaultModelId;
    if (def.storage === "agent") return String(getLalangChatModelId?.() || "").trim();
    return selection.defaultModelId;
  }

  function configuredSelection(def) {
    const selection = readFunctionModelSelection(dataDir, def.key);
    if (selection.restricted) return selection;
    const id = configuredId(def);
    return { ...selection, modelIds: id ? [id] : [], defaultModelId: id };
  }

  function modelStore() {
    const store = getModelStore?.() || {};
    return store && typeof store === "object" ? store : {};
  }

  function preview(modelId, operation, referenceImageCount = 0, request = {}) {
    try {
      return previewRoute(modelId, { prompt: "route readiness check", ...request, operation, referenceImageCount }) || {};
    } catch {
      return { candidates: [], skipped: [{ reason: "route_unavailable" }] };
    }
  }

  function previewDefinition(def, modelId) {
    const requests = Array.isArray(def.previewRequests) && def.previewRequests.length
      ? def.previewRequests
      : [{ operation: def.operation, referenceImageCount: def.referenceImages || 0 }];
    let fallback = { candidates: [], skipped: [] };
    for (const request of requests) {
      const result = preview(modelId, request.operation || def.operation, request.referenceImageCount || 0, request);
      if ((result.candidates || []).length) return result;
      fallback = { ...result, candidates: [], skipped: [...(fallback.skipped || []), ...(result.skipped || [])] };
    }
    return fallback;
  }

  /** 模型对该功能是否合格；不合格时给出管理员能看懂的原因 */
  function assess(def, modelId, model) {
    if (!model || typeof model !== "object" || String(modelId).startsWith("_")) return { eligible: false, reason: "模型不存在" };
    if (model.active === false) return { eligible: false, reason: "模型已停用" };
    const profile = profileOfModel(model);
    if (!def.profiles.includes(profile)) {
      const type = PROFILE_LABELS[profile] || "未分类";
      return { eligible: false, reason: `类型是「${type}」，该功能需要：${def.requirement}` };
    }
    if (def.pricingModes) {
      const mode = model.resourcePricing?.mode;
      if (!mode) return { eligible: false, reason: "尚未配置用户收费，无法为该功能计费" };
      if (!def.pricingModes.includes(mode)) return { eligible: false, reason: "当前按 Token 计价，该功能无法统计用量；请改为按次或参数公式计价" };
    }
    return { eligible: true, reason: "" };
  }

  function option(def, modelId, model) {
    const verdict = assess(def, modelId, model);
    const base = {
      id: modelId,
      label: publicModelLabel(modelId, model),
      profile: profileOfModel(model),
      profileLabel: PROFILE_LABELS[profileOfModel(model)] || "未分类",
      eligible: verdict.eligible,
      reason: verdict.reason,
      routeReady: false,
      providerCount: 0,
      pricingConfigured: Boolean(model?.resourcePricing),
      destinations: [],
    };
    if (!verdict.eligible) return base;
    const route = previewDefinition(def, modelId);
    const candidates = Array.isArray(route.candidates) ? route.candidates : [];
    return {
      ...base,
      routeReady: candidates.length > 0,
      providerCount: candidates.length,
      destinations: [...candidates.map(candidateView), ...(route.skipped || []).map(skippedView)],
      reason: candidates.length ? "" : "没有可用线路：" + ((route.skipped || []).map(skipText).filter(Boolean).join("；") || "尚未发布或未绑定线路"),
    };
  }

  function options(def) {
    const store = modelStore();
    return Object.entries(store)
      .filter(([id, model]) => !id.startsWith("_") && model && typeof model === "object")
      .map(([id, model]) => option(def, id, model))
      .sort((a, b) => Number(b.eligible && b.routeReady) - Number(a.eligible && a.routeReady) || Number(b.eligible) - Number(a.eligible) || a.label.localeCompare(b.label));
  }

  function resolveWith(def, optionList) {
    const byId = new Map(optionList.map(item => [item.id, item]));
    // 模型 ID 在后台里大小写不固定（如 Nano-Banana-2），默认模型按忽略大小写匹配
    const canonical = id => (byId.has(id) ? id : optionList.find(item => item.id.toLowerCase() === String(id || "").toLowerCase())?.id || "");
    const configured = configuredId(def);
    const usable = id => byId.get(id)?.eligible && byId.get(id)?.routeReady;
    const selection = configuredSelection(def);
    if (selection.restricted) {
      const modelIds = selection.modelIds.map(canonical).filter(id => id && usable(id));
      const preferred = canonical(selection.defaultModelId);
      const modelId = modelIds.includes(preferred) ? preferred : modelIds[0] || '';
      return { modelId, modelIds, source: modelId ? 'configured' : 'none', configuredId: configured };
    }
    if (configured && usable(configured)) return { modelId: configured, source: "configured", configuredId: configured };
    if (configured && def.strictConfigured) return { modelId: "", source: "none", configuredId: configured };
    const defaultId = canonical(def.defaultModelId);
    if (defaultId && usable(defaultId)) return { modelId: defaultId, source: "default", configuredId: configured };
    if (def.fallbackToAnyReady) {
      const any = optionList.find(item => item.eligible && item.routeReady);
      if (any) return { modelId: any.id, source: "fallback", configuredId: configured };
    }
    return { modelId: "", source: "none", configuredId: configured };
  }

  /** 运行时解析：只返回「现在真的能走通」的模型；不会悄悄换成别的模型 */
  function resolve(key) {
    const def = definition(key);
    return resolveWith(def, options(def));
  }

  function describeOne(def) {
    const optionList = options(def);
    const resolved = resolveWith(def, optionList);
    const configured = resolved.configuredId;
    const configuredOption = configured ? optionList.find(item => item.id === configured) : null;
    const selection = configuredSelection(def);
    const allowed = selection.restricted ? new Set(selection.modelIds) : null;
    const availableModelIds = optionList.filter(item => item.eligible && item.routeReady && (!allowed || allowed.has(item.id))).map(item => item.id);
    let status = "ok";
    let message = "";
    if (resolved.source === "none") {
      status = "error";
      message = configured
        ? `已指定的「${configuredOption?.label || configured}」当前不可用（${configuredOption?.reason || "模型不存在"}），功能处于未配置状态`
        : "尚未指定模型，且没有可用的默认模型，功能处于未配置状态";
    } else if (resolved.source === "fallback") {
      status = "warn";
      message = `指定与默认模型都不可用，已自动改用「${optionList.find(item => item.id === resolved.modelId)?.label || resolved.modelId}」`;
    } else if (resolved.source === "default") {
      status = configured ? "warn" : "ok";
      message = configured
        ? `已指定的「${configuredOption?.label || configured}」当前不可用（${configuredOption?.reason || "模型不存在"}），正在使用默认模型`
        : "未手动指定，正在使用默认模型";
    }
    if (selection.restricted) {
      const unavailable = selection.modelIds.filter(id => !availableModelIds.includes(id));
      if (!resolved.modelId) {
        status = 'error'; message = '已勾选的模型均不可用，请重新配置该功能的可用模型';
      } else if (unavailable.length) {
        status = 'warn'; message = `已勾选的 ${unavailable.length} 个模型当前不可用${resolved.modelId !== configured ? '；当前使用其他已勾选模型' : ''}`;
      }
    }
    return {
      key: def.key,
      label: def.label,
      surface: def.surface,
      description: def.description,
      requirement: def.requirement,
      operation: def.operation,
      defaultModelId: def.defaultModelId,
      configuredModelId: configured,
      configuredModelIds: selection.modelIds,
      configuredDefaultModelId: selection.defaultModelId,
      availableModelIds,
      selectionRestricted: selection.restricted,
      effectiveModelId: resolved.modelId,
      source: resolved.source,
      status,
      message,
      options: optionList,
    };
  }

  function list() {
    return Object.values(FUNCTION_ROUTES).map(describeOne);
  }

  function set(key, modelId, actor = "") {
    const def = definition(key);
    if (Array.isArray(modelId) || modelId && typeof modelId === 'object') {
      const payload = Array.isArray(modelId) ? { modelIds: modelId } : modelId;
      if (!Array.isArray(payload.modelIds)) throw new Error('可用模型必须是列表');
      if (payload.modelIds.length > 100) throw new Error('每个功能最多选择 100 个模型');
      if (payload.modelIds.some(id => typeof id !== 'string')) throw new Error('模型 ID 必须是文本');
      const store = modelStore();
      const ids = uniqueModelIds(payload.modelIds).map(id => Object.keys(store).find(key => key.toLowerCase() === id.toLowerCase()) || id);
      const modelIds = uniqueModelIds(ids);
      if (!modelIds.length) return set(key, '', actor);
      const preferred = String(payload.defaultModelId || modelIds[0]).trim();
      const defaultModelId = modelIds.find(id => id.toLowerCase() === preferred.toLowerCase());
      if (!defaultModelId) throw new Error('默认模型必须属于已勾选的可用模型');
      for (const id of modelIds) {
        const verdict = assess(def, id, store[id]);
        if (!verdict.eligible) throw new Error(`不能选择「${id}」：${verdict.reason}`);
        const chosen = option(def, id, store[id]);
        if (!chosen.routeReady) throw new Error(`不能选择「${chosen.label}」：${chosen.reason || '没有可用线路'}`);
      }
      const data = readStore();
      const previousAgentId = def.storage === 'agent' ? getLalangChatModelId?.() : null;
      try {
        if (def.storage === 'agent') saveLalangChatModelId(defaultModelId);
        data.routes[def.key] = { modelId: defaultModelId, modelIds, defaultModelId, updatedAt: new Date().toISOString(), updatedBy: String(actor || '') };
        writeJsonAtomic(file, { ...data, version: STORE_VERSION });
      } catch (error) {
        if (def.storage === 'agent') saveLalangChatModelId(previousAgentId);
        throw error;
      }
      return describeOne(def);
    }
    const id = String(modelId || "").trim();
    if (!id) {
      // 清除手动指定，回到默认
      if (def.storage === "agent") throw new Error("浪浪对话必须指定一个模型");
      const data = readStore();
      delete data.routes[def.key];
      writeJsonAtomic(file, { ...data, version: STORE_VERSION });
      return describeOne(def);
    }
    const model = modelStore()[id];
    const verdict = assess(def, id, model);
    if (!verdict.eligible) throw new Error(`不能选择「${id}」：${verdict.reason}`);
    const chosen = option(def, id, model);
    if (!chosen.routeReady) throw new Error(`不能选择「${chosen.label}」：${chosen.reason || "没有可用线路"}`);
    if (def.storage === "agent") {
      saveLalangChatModelId(id);
      const data = readStore();
      if (data.routes[def.key]) { delete data.routes[def.key]; writeJsonAtomic(file, data); }
    } else {
      const data = readStore();
      data.routes[def.key] = { modelId: id, updatedAt: new Date().toISOString(), updatedBy: String(actor || "") };
      writeJsonAtomic(file, { ...data, version: STORE_VERSION });
    }
    return describeOne(def);
  }

  /**
   * 已发布模型的去向总览：逻辑模型 → 绑定方式 → 实际线路（供应商域名、上游模型、协议）→ 被哪些功能使用。
   * 候选里没有密钥，只暴露域名。
   */
  function destinations() {
    const store = modelStore();
    const functions = Object.values(FUNCTION_ROUTES).map(def => ({ def, resolved: resolve(def.key) }));
    return Object.entries(store)
      .filter(([id, model]) => !id.startsWith("_") && model && typeof model === "object")
      .map(([id, model]) => {
        const profile = profileOfModel(model);
        const route = preview(id, PREVIEW_OPERATION[profile] || "chat");
        const candidates = Array.isArray(route.candidates) ? route.candidates : [];
        const binding = route.binding || null;
        return {
          id,
          label: publicModelLabel(id, model),
          profile,
          profileLabel: PROFILE_LABELS[profile] || "未分类",
          active: model.active !== false,
          visible: model.visible !== false,
          binding: binding
            ? { mode: binding.mode || "direct", channelModelId: binding.channelModelId || "", routeGroupId: binding.routeGroupId || "", routeGroupLabel: route.group?.label || route.group?.id || "" }
            : { mode: "direct", channelModelId: "", routeGroupId: "", routeGroupLabel: "" },
          usageSlots: Array.isArray(model.usageSlots) ? model.usageSlots : [],
          pricingConfigured: Boolean(model.resourcePricing),
          routeReady: candidates.length > 0,
          routes: [...candidates.map(candidateView), ...(route.skipped || []).map(skippedView)],
          usedBy: functions.filter(item => item.resolved.modelId === id || configuredSelection(item.def).modelIds.includes(id)).map(item => ({ key: item.def.key, label: item.def.label })),
        };
      })
      .sort((a, b) => Number(b.active) - Number(a.active) || a.profileLabel.localeCompare(b.profileLabel) || a.label.localeCompare(b.label));
  }

  function resolveRequest(key, requestedModelId = "", referenceImageCount, request = {}) {
    const def = definition(key), requested = String(requestedModelId || "").trim();
    const store = modelStore();
    const optionList = options(def);
    const id = requested ? Object.keys(store).find(id => id.toLowerCase() === requested.toLowerCase()) : resolveWith(def, optionList).modelId;
    const selected = optionList.find(item => item.id === id);
    const editRoute = key.startsWith("image-");
    if (!id || !selected?.eligible || !selected.routeReady) {
      const message = requested
        ? `所选${editRoute ? "编辑" : def.label}模型「${requested}」已不存在、停用或没有可用线路，请刷新后重新选择`
        : `后台尚未配置可用的${editRoute ? "编辑" : def.label}模型，请在功能路由中设置`;
      throw Object.assign(new Error(message), {
        status: requested ? 400 : 503,
        code: editRoute ? (requested ? 'EDIT_MODEL_UNAVAILABLE' : 'EDIT_ROUTE_UNAVAILABLE') : (requested ? 'VIDEO_MODEL_UNAVAILABLE' : 'VIDEO_ROUTE_UNAVAILABLE'),
      });
    }
    const selection = configuredSelection(def);
    if (selection.restricted && !selection.modelIds.includes(id)) {
      throw Object.assign(new Error('所选模型未被后台勾选用于此功能，请重新选择模型'), { status: 400, code: editRoute ? 'EDIT_MODEL_NOT_SELECTED' : 'VIDEO_MODEL_NOT_SELECTED' });
    }
    if (Number.isFinite(Number(referenceImageCount))) {
      const count = def.profiles.includes('video-generation') ? Math.max(0, Number(referenceImageCount)) : Math.max(1, Number(referenceImageCount));
      const operation = String(request.operation || def.operation);
      const route = preview(id, operation, count, { ...request, referenceImageCount: count });
      if (!(route.candidates || []).length) {
        const message = editRoute
          ? '所选编辑模型不支持当前参考图数量，请减少参考图或重新选择模型'
          : '所选视频模型不支持当前生成模式或参数，请调整参考媒体、画幅、清晰度或时长';
        throw Object.assign(new Error(message), { status: 400, code: editRoute ? 'EDIT_REFERENCE_UNSUPPORTED' : 'VIDEO_REQUEST_UNSUPPORTED' });
      }
    }
    return id;
  }

  return { list, resolve, resolveRequest, set, destinations, definition, describe: key => describeOne(definition(key)), FUNCTION_ROUTES };
}
