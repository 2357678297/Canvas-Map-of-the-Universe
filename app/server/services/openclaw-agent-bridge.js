import crypto from "crypto";

const DEFAULT_BRIDGE_CONFIG = Object.freeze({
  enabled: false,
  inboundEnabled: false,
  sharedSecret: "",
  maxClockSkewSeconds: 300,
});

function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
}

function digest(payload) {
  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
}

function signature(secret, payload) {
  return crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

function safeEqual(left = "", right = "") {
  const first = Buffer.from(String(left));
  const second = Buffer.from(String(right));
  return first.length === second.length && crypto.timingSafeEqual(first, second);
}

function error(message, statusCode) {
  const result = new Error(message);
  result.statusCode = statusCode;
  return result;
}

export function normalizeOpenClawBridgeConfig(input = {}) {
  const next = { ...DEFAULT_BRIDGE_CONFIG, ...(input || {}) };
  next.enabled = Boolean(next.enabled);
  next.inboundEnabled = Boolean(next.inboundEnabled) && next.enabled;
  next.sharedSecret = String(next.sharedSecret || "").trim().slice(0, 512);
  next.maxClockSkewSeconds = Math.max(30, Math.min(900, Number(next.maxClockSkewSeconds) || DEFAULT_BRIDGE_CONFIG.maxClockSkewSeconds));
  return next;
}

export function redactOpenClawBridgeConfig(input = {}) {
  const config = normalizeOpenClawBridgeConfig(input);
  return { ...config, hasSharedSecret: Boolean(config.sharedSecret), sharedSecret: "" };
}

/**
 * Dependency-free control-plane bridge for an externally hosted OpenClaw.
 * It supports diagnosis and pending-action creation only: confirmation never
 * crosses this boundary.
 */
export function createOpenClawAgentBridge({ getConfig, adminAgentService, now = () => Date.now() } = {}) {
  if (typeof getConfig !== "function" || !adminAgentService?.chat) {
    throw new Error("OpenClaw bridge requires Agent configuration and service");
  }

  const seenRequests = new Map();

  function config() {
    return normalizeOpenClawBridgeConfig(getConfig({ redacted: false })?.openClaw);
  }

  function signingPayload(method, path, timestamp, body) {
    return [String(method || "POST").toUpperCase(), String(path || ""), String(timestamp || ""), digest(stableJson(body || {}))].join("\n");
  }

  function verifyRequest({ method = "POST", path = "", headers = {}, body = {} } = {}) {
    const current = config();
    if (!current.enabled || !current.inboundEnabled) throw error("OpenClaw bridge is disabled", 503);
    if (!current.sharedSecret) throw error("OpenClaw bridge secret is not configured", 503);
    const timestamp = String(headers["x-walangx-agent-timestamp"] || headers["X-Walangx-Agent-Timestamp"] || "").trim();
    const provided = String(headers["x-walangx-agent-signature"] || headers["X-Walangx-Agent-Signature"] || "").trim();
    if (!/^\d{10,13}$/.test(timestamp) || !provided) throw error("OpenClaw bridge signature is required", 401);
    const sentAt = Number(timestamp.length === 10 ? `${timestamp}000` : timestamp);
    if (Math.abs(now() - sentAt) > current.maxClockSkewSeconds * 1000) throw error("OpenClaw bridge request expired", 401);
    const requestId = String(body.requestId || "").trim();
    if (!/^[a-zA-Z0-9_.-]{12,96}$/.test(requestId)) throw error("OpenClaw bridge requestId is required", 400);
    const expected = signature(current.sharedSecret, signingPayload(method, path, timestamp, body));
    if (!safeEqual(provided, expected)) throw error("OpenClaw bridge signature is invalid", 401);
    const expiresAt = now() + current.maxClockSkewSeconds * 1000;
    for (const [id, expiry] of seenRequests) if (expiry <= now()) seenRequests.delete(id);
    if (seenRequests.has(requestId)) throw error("OpenClaw bridge request was already processed", 409);
    seenRequests.set(requestId, expiresAt);
    return { timestamp, requestId };
  }

  async function command(body = {}) {
    const message = String(body.message || "").trim();
    if (!message) throw error("OpenClaw message is required", 400);
    if (message.length > 4000) throw error("OpenClaw message is too long", 400);
    const actor = String(body.actor || "openclaw").replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 80) || "openclaw";
    const result = await adminAgentService.chat({ message, userId: `openclaw:${actor}` });
    return {
      ok: true,
      mode: result.mode || "fallback",
      reply: String(result.reply || "").slice(0, 8000),
      diagnostics: Array.isArray(result.diagnostics) ? result.diagnostics : [],
      action: result.action ? {
        id: result.action.id,
        title: result.action.title,
        summary: result.action.summary,
        status: result.action.status,
        executable: Boolean(result.action.executable),
        requiresConfirmation: Boolean(result.action.requiresConfirmation),
      } : null,
      confirmationBoundary: "外部 Agent 只能创建待确认操作，确认与执行必须在 WalAngX 管理后台完成。",
    };
  }

  return { config, verifyRequest, command, signingPayload };
}
