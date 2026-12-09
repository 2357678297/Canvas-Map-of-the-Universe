/**
 * JWT 认证模块
 * 管理 access token 和 refresh token
 */
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

/**
 * 生成 Access Token
 */
export function generateAccessToken(userId, roles = []) {
  return jwt.sign(
    { sub: userId, roles, type: "access" },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES }
  );
}

/**
 * 生成 Refresh Token
 */
export function generateRefreshToken(userId) {
  return jwt.sign(
    { sub: userId, type: "refresh" },
    env.JWT_REFRESH_SECRET,
    { expiresIn: env.JWT_REFRESH_EXPIRES }
  );
}

/**
 * 验证 Access Token
 */
export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_ACCESS_SECRET);
}

/**
 * 验证 Refresh Token
 */
export function verifyRefreshToken(token) {
  return jwt.verify(token, env.JWT_REFRESH_SECRET);
}

/**
 * 解码 Token (不验证签名)
 */
export function decodeToken(token) {
  return jwt.decode(token, { complete: true });
}
