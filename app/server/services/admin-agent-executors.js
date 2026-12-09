const SAFE_WRITE = "safe_write";

function includesAny(text, patterns) {
  return patterns.some(pattern => pattern.test(text));
}

function normalizeModelReference(value = "") {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function findMentionedModelId(message, modelStore = {}) {
  const text = normalizeModelReference(message);
  return Object.entries(modelStore || {})
    .filter(([id]) => !id.startsWith("_"))
    .map(([id, model]) => {
      const references = [id, model?.name, model?.label]
        .map(normalizeModelReference)
        .filter(reference => reference.length >= 4 && text.includes(reference));
      return { id, score: references.reduce((max, reference) => Math.max(max, reference.length), 0) };
    })
    .filter(item => item.score > 0)
    .sort((left, right) => right.score - left.score || right.id.length - left.id.length)[0]?.id || "";
}

export function planAdminAgentAction(message, modelStore = {}) {
  const text = String(message || "").trim();
  if (!text) return null;

  const maintenanceMentioned = /维护(?:模式)?/i.test(text);
  if (maintenanceMentioned && includesAny(text, [/(?:开启|启用|进入|打开).{0,12}维护/i, /维护(?:模式)?.{0,12}(?:开启|启用|打开)/i])) {
    return {
      type: "maintenance",
      title: "开启维护模式",
      summary: "开启维护模式，并暂停当前仍在排队的任务。",
      executor: "set_maintenance",
      payload: { enabled: true },
      riskLevel: SAFE_WRITE,
      executable: true,
      requiresConfirmation: true,
    };
  }
  if (maintenanceMentioned && includesAny(text, [/(?:关闭|停用|退出|解除).{0,12}维护/i, /维护(?:模式)?.{0,12}(?:关闭|停用|退出|解除)/i])) {
    return {
      type: "maintenance",
      title: "关闭维护模式",
      summary: "关闭维护模式；已暂停的任务不会自动恢复运行。",
      executor: "set_maintenance",
      payload: { enabled: false },
      riskLevel: SAFE_WRITE,
      executable: true,
      requiresConfirmation: true,
    };
  }

  const modelId = findMentionedModelId(text, modelStore);
  if (!modelId) return null;

  const visibilityMentioned = /显示|隐藏|显隐|可见|不可见|上架|下架/i.test(text);
  if (visibilityMentioned && includesAny(text, [/(?:隐藏|下架|不可见)/i])) {
    return {
      type: "model_visibility",
      title: `隐藏模型：${modelId}`,
      summary: `把 ${modelId} 从用户可见模型列表中隐藏，不删除模型配置。`,
      executor: "set_model_visible",
      payload: { modelId, visible: false },
      riskLevel: SAFE_WRITE,
      executable: true,
      requiresConfirmation: true,
    };
  }
  if (visibilityMentioned && includesAny(text, [/(?:显示|上架|前端可见|设为可见)/i])) {
    return {
      type: "model_visibility",
      title: `显示模型：${modelId}`,
      summary: `把 ${modelId} 加回用户可见模型列表。`,
      executor: "set_model_visible",
      payload: { modelId, visible: true },
      riskLevel: SAFE_WRITE,
      executable: true,
      requiresConfirmation: true,
    };
  }

  if (includesAny(text, [/(?:停用|禁用|关闭|下线).{0,16}(?:模型|渠道)?/i, /(?:模型|渠道).{0,16}(?:停用|禁用|关闭|下线)/i])) {
    return {
      type: "model_active",
      title: `停用模型：${modelId}`,
      summary: `停用 ${modelId}，保留其配置和历史数据。`,
      executor: "set_model_active",
      payload: { modelId, active: false },
      riskLevel: SAFE_WRITE,
      executable: true,
      requiresConfirmation: true,
    };
  }
  if (includesAny(text, [/(?:启用|开启|恢复|上线).{0,16}(?:模型|渠道)?/i, /(?:模型|渠道).{0,16}(?:启用|开启|恢复|上线)/i])) {
    return {
      type: "model_active",
      title: `启用模型：${modelId}`,
      summary: `启用 ${modelId}；是否对用户显示仍由 visible 配置决定。`,
      executor: "set_model_active",
      payload: { modelId, active: true },
      riskLevel: SAFE_WRITE,
      executable: true,
      requiresConfirmation: true,
    };
  }

  return null;
}

function requireBoolean(value, field) {
  if (typeof value !== "boolean") throw new Error(`${field} must be boolean`);
  return value;
}

function requireModelId(value) {
  const modelId = String(value || "").trim();
  if (!modelId || modelId.startsWith("_") || modelId.length > 160) throw new Error("Invalid modelId");
  return modelId;
}

export function createAdminAgentExecutorRegistry({ applyMaintenance, updateModelFlags, executeRepairPlaybook, executeProviderRecovery, executeProviderProbe, executeRuntimeIsolation, executeRuntimeRecovery } = {}) {
  const definitions = {
    set_maintenance: {
      riskLevel: SAFE_WRITE,
      async execute(payload, context) {
        if (typeof applyMaintenance !== "function") throw new Error("Maintenance executor is unavailable");
        return applyMaintenance({ enabled: requireBoolean(payload?.enabled, "enabled") }, context);
      },
    },
    set_model_active: {
      riskLevel: SAFE_WRITE,
      async execute(payload, context) {
        if (typeof updateModelFlags !== "function") throw new Error("Model executor is unavailable");
        return updateModelFlags({
          modelId: requireModelId(payload?.modelId),
          active: requireBoolean(payload?.active, "active"),
        }, context);
      },
    },
    set_model_visible: {
      riskLevel: SAFE_WRITE,
      async execute(payload, context) {
        if (typeof updateModelFlags !== "function") throw new Error("Model executor is unavailable");
        return updateModelFlags({
          modelId: requireModelId(payload?.modelId),
          visible: requireBoolean(payload?.visible, "visible"),
        }, context);
      },
    },
    run_repair_playbook: {
      riskLevel: SAFE_WRITE,
      async execute(payload, context) {
        if (typeof executeRepairPlaybook !== "function") throw new Error("Repair playbook executor is unavailable");
        const playbookId = String(payload?.playbookId || "").trim();
        const providerModelId = requireModelId(payload?.providerModelId);
        if (playbookId !== "isolate_provider_and_verify_fallback") {
          throw new Error("Repair playbook is not allowlisted");
        }
        return executeRepairPlaybook({ playbookId, providerModelId }, context);
      },
    },
    restore_provider_baseline: {
      riskLevel: SAFE_WRITE,
      async execute(payload, context) {
        if (typeof executeProviderRecovery !== "function") throw new Error("Provider recovery executor is unavailable");
        return executeProviderRecovery({ providerModelId: requireModelId(payload?.providerModelId) }, context);
      },
    },
    run_provider_probe: {
      riskLevel: SAFE_WRITE,
      async execute(payload, context) {
        if (typeof executeProviderProbe !== "function") throw new Error("Provider probe executor is unavailable");
        return executeProviderProbe({ providerModelId: requireModelId(payload?.providerModelId) }, context);
      },
    },
    isolate_provider_runtime: {
      riskLevel: SAFE_WRITE,
      async execute(payload, context) {
        if (typeof executeRuntimeIsolation !== "function") throw new Error("Runtime isolation executor is unavailable");
        return executeRuntimeIsolation({
          providerModelId: requireModelId(payload?.providerModelId),
          cooldownMinutes: Number(payload?.cooldownMinutes || 15),
          reason: String(payload?.reason || "Agent 建议临时隔离").slice(0, 240),
        }, context);
      },
    },
    recover_provider_runtime: {
      riskLevel: SAFE_WRITE,
      async execute(payload, context) {
        if (typeof executeRuntimeRecovery !== "function") throw new Error("Runtime recovery executor is unavailable");
        return executeRuntimeRecovery({ providerModelId: requireModelId(payload?.providerModelId) }, context);
      },
    },
  };

  function has(name) {
    return Boolean(definitions[name]);
  }

  async function execute(name, payload, context = {}) {
    const definition = definitions[name];
    if (!definition) throw new Error("Agent executor is not allowlisted");
    return definition.execute(payload || {}, context);
  }

  function list() {
    return Object.entries(definitions).map(([name, definition]) => ({ name, riskLevel: definition.riskLevel }));
  }

  return { has, execute, list };
}
