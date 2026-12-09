import { config } from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join, resolve } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: join(__dirname, "..", ".env") });
// Node's built-in fetch does not consume HTTP(S)_PROXY unless explicitly enabled.
// Keep proxy use opt-in through the environment variables loaded above.
if (process.env.NODE_USE_ENV_PROXY === undefined) process.env.NODE_USE_ENV_PROXY = "1";

function required(name) {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required env: ${name}`);
  return val;
}

export const env = {
  // ─── 管理员通知 ───
  ADMIN_NOTIFY_EMAIL: process.env.ADMIN_NOTIFY_EMAIL || "",

  // ─── SMTP ───
  SMTP_HOST: process.env.SMTP_HOST || "",
  SMTP_PORT: process.env.SMTP_PORT || "587",
  SMTP_SECURE: process.env.SMTP_SECURE || "false",
  SMTP_USER: process.env.SMTP_USER || "",
  SMTP_PASS: process.env.SMTP_PASS || "",
  SMTP_FROM: process.env.SMTP_FROM || "",
  // 仅在本地联调且 SMTP 未配置时显式打开模拟验证码。
  // 生产环境必须保持 false —— 发送异常仍应直接报错，不能让前端误以为邮件已送达。
  SMTP_ALLOW_SIMULATED: process.env.SMTP_ALLOW_SIMULATED === "true",
  MASTER_ENCRYPTION_KEY: required("MASTER_ENCRYPTION_KEY"),
  HMAC_SECRET: required("HMAC_SECRET"),
  JWT_ACCESS_SECRET: required("JWT_ACCESS_SECRET"),
  JWT_REFRESH_SECRET: required("JWT_REFRESH_SECRET"),
  JWT_ACCESS_EXPIRES: process.env.JWT_ACCESS_EXPIRES || "15m",
  JWT_REFRESH_EXPIRES: process.env.JWT_REFRESH_EXPIRES || "7d",
  HOST: process.env.SERVER_HOST || process.env.HOST || "127.0.0.1",
  PORT: parseInt(process.env.SERVER_PORT || process.env.PORT || "3001", 10),
  TRUST_PROXY: process.env.TRUST_PROXY || "loopback",
  DIST_DIR: resolve(process.env.DIST_DIR || join(__dirname, "..", "..", "dist")),
  TLS_KEY_PATH: process.env.TLS_KEY_PATH || join(__dirname, "..", "cert", "key.pem"),
  TLS_CERT_PATH: process.env.TLS_CERT_PATH || join(__dirname, "..", "cert", "cert.pem"),
  NODE_ENV: process.env.NODE_ENV || "development",
  TRANSPORT: process.env.SERVER_TRANSPORT || (process.env.NODE_ENV === "production" ? "proxy" : "dev"),
  FEISHU_APP_ID: process.env.FEISHU_APP_ID || "",
  FEISHU_APP_SECRET: process.env.FEISHU_APP_SECRET || "",
  FEISHU_SPREADSHEET_TOKEN: process.env.FEISHU_SPREADSHEET_TOKEN || "",
  FEISHU_SHEET_ID: process.env.FEISHU_SHEET_ID || "Sheet1",
  FEISHU_LOG_ENABLED: process.env.FEISHU_LOG_ENABLED === "true",

  // ─── AI 模型 API Keys ───
  QWEN_LAYER_API_KEY: process.env.QWEN_LAYER_API_KEY || "",
  GRSAI_API_KEY: process.env.GRSAI_API_KEY || "",
  DASHSCOPE_API_KEY: process.env.DASHSCOPE_API_KEY || "",

  // ─── 支付 Webhook ───
  APP_WEBHOOK_SECRET: process.env.APP_WEBHOOK_SECRET || "",
  PAYSERVER_BASE_URL: process.env.PAYSERVER_BASE_URL || "https://pay.walangx.cn",
  PAYSERVER_APP_ID: process.env.PAYSERVER_APP_ID || "bb0c393d-de7e-4b91-9b53-4346b4d6578a",
  PAYSERVER_APP_SECRET: process.env.PAYSERVER_APP_SECRET || "",
  PAYSERVER_REQUIRE_DYNAMIC_QR: process.env.PAYSERVER_REQUIRE_DYNAMIC_QR === "true",
  PAY_CALLBACK_URL: process.env.PAY_CALLBACK_URL || "https://walangx.cn/api/pay/webhook",
  PUBLIC_APP_URL: process.env.PUBLIC_APP_URL || "https://walangx.cn",
};

