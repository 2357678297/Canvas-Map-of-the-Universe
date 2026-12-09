import { Router } from "express";
import fs from "fs";
import crypto from "crypto";
import dns from "dns/promises";
import net from "net";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { env } from "../config/env.js";
import { encrypt, decrypt } from "../crypto/index.js";
import { generateApiKey, hashApiKey } from "../crypto/index.js";
import { createCollection } from "../crypto/store.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import {
  MEMBERSHIP_ROLE_NAMES,
  loadRpaServiceAccessConfig,
  normalizeMembershipUpdate,
  normalizeRpaServiceAccessConfig,
  reviewRpaServiceAccessConfig,
  saveRpaServiceAccessConfig,
} from "../services/rpa-service-access.js";

const router = Router();
const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || join(__dirname, "..", "data");
const SECURE_DIR = join(DATA_DIR, "secure-store");
const IMAGE_PROVIDERS_FILE = join(DATA_DIR, "rpa-image-providers.json");
const IMAGE_PROVIDER_SECRETS_FILE = join(SECURE_DIR, "rpa-image-provider-secrets.json");
const ASSISTANT_FILE = join(DATA_DIR, "rpa-admin-assistant.json");
const ASSISTANT_SECRET_FILE = join(SECURE_DIR, "rpa-admin-assistant-secret.json");

const users = createCollection("users");
const softwareKeys = createCollection("rpa-software-keys");
const PROVIDER_PROTOCOLS = new Set(["openAiImages", "dashScopeWan", "volcengineArk", "openAiCompatible"]);
const AUTH_MODES = new Set(["bearer", "xApiKey"]);
const MAX_TEST_RESPONSE_BYTES = 1024 * 1024;

router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJSON(file, value) {
  ensureDir(dirname(file));
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temp, file);
}

function text(value, max = 2048) {
  return String(value ?? "").trim().slice(0, max);
}

function secretHint(value) {
  const raw = String(value || "");
  return raw ? `****${raw.slice(-4)}` : "";
}

function encryptSecret(value) {
  return encrypt(String(value), env.MASTER_ENCRYPTION_KEY);
}

function decryptSecret(value) {
  return decrypt(String(value), env.MASTER_ENCRYPTION_KEY);
}

function activeRpaKeys() {
  return softwareKeys.find(record => record?.purpose === "desktop-rpa" && record.revokedAt === null);
}

function publicKey(record) {
  return {
    keyId: record.id,
    keyPrefix: record.keyPrefix || "",
    name: record.name || "桌面 RPA Key",
    credits: Number(record.credits || 0),
    totalUsed: Number(record.totalUsed || 0),
    remaining: Math.max(0, Number(record.credits || 0) - Number(record.totalUsed || 0)),
    createdAt: record.createdAt || null,
    expiresAt: record.expiresAt || null,
  };
}

function updateWebsiteMembership(userId, input = {}) {
  const user = users.findById(userId, { decryptFields: ["email"] });
  if (!user) {
    const err = new Error("Software key owner not found");
    err.statusCode = 409;
    err.code = "OWNER_USER_NOT_FOUND";
    throw err;
  }
  const { membership, role, entitlement } = normalizeMembershipUpdate(input);
  const currentRoles = Array.isArray(user.roles) ? user.roles : ["user"];
  const roles = new Set(currentRoles.filter(item => !MEMBERSHIP_ROLE_NAMES.has(String(item).toLowerCase())));
  if (!roles.size) roles.add("user");
  if (role) roles.add(role);
  users.update(userId, { membership, roles: [...roles] });
  const updated = users.findById(userId, { decryptFields: ["email"] });
  return entitlement;
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    return parts[0] === 10
      || parts[0] === 127
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168)
      || (parts[0] === 169 && parts[1] === 254)
      || (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127)
      || ip === "0.0.0.0"
      || ip === "255.255.255.255";
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:");
  }
  return true;
}

