// Shared in-memory verification code store
// Used by routes/verify.js (send/check) and routes/auth.js (consume on register)
const verifyCodes = new Map();

// Cleanup expired codes every 5 min
setInterval(() => {
  const now = Date.now();
  for (const [email, entry] of verifyCodes) {
    if (now - entry.timestamp > 600000) verifyCodes.delete(email);
  }
}, 300000);

export function setCode(email, code) {
  verifyCodes.set(email, { code, timestamp: Date.now() });
}

export function getCode(email) {
  return verifyCodes.get(email);
}

export function consumeCode(email) {
  verifyCodes.delete(email);
}

export function hasCode(email) {
  return verifyCodes.has(email);
}
