import crypto from "crypto";
import fs from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { hashApiKey } from "../crypto/index.js";
import { createCollection } from "../crypto/store.js";
import { resolveTier } from "./membership-service.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || join(__dirname, "..", "data");
const SERVICE_ACCESS_FILE = join(DATA_DIR, "rpa-service-access.json");
const PURPOSE = "desktop-rpa";
const VALID_PERIODS = new Set(["none", "day", "month", "year"]);
const VALID_STATUSES = new Set(["inactive", "active", "expired", "suspended"]);
const IMAGE_STATUSES = new Set(["pendingIntegration", "ready", "disabled"]);
export const MEMBERSHIP_ROLE_NAMES = new Set(["free", "ordinary", "member", "silver", "gold", "diamond"]);

const users = createCollection("users");
const softwareKeys = createCollection("rpa-software-keys");

function text(value, max = 2048) {
  return String(value ?? "").trim().slice(0, max);
}

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJSON(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temporary, file);
}

export function defaultRpaServiceAccessConfig() {
  return {
    schemaVersion: 1,
    managedBackend: {
      enabled: true,
      managedByAdministrator: true,
      displayName: "软件后端统一接口",
      identityBaseUrl: "https://walangx.cn",
      baseUrl: "https://walangx.cn",
      apiKeyReference: "",
      administratorEmail: "",
    },
    plans: {
      day: { enabled: true, durationDays: 1, customApi: true, imageGeneration: false },
      month: { enabled: true, durationDays: 30, customApi: true, imageGeneration: false },
      year: { enabled: true, durationDays: 365, customApi: true, imageGeneration: false },
    },
    imageGeneration: {
      status: "pendingIntegration",
      managedByAdministrator: true,
      agentAssistedConfiguration: true,
      provider: "",
      model: "",
      eligiblePeriods: [],
    },
  };
}

export function normalizeRpaServiceAccessConfig(input = {}) {
  const defaults = defaultRpaServiceAccessConfig();
  const managedBackend = { ...defaults.managedBackend, ...(input.managedBackend || {}) };
  managedBackend.enabled = managedBackend.enabled !== false;
  managedBackend.managedByAdministrator = true;
  managedBackend.displayName = text(managedBackend.displayName || defaults.managedBackend.displayName, 120);
  managedBackend.identityBaseUrl = text(managedBackend.identityBaseUrl || defaults.managedBackend.identityBaseUrl, 300);
  managedBackend.baseUrl = text(managedBackend.baseUrl || defaults.managedBackend.baseUrl, 300);
  managedBackend.apiKeyReference = text(managedBackend.apiKeyReference, 160);
  managedBackend.administratorEmail = text(managedBackend.administratorEmail, 200);

  const plans = {};
  for (const period of ["day", "month", "year"]) {
    const current = { ...defaults.plans[period], ...(input.plans?.[period] || {}) };
    const durationDays = Number(current.durationDays);
    plans[period] = {
      enabled: current.enabled !== false,
      durationDays: Number.isInteger(durationDays) && durationDays > 0 ? durationDays : defaults.plans[period].durationDays,
      customApi: current.customApi !== false,
      imageGeneration: current.imageGeneration === true,
    };
  }

  const image = { ...defaults.imageGeneration, ...(input.imageGeneration || {}) };
  const eligiblePeriods = Array.isArray(image.eligiblePeriods)
    ? image.eligiblePeriods.map(item => text(item, 20)).filter(item => ["day", "month", "year"].includes(item))
    : [];
  return {
    schemaVersion: 1,
    managedBackend,
    plans,
    imageGeneration: {
      status: IMAGE_STATUSES.has(image.status) ? image.status : defaults.imageGeneration.status,
      managedByAdministrator: true,
      agentAssistedConfiguration: true,
      provider: text(image.provider, 120),
      model: text(image.model, 160),
      eligiblePeriods: [...new Set(eligiblePeriods)],
    },
  };
}

export function loadRpaServiceAccessConfig() {
  return normalizeRpaServiceAccessConfig(readJSON(SERVICE_ACCESS_FILE, defaultRpaServiceAccessConfig()));
}

export function saveRpaServiceAccessConfig(config) {
  writeJSON(SERVICE_ACCESS_FILE, normalizeRpaServiceAccessConfig(config));
}

