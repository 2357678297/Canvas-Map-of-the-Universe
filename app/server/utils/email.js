import nodemailer from "nodemailer";
import { env } from "../config/env.js";

let transporter = null;

export function getTransporter() {
  if (env.NODE_ENV === "test") return null;
  if (!env.SMTP_HOST || !env.SMTP_PORT) return null;
  if (transporter) return transporter;
  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: parseInt(env.SMTP_PORT, 10),
    secure: String(env.SMTP_PORT) === "465",
    requireTLS: String(env.SMTP_PORT) !== "465",
    tls: {
      rejectUnauthorized: false,
      minVersion: "TLSv1.2",
    },
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  return transporter;
}

// 仅供测试注入假的 transporter，避免单元测试真的去连 SMTP。
export function __setTransporterForTest(value) {
  transporter = value;
}

export async function sendVerificationCode(email, code) {
  if (env.NODE_ENV === "test") return { ok: true, simulated: true };
  const t = getTransporter();
  if (!t || !env.SMTP_HOST || env.SMTP_HOST === "smtp.example.com") {
    if (env.SMTP_ALLOW_SIMULATED) {
      console.warn("[EMAIL] SMTP 未配置，按 SMTP_ALLOW_SIMULATED=true 使用模拟验证码 " + email + ": " + code);
      return { ok: true, simulated: true };
    }
    console.error("[EMAIL] SMTP 未配置，无法发送验证码邮件：" + email);
    return { ok: false, reason: "not_configured", error: "邮件服务未配置，暂时无法发送验证码，请联系管理员" };
  }
  try {
    await t.sendMail({
      from: env.SMTP_FROM || '\"AI \u7535\u5546\u8BBE\u8BA1\" <' + env.SMTP_USER + '>',
      to: email,
      subject: "\u90AE\u7BB1\u9A8C\u8BC1\u7801 - AI \u7535\u5546\u8BBE\u8BA1\u5E73\u53F0",
      html: ""
        + '<div style="max-width:480px;margin:0 auto;padding:32px;font-family:sans-serif">'
        + "<h2 style=\"margin-bottom:16px\">\u90AE\u7BB1\u9A8C\u8BC1</h2>"
        + '<p style="font-size:14px;color:#666;margin-bottom:24px">\u60A8\u7684\u9A8C\u8BC1\u7801\u4E3A\uFF1A</p>'
        + '<div style="font-size:42px;font-weight:700;letter-spacing:8px;text-align:center;padding:24px;background:#f5f3ff;border-radius:12px;color:#7c3aed">' + code + '</div>'
        + '<p style="font-size:12px;color:#999;margin-top:24px">\u9A8C\u8BC1\u7801 10 \u5206\u949F\u5185\u6709\u6548\uFF0C\u8BF7\u52FF\u6CC4\u9732\u7ED9\u4ED6\u4EBA\u3002</p>'
        + "</div>",
    });
    console.log("[EMAIL] Verification code sent to " + email);
    return { ok: true };
  } catch (err) {
    console.error("[EMAIL] Failed to send to " + email + ": " + err.message);
    return { ok: false, reason: "send_failed", error: "验证码邮件发送失败，请稍后重试" };
  }
}

