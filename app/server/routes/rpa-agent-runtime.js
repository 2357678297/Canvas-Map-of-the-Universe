import { Router } from "express";
import fs from "fs";
import crypto from "crypto";
import dns from "dns/promises";
import net from "net";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { env } from "../config/env.js";
import { encrypt, decrypt } from "../crypto/index.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { requireAgentRuntimeAccess } from "../services/rpa-service-access.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || join(__dirname, "..", "data");
const SECURE_DIR = join(DATA_DIR, "secure-store");
const CONFIG_FILE = join(DATA_DIR, "rpa-agent-runtime.json");
const SECRET_FILE = join(SECURE_DIR, "rpa-agent-runtime-secret.json");
const MAX_IMAGE_COUNT = 4;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const IMAGE_LEASE_TTL_MS = 5 * 60 * 1000;
const AUTH_MODES = new Set(["bearer", "xApiKey"]);

const callWindows = new Map();
const imageLeases = new Map();

export const adminAgentRuntimeRoutes = Router();
export const agentRuntimeRoutes = Router();
export const agentRuntimeImageRoutes = Router();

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
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

function text(value, max = 2048) {
  return String(value ?? "").trim().slice(0, max);
}

function defaultConfig() {
  return {
    endpoint: "",
    chatCompletionsPath: "/v1/chat/completions",
    model: "",
    authMode: "bearer",
    supportsVision: true,
    maxTokens: 3000,
    maxCallsPerHour: 60,
    timeoutSeconds: 120,
  };
}

function publicConfig(config = loadConfig(), secret = readSecret()) {
  return {
    ...config,
    hasCredential: Boolean(secret?.encrypted),
    credentialHint: secret?.hint || "",
  };
}

function loadConfig() {
  return normalizeConfig(readJSON(CONFIG_FILE, defaultConfig()));
}

function readSecret() {
  return readJSON(SECRET_FILE, null);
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

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split(".").map(Number);
    return p[0] === 10
      || p[0] === 127
      || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
      || (p[0] === 192 && p[1] === 168)
      || (p[0] === 169 && p[1] === 254)
      || (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
      || ip === "0.0.0.0"
      || ip === "255.255.255.255";
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:");
  }
  return true;
}

function normalizeEndpoint(value) {
  const url = new URL(text(value, 2048));
  if (url.protocol !== "https:") throw new Error("运行视觉 Agent endpoint 必须使用 HTTPS");
  if (url.username || url.password) throw new Error("运行视觉 Agent endpoint 不能包含用户名或密码");
  const host = url.hostname.toLowerCase();
  if (["localhost", "metadata.google.internal"].includes(host) || host.endsWith(".localhost")) {
    throw new Error("运行视觉 Agent endpoint 不能指向本机或元数据地址");
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    throw new Error("运行视觉 Agent endpoint 不能指向内网、链路本地或元数据地址");
  }
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

function runtimePublicImageOrigin() {
  const configured = text(process.env.RPA_PUBLIC_IMAGE_ORIGIN || "https://walangx.cn", 2048);
  const url = new URL(configured);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("RPA_PUBLIC_IMAGE_ORIGIN 必须是无路径、无凭据的 HTTPS 地址");
  }
  return url.origin;
}

async function assertPublicDns(urlValue) {
  const url = new URL(urlValue);
  if (net.isIP(url.hostname)) return;
  const records = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!records.length || records.some(record => isPrivateIp(record.address))) {
    throw new Error("运行视觉 Agent endpoint 解析到内网、链路本地或不可用地址");
  }
}

