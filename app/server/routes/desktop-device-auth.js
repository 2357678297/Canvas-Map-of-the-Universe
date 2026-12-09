import crypto from "node:crypto";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { generateAccessToken, generateRefreshToken } from "../auth/jwt.js";
import { createCollection } from "../crypto/store.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();
const users = createCollection("users");
const authorizations = createCollection("desktop-device-authorizations");
const AUTHORIZATION_TTL_MS = 10 * 60 * 1000;
const RETENTION_MS = 24 * 60 * 60 * 1000;
const POLL_INTERVAL_SECONDS = 3;
const VERIFICATION_ORIGIN = String(process.env.DESKTOP_AUTH_URL || "https://desktop.walangx.cn")
  .replace(/\/+$/, "");
const STUDIO_VERIFICATION_ORIGIN = String(process.env.DESKTOP_STUDIO_AUTH_URL || "https://walangx.cn")
  .replace(/\/+$/, "");

const startLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
});

const approveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
});

const tokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 320,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
});

router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  next();
});

function hashSecret(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function randomBase64Url(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function normalizeUserCode(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function formatUserCode(value) {
  return `${value.slice(0, 4)}-${value.slice(4, 8)}`;
}

function generateUserCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let value = "";
  for (let index = 0; index < 8; index += 1) {
    value += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return value;
}

function secureTextEquals(left, right) {
  const leftBuffer = Buffer.from(String(left || ""), "utf8");
  const rightBuffer = Buffer.from(String(right || ""), "utf8");
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function cleanupRecords(now = Date.now()) {
  for (const record of authorizations.find(() => true)) {
    const expiresAt = Date.parse(record.expiresAt || "");
    if (["pending", "approved"].includes(record.status) && Number.isFinite(expiresAt) && expiresAt <= now) {
      authorizations.update(record.id, { status: "expired", expiredAt: new Date(now).toISOString() });
    }
    const completedAt = Date.parse(record.consumedAt || record.deniedAt || record.expiredAt || "");
    if (Number.isFinite(completedAt) && completedAt + RETENTION_MS <= now) {
      authorizations.delete(record.id);
    }
  }
}

function findByHash(field, rawValue) {
  const valueHash = hashSecret(rawValue);
  return authorizations.find(record => secureTextEquals(record[field], valueHash))[0] || null;
}

function requireVerifiedUser(req, res, next) {
  const user = users.findById(req.user.id);
  if (!user) return res.status(404).json({ error: "User not found", code: "USER_NOT_FOUND" });
  if (user.emailVerified !== true) {
    return res.status(403).json({ error: "Email verification required", code: "EMAIL_NOT_VERIFIED" });
  }
  next();
}

router.post("/start", startLimiter, (req, res) => {
  cleanupRecords();
  const codeChallenge = String(req.body?.codeChallenge || "").trim();
  const deviceName = String(req.body?.deviceName || "").trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) {
    return res.status(400).json({ error: "Invalid PKCE code challenge", code: "INVALID_CODE_CHALLENGE" });
  }
  if (!deviceName || deviceName.length > 80) {
    return res.status(400).json({ error: "Invalid device name", code: "INVALID_DEVICE_NAME" });
  }

  const deviceCode = randomBase64Url();
  let userCode = generateUserCode();
  while (findByHash("userCodeHash", userCode)) userCode = generateUserCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + AUTHORIZATION_TTL_MS);
  authorizations.insert({
    purpose: "desktop-login",
    deviceCodeHash: hashSecret(deviceCode),
    userCodeHash: hashSecret(userCode),
    codeChallenge,
    deviceName,
    status: "pending",
    userId: null,
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    approvedAt: null,
    deniedAt: null,
    consumedAt: null,
    lastPollAt: null,
  });

  const displayCode = formatUserCode(userCode);
  const verificationOrigin = req.body?.client === "walangx-studio" ? STUDIO_VERIFICATION_ORIGIN : VERIFICATION_ORIGIN;
  res.status(201).json({
    deviceCode,
    userCode: displayCode,
    verificationUri: `${verificationOrigin}/connect`,
    verificationUriComplete: `${verificationOrigin}/connect?code=${encodeURIComponent(displayCode)}`,
    expiresIn: AUTHORIZATION_TTL_MS / 1000,
    interval: POLL_INTERVAL_SECONDS,
  });
});

router.post("/approve", approveLimiter, requireAuth, requireVerifiedUser, (req, res) => {
  cleanupRecords();
  const userCode = normalizeUserCode(req.body?.userCode);
  const decision = String(req.body?.decision || "").trim().toLowerCase();
  if (userCode.length !== 8 || !["approve", "deny"].includes(decision)) {
    return res.status(400).json({ error: "Invalid authorization request", code: "VALIDATION_ERROR" });
  }
  const record = findByHash("userCodeHash", userCode);
  if (!record) return res.status(404).json({ error: "Authorization code not found", code: "CODE_NOT_FOUND" });
  if (record.status === "expired") return res.status(410).json({ error: "Authorization code expired", code: "EXPIRED_TOKEN" });
  if (record.status !== "pending") {
    return res.status(409).json({ error: "Authorization code already used", code: "CODE_ALREADY_USED" });
  }

  const now = new Date().toISOString();
  if (decision === "deny") {
    authorizations.update(record.id, { status: "denied", userId: req.user.id, deniedAt: now });
    return res.json({ ok: true, status: "denied" });
  }
  authorizations.update(record.id, { status: "approved", userId: req.user.id, approvedAt: now });
  return res.json({ ok: true, status: "approved", deviceName: record.deviceName });
});

router.post("/inspect", approveLimiter, requireAuth, requireVerifiedUser, (req, res) => {
  cleanupRecords();
  const userCode = normalizeUserCode(req.body?.userCode);
  if (userCode.length !== 8) return res.status(400).json({ error: "验证码格式不正确", code: "VALIDATION_ERROR" });
  const record = findByHash("userCodeHash", userCode);
  if (!record) return res.status(404).json({ error: "未找到设备请求", code: "CODE_NOT_FOUND" });
  if (record.status === "expired") return res.status(410).json({ error: "设备请求已过期", code: "EXPIRED_TOKEN" });
  if (record.status !== "pending") return res.status(409).json({ error: "设备请求已处理", code: "CODE_ALREADY_USED" });
  return res.json({ ok: true, deviceName: record.deviceName, expiresAt: record.expiresAt });
});

router.post("/token", tokenLimiter, (req, res) => {
  cleanupRecords();
  const deviceCode = String(req.body?.deviceCode || "").trim();
  const codeVerifier = String(req.body?.codeVerifier || "").trim();
  if (!deviceCode || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
    return res.status(400).json({ error: "Invalid device token request", code: "VALIDATION_ERROR" });
  }
  const record = findByHash("deviceCodeHash", deviceCode);
  if (!record) return res.status(400).json({ error: "Invalid device code", code: "INVALID_DEVICE_CODE" });

  const expectedChallenge = crypto.createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  if (!secureTextEquals(record.codeChallenge, expectedChallenge)) {
    return res.status(400).json({ error: "PKCE verification failed", code: "INVALID_GRANT" });
  }

  const now = Date.now();
  const lastPollAt = Date.parse(record.lastPollAt || "");
  if (Number.isFinite(lastPollAt) && now - lastPollAt < POLL_INTERVAL_SECONDS * 1000) {
    return res.status(429).json({ error: "Polling too quickly", code: "SLOW_DOWN", interval: POLL_INTERVAL_SECONDS });
  }
  authorizations.update(record.id, { lastPollAt: new Date(now).toISOString() });

  if (record.status === "pending") {
    return res.status(400).json({ error: "Authorization pending", code: "AUTHORIZATION_PENDING", interval: POLL_INTERVAL_SECONDS });
  }
  if (record.status === "expired") return res.status(410).json({ error: "Authorization expired", code: "EXPIRED_TOKEN" });
  if (record.status === "denied") return res.status(403).json({ error: "Authorization denied", code: "ACCESS_DENIED" });
  if (record.status === "consumed") return res.status(409).json({ error: "Authorization already consumed", code: "CODE_ALREADY_USED" });
  if (record.status !== "approved" || !record.userId) {
    return res.status(400).json({ error: "Invalid authorization state", code: "INVALID_GRANT" });
  }

  const user = users.findById(record.userId);
  if (!user || user.emailVerified !== true) {
    return res.status(403).json({ error: "Email verification required", code: "EMAIL_NOT_VERIFIED" });
  }
  authorizations.update(record.id, { status: "consumed", consumedAt: new Date(now).toISOString() });
  return res.json({
    accessToken: generateAccessToken(user.id, user.roles || []),
    refreshToken: generateRefreshToken(user.id),
  });
});

export default router;
