// 模型目录：用户可见名称与公开可选状态的唯一权威。
// 内部模型 ID 继续服务路由、计费、适配器和历史追踪；用户可见名称只允许来自本目录。
// 历史/删除/停用/隐藏的模型一律以 RETIRED_MODEL_LABEL 呈现，不得回退为 raw ID。

export const RETIRED_MODEL_LABEL = "已下线模型";

const SHORT_LABELS = Object.freeze({
  image2: "GPT-Image2",
  "gpt-image-2": "GPT-Image2",
  "gpt-image2": "GPT-Image2",
  "poyo-gpt-image2": "GPT-Image2",
  "nano-banana-2": "Banana 2",
  "nano-banana-pro": "Banana Pro",
  "nano-banana-pro-vip": "Banana VIP",
  "poyo-nano-banana-2": "Banana 2",
  "seedream-5.0-pro": "Seedream Pro",
  "seedream-5.0-lite": "Seedream Lite",
  "seedance-2-fast": "Seedance 2 Fast",
});

// 用户可见全称。image2 是 GPT-Image2 的有效逻辑路由/计费 ID，其历史展示名保持 "GPT-Image2"。
export function publicModelLabel(modelId, model = {}) {
  const key = String(modelId || "");
  if (key === "image2") return "GPT-Image2";
  return String(model.label || model.name || "").trim() || key || "";
}

// 紧凑短名（用于空间受限的选择器），由目录统一提供，禁止组件按 ID 猜名。
export function modelShortLabel(modelId, model = {}) {
  const key = String(modelId || "");
  const explicit = String(model.shortLabel || "").trim();
  if (explicit) return explicit;
  if (SHORT_LABELS[key]) return SHORT_LABELS[key];
  return publicModelLabel(modelId, model);
}

// 依据路由拓扑判断某 ID 是否为当前公开模型（非内部连接）。
export function isPublicModelRoute(modelId, topology = {}) {
  const publicIds = topology.publicModelIds || new Set();
  if (publicIds.has(String(modelId))) return true;
  const internalIds = topology.internalConnectionIds || new Set();
  return !internalIds.has(String(modelId));
}

// 从 bindings + groups 构建路由拓扑。
export function buildRouteTopology(routeBindings = {}, routeGroups = {}) {
  const publicModelIds = new Set(Object.keys(routeBindings || {}));
  const internalConnectionIds = new Set();
  const groups = Array.isArray(routeGroups) ? routeGroups : Object.values(routeGroups || {});
  for (const group of groups) {
    if (group?.publicModelId) publicModelIds.add(String(group.publicModelId));
    for (const member of group?.members || []) {
      if (member?.connectionId) internalConnectionIds.add(String(member.connectionId));
    }
  }
  for (const [publicModelId, binding] of Object.entries(routeBindings || {})) {
    if (binding?.mode === "direct" && binding.connectionId && binding.connectionId !== publicModelId) {
      internalConnectionIds.add(String(binding.connectionId));
    }
  }
  return { publicModelIds, internalConnectionIds };
}

// 模型是否可被普通用户当前公开选择（active + visible + 非内部连接）。
export function isPubliclySelectableModel(modelId, model = {}, topology = {}) {
  const key = String(modelId || "");
  if (!key || key.startsWith("_")) return false;
  if (!model || model.active === false) return false;
  if (model.visible === false) return false;
  return isPublicModelRoute(key, topology);
}

// 规范化前端展示 descriptor。id/label/短名/角色/可用状态必须由此产出。
export function buildModelCatalogDescriptor(modelId, model = {}) {
  return {
    id: String(modelId),
    label: publicModelLabel(modelId, model),
    shortLabel: modelShortLabel(modelId, model),
    role: String(model.role || "generate").trim() || "generate",
    active: model.active !== false,
    visible: model.visible !== false,
    available: true,
  };
}

// 从 models.json 与路由数据构建当前公开模型目录（数组）。
export function buildPublicModelCatalog(modelStore = {}, routing = {}) {
  const topology = buildRouteTopology(routing.bindings || {}, routing.groups || routing.routeGroups || {});
  const catalog = [];
  for (const [id, model] of Object.entries(modelStore || {})) {
    if (isPubliclySelectableModel(id, model, topology)) {
      catalog.push(buildModelCatalogDescriptor(id, model));
    }
  }
  return catalog;
}

// 生成供 LLM 使用的精简目录文本；目录为空返回空串，调用方负责输出"当前未配置可用模型"。
export function modelCatalogPromptText(catalog = []) {
  if (!Array.isArray(catalog) || !catalog.length) return "";
  return catalog.map(item => `${item.id}（${item.label}）`).join("、");
}

// 依据目录映射解析模型显示名；未知/删除/隐藏一律回退 fallback（默认"已下线模型"）。
export function resolveModelDisplayLabel(modelId, catalogMap = {}, fallback = RETIRED_MODEL_LABEL) {
  const key = String(modelId || "");
  if (!key) return "";
  const entry = catalogMap[key];
  if (!entry) return fallback;
  return entry.label || key;
}
