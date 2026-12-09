import fs from "fs";
import crypto from "node:crypto";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { hashPassword, verifyPassword } from "../crypto/password.js";
import { generateAccessToken, generateRefreshToken, verifyRefreshToken, decodeToken } from "../auth/jwt.js";
import { createCollection } from "../crypto/store.js";
import { requireAuth, requireAuthOrApiKey } from "../middleware/auth.js";
import { consumeCode, getCode } from "../utils/verify-store.js";
import { recordTransaction } from "../credits/transactions.js";
import { DISPOSABLE_DOMAINS } from "../utils/disposable-domains.js";
import { sendAdminNotification, sendPasswordResetCode } from "../utils/email.js";
import {
  clearPasswordResetCode,
  getPasswordResetRetryAfter,
  issuePasswordResetCode,
  verifyPasswordResetCode,
} from "../utils/password-reset-store.js";

const router = Router();
const users = createCollection("users");

// 注册频率限制：同一 IP 1 小时内最多成功注册 5 次。
// skipFailedRequests 让校验失败（验证码错误、密码过短、邮箱已注册等）不计入配额：
// 否则用户输错一次验证码就会被锁一小时，共用出口网络（公司/校园 NAT）也会互相挤占。
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  skipFailedRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
  handler: (req, res) => {
    const resetTime = req.rateLimit?.resetTime;
    const minutes = resetTime instanceof Date
      ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 60000))
      : null;
    res.status(429).json({
      error: minutes
        ? `注册过于频繁，请在约 ${minutes} 分钟后重试`
        : "注册过于频繁，请稍后再试",
    });
  },
});

const passwordResetRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { error: "请求过于频繁，请稍后再试" },
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
});

const passwordResetConfirmLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: "尝试次数过多，请稍后再试" },
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
});

// ─── Seed Admin ───
const ADMIN_EMAIL = "admin@admin.com";
const ADMIN_PASSWORD = "admin888";
(async () => {
  try {
    const existing = users.find(() => true, { decryptFields: ["email"] });
    if (!existing.find(u => u.email === ADMIN_EMAIL)) {
      const { hashPassword } = await import("../crypto/password.js");
      const passwordHash = await hashPassword(ADMIN_PASSWORD);
      const adminUser = users.insert({ email: ADMIN_EMAIL, passwordHash, name: "管理员", roles: ["admin", "user"], credits: 999999, emailVerified: true, preferences: { theme: "dark" } });
      console.log("[SEED] Admin created: " + ADMIN_EMAIL + " / " + ADMIN_PASSWORD);
    }
  } catch (e) { console.error("[SEED] Admin error:", e.message); }
})();

// 用 Map 存储已撤销的 refresh token → 过期时间，定期清理防止内存泄漏
const revokedRefreshTokens = new Map();

function addRevokedToken(token) {
  try {
    const decoded = decodeToken(token);
    const exp = decoded?.payload?.exp ? decoded.payload.exp * 1000 : Date.now() + 7 * 24 * 3600 * 1000;
    revokedRefreshTokens.set(token, exp);
  } catch {
    // 无法解码时仍存储，默认 7 天后过期
    revokedRefreshTokens.set(token, Date.now() + 7 * 24 * 3600 * 1000);
  }
}

// 每小时清理一次已过期的撤销记录
setInterval(() => {
  const now = Date.now();
  for (const [token, exp] of revokedRefreshTokens) {
    if (exp <= now) revokedRefreshTokens.delete(token);
  }
}, 60 * 60 * 1000);

// ─── 邀请码工具 ───
function generateInviteCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}
function loadInviteConfig() {
  try {
    const path = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "collection-invite_config.json");
    if (fs.existsSync(path)) return JSON.parse(fs.readFileSync(path, "utf8"));
  } catch {}
  return { baseReward: 100, inviteeReward: 100, monthlyLimit: 50 };
}

