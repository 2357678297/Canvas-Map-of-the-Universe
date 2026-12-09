import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverProviderModels } from "../server/services/admin-resource-workspace-service.js";
import { buildImportedChannelModelId, SYSTEM_PROVIDER_PRESETS } from "../server/services/model-routing-service.js";
import {
  UPSTREAM_MODEL_PRICING_VERSION,
  upstreamModelPricingEntry,
} from "../shared/upstream-model-pricing.js";

function readJson(file, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temp, file);
}

function modelPricingEntry(modelId, model = {}) {
  return upstreamModelPricingEntry(modelId, model.name, model.label, model.api?.model);
}

function capabilityProfileForCategory(category) {
  return ({
    image: "image-generation",
    video: "video-generation",
    reasoning: "text-generation",
    multimodal: "vision",
  })[String(category || "").trim().toLowerCase()] || "image-generation";
}

function bindingChannelModelIds(binding, routes) {
  if (!binding) return [];
  if (binding.mode === "group") {
    return (routes.groups?.[binding.routeGroupId]?.members || [])
      .filter(member => member?.enabled !== false)
      .map(member => String(member.channelModelId || member.connectionId || "").trim())
      .filter(Boolean);
  }
  return [String(binding.channelModelId || binding.connectionId || "").trim()].filter(Boolean);
}

function pricingEntryForBinding(binding, routes, channelModels) {
  const entries = bindingChannelModelIds(binding, routes)
    .map(id => channelModels[id])
    .filter(Boolean)
    .map(channelModel => upstreamModelPricingEntry(channelModel.upstreamModel));
  if (!entries.length || entries.some(entry => !entry)) return null;
  return entries.every(entry => entry.id === entries[0].id) ? entries[0] : null;
}

function sourceCandidates(connections) {
  const channelModels = Object.values(connections.channelModels || {});
  return Object.values(connections.channels || {})
    .filter(channel => channel?.endpoint && (channel.authMode === "none" || channel.apiKey))
    .map(channel => ({
      channel,
      score: channelModels.filter(model => model.channelId === channel.id && upstreamModelPricingEntry(model.upstreamModel)).length
        + (/velapi/i.test(String(channel.id || channel.label || channel.presetId || "")) ? 100 : 0),
    }))
    .filter(item => item.score > 0)
    .sort((left, right) => right.score - left.score);
}

async function importDiscoveredCatalogModels({ connections, presets }) {
  const errors = [];
  for (const { channel } of sourceCandidates(connections)) {
    const preset = presets[channel.presetId];
    if (!preset) continue;
    try {
      const discovery = await discoverProviderModels({ connection: channel, preset, timeoutMs: 20000 });
      if (!discovery.supported || !discovery.snapshot) continue;
      const discovered = discovery.snapshot.models
        .map(model => String(model.id || "").trim())
        .filter(modelId => upstreamModelPricingEntry(modelId));
      const created = [];
      for (const upstreamModel of discovered) {
        const duplicate = Object.values(connections.channelModels || {}).find(model => model.channelId === channel.id
          && String(model.upstreamModel || "").trim() === upstreamModel);
        if (duplicate) continue;
        const pricing = upstreamModelPricingEntry(upstreamModel);
        const id = buildImportedChannelModelId(channel.id, upstreamModel);
        if (connections.channelModels[id]) continue;
        connections.channelModels[id] = {
          id,
          channelId: channel.id,
          label: upstreamModel,
          capabilityProfileId: pricing.rule.category === "video" ? "video-generation" : "image-generation",
          upstreamModel,
          ...(pricing.parameterCapabilities ? { parameterCapabilities: structuredClone(pricing.parameterCapabilities) } : {}),
          ...(pricing.supportedQualities ? { supportedQualities: pricing.supportedQualities } : {}),
          enabled: false,
          configurationStatus: "unassigned",
          syncStatus: "imported",
          importedAt: new Date().toISOString(),
        };
        created.push(id);
      }
      return { discoveredCount: discovered.length, createdCount: created.length };
    } catch (error) {
      errors.push(String(error?.message || "上游模型发现失败"));
    }
  }
  if (errors.length) throw new Error("文档价格模型的上游发现失败");
  throw new Error("没有可用于文档价格模型发现的供应商渠道");
}

