import crypto from "node:crypto";

const RESET_CODE_TTL_MS = 10 * 60 * 1000;
const RESET_CODE_COOLDOWN_MS = 60 * 1000;
const RESET_CODE_MAX_ATTEMPTS = 5;
const challenges = new Map();

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function hashCode(email, code) {
  return crypto
    .createHash("sha256")
    .update(normalizeEmail(email) + "\0" + String(code || ""))
    .digest();
}

export function getPasswordResetRetryAfter(email, now = Date.now()) {
  const entry = challenges.get(normalizeEmail(email));
  if (!entry) return 0;
  const remaining = RESET_CODE_COOLDOWN_MS - (now - entry.issuedAt);
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
}

export function issuePasswordResetCode(email, code, now = Date.now()) {
  const key = normalizeEmail(email);
  challenges.set(key, {
    codeHash: hashCode(key, code),
    issuedAt: now,
    expiresAt: now + RESET_CODE_TTL_MS,
    attempts: 0,
  });
}

export function clearPasswordResetCode(email) {
  challenges.delete(normalizeEmail(email));
}

export function verifyPasswordResetCode(email, code, now = Date.now()) {
  const key = normalizeEmail(email);
  const entry = challenges.get(key);
  if (!entry || entry.expiresAt <= now) {
    challenges.delete(key);
    return { ok: false, reason: "invalid_or_expired" };
  }

  const suppliedHash = hashCode(key, code);
  const matches = suppliedHash.length === entry.codeHash.length
    && crypto.timingSafeEqual(suppliedHash, entry.codeHash);

  if (!matches) {
    entry.attempts += 1;
    if (entry.attempts >= RESET_CODE_MAX_ATTEMPTS) challenges.delete(key);
    return { ok: false, reason: "invalid_or_expired" };
  }

  challenges.delete(key);
  return { ok: true };
}

export const passwordResetPolicy = Object.freeze({
  ttlMs: RESET_CODE_TTL_MS,
  cooldownMs: RESET_CODE_COOLDOWN_MS,
  maxAttempts: RESET_CODE_MAX_ATTEMPTS,
});