const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(50).optional(),
  verificationCode: z.string().length(6),
  inviteCode: z.string().length(6).optional(),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

const PasswordResetRequestSchema = z.object({
  email: z.string().email(),
});

const PasswordResetConfirmSchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/),
  password: z.string().min(8).max(128),
});

router.post("/register", registerLimiter, async (req, res) => {
  try {
    const body = RegisterSchema.parse(req.body);

    // 检查临时邮箱
    const domain = body.email.split("@")[1]?.toLowerCase();
    if (domain && DISPOSABLE_DOMAINS.has(domain)) {
      return res.status(400).json({ error: "不支持临时邮箱，请使用常用邮箱注册" });
    }

    // Check duplicate
    const existing = users.find(() => true, { decryptFields: ["email"] });
    const duplicate = existing.find((u) => u.email === body.email);
    if (duplicate) {
      return res.status(409).json({ error: "该邮箱已注册" });
    }

    // Verify email code
    const entry = getCode(body.email);
    if (!entry) {
      return res.status(400).json({ error: "请先获取邮箱验证码" });
    }
    if (Date.now() - entry.timestamp > 600000) {
      consumeCode(body.email);
      return res.status(400).json({ error: "验证码已过期，请重新获取" });
    }
    if (entry.code !== body.verificationCode) {
      return res.status(400).json({ error: "验证码错误" });
    }
    consumeCode(body.email);

    // 生成唯一邀请码
    let userInviteCode = "";
    let attempts = 0;
    while (attempts < 20) {
      const candidate = generateInviteCode();
      const allUsers = users.find(() => true);
      if (!allUsers.some(u => u.inviteCode === candidate)) {
        userInviteCode = candidate;
        break;
      }
      attempts++;
    }
    if (!userInviteCode) userInviteCode = generateInviteCode() + generateInviteCode().substring(0, 2);

    // 处理邀请奖励
    let invitedBy = "";
    let inviteBonus = 0;
    const inviteCfg = loadInviteConfig();

    if (body.inviteCode && body.inviteCode.length === 6) {
      const allUsers = users.find(() => true);
      const inviter = allUsers.find(u => u.inviteCode === body.inviteCode.toUpperCase());
      if (inviter && inviter.id) {
        invitedBy = inviter.id;
        // 给邀请人加积分
        const reward = inviteCfg.baseReward || 100;
        const updatedInviter = { ...inviter };
        updatedInviter.credits = (updatedInviter.credits || 0) + reward;
        updatedInviter.inviteCount = (updatedInviter.inviteCount || 0) + 1;
        updatedInviter.inviteRewards = (updatedInviter.inviteRewards || 0) + reward;
        users.update(inviter.id, { credits: updatedInviter.credits, inviteCount: updatedInviter.inviteCount, inviteRewards: updatedInviter.inviteRewards });
        recordTransaction(inviter.id, reward, "invite_reward", "邀请用户注册奖励", { inviteCode: body.inviteCode.toUpperCase() });
        // 给被邀请人也加积分
        inviteBonus = inviteCfg.inviteeReward || 100;
      }
    }

    // Create user
    const passwordHash = await hashPassword(body.password);
    const totalCredits = 100 + inviteBonus;
    const user = users.insert(
      {
        email: body.email,
        passwordHash,
        name: body.name || body.email.split("@")[0],
        roles: ["user"],
        credits: totalCredits,
        emailVerified: true,
        createdAt: new Date().toISOString(),
        inviteCode: userInviteCode,
        invitedBy,
        inviteCount: 0,
        inviteRewards: 0,
        preferences: { theme: "dark" },
      },
      { encryptFields: ["email"] }
    );
	    // 发放注册赠送积分
	    recordTransaction(user.id, totalCredits, "register_bonus", inviteBonus ? `注册赠送积分(含邀请奖励${inviteBonus})` : "注册赠送积分");

	    // 发送管理员通知（异步，不阻塞注册）
	    let inviterEmail = "";
	    if (invitedBy) {
	      const inviterRecord = users.findById(invitedBy, { decryptFields: ["email"] });
	      inviterEmail = inviterRecord?.email || "";
	    }
	    sendAdminNotification({
	      email: body.email,
	      name: user.name,
	      inviteCode: userInviteCode,
	      invitedByEmail: inviterEmail,
	      credits: totalCredits,
	      createdAt: user.createdAt || new Date().toISOString()
	    }).catch(e => console.error("[EMAIL/NOTIFY]", e.message));

	    const accessToken = generateAccessToken(user.id, user.roles);
    const refreshToken = generateRefreshToken(user.id);
    res.status(201).json({ user: { id: user.id, email: body.email, name: user.name, inviteCode: userInviteCode }, accessToken, refreshToken });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: "参数验证失败", details: err.errors });
    }
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/login", async (req, res) => {
  try {
    const body = LoginSchema.parse(req.body);
    const results = users.find(() => true, { decryptFields: ["email"] });
    const user = results.find((u) => u.email === body.email);
    if (!user) return res.status(401).json({ error: "邮箱或密码错误" });
    if (user.passwordResetRequired === true) {
      return res.status(403).json({ error: "账号资料已恢复，请先通过邮箱重置密码", code: "PASSWORD_RESET_REQUIRED" });
    }
    const valid = await verifyPassword(body.password, user.passwordHash);
    if (!valid) return res.status(401).json({ error: "邮箱或密码错误" });
    const accessToken = generateAccessToken(user.id, user.roles);
    const refreshToken = generateRefreshToken(user.id);
    res.json({ user: { id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl || null, avatarVersion: user.avatarVersion || 0 }, accessToken, refreshToken });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: "Validation failed", details: err.errors });
    }
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/password-reset/request", passwordResetRequestLimiter, async (req, res) => {
  try {
    const body = PasswordResetRequestSchema.parse(req.body);
    const normalizedEmail = body.email.trim().toLowerCase();
    const user = users
      .find(() => true, { decryptFields: ["email"] })
      .find(item => String(item.email || "").trim().toLowerCase() === normalizedEmail);

    // 始终返回相同结果，避免暴露邮箱是否已注册。
    if (user && getPasswordResetRetryAfter(normalizedEmail) === 0) {
      const code = String(crypto.randomInt(100000, 1000000));
      issuePasswordResetCode(normalizedEmail, code);
      void sendPasswordResetCode(user.email, code)
        .then(result => {
          if (!result.ok) clearPasswordResetCode(normalizedEmail);
        })
        .catch(() => clearPasswordResetCode(normalizedEmail));
    }

    return res.json({
      ok: true,
      message: "如果该邮箱已注册，重置验证码将发送到邮箱",
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: "请输入有效邮箱" });
    }
    return res.status(500).json({ error: "暂时无法发送验证码，请稍后再试" });
  }
});