function normalizePath(value) {
  const path = text(value || "/v1/chat/completions", 300);
  if (!path.startsWith("/") || path.startsWith("//") || /[?#]/.test(path)) {
    throw new Error("chatCompletionsPath 必须是站内绝对路径，且不能包含查询或片段");
  }
  return path;
}

function normalizeConfig(input = {}) {
  const current = { ...defaultConfig(), ...(input || {}) };
  const maxTokens = Number(current.maxTokens);
  const maxCallsPerHour = Number(current.maxCallsPerHour);
  const timeoutSeconds = Number(current.timeoutSeconds);
  return {
    endpoint: current.endpoint ? normalizeEndpoint(current.endpoint) : "",
    chatCompletionsPath: normalizePath(current.chatCompletionsPath),
    model: text(current.model, 160),
    authMode: AUTH_MODES.has(current.authMode) ? current.authMode : "bearer",
    supportsVision: current.supportsVision !== false,
    maxTokens: Number.isInteger(maxTokens) && maxTokens >= 256 && maxTokens <= 8000 ? maxTokens : 3000,
    maxCallsPerHour: Number.isInteger(maxCallsPerHour) && maxCallsPerHour >= 1 && maxCallsPerHour <= 1000 ? maxCallsPerHour : 60,
    timeoutSeconds: Number.isInteger(timeoutSeconds) && timeoutSeconds >= 5 && timeoutSeconds <= 120 ? timeoutSeconds : 120,
  };
}

function adminOnly(handler) {
  return [requireAuth, requireRole("admin"), handler];
}

function enforceRuntimeRateLimit(keyId, config) {
  const now = Date.now();
  const window = (callWindows.get(keyId) || []).filter(ts => now - ts < 60 * 60 * 1000);
  if (window.length >= config.maxCallsPerHour) return false;
  window.push(now);
  callWindows.set(keyId, window);
  return true;
}

function parseImages(images) {
  if (!images) return [];
  if (!Array.isArray(images)) throw new Error("images must be an array");
  if (images.length > MAX_IMAGE_COUNT) throw new Error("vision request supports at most 4 images");
  let total = 0;
  return images.map((image, index) => {
    const mimeType = text(image?.mimeType || image?.mime || "image/png", 80).toLowerCase();
    if (!/^image\/(png|jpe?g|webp)$/.test(mimeType)) throw new Error(`unsupported image mime at index ${index}`);
    let base64 = String(image?.base64 || image?.b64 || image?.data || "").trim();
    const match = base64.match(/^data:([^;]+);base64,(.+)$/i);
    if (match) base64 = match[2];
    if (!base64) throw new Error(`missing image base64 at index ${index}`);
    const bytes = Buffer.byteLength(base64, "base64");
    if (!Number.isFinite(bytes) || bytes <= 0) throw new Error(`invalid image base64 at index ${index}`);
    total += bytes;
    if (total > MAX_IMAGE_BYTES) throw new Error("vision images exceed 8MB decoded limit");
    return { mimeType, base64 };
  });
}

function clearExpiredImageLeases(now = Date.now()) {
  for (const [token, image] of imageLeases) {
    if (image.expiresAt <= now) imageLeases.delete(token);
  }
}

function leaseImages(images, origin) {
  clearExpiredImageLeases();
  const expiresAt = Date.now() + IMAGE_LEASE_TTL_MS;
  return images.map(image => {
    const token = crypto.randomBytes(32).toString("base64url");
    imageLeases.set(token, { ...image, expiresAt });
    return { token, mimeType: image.mimeType, url: `${origin}/api/agent-runtime-images/${token}` };
  });
}

function releaseImages(leases) {
  for (const image of leases) imageLeases.delete(image.token);
}

function buildMessages(body, images) {
  const prompt = text(body?.prompt, 20000);
  const context = text(body?.context, 20000);
  const capability = text(body?.capability, 200);
  const textPayload = [
    "你是桌面 RPA 的运行视觉 Agent。只返回严格 JSON，不要输出 Markdown。",
    capability ? `能力：${capability}` : "",
    context ? `上下文：${context}` : "",
    prompt ? `任务：${prompt}` : "",
  ].filter(Boolean).join("\n\n");

  if (!images.length) return [{ role: "user", content: textPayload }];
  return [{
    role: "user",
    content: [
      { type: "text", text: textPayload },
      ...images.map(image => ({
        type: "image_url",
        image_url: { url: image.url },
      })),
    ],
  }];
}

function extractStrictJsonOutput(payload) {
  const content = payload?.choices?.[0]?.message?.content
    ?? payload?.choices?.[0]?.text
    ?? payload?.output_text
    ?? "";
  const raw = typeof content === "string" ? content.trim() : JSON.stringify(content);
  const cleaned = raw.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  const parsed = JSON.parse(cleaned);
  return JSON.stringify(parsed);
}

function safeProviderDiagnostic(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/(?:authorization|bearer|api[-_ ]?key|token)\s*[:=]?\s*[^\s,;\"']+/gi, "[已隐藏]")
    .replace(/\b(?:sk|rk|ak)-[a-z0-9_-]{8,}\b/gi, "[已隐藏]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280);
}

function runtimeNotConfigured(config, secret) {
  return !config.endpoint || !config.model || !secret?.encrypted;
}

async function callRuntime(body, { test = false } = {}) {
  const config = loadConfig();
  const secret = readSecret();
  if (runtimeNotConfigured(config, secret)) {
    const error = new Error("视觉 Agent 运行模型未配置");
    error.statusCode = 503;
    error.code = "AGENT_RUNTIME_NOT_CONFIGURED";
    throw error;
  }
  await assertPublicDns(config.endpoint);
  const images = test ? [] : parseImages(body?.images || []);
  if (images.length && !config.supportsVision) {
    const error = new Error("视觉 Agent 未启用图片输入");
    error.statusCode = 503;
    error.code = "AGENT_RUNTIME_VISION_NOT_CONFIGURED";
    throw error;
  }
  const apiKey = decryptSecret(secret.encrypted);
  const headers = { "Content-Type": "application/json" };
  if (config.authMode === "xApiKey") headers["X-API-Key"] = apiKey;
  else headers.Authorization = `Bearer ${apiKey}`;
  const maxTokens = Math.min(Number(body?.maxTokens || config.maxTokens), config.maxTokens);
  const leases = images.length ? leaseImages(images, runtimePublicImageOrigin()) : [];
  const payload = {
    model: config.model,
    messages: test
      ? [{ role: "user", content: "Return exactly this strict JSON: {\"ok\":true}" }]
      : buildMessages(body, leases),
    max_tokens: maxTokens,
    temperature: 0,
    response_format: { type: "json_object" },
  };
  if (body?.disableReasoning === true) payload.enable_thinking = false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutSeconds * 1000);
  try {
    const response = await fetch(`${config.endpoint}${config.chatCompletionsPath}`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      redirect: "manual",
      signal: controller.signal,
    });
    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > MAX_RESPONSE_BYTES) throw new Error("视觉 Agent 响应超过 1MB 限制");
    const raw = await response.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_RESPONSE_BYTES) throw new Error("视觉 Agent 响应超过 1MB 限制");
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      const contentType = text(response.headers.get("content-type"), 120);
      const detail = safeProviderDiagnostic(raw);
      const error = new Error(
        `视觉 Agent 供应商返回非 JSON：HTTP ${response.status}` +
        (contentType ? `，${contentType}` : "") +
        (detail ? `，${detail}` : ""));
      error.statusCode = response.ok ? 502 : (response.status >= 400 && response.status < 500 ? 400 : 502);
      error.code = "AGENT_RUNTIME_PROVIDER_NON_JSON";
      throw error;
    }
    if (!response.ok) {
      const detail = safeProviderDiagnostic(
        data?.error?.message || data?.error || data?.message || raw);
      const error = new Error(
        `视觉 Agent 请求失败：HTTP ${response.status}` +
        (detail ? `，${detail}` : ""));
      error.statusCode = response.status >= 400 && response.status < 500 ? 400 : 502;
      error.code = "AGENT_RUNTIME_PROVIDER_REJECTED";
      throw error;
    }
    return { model: config.model, output: extractStrictJsonOutput(data) };
  } catch (error) {
    if (controller.signal.aborted || error?.name === "AbortError") {
      const timeout = new Error(`视觉 Agent 在 ${config.timeoutSeconds} 秒内未返回动作计划`);
      timeout.statusCode = 504;
      timeout.code = "AGENT_RUNTIME_TIMEOUT";
      throw timeout;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    releaseImages(leases);
  }
}

