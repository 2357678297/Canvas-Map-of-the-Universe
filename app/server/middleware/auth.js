/**
 * 认证中间件
 * 支持 JWT Bearer Token 和 API Key 两种认证方式
 */
import { verifyAccessToken } from "../auth/jwt.js";
import { validateApiKey } from "../auth/api-keys.js";

/**
 * 角色解析钩子：token 里的 roles 可能已经过期（登录时还不是管理员，
 * 之后才授权），因此角色判定要以数据库里的最新角色为准，token 只作兜底。
 */
let roleResolver = null;
export function setRoleResolver(resolver) {
  roleResolver = typeof resolver === "function" ? resolver : null;
}
function resolveRoles(userId, tokenRoles = []) {
  const fallback = Array.isArray(tokenRoles) ? tokenRoles : [];
  if (!roleResolver || !userId) return fallback;
  try {
    const live = roleResolver(userId);
    return Array.isArray(live) && live.length ? live : fallback;
  } catch {
    return fallback;
  }
}

/**
 * JWT 认证中间件
 */
export function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid authorization header" });
  }

  const token = authHeader.slice(7);
  try {
    const payload = verifyAccessToken(token);
    req.user = { id: payload.sub, roles: resolveRoles(payload.sub, payload.roles) };
    next();
  } catch (err) {
    if (err.name === "TokenExpiredError") {
      return res.status(401).json({ error: "Token expired", code: "TOKEN_EXPIRED" });
    }
    return res.status(401).json({ error: "Invalid token" });
  }
}

/**
 * API Key 认证中间件
 */
export function requireApiKey(req, res, next) {
  const apiKey = req.headers["x-api-key"];

  if (!apiKey) {
    return res.status(401).json({ error: "Missing X-API-Key header" });
  }

  const record = validateApiKey(apiKey);
  if (!record) {
    return res.status(401).json({ error: "Invalid or revoked API key" });
  }

  req.user = { id: record.userId, scopes: record.scopes };
  req.apiKeyId = record.id;
  next();
}

/**
 * 双重认证中间件 (JWT 或 API Key)
 */
export function requireAuthOrApiKey(req, res, next) {
  const authHeader = req.headers.authorization;
  const apiKey = req.headers["x-api-key"];

  if (apiKey) {
    return requireApiKey(req, res, next);
  }

  if (authHeader && authHeader.startsWith("Bearer ")) {
    return requireAuth(req, res, next);
  }

  return res.status(401).json({ error: "Authentication required (Bearer token or API key)" });
}

/**
 * 角色检查中间件
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Not authenticated" });
    }
    const hasRole = req.user.roles.some((r) => roles.includes(r));
    if (!hasRole) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
    next();
  };
}
