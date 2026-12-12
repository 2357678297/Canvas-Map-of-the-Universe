/**
 * 密码哈希模块 (bcrypt)
 */
import bcrypt from "bcrypt";

const SALT_ROUNDS = 12;

/**
 * 哈希密码
 */
export async function hashPassword(password) {
  return bcrypt.hash(password, SALT_ROUNDS);
}

/**
 * 验证密码
 */
export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}