export async function sendPasswordResetCode(email, code) {
  if (env.NODE_ENV === "test") return { ok: true, simulated: true };
  const t = getTransporter();
  if (!t || !env.SMTP_HOST || env.SMTP_HOST === "smtp.example.com") {
    return { ok: false, reason: "not_configured", error: "邮件服务未配置，暂时无法发送验证码，请联系管理员" };
  }
  try {
    await t.sendMail({
      from: env.SMTP_FROM || '"AI 电商设计" <' + env.SMTP_USER + '>',
      to: email,
      subject: "重置登录密码 - AI 电商设计平台",
      html: ""
        + '<div style="max-width:480px;margin:0 auto;padding:32px;font-family:sans-serif">'
        + '<h2 style="margin-bottom:16px;color:#004b9e">重置登录密码</h2>'
        + '<p style="font-size:14px;color:#666;margin-bottom:24px">请使用以下验证码重置密码：</p>'
        + '<div style="font-size:42px;font-weight:700;letter-spacing:8px;text-align:center;padding:24px;background:#f4f7fb;border-radius:12px;color:#004b9e">' + code + '</div>'
        + '<p style="font-size:12px;color:#999;margin-top:24px">验证码 10 分钟内有效。若非本人操作，请忽略此邮件。</p>'
        + "</div>",
    });
    console.log("[EMAIL] Password reset code sent");
    return { ok: true };
  } catch (err) {
    console.error("[EMAIL] Password reset email failed:", err.message);
    return { ok: false, reason: "send_failed", error: "重置密码邮件发送失败，请稍后重试" };
  }
}

export async function sendAdminNotification(newUser) {
  if (env.NODE_ENV === "test") return { ok: true, simulated: true };
  const t = getTransporter();
  const adminEmail = env.ADMIN_NOTIFY_EMAIL || "";
  if (!t || !adminEmail) {
    console.log("[EMAIL] Admin notification skipped — no admin email configured, new user:", newUser.email);
    return { ok: false, reason: "no admin email" };
  }
  const time = new Date(newUser.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
  try {
    await t.sendMail({
      from: env.SMTP_FROM || '"AI 电商设计" <' + env.SMTP_USER + '>',
      to: adminEmail,
      subject: "🆕 新用户注册通知 - AI 电商设计平台",
      html: ""
        + '<div style="max-width:480px;margin:0 auto;padding:32px;font-family:sans-serif;border:1px solid #e5e7eb;border-radius:12px">'
        + '<h2 style="margin-bottom:8px;color:#7c3aed">🆕 新用户注册</h2>'
        + '<p style="font-size:12px;color:#999;margin-bottom:24px">' + time + '</p>'
        + '<table style="width:100%;border-collapse:collapse;font-size:14px">'
        + '<tr><td style="padding:8px 12px;color:#666;background:#f9fafb;border-radius:4px 0 0 4px">📧 邮箱</td><td style="padding:8px 12px">' + newUser.email + '</td></tr>'
        + '<tr><td style="padding:8px 12px;color:#666;background:#f9fafb">👤 昵称</td><td style="padding:8px 12px">' + (newUser.name || "-") + '</td></tr>'
        + '<tr><td style="padding:8px 12px;color:#666;background:#f9fafb">🎁 邀请码</td><td style="padding:8px 12px">' + (newUser.inviteCode || "-") + '</td></tr>'
        + '<tr><td style="padding:8px 12px;color:#666;background:#f9fafb;border-radius:0 0 0 4px">📨 邀请人</td><td style="padding:8px 12px">' + (newUser.invitedByEmail || "自然流量") + '</td></tr>'
        + '<tr><td style="padding:8px 12px;color:#666;background:#f9fafb">💎 赠送积分</td><td style="padding:8px 12px;font-weight:700;color:#7c3aed">' + (newUser.credits || 0) + '</td></tr>'
        + '</table>'
        + '<p style="font-size:12px;color:#999;margin-top:24px">此邮件由系统自动发送，无需回复。</p>'
        + "</div>",
    });
    console.log("[EMAIL] Admin notification sent to " + adminEmail + " for new user: " + newUser.email);
    return { ok: true };
  } catch (err) {
    console.error("[EMAIL] Admin notification failed:", err.message);
    return { ok: false, error: err.message };
  }
}

export async function testSmtpConnection() {
  if (env.NODE_ENV === "test") return { ok: false, error: "SMTP disabled in test environment" };
  const t = getTransporter();
  if (!t) return { ok: false, error: "SMTP not configured" };
  try {
    await t.verify();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
