import { Router } from "express";
import { sendVerificationCode, testSmtpConnection } from "../utils/email.js";
import { setCode, getCode, consumeCode } from "../utils/verify-store.js";

const router = Router();

/**
 * POST /api/verify/send-code
 * Send verification code to email
 */
router.post("/send-code", async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Invalid email" });
    }
    // Rate limit: one code per 60s
    const existing = getCode(email);
    if (existing && Date.now() - existing.timestamp < 60000) {
      return res.status(429).json({
        error: "请 60 秒后再试",
        retryAfter: 60 - Math.floor((Date.now() - existing.timestamp) / 1000)
      });
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const result = await sendVerificationCode(email, code);
    if (!result.ok) {
      // 发送失败就不写入验证码：既不留下"发不出去却仍然有效"的验证码，
      // 也不影响用户上一封邮件里那枚仍在有效期内的验证码。
      return res.status(result.reason === "not_configured" ? 503 : 502).json({
        error: result.error || "验证码邮件发送失败，请稍后重试",
      });
    }
    setCode(email, code);
    res.json({ ok: true, simulated: !!result.simulated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/verify/check-code
 * Verify code without consuming it (used before final register)
 */
router.post("/check-code", (req, res) => {
  try {
    const { email, code } = req.body;
    if (!email || !code) return res.status(400).json({ error: "Missing email or code" });
    const entry = getCode(email);
    if (!entry) return res.status(400).json({ error: "未发送验证码或已过期" });
    if (Date.now() - entry.timestamp > 600000) {
      consumeCode(email);
      return res.status(400).json({ error: "验证码已过期" });
    }
    if (entry.code !== code) return res.status(400).json({ error: "验证码错误" });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/verify/test-smtp
 * Test SMTP connection (admin)
 */
router.post("/test-smtp", async (req, res) => {
  const result = await testSmtpConnection();
  res.json(result);
});

export default router;
export { consumeCode };
