/**
 * 加密工具统一导出
 */
export { encrypt, decrypt, encryptJSON, decryptJSON } from "./aes.js";
export { sign, verify, signRequest, verifyRequest } from "./hmac.js";
export { hashPassword, verifyPassword } from "./password.js";

import crypto from "node:crypto";

/**
 * 生成安全随机字符串
 */
export function generateSecret(length = 48) {
  return crypto.randomBytes(length).toString("base64url");
}

/**
 * 生成 API Key (格式: ecom_v1_xxxxxxxx_xxxx)
 * 256-bit entropy + HMAC-SHA256 integrity checksum
 */
const API_KEY_HMAC_SECRET = crypto.createHmac("sha256", "ecom-api-key-hmac-v1-secret").digest();

export function generateApiKey() {
  const version = "v1";
  const entropy = crypto.randomBytes(32).toString("base64url"); // 256-bit
  const payload = version + ":" + entropy;
  const hmac = crypto.createHmac("sha256", API_KEY_HMAC_SECRET).update(payload).digest("base64url").substring(0, 8);
  return `ecom_${version}_${entropy}_${hmac}`;
}

/**
 * 验证 API Key 完整性
 */
export function verifyApiKeyIntegrity(key) {
  const parts = key.split("_");
  if (parts.length !== 4 || parts[0] !== "ecom" || parts[1] !== "v1") return false;
  const payload = parts[1] + ":" + parts[2];
  const expected = crypto.createHmac("sha256", API_KEY_HMAC_SECRET).update(payload).digest("base64url").substring(0, 8);
  try { return crypto.timingSafeEqual(Buffer.from(parts[3]), Buffer.from(expected)); }
  catch { return false; }
}

/**
 * 哈希 API Key (用于存储，不存明文)
 */
export function hashApiKey(key) {
  return crypto.createHash("sha256").update(key).digest("hex");
}
