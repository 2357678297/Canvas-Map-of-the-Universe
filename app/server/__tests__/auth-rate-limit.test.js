import express from "express";
import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import authRoutes from "../routes/auth.js";

const originalNodeEnv = process.env.NODE_ENV;

function createAuthApp() {
  const app = express();
  app.use(express.json());
  app.use("/auth", authRoutes);
  return app;
}

async function requestInvalidRegister(app, index) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  try {
    return await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: "127.0.0.1",
        port: server.address().port,
        path: "/auth/register",
        method: "POST",
        headers: { "Content-Type": "application/json" },
      }, res => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", chunk => { body += chunk; });
        res.on("end", () => resolve({ index, status: res.statusCode, body }));
      });
      req.on("error", reject);
      req.end(JSON.stringify({
        email: `invalid-${index}@example.test`,
        password: "short",
        verificationCode: "000000",
      }));
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
});

describe("注册限流不惩罚失败请求", () => {
  it("连续六次参数校验失败都不应被限流器误判为 429", async () => {
    process.env.NODE_ENV = "production";
    const app = createAuthApp();
    const responses = [];
    for (let i = 1; i <= 6; i += 1) {
      responses.push(await requestInvalidRegister(app, i));
      // express-rate-limit 在 response finish 后异步回收失败请求计数。
      await new Promise(resolve => setTimeout(resolve, 5));
    }

    expect(responses.map(item => item.status)).toEqual([400, 400, 400, 400, 400, 400]);
  });
});