export function reviewRpaServiceAccessConfig(config) {
  const errors = [];
  const warnings = [];
  const recommendations = [];
  if (config.managedBackend?.enabled === false) errors.push("软件后端接口不能被关闭");
  for (const period of ["day", "month", "year"]) {
    const plan = config.plans?.[period];
    if (!plan) errors.push(`缺少 ${period} 会员计划`);
    else if (!Number.isInteger(Number(plan.durationDays)) || Number(plan.durationDays) <= 0) {
      errors.push(`${period} 会员时长必须为正整数天`);
    }
  }
  const image = config.imageGeneration || {};
  if (!IMAGE_STATUSES.has(image.status)) errors.push("生图状态无效");
  if (image.status === "ready") {
    if (!image.provider) errors.push("生图已启用但未配置供应商");
    if (!image.model) errors.push("生图已启用但未配置模型");
    if (!Array.isArray(image.eligiblePeriods) || image.eligiblePeriods.length === 0) {
      errors.push("生图已启用但未配置会员映射");
    }
  } else if (image.status === "pendingIntegration") {
    warnings.push("生图系统仍处于待接入状态");
    recommendations.push("配置供应商、模型、凭据引用和会员映射后再切换为已接入");
  }
  for (const period of image.eligiblePeriods || []) {
    if (!["day", "month", "year"].includes(period)) errors.push(`生图会员映射包含未知周期：${period}`);
    else if (!config.plans?.[period]?.enabled) warnings.push(`生图映射包含已停用计划：${period}`);
    else if (image.status === "ready" && !config.plans?.[period]?.imageGeneration) {
      errors.push(`${period} 已加入生图会员映射，但该会员计划未启用生图权限`);
    }
  }
  return { valid: errors.length === 0, errors, warnings, recommendations };
}

export function resolveMembershipStage(user) {
  return resolveTier(user) === "member" ? "member" : "ordinary";
}

export function resolveMembershipEntitlement(user) {
  const stage = resolveMembershipStage(user);
  if (stage === "ordinary") {
    return { status: "inactive", period: "none", startedAt: null, expiresAt: null };
  }
  const membership = user?.membership || {};
  const requestedPeriod = text(membership.period || membership.plan, 20).toLowerCase();
  return {
    status: "active",
    period: VALID_PERIODS.has(requestedPeriod) && requestedPeriod !== "none" ? requestedPeriod : "month",
    startedAt: membership.startedAt || membership.createdAt || membership.updatedAt || null,
    expiresAt: membership.expiresAt || null,
  };
}

export function normalizeMembershipUpdate(input = {}) {
  const statusInput = text(input.status, 20).toLowerCase();
  const status = VALID_STATUSES.has(statusInput) ? statusInput : "inactive";
  const periodInput = text(input.period, 20).toLowerCase();
  const period = VALID_PERIODS.has(periodInput) ? periodInput : "none";
  const tierInput = text(input.tier || input.membershipStage, 20).toLowerCase();
  const explicitOrdinary = ["ordinary", "free"].includes(tierInput);
  const explicitMember = ["member", "silver", "gold", "diamond"].includes(tierInput);
  const isMember = status === "active" && !explicitOrdinary && (explicitMember || period !== "none");
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  const safeExpiresAt = expiresAt && Number.isFinite(expiresAt.getTime()) ? expiresAt.toISOString() : null;
  const updatedAt = new Date().toISOString();
  const membership = {
    tier: isMember ? "member" : "free",
    status: isMember ? "active" : (status === "active" ? "inactive" : status),
    expiresAt: isMember ? safeExpiresAt : null,
    updatedAt,
    source: "rpa-admin-service",
  };
  return {
    membership,
    role: isMember ? "member" : null,
    entitlement: {
      status: membership.status,
      period: isMember ? (period === "none" ? "month" : period) : "none",
      startedAt: updatedAt,
      expiresAt: membership.expiresAt,
    },
  };
}

function timingSafeHexEqual(leftValue, rightValue) {
  if (!/^[a-f0-9]{64}$/i.test(String(leftValue || "")) || !/^[a-f0-9]{64}$/i.test(String(rightValue || ""))) return false;
  return crypto.timingSafeEqual(Buffer.from(leftValue, "hex"), Buffer.from(rightValue, "hex"));
}

