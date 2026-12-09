/**
 * 积分交易记录模块
 * 每次积分变动记录一条交易，持久化到 data/credit-transactions.json
 */

import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import crypto from "node:crypto";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || join(__dirname, "..", "data");
const TX_FILE = join(DATA_DIR, "credit-transactions.json");
mkdirSync(DATA_DIR, { recursive: true });

function load() {
  if (!existsSync(TX_FILE)) return [];
  try {
    return JSON.parse(readFileSync(TX_FILE, "utf8"));
  } catch {
    return [];
  }
}

function save(txns) {
  const tempFile = `${TX_FILE}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tempFile, JSON.stringify(txns, null, 2), "utf8");
  renameSync(tempFile, TX_FILE);
}

/**
 * 记录一条积分交易
 * @param {string} userId  - 用户 ID
 * @param {number} amount  - 变动数量（正=增加，负=消耗）
 * @param {string} type    - 类型: 'purchase' | 'subscribe' | 'consume' | 'refund' | 'admin_adjust' | 'register_bonus'
 * @param {string} description - 描述
 * @param {object} [meta] - 附加元数据 { taskId, modelId, resolution, keyId }
 */
export function recordTransaction(userId, amount, type, description, meta = {}) {
  const txns = load();
  const tx = {
    id: crypto.randomUUID(),
    userId,
    amount,
    type,
    description,
    meta,
    createdAt: new Date().toISOString(),
  };
  txns.push(tx);
  save(txns);
  return tx;
}

/**
 * 查询用户的积分交易历史
 * @param {string} userId
 * @param {object} opts  { limit = 50, offset = 0 }
 * @returns {{ transactions: Array, total: number }}
 */
export function getUserTransactions(userId, opts = {}) {
  const { limit = 50, offset = 0 } = opts;
  const txns = load();
  const userTxns = txns.filter((t) => t.userId === userId);
  userTxns.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const total = userTxns.length;
  const page = userTxns.slice(offset, offset + limit);
  return { transactions: page, total };
}

/**
 * 查询所有交易（管理员用）
 */
export function getAllTransactions(opts = {}) {
  const { limit = 100, offset = 0 } = opts;
  const txns = load();
  txns.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const total = txns.length;
  const page = txns.slice(offset, offset + limit);
  return { transactions: page, total };
}

/**
 * 支付回调使用：增加用户积分 + 记录交易流水
 * @param {string} userId   - 用户 ID
 * @param {number} amount   - 积分数量（正数）
 * @param {string} reason   - 原因描述
 */
export async function addCredits(userId, amount, reason) {
  // 1. 记录流水
  recordTransaction(userId, amount, 'purchase', reason);

  // 2. 更新用户余额（collection-users.json）
  const { createCollection } = await import('../crypto/store.js');
  const users = createCollection('users');
  const user = users.findById(userId);
  if (!user) throw new Error('用户不存在');
  users.update(userId, { credits: (user.credits || 0) + amount });

  return true;
}
