import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import http from "node:http";
import { env } from "../config/env.js";
import verifyRoutes from "../routes/verify.js";
import {
  __setTransporterForTest,
  sendPasswordResetCode,
  sendVerificationCode,
} from "../utils/email.js";
import { consumeCode, getCode } from "../utils/verify-store.js";

const originalEnv = {
  NODE_ENV: env.NODE_ENV,
  SMTP_HOST: env.SMTP_HOST,
  SMTP_PORT: env.SMTP_PORT,
  SMTP_ALLOW_SIMULATED: env.SMTP_ALLOW_SIMULATED,
};

function createVerifyApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/verify", verifyRoutes);
  return app;
}

async function requestSendCode(email) {
  const app = createVerifyApp();
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  try {
    return await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: "127.0.0.1",
        port: server.address().port,
        path: "/api/verify/send-code",
        method: "POST",
        headers: { "Content-Type": "application/json" },
      }, res => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", chunk => { body += chunk; });
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(body) });
          } catch {
            resolve({ status: res.statusCode, body });
          }
        });
      });
      req.on("error", reject);
      req.end(JSON.stringify({ email }));
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

afterEach(() => {
  __setTransporterForTest(null);
  env.NODE_ENV = originalEnv.NODE_ENV;
  env.SMTP_HOST = originalEnv.SMTP_HOST;
  env.SMTP_PORT = originalEnv.SMTP_PORT;
  env.SMTP_ALLOW_SIMULATED = originalEnv.SMTP_ALLOW_SIMULATED;
});

describe("验证码邮件投递状态", () => {
  it("SMTP 未配置且未显式允许模拟时返回失败", async () => {
    env.NODE_ENV = "production";
    env.SMTP_HOST = "";
    env.SMTP_ALLOW_SIMULATED = false;

    const result = await sendVerificationCode("missing-smtp@example.test", "123456");

    expect(result).toMatchObject({ ok: false, reason: "not_configured" });
    expect(result.error).toContain("邮件服务未配置");
    expect(result.code).toBeUndefined();
  });

  it("只有显式打开 SMTP_ALLOW_SIMULATED 才允许模拟成功", async () => {
    env.NODE_ENV = "production";
    env.SMTP_HOST = "";
    env.SMTP_ALLOW_SIMULATED = true;

    await expect(sendVerificationCode("simulated@example.test", "123456"))
      .resolves.toEqual({ ok: true, simulated: true });
  });

  it("SMTP 发送异常返回失败且不泄露验证码", async () => {
    env.NODE_ENV = "production";
    env.SMTP_HOST = "smtp.test.invalid";
    env.SMTP_ALLOW_SIMULATED = false;
    __setTransporterForTest({ sendMail: async () => { throw new Error("connection failed"); } });

    const result = await sendVerificationCode("send-failed@example.test", "654321");

    expect(result).toMatchObject({ ok: false, reason: "send_failed" });
    expect(result.error).toContain("验证码邮件发送失败");
    expect(result.code).toBeUndefined();
  });

  it("密码重置邮件在 SMTP 未配置时也返回结构化失败", async () => {
    env.NODE_ENV = "production";
    env.SMTP_HOST = "";

    const result = await sendPasswordResetCode("reset@example.test", "123456");

    expect(result).toMatchObject({ ok: false, reason: "not_configured" });
    expect(result.error).toContain("邮件服务未配置");
  });
});

describe("验证码发送路由", () => {
  it("邮件发送失败时返回 503/502，且不写入验证码", async () => {
    env.NODE_ENV = "production";
    env.SMTP_HOST = "";
    env.SMTP_ALLOW_SIMULATED = false;
    const email = `route-failed-${Date.now()}@example.test`;
    consumeCode(email);

    const response = await requestSendCode(email);

    expect(response.status).toBe(503);
    expect(response.body.error).toContain("邮件服务未配置");
    expect(getCode(email)).toBeUndefined();
  });

  it("邮件发送成功后写入验证码，并在 60 秒内拒绝重复发送", async () => {
    env.NODE_ENV = "production";
    env.SMTP_HOST = "smtp.test.invalid";
    env.SMTP_ALLOW_SIMULATED = false;
    __setTransporterForTest({ sendMail: async () => ({ messageId: "test" }) });
    const email = `route-success-${Date.now()}@example.test`;
    consumeCode(email);

    const first = await requestSendCode(email);
    const second = await requestSendCode(email);

    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, simulated: false });
    expect(getCode(email)).toEqual(expect.objectContaining({ code: expect.stringMatching(/^\d{6}$/) }));
    expect(second.status).toBe(429);
    expect(second.body.retryAfter).toBeGreaterThan(0);
    consumeCode(email);
  });
});
