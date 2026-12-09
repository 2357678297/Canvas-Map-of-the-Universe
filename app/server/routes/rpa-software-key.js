import { Router } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { generateApiKey, hashApiKey } from "../crypto/index.js";
import { createCollection } from "../crypto/store.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();
const users = createCollection("users");
const softwareKeys = createCollection("rpa-software-keys");
const PURPOSE = "desktop-rpa";
const RESET_CONFIRMATION = "RESET_LOCAL_KEY";

const resetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: req => `software-key-reset:${req.user.id}:${ipKeyGenerator(req.ip)}`,
  message: { error: "Too many reset attempts", code: "RATE_LIMITED" },
  skip: () => process.env.NODE_ENV === "test",
});

function findActiveKey(userId) {
  return softwareKeys.find(record => (
    record.userId === userId
    && record.purpose === PURPOSE
    && record.revokedAt === null
  ))[0] || null;
}

function publicKey(record) {
  return {
    issued: true,
    keyId: record.id,
    keyPrefix: record.keyPrefix,
    acknowledged: record.acknowledgedAt !== null,
    createdAt: record.createdAt,
  };
}

function createKeyRecord(userId, extra = {}) {
  const key = generateApiKey();
  const record = softwareKeys.insert({
    userId,
    purpose: PURPOSE,
    keyHash: hashApiKey(key),
    keyPrefix: `${key.slice(0, 16)}...`,
    createdAt: new Date().toISOString(),
    acknowledgedAt: null,
    revokedAt: null,
    ...extra,
  });
  return { key, record };
}

function requireVerifiedUser(req, res, next) {
  const user = users.findById(req.user.id);
  if (!user) {
    return res.status(404).json({ error: "User not found", code: "USER_NOT_FOUND" });
  }
  if (user.emailVerified !== true) {
    return res.status(403).json({ error: "Email verification required", code: "EMAIL_NOT_VERIFIED" });
  }
  req.verifiedUser = user;
  next();
}

router.post("/claim", requireAuth, requireVerifiedUser, (req, res) => {
  const existing = findActiveKey(req.user.id);
  if (existing) return res.status(200).json(publicKey(existing));

  const { key, record } = createKeyRecord(req.user.id);

  return res.status(201).json({ ...publicKey(record), key });
});

router.post("/reset", requireAuth, requireVerifiedUser, resetLimiter, (req, res) => {
  const currentKeyId = typeof req.body?.currentKeyId === "string" ? req.body.currentKeyId.trim() : "";
  const confirmation = typeof req.body?.confirmation === "string" ? req.body.confirmation : "";
  if (!currentKeyId || confirmation !== RESET_CONFIRMATION) {
    return res.status(400).json({ error: "Invalid reset request", code: "VALIDATION_ERROR" });
  }

  const current = findActiveKey(req.user.id);
  if (!current || current.id !== currentKeyId) {
    return res.status(409).json({ error: "Software key changed", code: "SOFTWARE_KEY_CHANGED" });
  }

  softwareKeys.update(current.id, {
    revokedAt: new Date().toISOString(),
    revokedReason: "local-credential-recovery",
  });
  const { key, record } = createKeyRecord(req.user.id, { replacesKeyId: current.id });

  return res.status(201).json({
    ...publicKey(record),
    key,
    replacedKeyId: current.id,
  });
});

router.post("/acknowledge", requireAuth, (req, res) => {
  const keyId = typeof req.body?.keyId === "string" ? req.body.keyId.trim() : "";
  if (!keyId) {
    return res.status(400).json({ error: "keyId is required", code: "VALIDATION_ERROR" });
  }

  const record = softwareKeys.findById(keyId);
  if (!record || record.userId !== req.user.id || record.purpose !== PURPOSE || record.revokedAt !== null) {
    return res.status(404).json({ error: "Software key not found", code: "SOFTWARE_KEY_NOT_FOUND" });
  }

  const acknowledged = record.acknowledgedAt
    ? record
    : softwareKeys.update(record.id, { acknowledgedAt: new Date().toISOString() });
  return res.json(publicKey(acknowledged));
});

router.get("/", requireAuth, (req, res) => {
  const record = findActiveKey(req.user.id);
  if (!record) return res.json({ issued: false });
  return res.json(publicKey(record));
});

export default router;