export async function applyUpstreamModelPricing({ dataDir, discover = false } = {}) {
  const modelsFile = path.join(dataDir, "models.json");
  const connectionsFile = path.join(dataDir, "provider-connections.json");
  const routesFile = path.join(dataDir, "route-groups.json");
  const presetsFile = path.join(dataDir, "provider-presets.json");
  const models = readJson(modelsFile, {});
  const connections = readJson(connectionsFile, { schemaVersion: 2, channels: {}, channelModels: {} });
  const routes = readJson(routesFile, { schemaVersion: 2, bindings: {}, groups: {} });
  connections.channels ||= {};
  connections.channelModels ||= {};

  const customPresets = readJson(presetsFile, { presets: {} });
  const presets = { ...SYSTEM_PROVIDER_PRESETS, ...(customPresets.presets || {}) };
  const discovery = discover ? await importDiscoveredCatalogModels({ connections, presets }) : { discoveredCount: 0, createdCount: 0 };

  const directOwners = new Map();
  for (const [publicModelId, binding] of Object.entries(routes.bindings || {})) {
    if (binding?.mode !== "group") {
      const channelModelId = String(binding?.channelModelId || binding?.connectionId || "").trim();
      if (channelModelId) directOwners.set(channelModelId, publicModelId);
    }
  }

  const correctedMappings = [];
  const updatedCapabilities = [];
  for (const channelModel of Object.values(connections.channelModels)) {
    const sourcePricing = upstreamModelPricingEntry(channelModel.upstreamModel);
    if (!sourcePricing) continue;
    const expectedProfile = capabilityProfileForCategory(sourcePricing.rule.category);
    if (channelModel.capabilityProfileId !== expectedProfile) {
      channelModel.capabilityProfileId = expectedProfile;
      channelModel.updatedAt = new Date().toISOString();
      updatedCapabilities.push(channelModel.id);
    }
    if (sourcePricing.parameterCapabilities) {
      const nextCapabilities = structuredClone(sourcePricing.parameterCapabilities);
      if (JSON.stringify(channelModel.parameterCapabilities || null) !== JSON.stringify(nextCapabilities)) {
        channelModel.parameterCapabilities = nextCapabilities;
        channelModel.updatedAt = new Date().toISOString();
        updatedCapabilities.push(channelModel.id);
      }
    } else if (channelModel.parameterCapabilities) {
      delete channelModel.parameterCapabilities;
      channelModel.updatedAt = new Date().toISOString();
      updatedCapabilities.push(channelModel.id);
    }
    if (sourcePricing.supportedQualities) {
      const current = Array.isArray(channelModel.supportedQualities) ? channelModel.supportedQualities : [];
      if (JSON.stringify(current) !== JSON.stringify(sourcePricing.supportedQualities)) {
        channelModel.supportedQualities = [...sourcePricing.supportedQualities];
        channelModel.updatedAt = new Date().toISOString();
        updatedCapabilities.push(channelModel.id);
      }
    }
    const currentLogicalId = String(channelModel.logicalModelId || "").trim();
    const currentPricing = currentLogicalId ? modelPricingEntry(currentLogicalId, models[currentLogicalId]) : null;
    const directOwner = directOwners.get(channelModel.id);
    const ownerPricing = directOwner ? modelPricingEntry(directOwner, models[directOwner]) : null;
    if (directOwner && ownerPricing?.id === sourcePricing.id
      && currentLogicalId !== directOwner
      && (!currentPricing || currentPricing.id !== sourcePricing.id)) {
      channelModel.logicalModelId = directOwner;
      channelModel.configurationStatus = "mapped";
      channelModel.updatedAt = new Date().toISOString();
      correctedMappings.push(channelModel.id);
    }
  }

  const pricedModels = [];
  for (const [modelId, model] of Object.entries(models)) {
    if (modelId.startsWith("_") || !model || typeof model !== "object") continue;
    const pricing = modelPricingEntry(modelId, model)
      || pricingEntryForBinding(routes.bindings?.[modelId], routes, connections.channelModels);
    if (!pricing) continue;
    if (pricing.supportedQualities) {
        model.supportedQualities = [...pricing.supportedQualities];
        model.defaultQuality = pricing.defaultQuality || pricing.supportedQualities[0];
      }
    if (pricing.parameterCapabilities) {
      model.parameterCapabilities = structuredClone(pricing.parameterCapabilities);
    } else {
      delete model.parameterCapabilities;
    }
    const category = pricing.rule.category;
    model.capabilityProfileId = capabilityProfileForCategory(category);
    if (category === "video") {
      model.role = "video-generate";
      model.type = "video";
    } else if (category === "image" && model.role === "video-generate") {
      model.role = "generate";
      model.type = "image";
    }
    if (!pricing.supportedQualities) {
      delete model.supportedQualities;
      delete model.defaultQuality;
    }
    if (model.resourcePricing && Number(model.resourcePricingCatalogVersion) === UPSTREAM_MODEL_PRICING_VERSION) continue;
    model.resourcePricing = pricing.rule;
    model.resourcePricingCatalogVersion = pricing.version;
    model.pricingAuthority = "model";
    model.pricingMode = "formula";
    delete model.cost;
    delete model.costPerImage;
    delete model.costTiers;
    delete model.resolutionSurcharges;
    delete model.qualityResolutionSurcharges;
    pricedModels.push(modelId);
  }

  writeJsonAtomic(connectionsFile, connections);
  writeJsonAtomic(modelsFile, models);
  return {
    version: UPSTREAM_MODEL_PRICING_VERSION,
    pricedModels,
    correctedMappings,
    updatedCapabilities: [...new Set(updatedCapabilities)],
    ...discovery,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dataDir = path.resolve(process.argv[2] || "server/data");
  const result = await applyUpstreamModelPricing({ dataDir, discover: process.argv.includes("--discover") });
  process.stdout.write(`${JSON.stringify({ ok: true, ...result })}\n`);
}
