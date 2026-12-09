/**
 * 文件加密模块 (AES-256-GCM)
 * 用于加密上传文件存储，使用 { iv, data, tag } hex 格式
 * 注意：此模块与 crypto/aes.js 接口不同，专用于文件上传场景
 */
import crypto from "node:crypto";

const ALGO = "aes-256-gcm";

/**
 * 获取加密密钥（外部注入或使用默认密钥）
 */
let _encKey = null;

export function setEncryptionKey(key) {
  _encKey = Buffer.from(key, "hex");
}

/**
 * 加密数据 - 返回 { iv, data, tag } hex 格式
 */
export function encryptData(plaintext, masterKeyHex) {
  const key = masterKeyHex ? Buffer.from(masterKeyHex, "hex") : _encKey;
  if (!key) throw new Error("Encryption key not configured");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { iv: iv.toString("hex"), data: encrypted.toString("hex"), tag: tag.toString("hex") };
}

/**
 * 解密数据 - 从 { iv, data, tag } hex 格式还原
 */
export function decryptData(encrypted, masterKeyHex) {
  const key = masterKeyHex ? Buffer.from(masterKeyHex, "hex") : _encKey;
  if (!key) throw new Error("Encryption key not configured");
  const iv = Buffer.from(encrypted.iv, "hex");
  const data = Buffer.from(encrypted.data, "hex");
  const tag = Buffer.from(encrypted.tag, "hex");
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return decipher.update(data, undefined, "utf8") + decipher.final("utf8");
}