router.post("/password-reset/confirm", passwordResetConfirmLimiter, async (req, res) => {
  try {
    const body = PasswordResetConfirmSchema.parse(req.body);
    const normalizedEmail = body.email.trim().toLowerCase();
    const verification = verifyPasswordResetCode(normalizedEmail, body.code);
    if (!verification.ok) {
      return res.status(400).json({ error: "验证码无效或已过期" });
    }

    const user = users
      .find(() => true, { decryptFields: ["email"] })
      .find(item => String(item.email || "").trim().toLowerCase() === normalizedEmail);
    if (!user) {
      return res.status(400).json({ error: "验证码无效或已过期" });
    }

    const passwordHash = await hashPassword(body.password);
    users.update(user.id, {
      passwordHash,
      passwordUpdatedAt: new Date().toISOString(),
      passwordResetRequired: false,
    });
    return res.json({ ok: true, message: "密码已重置，请重新登录" });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: "验证码或新密码格式不正确" });
    }
    return res.status(500).json({ error: "密码重置失败，请稍后再试" });
  }
});

router.post("/refresh", (req, res) => {
  const { refreshToken } = req.body;
  if (!refreshToken) return res.status(400).json({ error: "Missing refreshToken" });
  if (revokedRefreshTokens.has(refreshToken)) return res.status(401).json({ error: "Refresh token revoked" });
  try {
    const payload = verifyRefreshToken(refreshToken);
	    addRevokedToken(refreshToken);
	    // 从数据库重新读取用户角色，确保刷新后的 token 包含最新权限
    const userRecord = users.findById(payload.sub, { decryptFields: ["email"] });
    const roles = userRecord?.roles ?? [];
    const newAccessToken = generateAccessToken(payload.sub, roles);
    const newRefreshToken = generateRefreshToken(payload.sub);
    res.json({ accessToken: newAccessToken, refreshToken: newRefreshToken });
  } catch (err) {
    res.status(401).json({ error: "Invalid refresh token" });
  }
});

