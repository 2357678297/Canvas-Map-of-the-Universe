function normalizeModelKey(value = "") {
  return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function normalizedModelCandidates(modelId, model = {}) {
  return [modelId, model.name, model.api?.model, ...(Array.isArray(model.models) ? model.models : [])]
    .map(normalizeModelKey);
}

function isBaseGptImage2Model(modelId, model = {}) {
  const candidates = normalizedModelCandidates(modelId, model);
  return candidates.some(value => value === "image2" || value === "gptimage2");
}

function isBaseNanoBanana2Model(modelId, model = {}) {
  const candidates = normalizedModelCandidates(modelId, model);
  return candidates.some(value => ["nanobanana2", "nanobanana2new", "nanobanana2newedit"].includes(value));
}

function supplierRank(modelId, model = {}) {
  const identity = normalizeModelKey([
    modelId,
    model.label,
    model.name,
    model.api?.endpoint,
  ].filter(Boolean).join(" "));
  if (/grsai|dakka|(?:^|[^a-z])ga/.test(identity)) return 0;
  if (/bytecat|(?:^|[^a-z])bc/.test(identity)) return 1;
  if (/sudocode|(?:^|[^a-z])sc/.test(identity)) return 2;
  if (/poyo/.test(identity)) return 3;
  return 10;
}

/** ByteCat production API host. www. is the portal and rejects server IPs. */
const BYTECAT_API_HOST = "api.bytecatcode.org";

/**
 * Normalize BC supplier endpoint + upstream model id.
 * - www.bytecatcode.org -> api.bytecatcode.org
 * - gpt-image2 (no hyphen) -> gpt-image-2 (ByteCat registered id)
 */
export function normalizeByteCatApiConfig(api = {}, model = {}) {
  const next = { ...(api || {}) };
  const endpointRaw = String(next.endpoint || model.endpoint || "").trim();
  if (!endpointRaw) return next;

  let host = "";
  try {
    host = new URL(endpointRaw.includes("://") ? endpointRaw : ("https://" + endpointRaw)).host.toLowerCase();
  } catch {
    host = endpointRaw.toLowerCase();
  }

  const identity = normalizeModelKey([
    model.label,
    model.name,
    host,
    endpointRaw,
  ].filter(Boolean).join(" "));

  const looksByteCat = host.includes("bytecatcode.org") || /bytecat|(?:^|[^a-z])bc(?:$|[^a-z])/.test(identity);
  if (!looksByteCat) return next;

  if (host.includes("bytecatcode.org")) {
    try {
      const u = new URL(endpointRaw.includes("://") ? endpointRaw : ("https://" + endpointRaw));
      u.protocol = "https:";
      u.host = BYTECAT_API_HOST;
      next.endpoint = u.toString().replace(/\/+$/, "");
    } catch {
      next.endpoint = "https://" + BYTECAT_API_HOST;
    }
  }

  const upstream = String(next.model || model.name || "").trim();
  if (normalizeModelKey(upstream) === "gptimage2") {
    next.model = "gpt-image-2";
  }
  return next;
}


function buildDirectCandidates(store, logicalModel, { matcher, channelId }) {
  const rows = Object.entries(store)
    .filter(([id, model]) => id && !id.startsWith("_") && model?.active !== false && matcher(id, model))
    .sort(([leftId, left], [rightId, right]) => {
      return supplierRank(leftId, left) - supplierRank(rightId, right) || leftId.localeCompare(rightId);
    });

  const seenHosts = new Set();
  const candidates = [];
  for (const [id, model] of rows) {
    const api = normalizeByteCatApiConfig(model.api || {}, { ...model, name: model.name || id, label: model.label || id });
    const endpoint = String(api.endpoint || model.endpoint || "").replace(/\/+$/, "");
    const apiKey = api.apiKey || model.apiKey || "";
    if (!endpoint || !apiKey) continue;

    let host = endpoint.toLowerCase();
    try { host = new URL(endpoint).host.toLowerCase(); } catch {}
    if (seenHosts.has(host)) continue;
    seenHosts.add(host);

    candidates.push({
      modelId: id,
      adapterId: id,
      model: api.model || model.name || id,
      endpoint,
      apiKey,
      authMode: api.authMode || model.authMode || "bearer",
      generationPath: api.generationPath || "",
      protocol: api.protocol || "",
      template: model.template || "openai-images",
      pollIntervalMs: api.pollIntervalMs,
      timeoutSeconds: api.timeoutSeconds,
      channelId,
      providerId: `model:${id}`,
      providerName: model.label || model.name || id,
      costPerImage: logicalModel.costPerImage ?? 0,
    });
  }
  return candidates;
}

export function buildGptImage2DirectCandidates(store = {}, logicalModel = {}) {
  return buildDirectCandidates(store, logicalModel, {
    matcher: isBaseGptImage2Model,
    channelId: "image-router",
  });
}

export function buildNanoBanana2DirectCandidates(store = {}, logicalModel = {}) {
  return buildDirectCandidates(store, logicalModel, {
    matcher: isBaseNanoBanana2Model,
    channelId: "banana2-router",
  });
}