function normalizeExternalHttpsUrl(value, label = "URL") {
  const url = new URL(text(value, 2048));
  if (url.protocol !== "https:") throw new Error(`${label} 必须使用 HTTPS`);
  if (url.username || url.password) throw new Error(`${label} 不能包含用户名或密码`);
  const host = url.hostname.toLowerCase();
  if (["localhost", "metadata.google.internal"].includes(host) || host.endsWith(".localhost")) {
    throw new Error(`${label} 不能指向本机或元数据地址`);
  }
  if (net.isIP(host) && isPrivateIp(host)) throw new Error(`${label} 不能指向内网、链路本地或元数据地址`);
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

async function assertPublicDns(urlValue) {
  const url = new URL(urlValue);
  if (net.isIP(url.hostname)) return;
  const records = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!records.length || records.some(record => isPrivateIp(record.address))) {
    throw new Error("目标地址解析到内网、链路本地或不可用地址");
  }
}

function normalizeGenerationPath(value) {
  const path = text(value || "/images/generations", 300);
  if (!path.startsWith("/") || path.startsWith("//") || /[?#]/.test(path)) {
    throw new Error("生成路径必须是站内绝对路径，且不能包含查询参数或片段");
  }
  return path;
}

function loadImageProviderConfig() {
  const data = readJSON(IMAGE_PROVIDERS_FILE, { schemaVersion: 1, defaultProfileId: "", profiles: [] });
  return {
    schemaVersion: 1,
    defaultProfileId: text(data.defaultProfileId, 160),
    profiles: Array.isArray(data.profiles) ? data.profiles : [],
  };
}

function loadImageProviderSecrets() {
  return readJSON(IMAGE_PROVIDER_SECRETS_FILE, { schemaVersion: 1, credentials: {} });
}

function publicProvider(profile, secrets = loadImageProviderSecrets()) {
  const secret = secrets.credentials?.[profile.id];
  return { ...profile, hasCredential: Boolean(secret), credentialHint: secret?.hint || "" };
}

function normalizeProvider(input = {}, existing = {}) {
  const id = existing.id || text(input.id, 120) || crypto.randomUUID();
  const protocol = text(input.protocol ?? existing.protocol ?? "openAiCompatible", 40);
  const authMode = text(input.authMode ?? existing.authMode ?? "bearer", 20);
  if (!PROVIDER_PROTOCOLS.has(protocol)) throw new Error("不支持的生图协议");
  if (!AUTH_MODES.has(authMode)) throw new Error("不支持的鉴权方式");
  const displayName = text(input.displayName ?? existing.displayName, 80);
  const model = text(input.model ?? existing.model, 160);
  if (!displayName || !model) throw new Error("供应商名称和模型不能为空");
  const timeoutSeconds = Number(input.timeoutSeconds ?? existing.timeoutSeconds ?? 120);
  const maxRequestsPerHour = Number(input.maxRequestsPerHour ?? existing.maxRequestsPerHour ?? 10);
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 5 || timeoutSeconds > 300) throw new Error("超时必须为 5-300 秒整数");
  if (!Number.isInteger(maxRequestsPerHour) || maxRequestsPerHour < 1 || maxRequestsPerHour > 1000) throw new Error("每小时请求上限必须为 1-1000");
  return {
    id,
    displayName,
    protocol,
    baseUrl: normalizeExternalHttpsUrl(input.baseUrl ?? existing.baseUrl, "供应商地址"),
    generationPath: normalizeGenerationPath(input.generationPath ?? existing.generationPath),
    model,
    authMode,
    enabled: Boolean(input.enabled ?? existing.enabled ?? false),
    timeoutSeconds,
    maxRequestsPerHour,
    testStatus: existing.testStatus || "notTested",
    lastTestedAt: existing.lastTestedAt || null,
    createdAt: existing.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function providerError(res, error) {
  const message = error?.message || "供应商配置失败";
  const status = error?.statusCode || (/不存在|not found/i.test(message) ? 404 : 400);
  res.status(status).json({ error: message });
}

function loadAssistantConfig() {
  const data = readJSON(ASSISTANT_FILE, { schemaVersion: 1, endpoint: "", model: "", maxTokens: 3000, maxCallsPerHour: 10 });
  const secret = readJSON(ASSISTANT_SECRET_FILE, null);
  return {
    schemaVersion: 1,
    endpoint: text(data.endpoint, 300),
    model: text(data.model, 160),
    maxTokens: Number.isInteger(Number(data.maxTokens)) ? Number(data.maxTokens) : 3000,
    maxCallsPerHour: Number.isInteger(Number(data.maxCallsPerHour)) ? Number(data.maxCallsPerHour) : 10,
    hasCredential: Boolean(secret?.encrypted),
    credentialHint: secret?.hint || "",
  };
}

function adminOnly(handler) {
  return [requireAuth, requireRole("admin"), handler];
}

router.get("/service-access", ...adminOnly((req, res) => {
  const config = loadRpaServiceAccessConfig();
  res.json({ ok: true, config, review: reviewRpaServiceAccessConfig(config) });
}));

router.put("/service-access/config", ...adminOnly((req, res) => {
  const current = loadRpaServiceAccessConfig();
  const next = normalizeRpaServiceAccessConfig({
    ...current,
    managedBackend: { ...current.managedBackend, ...(req.body?.managedBackend || {}) },
    plans: {
      day: { ...current.plans.day, ...(req.body?.plans?.day || {}) },
      month: { ...current.plans.month, ...(req.body?.plans?.month || {}) },
      year: { ...current.plans.year, ...(req.body?.plans?.year || {}) },
    },
    imageGeneration: { ...current.imageGeneration, ...(req.body?.imageGeneration || {}) },
  });
  const review = reviewRpaServiceAccessConfig(next);
  if (!review.valid) return res.status(400).json({ error: "Service access configuration is invalid", review });
  saveRpaServiceAccessConfig(next);
  res.json({ ok: true, config: next, review });
}));

router.post("/service-access/review", ...adminOnly((req, res) => {
  const current = loadRpaServiceAccessConfig();
  const candidate = normalizeRpaServiceAccessConfig({
    ...current,
    ...(req.body || {}),
    managedBackend: { ...current.managedBackend, ...(req.body?.managedBackend || {}) },
    plans: { ...current.plans, ...(req.body?.plans || {}) },
    imageGeneration: { ...current.imageGeneration, ...(req.body?.imageGeneration || {}) },
  });
  res.json({ ok: true, review: reviewRpaServiceAccessConfig(candidate) });
}));

router.get("/keys", ...adminOnly((req, res) => {
  res.json({ keys: activeRpaKeys().map(publicKey) });
}));

router.post("/create-key", ...adminOnly((req, res) => {
  const userId = text(req.body?.userId || req.user.id, 120);
  const existing = softwareKeys.find(record => record.userId === userId && record.purpose === "desktop-rpa" && record.revokedAt === null)[0];
  if (existing) return res.status(409).json({ error: "Active desktop-rpa key already exists", code: "SOFTWARE_KEY_EXISTS", key: publicKey(existing) });
  const key = generateApiKey();
  const record = softwareKeys.insert({
    userId,
    purpose: "desktop-rpa",
    name: text(req.body?.name || "管理员创建的软件授权", 120),
    credits: Math.max(0, Number(req.body?.credits || 0)),
    totalUsed: 0,
    keyHash: hashApiKey(key),
    keyPrefix: `${key.slice(0, 16)}...`,
    createdAt: new Date().toISOString(),
    expiresAt: req.body?.expiresAt || null,
    acknowledgedAt: null,
    revokedAt: null,
    createdByAdminId: req.user.id,
  });
  res.status(201).json({ ok: true, ...publicKey(record), key });
}));

router.put("/service-access/keys/:keyId/membership", ...adminOnly((req, res) => {
  const record = softwareKeys.findById(req.params.keyId);
  if (!record || record.purpose !== "desktop-rpa" || record.revokedAt !== null) {
    return res.status(404).json({ error: "Software key not found", code: "SOFTWARE_KEY_NOT_FOUND" });
  }
  try {
    const membership = updateWebsiteMembership(record.ownerUserId || record.userId, req.body || {});
    res.json({ ok: true, keyId: record.id, membership });
  } catch (error) {
    res.status(error.statusCode || 409).json({ error: error.message, code: error.code || "MEMBERSHIP_UPDATE_UNAVAILABLE" });
  }
}));

router.get("/image-providers", ...adminOnly((req, res) => {
  const config = loadImageProviderConfig();
  const secrets = loadImageProviderSecrets();
  res.json({ ...config, profiles: config.profiles.map(profile => publicProvider(profile, secrets)) });
}));

router.post("/image-providers", ...adminOnly((req, res) => {
  try {
    const config = loadImageProviderConfig();
    const profile = normalizeProvider(req.body || {});
    if (config.profiles.some(item => item.id === profile.id || item.displayName.toLowerCase() === profile.displayName.toLowerCase())) {
      return res.status(409).json({ error: "供应商已存在" });
    }
    config.profiles.push(profile);
    writeJSON(IMAGE_PROVIDERS_FILE, config);
    res.status(201).json({ ok: true, profile: publicProvider(profile) });
  } catch (error) {
    providerError(res, error);
  }
}));

router.put("/image-providers/:id", ...adminOnly((req, res) => {
  try {
    const config = loadImageProviderConfig();
    const index = config.profiles.findIndex(item => item.id === req.params.id);
    if (index < 0) return res.status(404).json({ error: "供应商不存在" });
    const profile = normalizeProvider(req.body || {}, config.profiles[index]);
    profile.testStatus = "notTested";
    profile.lastTestedAt = null;
    config.profiles[index] = profile;
    writeJSON(IMAGE_PROVIDERS_FILE, config);
    res.json({ ok: true, profile: publicProvider(profile) });
  } catch (error) {
    providerError(res, error);
  }
}));

router.put("/image-providers/:id/credential", ...adminOnly((req, res) => {
  const config = loadImageProviderConfig();
  if (!config.profiles.some(item => item.id === req.params.id)) return res.status(404).json({ error: "供应商不存在" });
  const apiKey = String(req.body?.apiKey || "").trim();
  const secrets = loadImageProviderSecrets();
  if (req.body?.clear === true) {
    delete secrets.credentials[req.params.id];
    writeJSON(IMAGE_PROVIDER_SECRETS_FILE, secrets);
    return res.json({ ok: true, hasCredential: false, credentialHint: "" });
  }
  if (!apiKey) {
    const current = secrets.credentials?.[req.params.id];
    return res.json({ ok: true, hasCredential: Boolean(current), credentialHint: current?.hint || "" });
  }
  if (apiKey.length < 8 || apiKey.length > 4096) return res.status(400).json({ error: "API Key 长度必须为 8-4096 字符" });
  secrets.credentials[req.params.id] = { encrypted: encryptSecret(apiKey), hint: secretHint(apiKey), updatedAt: new Date().toISOString() };
  writeJSON(IMAGE_PROVIDER_SECRETS_FILE, secrets);
  res.json({ ok: true, hasCredential: true, credentialHint: secretHint(apiKey) });
}));

router.post("/image-providers/:id/test-connection", ...adminOnly(async (req, res) => {
  try {
    const config = loadImageProviderConfig();
    const profile = config.profiles.find(item => item.id === req.params.id);
    if (!profile) return res.status(404).json({ error: "供应商不存在" });
    const secret = loadImageProviderSecrets().credentials?.[profile.id];
    if (!secret) return res.status(400).json({ error: "供应商 API Key 未配置" });
    await assertPublicDns(profile.baseUrl);
    const headers = profile.authMode === "xApiKey"
      ? { "X-API-Key": decryptSecret(secret.encrypted) }
      : { Authorization: `Bearer ${decryptSecret(secret.encrypted)}` };
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(profile.timeoutSeconds || 15, 15) * 1000);
    try {
      const response = await fetch(profile.baseUrl, { method: "GET", headers, redirect: "manual", signal: controller.signal });
      const declared = Number(response.headers.get("content-length") || 0);
      if (declared > MAX_TEST_RESPONSE_BYTES) throw new Error("供应商响应超过 1 MB 限制");
      const passed = response.status < 500 && response.status !== 401 && response.status !== 403;
      profile.testStatus = passed ? "passed" : "failed";
      profile.lastTestedAt = new Date().toISOString();
      profile.updatedAt = profile.lastTestedAt;
      writeJSON(IMAGE_PROVIDERS_FILE, config);
      res.json({ ok: true, result: { passed, status: response.status, elapsedMs: Date.now() - started, message: passed ? "连接可达" : "鉴权失败或接口不可用" } });
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
}));

router.put("/image-providers/default/:id", ...adminOnly((req, res) => {
  const config = loadImageProviderConfig();
  const profile = config.profiles.find(item => item.id === req.params.id);
  if (!profile) return res.status(404).json({ error: "供应商不存在" });
  if (!profile.enabled || profile.testStatus !== "passed") return res.status(400).json({ error: "只有已启用且测试通过的供应商可以设为默认" });
  config.defaultProfileId = profile.id;
  writeJSON(IMAGE_PROVIDERS_FILE, config);
  const secrets = loadImageProviderSecrets();
  res.json({ ok: true, ...config, profiles: config.profiles.map(item => publicProvider(item, secrets)) });
}));

router.get("/assistant", ...adminOnly((req, res) => {
  res.json(loadAssistantConfig());
}));

router.put("/assistant", ...adminOnly((req, res) => {
  try {
    const current = loadAssistantConfig();
    const endpoint = normalizeExternalHttpsUrl(req.body?.endpoint ?? current.endpoint, "辅助 Agent 地址");
    const model = text(req.body?.model ?? current.model, 160);
    if (!model) return res.status(400).json({ error: "辅助 Agent 模型不能为空" });
    const maxTokens = Number(req.body?.maxTokens ?? current.maxTokens);
    const maxCallsPerHour = Number(req.body?.maxCallsPerHour ?? current.maxCallsPerHour);
    if (!Number.isInteger(maxTokens) || maxTokens < 256 || maxTokens > 8000) return res.status(400).json({ error: "maxTokens 必须为 256-8000" });
    if (!Number.isInteger(maxCallsPerHour) || maxCallsPerHour < 1 || maxCallsPerHour > 100) return res.status(400).json({ error: "每小时调用上限必须为 1-100" });
    writeJSON(ASSISTANT_FILE, { schemaVersion: 1, endpoint, model, maxTokens, maxCallsPerHour });
    const apiKey = String(req.body?.apiKey || "").trim();
    if (req.body?.clear === true) {
      try { fs.unlinkSync(ASSISTANT_SECRET_FILE); } catch {}
    } else if (apiKey) {
      if (apiKey.length < 8 || apiKey.length > 4096) return res.status(400).json({ error: "辅助 Agent API Key 长度无效" });
      writeJSON(ASSISTANT_SECRET_FILE, { encrypted: encryptSecret(apiKey), hint: secretHint(apiKey), updatedAt: new Date().toISOString() });
    }
    res.json({ ok: true, config: loadAssistantConfig() });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
}));

router.post("/assistant/provider-draft", ...adminOnly((req, res) => {
  const sourceText = text(req.body?.sourceText, 50000);
  const sourceUrl = text(req.body?.sourceUrl, 2048);
  if (sourceUrl) {
    try { normalizeExternalHttpsUrl(sourceUrl, "知识来源地址"); } catch (error) { return res.status(400).json({ error: error.message }); }
  }
  if (sourceText.length < 20) return res.status(400).json({ error: "请提供至少 20 字的 API 文档或请求响应样例" });
  res.json({
    ok: true,
    draft: {
      title: "待人工审核的供应商配置草稿",
      content: sourceText.slice(0, 2000),
      ruleKeys: ["manual-review-required", "no-secret-in-profile"],
      providerProfile: {},
      sourceUrl,
      trustedForPolicy: false,
      reviewRequired: true,
    },
  });
}));

export default router;
