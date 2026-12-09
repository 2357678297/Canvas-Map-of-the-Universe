const DEFAULT_UPSCALE_COST = 200;
export const UPSCALE_WORKFLOW_ID = "upscale_4k";
const DEFAULT_UPSCALE_MODELS = [
  "nano-banana-pro-4k-vip",
  "nano-banana-pro-vip",
  "nano-banana-pro",
  "nano-banana-2",
];

function compactModelKey(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function isUpscaleModelEligible(modelId, model = {}) {
  const id = String(modelId || "").trim();
  if (!id || id.startsWith("_") || model.active === false) return false;
  if (/^(?:poyo|ga|bc|sc)[-_]/i.test(id)) return false;
  const role = String(model.role || "generate").toLowerCase();
  if (!["generate", "ai-edit", "cross-border", "domestic"].includes(role)) return false;
  const candidates = [id, model.name, model.api?.model, ...(Array.isArray(model.models) ? model.models : [])]
    .map(compactModelKey);
  return candidates.some(value => value.includes("nanobanana"));
}

export function listUpscaleModels(modelStore = {}) {
  return Object.entries(modelStore)
    .filter(([id, model]) => isUpscaleModelEligible(id, model))
    .map(([id, model]) => ({
      id,
      label: String(model.label || model.name || id),
    }));
}

export function normalizeUpscaleConfig(modelStore = {}, input = modelStore._upscale || {}) {
  const availableModels = listUpscaleModels(modelStore);
  const availableIds = new Set(availableModels.map(model => model.id));
  const requestedIds = Array.isArray(input?.modelIds) ? input.modelIds : [];
  let modelIds = [...new Set(requestedIds.map(value => String(value || "").trim()).filter(id => availableIds.has(id)))];
  if (!modelIds.length) {
    modelIds = DEFAULT_UPSCALE_MODELS.filter(id => availableIds.has(id));
  }
  if (!modelIds.length && availableModels[0]) modelIds = [availableModels[0].id];

  const requestedDefault = String(input?.defaultModelId || "").trim();
  const defaultModelId = modelIds.includes(requestedDefault) ? requestedDefault : (modelIds[0] || "");
  const legacyCost = normalizeUpscaleCost(input?.costCredits, DEFAULT_UPSCALE_COST);
  const rawModelCosts = input?.modelCosts && typeof input.modelCosts === "object" && !Array.isArray(input.modelCosts)
    ? input.modelCosts
    : {};
  const modelCosts = Object.fromEntries(modelIds.map(id => [
    id,
    normalizeUpscaleCost(rawModelCosts[id], legacyCost),
  ]));
  const costCredits = modelCosts[defaultModelId] ?? legacyCost;

  return { modelIds, defaultModelId, modelCosts, costCredits, availableModels };
}

function normalizeUpscaleCost(value, fallback = DEFAULT_UPSCALE_COST) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return Math.min(999999, Math.max(0, Number.parseInt(fallback, 10) || 0));
  return Math.min(999999, Math.max(0, parsed));
}

export function publicUpscaleConfig(modelStore = {}) {
  const config = normalizeUpscaleConfig(modelStore);
  const selected = new Set(config.modelIds);
  return {
    modelIds: config.modelIds,
    defaultModelId: config.defaultModelId,
    modelCosts: config.modelCosts,
    costCredits: config.costCredits,
    models: config.availableModels
      .filter(model => selected.has(model.id))
      .map(model => ({ ...model, costCredits: config.modelCosts[model.id] ?? DEFAULT_UPSCALE_COST })),
  };
}

export function resolveUpscaleBilling(modelStore = {}, requestedModelId = "") {
  const config = normalizeUpscaleConfig(modelStore);
  const requested = String(requestedModelId || "").trim();
  const modelId = config.modelIds.includes(requested) ? requested : config.defaultModelId;
  return {
    modelId,
    resolution: "4K",
    workflowId: UPSCALE_WORKFLOW_ID,
    unitCost: config.modelCosts[modelId] ?? DEFAULT_UPSCALE_COST,
  };
}

export function saveUpscaleConfig(modelStore = {}, input = {}) {
  const available = listUpscaleModels(modelStore);
  if (!available.length) throw new Error("当前没有可用于 4K 超分的编辑模型");
  if (!Array.isArray(input.modelIds) || !input.modelIds.length) throw new Error("至少选择一个 4K 超分模型");
  const availableIds = new Set(available.map(model => model.id));
  const requestedIds = [...new Set(input.modelIds.map(value => String(value || "").trim()).filter(Boolean))];
  if (requestedIds.some(id => !availableIds.has(id))) throw new Error("模型池包含不可用或不兼容的模型");
  const normalized = normalizeUpscaleConfig(modelStore, input);
  if (!normalized.modelIds.length) throw new Error("至少选择一个 4K 超分模型");
  modelStore._upscale = {
    modelIds: normalized.modelIds,
    defaultModelId: normalized.defaultModelId,
    modelCosts: normalized.modelCosts,
    // Keep the default model price for older frontends that only understand costCredits.
    costCredits: normalized.costCredits,
  };
  return normalized;
}