export function authenticateSoftwareKey(apiKey) {
  const raw = text(apiKey, 4096);
  if (!raw) return { ok: false, status: 401, error: "Missing X-API-Key", code: "MISSING_API_KEY" };
  const digest = hashApiKey(raw);
  const record = softwareKeys.find(item => (
    item?.purpose === PURPOSE
    && typeof item.keyHash === "string"
    && timingSafeHexEqual(item.keyHash, digest)
  ))[0] || null;
  if (!record) return { ok: false, status: 401, error: "Invalid software key", code: "INVALID_API_KEY" };
  if (record.revokedAt) return { ok: false, status: 401, error: "Software key revoked", code: "API_KEY_REVOKED" };
  const expiresAt = record.expiresAt ? Date.parse(record.expiresAt) : NaN;
  if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
    return { ok: false, status: 401, error: "Software key expired", code: "API_KEY_EXPIRED" };
  }
  const userId = record.ownerUserId || record.userId;
  const user = userId ? users.findById(userId) : null;
  if (!user) return { ok: false, status: 401, error: "Invalid software key", code: "INVALID_API_KEY" };
  return { ok: true, record, user, userId };
}

export function resolveServiceCapabilities(user, config = loadRpaServiceAccessConfig()) {
  const membershipStage = resolveMembershipStage(user);
  const membership = resolveMembershipEntitlement(user);
  const plan = config.plans?.[membership.period] || null;
  const agentRuntimeAllowed = membershipStage === "member";
  const customApiAllowed = agentRuntimeAllowed && plan?.enabled === true && plan.customApi === true;
  const image = config.imageGeneration || {};
  const imageGenerationAllowed = agentRuntimeAllowed
    && plan?.enabled === true
    && plan.imageGeneration === true
    && image.status === "ready"
    && Array.isArray(image.eligiblePeriods)
    && image.eligiblePeriods.includes(membership.period);
  return { membershipStage, membership, agentRuntimeAllowed, customApiAllowed, imageGenerationAllowed };
}

export function buildServiceAccessSettings(user, config = loadRpaServiceAccessConfig()) {
  const capabilities = resolveServiceCapabilities(user, config);
  const managed = config.managedBackend || {};
  const image = config.imageGeneration || {};
  return {
    schemaVersion: 1,
    requestedApiRoute: "softwareBackend",
    membershipStage: capabilities.membershipStage,
    agentRuntimeAllowed: capabilities.agentRuntimeAllowed,
    customApiAllowed: capabilities.customApiAllowed,
    imageGenerationAllowed: capabilities.imageGenerationAllowed,
    managedBackend: {
      enabled: managed.enabled !== false,
      managedByAdministrator: true,
      displayName: managed.displayName || "软件后端统一接口",
      identityBaseUrl: managed.identityBaseUrl || "https://walangx.cn",
      baseUrl: managed.baseUrl || "https://walangx.cn",
      apiKeyReference: "",
      administratorEmail: "",
    },
    membership: capabilities.membership,
    customApi: { enabled: false, baseUrl: "", secretReference: "" },
    imageGeneration: {
      status: image.status || "pendingIntegration",
      managedByAdministrator: true,
      agentAssistedConfiguration: true,
      provider: image.provider || "",
      model: image.model || "",
      eligiblePeriods: Array.isArray(image.eligiblePeriods) ? image.eligiblePeriods : [],
    },
    permissions: {
      agentRuntimeAllowed: capabilities.agentRuntimeAllowed,
      customApiAllowed: capabilities.customApiAllowed,
      customApiConfigured: false,
      imageGenerationAllowed: capabilities.imageGenerationAllowed,
    },
  };
}

export function requireSoftwareKeyIdentity(req, res, next) {
  const result = authenticateSoftwareKey(req.get("X-API-Key"));
  if (!result.ok) return res.status(result.status).json({ error: result.error, code: result.code });
  req.softwareKey = { id: result.record.id, userId: result.userId };
  req.serviceAccess = buildServiceAccessSettings(result.user);
  next();
}

export function requireAgentRuntimeAccess(req, res, next) {
  return requireSoftwareKeyIdentity(req, res, () => {
    if (!req.serviceAccess.agentRuntimeAllowed) {
      return res.status(403).json({ error: "Agent runtime is not available for this account", code: "AGENT_RUNTIME_NOT_ALLOWED" });
    }
    next();
  });
}