router.post("/logout", requireAuth, (req, res) => {
  const { refreshToken } = req.body;
  if (refreshToken) addRevokedToken(refreshToken);
  res.json({ ok: true });
});

router.get("/me", requireAuthOrApiKey, (req, res) => {
  const user = users.findById(req.user.id, { decryptFields: ["email"] });
  if (!user) return res.status(404).json({ error: "User not found" });
  res.json({ id: user.id, email: user.email, name: user.name, roles: user.roles, credits: user.credits, membership: user.membership || null, features: user.features || {}, emailVerified: user.emailVerified === true, preferences: user.preferences || null, avatarUrl: user.avatarUrl || null, avatarVersion: user.avatarVersion || 0 });
});

// ── 自定义头像：前端画布统一裁切为 150×150 PNG 后上传，服务端只做校验与存储 ──
const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
const AVATAR_DIR = join(process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data"), "uploads", "avatars");

function detectImageKind(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return "gif";
  return null;
}

router.post("/avatar", requireAuth, avatarUpload.single("file"), (req, res) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: "请选择头像图片" });
    if (!/^image\//.test(file.mimetype || "")) return res.status(400).json({ error: "仅支持图片文件" });
    const kind = detectImageKind(file.buffer);
    if (!kind) return res.status(400).json({ error: "图片内容无效" });
    fs.mkdirSync(AVATAR_DIR, { recursive: true });
    const avatarUrl = `/data/uploads/avatars/${req.user.id}.${kind}`;
    fs.writeFileSync(join(AVATAR_DIR, `${req.user.id}.${kind}`), file.buffer);
    const avatarVersion = Date.now();
    users.update(req.user.id, { avatarUrl, avatarVersion });
    res.json({ ok: true, avatarUrl, avatarVersion });
  } catch (err) {
    res.status(500).json({ error: "头像上传失败" });
  }
});

router.delete("/avatar", requireAuth, (req, res) => {
  try {
    for (const ext of ["png", "jpg", "webp", "gif"]) {
      const target = join(AVATAR_DIR, `${req.user.id}.${ext}`);
      if (fs.existsSync(target)) fs.rmSync(target, { force: true });
    }
    users.update(req.user.id, { avatarUrl: null, avatarVersion: 0 });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "头像移除失败" });
  }
});

const PreferencesSchema = z.object({
  theme: z.enum(["dark", "light"]).optional(),
});

router.patch("/preferences", requireAuth, (req, res) => {
  try {
    const body = PreferencesSchema.parse(req.body);
    if (Object.keys(body).length === 0) return res.status(400).json({ error: "没有提供有效的偏好设置字段" });
    const user = users.findById(req.user.id);
    if (!user) return res.status(404).json({ error: "User not found" });
    const currentPreferences = user.preferences || { theme: "dark" };
    const merged = { ...currentPreferences, ...body };
    users.update(req.user.id, { preferences: merged });
    res.json({ ok: true, preferences: merged });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: "参数验证失败", details: err.errors });
    }
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
