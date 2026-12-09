/**
 * AES-256-GCM 对称加密模块
 * 用于加密敏感数据（API密钥、用户数据等）
 */
import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 16;   // 128-bit IV
const TAG_LENGTH = 16;  // 128-bit auth tag
const SALT_LENGTH = 32;

/**
 * 从主密钥派生加密密钥 (PBKDF2)
 */
function deriveKey(masterKey, salt) {
  return crypto.pbkdf2Sync(masterKey, salt, 100_000, 32, "sha512");
}

/**
 * 加密明文字符串，返回 base64 编码的密文
 * 格式: salt(32) + iv(16) + tag(16) + ciphertext
 */
export function encrypt(plaintext, masterKey) {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const key = deriveKey(masterKey, salt);
  const iv = crypto.randomBytes(IV_LENGTH);

  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: TAG_LENGTH,
  });

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  const payload = Buffer.concat([salt, iv, tag, encrypted]);
  return payload.toString("base64");
}

/**
 * 解密 base64 密文，返回明文字符串
 */
export function decrypt(ciphertextBase64, masterKey) {
  const payload = Buffer.from(ciphertextBase64, "base64");

  const salt = payload.subarray(0, SALT_LENGTH);
  const iv = payload.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
  const tag = payload.subarray(
    SALT_LENGTH + IV_LENGTH,
    SALT_LENGTH + IV_LENGTH + TAG_LENGTH
  );
  const encrypted = payload.subarray(SALT_LENGTH + IV_LENGTH + TAG_LENGTH);

  const key = deriveKey(masterKey, salt);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: TAG_LENGTH,
  });
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

/**
 * 加密 JSON 对象
 */
export function encryptJSON(obj, masterKey) {
  return encrypt(JSON.stringify(obj), masterKey);
}

/**
 * 解密为 JSON 对象
 */
export function decryptJSON(ciphertextBase64, masterKey) {
  return JSON.parse(decrypt(ciphertextBase64, masterKey));
}
