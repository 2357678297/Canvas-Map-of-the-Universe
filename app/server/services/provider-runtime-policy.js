import fs from "fs";
import { dirname, join } from "path";

const DEFAULT_POLICY = Object.freeze({
  enabled: true,
  rateLimit: { threshold: 1, cooldownMinutes: 15 },
  transient: { categories: ["timeout", "upstream", "response_invalid"], threshold: 3, windowMinutes: 10, cooldownMinutes: 5 },
  recovery: { probeTimeoutMinutes: 10 },
});

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } }
function writeJson(file, value) {
  ensureDir(dirname(file));
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temp, file);
}
function providerModelId(value = "") { return String(value || "").replace(/^model:/, "").trim(); }
function safeText(value = "", max = 240) { return String(value || "").replace(/\s+/g, " ").trim().slice(0, max); }
function asPositive(value, fallback) { return Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback; }
function normalizePolicy(input = {}) {
  const rateLimit = input.rateLimit || {};
  const transient = input.transient || {};
  const recovery = input.recovery || {};
  return {
    enabled: input.enabled !== false,
    rateLimit: {
      threshold: Math.max(1, Math.floor(asPositive(rateLimit.threshold, DEFAULT_POLICY.rateLimit.threshold))),
      cooldownMinutes: Math.max(1, asPositive(rateLimit.cooldownMinutes, DEFAULT_POLICY.rateLimit.cooldownMinutes)),
    },
    transient: {
      categories: Array.isArray(transient.categories) && transient.categories.length
        ? [...new Set(transient.categories.map(value => String(value || "").trim()).filter(Boolean))]
        : [...DEFAULT_POLICY.transient.categories],
      threshold: Math.max(1, Math.floor(asPositive(transient.threshold, DEFAULT_POLICY.transient.threshold))),
      windowMinutes: Math.max(1, asPositive(transient.windowMinutes, DEFAULT_POLICY.transient.windowMinutes)),
      cooldownMinutes: Math.max(1, asPositive(transient.cooldownMinutes, DEFAULT_POLICY.transient.cooldownMinutes)),
    },
    recovery: { probeTimeoutMinutes: Math.max(1, asPositive(recovery.probeTimeoutMinutes, DEFAULT_POLICY.recovery.probeTimeoutMinutes)) },
  };
}

function classifyRouteFailure(error = {}) {
  const code = String(error.code || "");
  const message = String(error.message || error || "");
  const text = `${code} ${message}`.toLowerCase();
  if (/\b429\b|rate.?limit|quota|额度|频率/.test(text)) return "rate_limit";
  if (/timeout|timed out|abort|超时/.test(text)) return "timeout";
  if (/\b5\d\d\b|upstream|bad gateway|service unavailable|服务器错误/.test(text)) return "upstream";
  if (/no images|invalid json|返回.*(?:图|json)/.test(text)) return "response_invalid";
  if (/\b401\b|\b403\b|forbidden|unauthori[sz]ed|invalid.*(?:key|token)|鉴权|权限/.test(text)) return "auth";
  if (/\b4\d\d\b|unsupported|invalid request|参数|不支持/.test(text)) return "request_invalid";
  return "unknown";
}

function initialState() { return { schemaVersion: 1, policy: normalizePolicy(), circuits: {}, events: [] }; }

