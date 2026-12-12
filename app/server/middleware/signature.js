/**
 * 请求签名验证中间件
 * 用于验证 API 请求的完整性和来源
 */
import { verifyRequest } from "../crypto/hmac.js";
import { env } from "../config/env.js";

/**
 * HMAC 签名验证中间件
 */
export function requireSignature(options = {}) {
  const secret = options.secret || env.HMAC_SECRET;
  const maxAge = options.maxAgeSec || 300;

  return (req, res, next) => {
    const path = req.originalUrl.split("?")[0];
    const body = req.body;

    const valid = verifyRequest(
      req.method,
      path,
      body,
      req.headers,
      secret,
      maxAge
    );

    if (!valid) {
      return res.status(401).json({ error: "Invalid request signature" });
    }

    next();
  };
}
