function normalizeBillingKey(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

function hasGptImage2Identity(modelId, model = {}) {
  const candidates = [
    modelId,
    model.name,
    model.label,
    model.api?.model,
    ...(Array.isArray(model.models) ? model.models : []),
  ].map(normalizeBillingKey);
  return candidates.some(value => value === "image2" || value.includes("gptimage2"));
}

function hasNanoBanana2Identity(modelId, model = {}) {
  const candidates = [
    modelId,
    model.name,
    model.label,
    model.api?.model,
    ...(Array.isArray(model.models) ? model.models : []),
  ].map(normalizeBillingKey);
  return candidates.some(value => ["nanobanana2", "nanobanana2new", "nanobanana2newedit"].includes(value));
}

/**
 * Provider profiles are routing implementation details. Billing and free
 * quotas always belong to the public logical model selected by the user.
 *
 * 历史别名（image2 / nano-banana-2）只在目标逻辑模型确实存在时才接管计费：
 * 别名条目被删除后仍强行重定向，会让带定价的模型查不到价格。
 */
export function resolveBillingModelId(modelId, modelStore = {}) {
  const requestedId = String(modelId || "").trim();
  if (!requestedId) return requestedId;
  const model = modelStore[requestedId] || {};
  const channelId = normalizeBillingKey(model.channelId || model.providerId || model.imageProviderId || model.channel);

  if (modelStore["image2"] && (channelId === "imagerouter" || hasGptImage2Identity(requestedId, model))) return "image2";
  if (modelStore["nano-banana-2"] && (channelId === "banana2router" || hasNanoBanana2Identity(requestedId, model))) return "nano-banana-2";
  return requestedId;
}

export function modelInheritsBilling(modelId, modelStore = {}) {
  const billingModelId = resolveBillingModelId(modelId, modelStore);
  return Boolean(billingModelId && billingModelId !== modelId);
}