agentRuntimeImageRoutes.get("/:token", (req, res) => {
  clearExpiredImageLeases();
  const image = imageLeases.get(String(req.params.token || ""));
  if (!image) return res.status(404).end();
  res.set({
    "Cache-Control": "no-store, private, max-age=0",
    "Content-Type": image.mimeType,
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
  });
  return res.send(Buffer.from(image.base64, "base64"));
});

adminAgentRuntimeRoutes.get("/", ...adminOnly((req, res) => {
  res.json(publicConfig());
}));

adminAgentRuntimeRoutes.put("/", ...adminOnly((req, res) => {
  try {
    const current = loadConfig();
    const next = normalizeConfig({ ...current, ...(req.body || {}) });
    writeJSON(CONFIG_FILE, next);
    const credential = String(req.body?.credential || req.body?.apiKey || "").trim();
    if (req.body?.clearCredential === true) {
      try { fs.unlinkSync(SECRET_FILE); } catch {}
    } else if (credential) {
      if (credential.length < 8 || credential.length > 4096) return res.status(400).json({ error: "credential length must be 8-4096" });
      writeJSON(SECRET_FILE, { encrypted: encryptSecret(credential), hint: secretHint(credential), updatedAt: new Date().toISOString() });
    }
    res.json({ ok: true, config: publicConfig(loadConfig(), readSecret()) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
}));

adminAgentRuntimeRoutes.post("/test", ...adminOnly(async (req, res) => {
  try {
    const result = await callRuntime({}, { test: true });
    res.json({ ok: true, route: "softwareBackend", model: result.model, output: result.output });
  } catch (error) {
    res.status(error.statusCode || 400).json({ ok: false, error: error.message, code: error.code || "AGENT_RUNTIME_TEST_FAILED" });
  }
}));

agentRuntimeRoutes.post("/execute", requireAgentRuntimeAccess, async (req, res) => {
  try {
    const config = loadConfig();
    if (!enforceRuntimeRateLimit(req.softwareKey.id, config)) {
      return res.status(429).json({ error: "Agent runtime rate limit exceeded", code: "RATE_LIMITED" });
    }
    const result = await callRuntime(req.body || {});
    res.json({ ok: true, route: "softwareBackend", model: result.model, output: result.output });
  } catch (error) {
    res.status(error.statusCode || 400).json({ error: error.message, code: error.code || "AGENT_RUNTIME_FAILED" });
  }
});
