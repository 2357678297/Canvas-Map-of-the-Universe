import fs from "node:fs";
import { join } from "node:path";
import { publicModelLabel } from "../../shared/model-catalog.js";
import { normalizeUsageSlots } from "./model-routing-service.js";
import { readFunctionModelSelection } from './function-route-service.js';

export const DEFAULT_LALANG_CHAT_MODEL_ID = "gemini-3.8-flash";

const LALANG_PROFILE_META = Object.freeze({
  "text-generation": { capabilityLabel: "文本对话", routeOperations: ["chat"] },
  multimodal: { capabilityLabel: "多模态理解", routeOperations: ["chat", "image-understanding", "video-understanding", "document-understanding"] },
  // 历史分类别名
  vision: { capabilityLabel: "多模态理解", routeOperations: ["chat", "image-understanding"] },
  "video-understanding": { capabilityLabel: "多模态理解", routeOperations: ["chat", "video-understanding"] },
  "media-understanding": { capabilityLabel: "多模态理解", routeOperations: ["chat", "image-understanding"] },
});

function readConfig(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(join(dataDir, "agent", "agent-config.json"), "utf8"));
  } catch {
    return {};
  }
}

function capabilityProfileId(model = {}) {
  const explicit = String(model.capabilityProfileId || "").trim();
  if (LALANG_PROFILE_META[explicit]) return explicit;
  const role = String(model.role || "").trim().toLowerCase();
  if (role === "text" || role === "selling-points") return "text-generation";
  if (role === "vision") return "vision";
  if (role === "video-understanding") return "media-understanding";
  return "";
}

function resolveConversationRoute(modelId, model, resolveRoute, modelStore) {
  const modelProfileId = capabilityProfileId(model);
  const operations = LALANG_PROFILE_META[modelProfileId]?.routeOperations || ["chat", "image-understanding"];
  let best = { operation: operations[0], candidates: [] };
  for (const operation of operations) {
    const route = typeof resolveRoute === "function"
      ? resolveRoute(modelId, { operation, prompt: "route readiness check" }, modelStore)
      : { candidates: [] };
    const candidates = (Array.isArray(route?.candidates) ? route.candidates : []).filter(candidate => {
      const candidateProfileId = String(candidate?.capabilityProfileId || modelProfileId || "").trim();
      return Boolean(LALANG_PROFILE_META[candidateProfileId]);
    });
    if (candidates.length > best.candidates.length) best = { operation, candidates };
    if (candidates.length) break;
  }
  const routedProfileId = best.candidates
    .map(candidate => String(candidate?.capabilityProfileId || "").trim())
    .find(profileId => LALANG_PROFILE_META[profileId]);
  return {
    ...best,
    profileId: modelProfileId || routedProfileId || "",
  };
}

export function listLalangChatModels({ modelStore = {}, resolveRoute, authorize = () => true } = {}) {
  return Object.entries(modelStore)
    .filter(([id, model]) => !id.startsWith("_") && model && model.active !== false && authorize(id, model))
    .map(([id, model]) => {
      const route = resolveConversationRoute(id, model, resolveRoute, modelStore);
      const providerCount = route.candidates.length;
      const profile = LALANG_PROFILE_META[route.profileId];
      if (!profile || !normalizeUsageSlots(model.usageSlots, route.profileId).includes("lalang-chat")) return null;
      return {
        id,
        label: publicModelLabel(id, model),
        role: model.role || profile.role || "text",
        capabilityProfileId: route.profileId,
        capabilityLabel: profile.capabilityLabel,
        routeOperation: route.operation,
        routeReady: providerCount > 0,
        providerCount,
        active: model.active !== false,
      };
    })
    .filter(Boolean)
    .sort((left, right) => Number(right.routeReady) - Number(left.routeReady) || left.label.localeCompare(right.label));
}

export function desktopLalangChatRouting({ dataDir, modelStore, resolveRoute, authorize }) {
  const selection = readFunctionModelSelection(dataDir, "lalang-chat");
  const allowed = new Set(selection.modelIds.map(id => id.toLowerCase()));
  const options = listLalangChatModels({ modelStore, resolveRoute, authorize: (id, model) =>
    Boolean(model.active) && model.visible !== false && (!selection.restricted || allowed.has(id.toLowerCase())) && authorize(id, model),
  });
  function candidates(option, request = {}) {
    const count = request.referenceImageCount || 0;
    const operations = count ? ["image-understanding", "chat"] : ["chat"];
    for (const operation of operations) {
      const available = resolveRoute(option.id, { ...request, operation, prompt: request.prompt || "route readiness check" }, modelStore).candidates.filter(candidate => {
        const profile = LALANG_PROFILE_META[candidate.capabilityProfileId || option.capabilityProfileId];
        const refs = candidate.capabilitySpec?.inputs?.referenceImages;
        return candidate.apiKey && profile && (!count || (profile.routeOperations.includes("image-understanding") && (!refs || (refs.enabled && refs.max >= count))));
      });
      if (available.length) return { option: { ...option, routeOperation: operation, providerCount: available.length }, candidates: available };
    }
    return null;
  }
  return {
    options: () => options.map(option => ({
      id: option.id,
      label: option.label,
      features: [candidates(option) && "agent", candidates(option, { referenceImageCount: 1 }) && "vision"].filter(Boolean),
    })).filter(option => option.features.length),
    select: (id, request) => {
      const option = options.find(item => item.id === id);
      return option ? candidates(option, request) : null;
    },
  };
}

export function resolveLalangChatModel({ dataDir, modelStore = {}, resolveRoute } = {}) {
  const selection = readFunctionModelSelection(dataDir, 'lalang-chat');
  const configuredId = String((selection.restricted ? selection.defaultModelId : readConfig(dataDir).chatModelId) || DEFAULT_LALANG_CHAT_MODEL_ID).trim();
  const options = listLalangChatModels({ modelStore, resolveRoute }).filter(item => !selection.restricted || selection.modelIds.includes(item.id));
  const configured = options.find(item => item.id === configuredId && item.routeReady);
  if (configured) return { ...configured, configuredId, fallbackUsed: false, options };

  const fallback = options.find(item => item.id === DEFAULT_LALANG_CHAT_MODEL_ID && item.routeReady)
    || options.find(item => item.routeReady);
  if (fallback) return { ...fallback, configuredId, fallbackUsed: configuredId !== fallback.id, options };

  return {
    id: configuredId,
    label: configuredId,
    role: "text",
    routeReady: false,
    providerCount: 0,
    active: false,
    configuredId,
    fallbackUsed: false,
    options,
  };
}

export function validateLalangChatModel(modelId, { modelStore = {}, resolveRoute } = {}) {
  const id = String(modelId || "").trim();
  const option = listLalangChatModels({ modelStore, resolveRoute }).find(item => item.id === id);
  if (!option) throw new Error("浪浪对话模型不存在或不具备对话/视觉理解能力");
  if (!option.routeReady) throw new Error("浪浪对话模型没有可用的对话或视觉理解路由，请先配置供应商线路");
  return option;
}
