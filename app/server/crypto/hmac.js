/**
 * HMAC 签名与验证模块
 * 用于 API 请求签名、Webhook 验证、数据完整性校验
 */
import crypto from "node:crypto";

/**
 * 使用 HMAC-SHA256 生成签名
 */
export function sign(data, secret) {
  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(typeof data === "string" ? data : JSON.stringify(data));
  return hmac.digest("hex");
}

/**
 * 验证 HMAC 签名（时序安全比较）
 */
export function verify(data, signature, secret) {
  const expected = sign(data, secret);
  if (expected.length !== signature.length) return false;
  return crypto.timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(signature, "hex")
  );
}

/**
 * 生成签名请求头
 * 返回 { "X-Signature": "...", "X-Timestamp": "...", "X-Nonce": "..." }
 */
export function signRequest(method, path, body, secret) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = crypto.randomUUID();
  const payload = `${method.toUpperCase()}:${path}:${timestamp}:${nonce}:${typeof body === "string" ? body : JSON.stringify(body || {})}`;
  const signature = sign(payload, secret);

  return {
    "X-Signature": signature,
    "X-Timestamp": timestamp,
    "X-Nonce": nonce,
  };
}

/**
 * 验证签名请求头 (大小写不敏感)
 */
export function verifyRequest(method, path, body, headers, secret, maxAgeSec = 300) {
  // 大小写不敏感地获取 header
  const get = (name) => {
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === lower) return v;
    }
    return undefined;
  };

  const timestamp = parseInt(get("x-timestamp"), 10);
  const nonce = get("x-nonce");
  const signature = get("x-signature");

  if (!timestamp || !nonce || !signature) return false;

  // 检查时间窗口（防重放）
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > maxAgeSec) return false;

  const payload = `${method.toUpperCase()}:${path}:${timestamp}:${nonce}:${typeof body === "string" ? body : JSON.stringify(body || {})}`;
  return verify(payload, signature, secret);
}