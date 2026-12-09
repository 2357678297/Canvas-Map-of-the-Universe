import { createHash } from "crypto";
import { capabilitySummary, effectiveCapabilities, inferCapabilityTemplateId, normalizeCapabilitySpec, MODEL_CAPABILITY_TEMPLATES } from "../../shared/model-capability-schema.js";
const CATEGORY_VARIABLES = Object.freeze({
  image: ["count", "width", "height", "megapixels", "quality", "resolution", "ratio", "referenceImageCount"],
  video: ["count", "duration", "width", "height", "pixels", "resolution", "ratio", "referenceImageCount", "referenceVideoCount", "referenceVideoSeconds"],
  reasoning: ["count", "inputTokens", "outputTokens", "cachedTokens"],
  multimodal: ["count", "inputTokens", "outputTokens", "imageCount", "videoSeconds", "audioSeconds"],
});

const ARITHMETIC_OPERATORS = new Set(["add", "subtract", "multiply", "divide"]);
const COMPARISON_OPERATORS = new Set(["==", "!=", ">", "<", ">=", "<=", "in"]);
const FUNCTION_OPERATORS = new Set(["ceil", "floor", "min", "max"]);
const MAX_AST_DEPTH = 16;
const MAX_AST_NODES = 256;

function finiteNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${label} 必须是有限数字`);
  return number;
}

function normalizeCategory(value) {
  const category = String(value || "").trim().toLowerCase();
  if (!CATEGORY_VARIABLES[category]) throw new Error("模型分类必须是 image、video、reasoning 或 multimodal");
  return category;
}

function normalizeMode(value) {
  const mode = String(value || "").trim().toLowerCase();
  if (!["per_request", "per_token", "formula"].includes(mode)) {
    throw new Error("计价模式必须是 per_request、per_token 或 formula");
  }
  return mode;
}

function validateNode(node, variables, state, depth = 0) {
  if (!node || typeof node !== "object" || Array.isArray(node)) throw new Error("表达式节点必须是 JSON 对象");
  state.nodes += 1;
  if (state.nodes > MAX_AST_NODES) throw new Error(`表达式节点不能超过 ${MAX_AST_NODES} 个`);
  if (depth > MAX_AST_DEPTH) throw new Error(`表达式深度不能超过 ${MAX_AST_DEPTH} 层`);

  if (node.type === "literal") {
    if (!["string", "number", "boolean"].includes(typeof node.value) && !Array.isArray(node.value)) {
      throw new Error("literal 只允许字符串、数字、布尔值或数组");
    }
    if (typeof node.value === "number" && !Number.isFinite(node.value)) {
      throw new Error("literal 数字必须是有限数字");
    }
    if (Array.isArray(node.value) && node.value.some(item => (typeof item === "number" && !Number.isFinite(item)) || !["string", "number", "boolean"].includes(typeof item))) {
      throw new Error("literal 数组只允许有限数字和其他基础值");
    }
    return;
  }
  if (node.type === "variable") {
    const name = String(node.name || "");
    if (!variables.has(name)) throw new Error(`变量 ${name || "(空)"} 不在当前分类白名单中`);
    state.variables.add(name);
    return;
  }

  const op = String(node.op || "");
  if (ARITHMETIC_OPERATORS.has(op) || COMPARISON_OPERATORS.has(op)) {
    if (!Array.isArray(node.args) || node.args.length !== 2) throw new Error(`${op} 必须包含两个 args`);
    node.args.forEach(child => validateNode(child, variables, state, depth + 1));
    return;
  }
  if (op === "if") {
    if (!node.condition || !node.then || !node.else) throw new Error("if 必须包含 condition、then 和 else");
    validateNode(node.condition, variables, state, depth + 1);
    validateNode(node.then, variables, state, depth + 1);
    validateNode(node.else, variables, state, depth + 1);
    return;
  }
  if (FUNCTION_OPERATORS.has(op)) {
    const expectedArgs = ["ceil", "floor"].includes(op) ? 1 : 2;
    if (!Array.isArray(node.args) || node.args.length !== expectedArgs) throw new Error(`${op} 必须包含 ${expectedArgs} 个 args`);
    node.args.forEach(child => validateNode(child, variables, state, depth + 1));
    return;
  }
  throw new Error(`不支持的表达式操作符：${op || "(空)"}`);
}

function evaluateNode(node, context) {
  if (node.type === "literal") return node.value;
  if (node.type === "variable") return context[node.name];
  if (node.op === "if") return evaluateNode(node.condition, context) ? evaluateNode(node.then, context) : evaluateNode(node.else, context);

  if (node.op === "ceil") return Math.ceil(finiteNumber(evaluateNode(node.args[0], context), "ceil 参数"));
  if (node.op === "floor") return Math.floor(finiteNumber(evaluateNode(node.args[0], context), "floor 参数"));
  if (node.op === "min") return Math.min(finiteNumber(evaluateNode(node.args[0], context), "min 左值"), finiteNumber(evaluateNode(node.args[1], context), "min 右值"));
  if (node.op === "max") return Math.max(finiteNumber(evaluateNode(node.args[0], context), "max 左值"), finiteNumber(evaluateNode(node.args[1], context), "max 右值"));

  const left = evaluateNode(node.args[0], context);
  const right = evaluateNode(node.args[1], context);
  if (node.op === "==") return left === right;
  if (node.op === "!=") return left !== right;
  if (node.op === ">") return finiteNumber(left, "比较左值") > finiteNumber(right, "比较右值");
  if (node.op === "<") return finiteNumber(left, "比较左值") < finiteNumber(right, "比较右值");
  if (node.op === ">=") return finiteNumber(left, "比较左值") >= finiteNumber(right, "比较右值");
  if (node.op === "<=") return finiteNumber(left, "比较左值") <= finiteNumber(right, "比较右值");
  if (node.op === "in") return Array.isArray(right) && right.includes(left);

  const a = finiteNumber(left, `${node.op} 左值`);
  const b = finiteNumber(right, `${node.op} 右值`);
  if (node.op === "add") return a + b;
  if (node.op === "subtract") return a - b;
  if (node.op === "multiply") return a * b;
  if (b === 0) throw new Error("表达式不能除以零");
  return a / b;
}

export function validatePricingRule(input = {}) {
  const category = normalizeCategory(input.category);
  const mode = normalizeMode(input.mode);
  const normalized = { category, mode };
  if (mode === "per_request") {
    normalized.amount = finiteNumber(input.amount, "单次价格");
    if (normalized.amount < 0) throw new Error("价格不能为负数");
  } else if (mode === "per_token") {
    normalized.inputPer1k = finiteNumber(input.inputPer1k ?? 0, "输入 Token 单价");
    normalized.outputPer1k = finiteNumber(input.outputPer1k ?? 0, "输出 Token 单价");
    normalized.cachedPer1k = finiteNumber(input.cachedPer1k ?? 0, "缓存 Token 单价");
    if ([normalized.inputPer1k, normalized.outputPer1k, normalized.cachedPer1k].some(value => value < 0)) {
      throw new Error("Token 单价不能为负数");
    }
  } else {
    const state = { nodes: 0, variables: new Set() };
    validateNode(input.expression, new Set(CATEGORY_VARIABLES[category]), state);
    normalized.expression = input.expression;
    normalized.variables = [...state.variables];
    normalized.nodeCount = state.nodes;
  }
  return normalized;
}

export function quotePricingRule(input = {}, parameters = {}) {
  const rule = validatePricingRule(input);
  let amount = 0;
  if (rule.mode === "per_request") {
    amount = rule.amount * Math.max(1, finiteNumber(parameters.count ?? 1, "请求数量"));
  } else if (rule.mode === "per_token") {
    amount = (Math.max(0, finiteNumber(parameters.inputTokens ?? 0, "输入 Token")) / 1000) * rule.inputPer1k
      + (Math.max(0, finiteNumber(parameters.outputTokens ?? 0, "输出 Token")) / 1000) * rule.outputPer1k
      + (Math.max(0, finiteNumber(parameters.cachedTokens ?? 0, "缓存 Token")) / 1000) * rule.cachedPer1k;
  } else {
    const context = {};
    for (const name of CATEGORY_VARIABLES[rule.category]) {
      const raw = parameters[name];
      if (["quality", "resolution", "ratio"].includes(name)) context[name] = String(raw ?? "");
      else context[name] = finiteNumber(raw ?? (name === "count" ? 1 : 0), name);
    }
    amount = finiteNumber(evaluateNode(rule.expression, context), "试算结果");
  }
  if (!Number.isFinite(amount) || amount < 0) throw new Error("试算结果必须是非负有限数字");
  return { amount: Math.round((amount + Number.EPSILON) * 1000000) / 1000000, category: rule.category, mode: rule.mode };
}

export function buildPricingLlmPrompt(categoryInput) {
  const category = normalizeCategory(categoryInput);
  const variables = CATEGORY_VARIABLES[category];
  return [
    "你是 WalAngX 计价规则助手。只输出一个 JSON AST，不要输出 Markdown、解释、JavaScript 或函数。",
    `模型分类：${category}`,
    `允许变量：${variables.join(", ")}`,
    "允许叶子：{\"type\":\"literal\",\"value\":数字|字符串|布尔值|基础值数组}；{\"type\":\"variable\",\"name\":\"白名单变量\"}",
    "允许二元操作：add、subtract、multiply、divide、==、!=、>、<、>=、<=、in，格式为 {\"op\":\"操作符\",\"args\":[左节点,右节点]}。",
    "允许函数操作：ceil、floor 各接收一个 args；min、max 各接收两个 args。",
    "允许条件：{\"op\":\"if\",\"condition\":条件节点,\"then\":价格节点,\"else\":价格节点}。",
    `限制：最大深度 ${MAX_AST_DEPTH}、最多 ${MAX_AST_NODES} 个节点；不得除零；最终价格必须是非负有限数字。`,
    "示例：{\"op\":\"multiply\",\"args\":[{\"type\":\"literal\",\"value\":10},{\"type\":\"variable\",\"name\":\"count\"}]}",
    "请根据管理员接下来提供的自然语言计价需求生成完整 JSON AST。",
  ].join("\n");
}

import { discoveredModelProfile, suggestModelProtocolId } from "../../shared/model-protocol-selection.js";

function discoveryCapability(connection = {}, modelId = "", presets = {}) {
  const value = String(modelId || "").toLowerCase();
  const isVideo = /video|seedance|veo|kling|hailuo|wan[-_ ]?\d|sora|luma|runway|happy[-_ ]?horse|grok[-_ ]?imagine[-_ ]?video/.test(value);
  const profileId = discoveredModelProfile(modelId, connection.defaultCapabilityProfileId);
  const family = profileId === "video-generation" ? "video" : profileId === "text-generation" ? "text" : profileId === "multimodal" ? "multimodal" : "image";
  const role = family === "video" ? "video-generate" : family === "text" ? "text" : family === "multimodal" ? "multimodal" : "generate";
  const templateId = inferCapabilityTemplateId({
    modelId,
    upstreamModel: modelId,
    adapterId: connection.adapterId,
    protocol: connection.presetId,
    role,
    family,
  });
  const spec = normalizeCapabilitySpec({}, { templateId, family, role, profileId });
  return {
    capabilityProfileId: profileId,
    protocolPresetId: suggestModelProtocolId(presets[connection.presetId], profileId, presets),
    capabilityTemplateId: spec.templateId,
    capabilitySpec: spec,
    capabilitySummary: capabilitySummary(spec),
    capabilityStatus: "unconfigured",
    capabilitySource: "discovery",
    requiresReview: true,
  };
}


function discoveryUrl(connection, preset) {
  const explicitPath = String(preset?.modelDiscoveryPath || "").trim();
  const compatiblePreset = /openai|dashscope-compatible/.test(String(preset?.id || ""));
  let velApiEndpoint = false;
  try { velApiEndpoint = /(^|\.)api\.velapi\.cc$/i.test(new URL(connection.endpoint).hostname); } catch {}
  if (!explicitPath && !compatiblePreset && !velApiEndpoint) return null;
  const url = new URL(connection.endpoint);
  if (explicitPath) {
    if (!explicitPath.startsWith("/") || explicitPath.startsWith("//")) throw new Error("模型发现路径必须是站内绝对路径");
    url.pathname = explicitPath;
  } else if (/\/v1(?:\/.*)?$/.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/v1(?:\/.*)?$/, "/v1/models");
  } else if (/\/compatible-mode\/v1(?:\/.*)?$/.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/compatible-mode\/v1(?:\/.*)?$/, "/compatible-mode/v1/models");
  } else {
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/v1/models`;
  }
  url.search = "";
  url.hash = "";
  return url;
}