export function createProviderRuntimePolicy({ dataDir, now = () => new Date() }) {
  const file = join(dataDir, "provider-runtime-policy.json");
  function readState() {
    const raw = readJson(file, initialState());
    return {
      schemaVersion: 1,
      policy: normalizePolicy(raw.policy || {}),
      circuits: raw.circuits && typeof raw.circuits === "object" ? raw.circuits : {},
      events: Array.isArray(raw.events) ? raw.events.slice(0, 1000) : [],
    };
  }
  function saveState(state) { writeJson(file, { ...state, schemaVersion: 1, events: state.events.slice(0, 1000) }); }
  function event(state, input = {}) {
    state.events.unshift({
      id: `provider_event_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: now().toISOString(),
      ...input,
    });
  }
  function normalizeExpiredRecovery(state, id) {
    const circuit = state.circuits[id];
    if (circuit?.state !== "recovering") return circuit;
    const timeoutMs = state.policy.recovery.probeTimeoutMinutes * 60 * 1000;
    if (now().getTime() - Date.parse(circuit.recoveryStartedAt || 0) <= timeoutMs) return circuit;
    circuit.state = "open";
    circuit.retryAt = now().toISOString();
    circuit.recoveryStartedAt = "";
    event(state, { providerModelId: id, type: "recovery_timeout", category: circuit.category || "unknown" });
    return circuit;
  }
  function routeDecision(modelId) {
    const id = providerModelId(modelId);
    const state = readState();
    const wasRecovering = state.circuits[id]?.state === "recovering";
    const circuit = normalizeExpiredRecovery(state, id);
    if (wasRecovering && circuit?.state === "open") saveState(state);
    if (circuit?.state === "recovering") {
      saveState(state);
      return { allowed: false, providerModelId: id, reason: "recovery_in_progress", circuit };
    }
    if (circuit?.state === "open") {
      const retryAt = Date.parse(circuit.retryAt || 0);
      if (!Number.isFinite(retryAt) || retryAt > now().getTime()) return { allowed: false, providerModelId: id, reason: "circuit_open", circuit };
      return { allowed: false, providerModelId: id, reason: "cooldown_elapsed_waiting_probe", circuit };
    }
    return { allowed: true, providerModelId: id, reason: "available", circuit: circuit || null };
  }
  function recordRouteAttempt(input = {}) {
    const id = providerModelId(input.providerId || input.providerModelId);
    if (!id) return null;
    const state = readState();
    const policy = state.policy;
    const status = input.status === "success" ? "success" : "failed";
    if (status === "success") {
      const circuit = state.circuits[id];
      event(state, { providerModelId: id, type: circuit ? "route_success_while_isolated" : "route_success", jobId: input.jobId || "", category: "success" });
      saveState(state);
      return { providerModelId: id, state: circuit?.state || "closed", opened: Boolean(circuit), ignoredForRecovery: Boolean(circuit) };
    }
    const category = String(input.category || classifyRouteFailure({ code: input.errorCode, message: input.error })).trim() || "unknown";
    event(state, { providerModelId: id, type: "route_failure", jobId: input.jobId || "", category, errorCode: String(input.errorCode || "").slice(0, 120) });
    if (!policy.enabled || ["auth", "request_invalid", "unknown"].includes(category)) {
      saveState(state);
      return { providerModelId: id, state: "closed", opened: false, category };
    }
    const config = category === "rate_limit" ? policy.rateLimit : policy.transient;
    if (category !== "rate_limit" && !policy.transient.categories.includes(category)) {
      saveState(state);
      return { providerModelId: id, state: "closed", opened: false, category };
    }
    const windowMs = (category === "rate_limit" ? policy.transient.windowMinutes : config.windowMinutes) * 60 * 1000;
    const failures = state.events.filter(item => item.providerModelId === id && item.type === "route_failure" && item.category === category)
      .filter(item => now().getTime() - Date.parse(item.createdAt || 0) <= windowMs);
    if (failures.length < config.threshold) {
      saveState(state);
      return { providerModelId: id, state: "closed", opened: false, category, failureCount: failures.length, threshold: config.threshold };
    }
    const openedAt = now().toISOString();
    const retryAt = new Date(Date.parse(openedAt) + config.cooldownMinutes * 60 * 1000).toISOString();
    state.circuits[id] = { state: "open", category, openedAt, retryAt, failureCount: failures.length, lastJobId: input.jobId || "", lastErrorCode: String(input.errorCode || "").slice(0, 120) };
    event(state, { providerModelId: id, type: "circuit_opened", jobId: input.jobId || "", category, retryAt, failureCount: failures.length });
    saveState(state);
    return { providerModelId: id, state: "open", opened: true, category, retryAt, failureCount: failures.length };
  }
  function claimDueRecoveries() {
    const state = readState();
    const claims = [];
    for (const [id, circuit] of Object.entries(state.circuits)) {
      normalizeExpiredRecovery(state, id);
      if (circuit.state !== "open" || Date.parse(circuit.retryAt || 0) > now().getTime()) continue;
      circuit.state = "recovering";
      circuit.recoveryStartedAt = now().toISOString();
      event(state, { providerModelId: id, type: "recovery_started", category: circuit.category || "unknown" });
      claims.push({ providerModelId: id, category: circuit.category || "unknown", openedAt: circuit.openedAt || "" });
    }
    if (claims.length) saveState(state);
    return claims;
  }
  function openCircuit(modelId, input = {}) {
    const id = providerModelId(modelId);
    if (!id) throw new Error("供应商模型 ID 不能为空");
    const state = readState();
    const category = safeText(input.category || "manual_isolation", 80) || "manual_isolation";
    const cooldownMinutes = Math.max(1, asPositive(input.cooldownMinutes, state.policy.transient.cooldownMinutes));
    const openedAt = now().toISOString();
    const retryAt = new Date(now().getTime() + cooldownMinutes * 60 * 1000).toISOString();
    state.circuits[id] = {
      state: "open",
      category,
      openedAt,
      retryAt,
      failureCount: Number(state.circuits[id]?.failureCount || 0),
      lastJobId: safeText(input.jobId || "", 160),
      lastErrorCode: safeText(input.errorCode || "MANUAL_ISOLATION", 120),
      reason: safeText(input.reason || "管理员临时隔离", 240),
      source: safeText(input.source || "admin", 80),
    };
    event(state, {
      providerModelId: id,
      type: "circuit_opened_manual",
      category,
      retryAt,
      reason: state.circuits[id].reason,
      source: state.circuits[id].source,
    });
    saveState(state);
    return { providerModelId: id, state: "open", opened: true, category, retryAt };
  }
  function claimRecovery(modelId, input = {}) {
    const id = providerModelId(modelId);
    const state = readState();
    const circuit = normalizeExpiredRecovery(state, id);
    if (!circuit) throw new Error("供应商当前没有熔断记录");
    if (circuit.state === "recovering") throw new Error("供应商正在执行恢复验证");
    if (circuit.state !== "open") throw new Error("供应商当前不处于熔断状态");
    if (input.force !== true && Date.parse(circuit.retryAt || 0) > now().getTime()) throw new Error("供应商仍在冷却期");
    circuit.state = "recovering";
    circuit.recoveryStartedAt = now().toISOString();
    event(state, {
      providerModelId: id,
      type: input.force === true ? "recovery_started_manual" : "recovery_started",
      category: circuit.category || "unknown",
      source: safeText(input.source || "admin", 80),
    });
    saveState(state);
    return { providerModelId: id, category: circuit.category || "unknown", openedAt: circuit.openedAt || "" };
  }
  function recordRecoveryResult(modelId, result = {}) {
    const id = providerModelId(modelId);
    const state = readState();
    const circuit = state.circuits[id];
    if (!circuit) return null;
    if (result.status === "success") {
      delete state.circuits[id];
      event(state, { providerModelId: id, type: "circuit_closed", category: "success", recordId: result.id || "" });
      saveState(state);
      return { providerModelId: id, state: "closed", recovered: true };
    }
    const category = String(result.category || circuit.category || "unknown");
    const config = category === "rate_limit" ? state.policy.rateLimit : state.policy.transient;
    const openedAt = now().toISOString();
    state.circuits[id] = {
      ...circuit,
      state: "open",
      category,
      openedAt,
      retryAt: new Date(Date.parse(openedAt) + config.cooldownMinutes * 60 * 1000).toISOString(),
      recoveryStartedAt: "",
      lastRecordId: result.id || "",
    };
    event(state, { providerModelId: id, type: "recovery_failed", category, recordId: result.id || "" });
    saveState(state);
    return { providerModelId: id, state: "open", recovered: false, category };
  }
  function getOverview() {
    const state = readState();
    for (const id of Object.keys(state.circuits)) normalizeExpiredRecovery(state, id);
    saveState(state);
    return { policy: state.policy, circuits: state.circuits, events: state.events.slice(0, 100), generatedAt: now().toISOString() };
  }
  function savePolicy(patch = {}) {
    const state = readState();
    state.policy = normalizePolicy({ ...state.policy, ...patch, rateLimit: { ...state.policy.rateLimit, ...(patch.rateLimit || {}) }, transient: { ...state.policy.transient, ...(patch.transient || {}) }, recovery: { ...state.policy.recovery, ...(patch.recovery || {}) } });
    saveState(state);
    return state.policy;
  }
  return { routeDecision, recordRouteAttempt, openCircuit, claimRecovery, claimDueRecoveries, recordRecoveryResult, getOverview, savePolicy };
}
