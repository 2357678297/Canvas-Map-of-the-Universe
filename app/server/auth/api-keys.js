/**
 * API 密钥管理模块
 * 创建、验证、吊销 API 密钥
 */
import { generateApiKey, hashApiKey, encrypt, decrypt } from "../crypto/index.js";
import { env } from "../config/env.js";

// 内存存储 (生产环境替换为数据库)
const apiKeys = new Map();

/**
 * 创建新的 API 密钥
 */
export function createApiKey(userId, { name = "default", scopes = ["read"], expiresInDays } = {}) {
  const rawKey = generateApiKey();
  const keyHash = hashApiKey(rawKey);

  const encryptedBackup = encrypt(rawKey, env.MASTER_ENCRYPTION_KEY);

  const record = {
    id: crypto.randomUUID(),
    userId,
    name,
    keyHash,
    encryptedBackup,
    scopes,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    expiresAt: expiresInDays
      ? new Date(Date.now() + expiresInDays * 86400000).toISOString()
      : null,
    revoked: false,
  };

  apiKeys.set(keyHash, record);

  return { key: rawKey, record: { ...record, encryptedBackup: undefined } };
}

/**
 * 验证 API 密钥
 */
export function validateApiKey(rawKey) {
  const keyHash = hashApiKey(rawKey);
  const record = apiKeys.get(keyHash);

  if (!record) return null;
  if (record.revoked) return null;
  if (record.expiresAt && new Date(record.expiresAt) < new Date()) return null;

  record.lastUsedAt = new Date().toISOString();

  return record;
}

/**
 * 吊销 API 密钥 (支持按 keyHash 或 record ID)
 */
export function revokeApiKey(identifier, userId) {
  // 先尝试按 keyHash 查找
  let record = apiKeys.get(identifier);

  // 如果没找到，遍历查找 ID 匹配的
  if (!record) {
    for (const [hash, rec] of apiKeys.entries()) {
      if (rec.id === identifier) {
        record = rec;
        break;
      }
    }
  }

  if (!record || record.userId !== userId) return false;
  record.revoked = true;
  return true;
}

/**
 * 列出用户的 API 密钥
 */
export function listApiKeys(userId) {
  const keys = [];
  for (const record of apiKeys.values()) {
    if (record.userId === userId) {
      keys.push({ ...record, encryptedBackup: undefined });
    }
  }
  return keys;
}

/**
 * 从加密备份恢复原始 key
 */
export function recoverApiKey(encryptedBackup) {
  return decrypt(encryptedBackup, env.MASTER_ENCRYPTION_KEY);
}