export async function discoverProviderModels({ connection, preset, fetchImpl = fetch, timeoutMs = 12000 }) {
  if (!connection) throw new Error("供应商渠道不存在");
  const url = discoveryUrl(connection, preset);
  if (!url) return { supported: false, reason: "当前协议未配置上游模型发现路径", candidates: null };
  if (connection.authMode !== "none" && !connection.apiKey) throw new Error("请先配置渠道凭证再拉取上游模型");
  const headers = { Accept: "application/json" };
  if (connection.apiKey) {
    if (connection.authMode === "xApiKey") headers["x-api-key"] = connection.apiKey;
    else if (connection.authMode !== "none") headers.Authorization = `Bearer ${connection.apiKey}`;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.min(30000, Number(timeoutMs) || 12000)));
  try {
    const response = await fetchImpl(url, { method: "GET", headers, signal: controller.signal, redirect: "error" });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new Error(`供应商凭证无效（HTTP ${response.status}）· 请在渠道「配置」中更新 API Key`);
      if (response.status === 404) throw new Error("模型发现接口不存在（HTTP 404）· 请在渠道「配置」中检查 Endpoint");
      if (response.status === 429) throw new Error("供应商请求频率受限（HTTP 429）· 请稍后重试");
      throw new Error(`上游返回 HTTP ${response.status}`);
    }
    const payload = await response.json();
    const rows = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : [];
    const models = rows.map(item => typeof item === "string" ? { id: item } : {
      id: String(item?.id || item?.name || "").trim(),
      ownedBy: String(item?.owned_by || item?.ownedBy || "").trim(),
      created: item?.created || null,
    }).filter(item => item.id).slice(0, 2000);
    return {
      supported: true,
      candidates: { fetchedAt: new Date().toISOString(), models, count: models.length },
    };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("上游模型发现超时，请检查 Endpoint 或代理连接");
    const cause = error?.cause?.code || error?.cause?.message || "";
    const raw = String(error?.message || "上游模型发现失败");
    const detail = cause ? `${raw} (${cause})` : raw;
    const networkHint = /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|fetch failed/i.test(detail)
      ? "· 请检查 Endpoint、本机网络或代理设置（HTTPS_PROXY）"
      : "";
    throw new Error(`${detail.replace(/https?:\/\/\S+/gi, "[endpoint]")}${networkHint}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverSupplierModels({ supplierId, connections = [], presets = {}, fetchImpl = fetch, timeoutMs = 12000 }) {
  const id = String(supplierId || "").trim();
  const supplierConnections = connections.filter(Boolean);
  if (!id || !supplierConnections.length) throw new Error("供应商不存在或没有可用渠道");

  const groups = new Map();
  const sourceErrors = [];
  let discoveryCapableCount = 0;
  for (const connection of supplierConnections) {
    const preset = presets[connection.presetId];
    let url;
    try {
      url = discoveryUrl(connection, preset);
    } catch (error) {
      sourceErrors.push({ channelId: connection.id, reason: String(error?.message || "模型发现地址无效") });
      continue;
    }
    if (!url) continue;
    discoveryCapableCount += 1;
    if (connection.authMode !== "none" && !connection.apiKey) {
      sourceErrors.push({ channelId: connection.id, reason: "渠道凭证未配置" });
      continue;
    }
    const credentialHash = createHash("sha256").update(String(connection.apiKey || "")).digest("hex");
    const key = [url.toString(), connection.presetId, connection.authMode, credentialHash].join("\n");
    const group = groups.get(key) || { connection, preset, connections: [] };
    group.connections.push(connection);
    groups.set(key, group);
  }

  if (!groups.size) {
    return {
      supported: false,
      reason: discoveryCapableCount
        ? "该供应商没有已配置凭证的模型发现来源"
        : "该供应商协议未配置上游模型发现路径",
      candidates: null,
      sourceErrors,
    };
  }

  const outcomes = await Promise.all([...groups.values()].map(async group => {
    try {
      const result = await discoverProviderModels({ connection: group.connection, preset: group.preset, fetchImpl, timeoutMs });
      return { group, result };
    } catch (error) {
      return { group, error: String(error?.message || "上游模型发现失败") };
    }
  }));

  const modelsById = new Map();
  let sourceCount = 0;
  for (const outcome of outcomes) {
    if (outcome.error) {
      sourceErrors.push({ channelId: outcome.group.connection.id, reason: outcome.error });
      continue;
    }
    if (!outcome.result?.candidates) continue;
    sourceCount += 1;
    for (const model of outcome.result.candidates.models || []) {
      const matched = outcome.group.connections.find(connection => String(connection.upstreamModel || "").trim() === model.id);
      const source = matched || outcome.group.connection;
      const capability = discoveryCapability(source, model.id, presets);
      const selectionId = `${source.id}:${model.id}`
      const candidate = {
        ...model,
        selectionId,
        channelId: source.id,
        sourceLabel: source.label || source.id,
        presetId: source.presetId,
        ...capability,
        matchedSource: Boolean(matched),
      };
      const current = modelsById.get(selectionId);
      if (!current || (!current.matchedSource && candidate.matchedSource)) modelsById.set(selectionId, candidate);
    }
  }

  if (!sourceCount && sourceErrors.length) {
    const reasons = [...new Set(sourceErrors.map(item => item.reason).filter(Boolean))];
    throw new Error(`供应商模型拉取失败：${reasons.join("；")}`);
  }

  const models = [...modelsById.values()].slice(0, 5000).map(({ matchedSource: _matchedSource, ...model }) => model);
  return {
    supported: true,
    supplierId: id,
    candidates: {
      fetchedAt: new Date().toISOString(),
      models,
      count: models.length,
      sourceCount,
    },
    sourceErrors,
  };
}

function categoryForModel(model = {}) {
  const role = String(model.role || "").toLowerCase();
  if (role === "video-generate") return "video";
  if (["video-understanding", "vision", "ocr"].includes(role)) return "multimodal";
  if (["text", "selling-points"].includes(role)) return "reasoning";
  return "image";
}

function supplierIdentity(connection = {}) {
  try {
    const hostname = new URL(connection.endpoint).hostname.toLowerCase();
    return { id: hostname.replace(/[^a-z0-9.-]+/g, "-") || "unassigned", name: hostname || "未分组供应商" };
  } catch {
    return { id: "unassigned", name: "未分组供应商" };
  }
}

function parameterCapabilityValues(parameters = {}, name) {
  const item = parameters?.[name];
  return Array.isArray(item) ? item : item?.values || item?.options || [];
}

function pricingSummary(model = {}) {
  const rule = model.resourcePricing;
  if (!rule) return { mode: "unconfigured", base: 0, resourcePricing: null, effectiveSample: null, effectiveSource: "unconfigured" };
  const category = rule.category || categoryForModel(model);
  const defaults = category === "video"
    ? { count: 1, duration: 5, resolution: "720p", ratio: "16:9", referenceImageCount: 0, referenceVideoCount: 0, referenceVideoSeconds: 0 }
    : category === "reasoning"
      ? { count: 1, inputTokens: 1000, outputTokens: 1000, cachedTokens: 0 }
      : category === "multimodal"
        ? { count: 1, inputTokens: 0, outputTokens: 0, imageCount: 1, videoSeconds: 0, audioSeconds: 0 }
        : { count: 1, width: 1024, height: 1024, megapixels: 1, quality: "low", resolution: "1K", referenceImageCount: 0 };
  const effectiveSample = quotePricingRule(rule, defaults).amount;
  return { mode: rule.mode, base: effectiveSample, resourcePricing: rule, effectiveSample, effectiveSource: "resourcePricing" };
}

export function createAdminResourceWorkspaceService({ modelRoutingService, getModelStore, getPricingStore, getStorageStatus }) {
  function workspace() {
    const routing = modelRoutingService.listAdmin();
    const models = getModelStore() || {};
    const supplierMap = new Map();
    const channels = (routing.channels || []).map(channel => {
      const supplier = supplierIdentity(channel);
      const current = supplierMap.get(supplier.id) || { ...supplier, channelIds: [], enabledChannels: 0 };
      current.channelIds.push(channel.id);
      if (channel.enabled) current.enabledChannels += 1;
      supplierMap.set(supplier.id, current);
      const { apiKey: _maskedCredential, ...safeChannel } = channel;
      return {
        ...safeChannel,
        // 一卡一key：卡片展示脱敏密钥（前 6 后 4），完整密钥永不下发
        apiKeyMasked: modelRoutingService.maskedApiKeyForChannel(channel.id),
        capabilityProfileId: safeChannel.defaultCapabilityProfileId || "image-generation",
        supplierId: supplier.id,
      };
    });
    const channelById = Object.fromEntries(channels.map(channel => [channel.id, channel]));
    const upstreamModels = (routing.channelModels || []).map(channelModel => {
      const channel = channelById[channelModel.channelId] || {};
      const capabilities = effectiveCapabilities({
        ...channelModel,
        id: channelModel.id,
        role: channelModel.capabilityProfileId === "video-generation" ? "video-generate" : channelModel.capabilityProfileId === "text-generation" ? "text" : channelModel.capabilityProfileId === "multimodal" ? "multimodal" : "generate",
      });
      return {
        ...channelModel,
        connectionId: channelModel.id,
        supplierId: channel.supplierId || "unassigned",
        channelLabel: channel.label || channelModel.channelId,
        channelEnabled: channel.enabled === true,
        capabilities,
        capabilitySummary: channelModel.capabilitySummary || capabilitySummary(capabilities),
        capabilityStatus: channelModel.capabilityStatus || channelModel.capabilitySpec?.capabilityStatus || 'legacy',
        capabilitySource: channelModel.capabilitySource || channelModel.capabilitySpec?.capabilitySource || 'legacy',
        requiresReview: channelModel.requiresReview === true || channelModel.capabilityStatus === "unconfigured" || channelModel.capabilitySpec?.capabilityStatus === "unconfigured",
        supportedResolutions: parameterCapabilityValues(channelModel.parameterCapabilities, "resolution"),
      };
    });
    const logicalModels = Object.entries(models)
      .filter(([id, model]) => !id.startsWith("_") && model && typeof model === "object")
      .map(([id, model]) => {
        const capabilities = modelRoutingService.publicCapabilities?.(id)
          || effectiveCapabilities({ ...model, id });
        return {
          id,
          label: model.label || model.name || id,
          category: categoryForModel(model),
          role: model.role || "generate",
          active: model.active !== false,
          visible: model.visible !== false,
          binding: routing.bindings[id] || null,
          pricing: pricingSummary({ ...model, id }),
          minTier: model.minTier || "free",
          capabilities,
          capabilitySummary: capabilitySummary(capabilities),
        };
      });
    const snapshot = { protocols: routing.presets, channels, upstreamModels, routes: routing.routeGroups, bindings: routing.bindings, logicalModels };
    const version = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex").slice(0, 12);
    const storage = getStorageStatus?.() || { configured: false, valid: false };
    return {
      version: { id: version, generatedAt: new Date().toISOString(), source: "resource-workspace-state" },
      storage: { target: "oss", current: "local-json-compat", configured: storage.configured === true, valid: storage.valid === true },
      capabilityProfiles: routing.capabilityProfiles || [],
      capabilityCatalog: Object.values(MODEL_CAPABILITY_TEMPLATES),
      protocols: routing.presets,
      suppliers: [...supplierMap.values()],
      channels,
      upstreamModels,
      logicalModels,
      routes: routing.routeGroups,
      bindings: routing.bindings,
      pricing: { userCharge: logicalModels.map(model => ({ modelId: model.id, ...model.pricing })) },
    };
  }

  return { workspace };
}

export { CATEGORY_VARIABLES };
