import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import app, { latestDueDailyTime } from "../server.js";
import { createCollection } from "../crypto/store.js";
import { hashPassword } from "../crypto/password.js";

async function request(method, route, { body, headers = {} } = {}) {
  const http = await import("node:http");
  return new Promise((resolve, reject) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const req = http.default.request({
        hostname: "127.0.0.1",
        port: server.address().port,
        path: route,
        method,
        headers: { "Content-Type": "application/json", ...headers },
      }, (res) => {
        let data = "";
        res.on("data", chunk => { data += chunk; });
        res.on("end", () => {
          server.close();
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, body: data }); }
        });
      });
      req.on("error", err => { server.close(); reject(err); });
      if (body) req.write(JSON.stringify(body));
      req.end();
    });
  });
}

describe("API 路由集成测试", () => {
  const email = "api-test@walangx.test";
  const unverifiedEmail = "api-unverified@walangx.test";
  const password = "securePassword123!";
  let accessToken;
  let refreshToken;
  let adminAccessToken;
  const serviceAccessKeys = {};

  function insertServiceAccessKey(userId, name, overrides = {}) {
    const key = `ecom_v1_${name}_${crypto.randomBytes(12).toString("hex")}`;
    createCollection("rpa-software-keys").insert({
      userId,
      purpose: "desktop-rpa",
      keyHash: crypto.createHash("sha256").update(key).digest("hex"),
      keyPrefix: `${key.slice(0, 16)}...`,
      createdAt: new Date().toISOString(),
      acknowledgedAt: new Date().toISOString(),
      revokedAt: null,
      expiresAt: null,
      ...overrides,
    });
    return key;
  }

  function ensureServiceAccessFixtures() {
    if (serviceAccessKeys.ordinary) return;
    const ordinary = createCollection("users").insert({
      name: "Service Ordinary",
      roles: ["user"],
      membership: { tier: "free", status: "active", expiresAt: null },
      emailVerified: true,
      createdAt: new Date().toISOString(),
    });
    const member = createCollection("users").insert({
      name: "Service Member",
      roles: ["user", "member"],
      membership: { tier: "member", status: "active", expiresAt: "2035-01-01T00:00:00.000Z" },
      emailVerified: true,
      createdAt: new Date().toISOString(),
    });
    const legacyMember = createCollection("users").insert({
      name: "Service Legacy",
      roles: ["user", "gold"],
      membership: { tier: "gold", status: "active", expiresAt: "2035-01-01T00:00:00.000Z" },
      emailVerified: true,
      createdAt: new Date().toISOString(),
    });
    serviceAccessKeys.ordinary = insertServiceAccessKey(ordinary.id, "ordinary");
    serviceAccessKeys.member = insertServiceAccessKey(member.id, "member");
    serviceAccessKeys.legacy = insertServiceAccessKey(legacyMember.id, "legacy");
    serviceAccessKeys.revoked = insertServiceAccessKey(ordinary.id, "revoked", { revokedAt: new Date().toISOString() });
    serviceAccessKeys.expired = insertServiceAccessKey(ordinary.id, "expired", { expiresAt: "2020-01-01T00:00:00.000Z" });
  }

  beforeAll(async () => {
    createCollection("users").insert({
      email,
      passwordHash: await hashPassword(password),
      name: "API Test",
      roles: ["user"],
      credits: 100,
      emailVerified: true,
      createdAt: new Date().toISOString(),
    }, { encryptFields: ["email"] });
    createCollection("users").insert({
      email: "api-admin@walangx.test",
      passwordHash: await hashPassword(password),
      name: "API Admin",
      roles: ["user", "admin"],
      credits: 100,
      emailVerified: true,
      createdAt: new Date().toISOString(),
    }, { encryptFields: ["email"] });
    createCollection("users").insert({
      email: "api-internal@walangx.test",
      passwordHash: await hashPassword(password),
      name: "API Internal",
      roles: ["user", "internal_test"],
      credits: 100,
      emailVerified: true,
      createdAt: new Date().toISOString(),
    }, { encryptFields: ["email"] });
    createCollection("users").insert({
      email: unverifiedEmail,
      passwordHash: await hashPassword(password),
      name: "API Unverified",
      roles: ["user"],
      credits: 100,
      emailVerified: false,
      createdAt: new Date().toISOString(),
    }, { encryptFields: ["email"] });

  });

  it("GET /health 返回正常", async () => {
    const res = await request("GET", "/health");
    expect(res.status).toBe(200);
  });

  it("Banana 2 对外只暴露逻辑模型，后台保留 Poyo 配置槽", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    expect(adminLogin.status).toBe(200);
    const logicalModel = await request("POST", "/api/admin/models", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: {
        modelId: "nano-banana-2",
        config: {
          label: "Banana 2",
          active: true,
          visible: true,
          role: "generate",
          template: "grsai-generate",
          apiEndpoint: "https://ga.example.test",
          apiKey: "banana-test-key",
          model: "nano-banana-2",
        },
      },
    });
    expect(logicalModel.status).toBe(200);

    const publicModels = await request("GET", "/api/models");
    expect(publicModels.status).toBe(200);
    expect(publicModels.body.models.filter(model => model.id === "nano-banana-2")).toHaveLength(1);
    expect(publicModels.body.models.some(model => model.id === "poyo-nano-banana-2")).toBe(false);
    expect(publicModels.body.models.some(model => model.id === "qianwen-image2-pro")).toBe(false);
    const invalidPricing = await request("POST", "/api/admin/models/nano-banana-2", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: { pricingFeature: "detail" },
    });
    expect(invalidPricing.status).toBe(400);
    expect(invalidPricing.body.code).toBe("LEGACY_PRICING_FIELD_REJECTED");

    const adminModels = await request("GET", "/api/admin/models", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
    });
    expect(adminModels.status).toBe(200);
    expect(adminModels.body.models["nano-banana-2"]?.channelId).toBe("banana2-router");
    expect(adminModels.body.models["poyo-nano-banana-2"]?.channelId).toBe("banana2-router");
    expect(adminModels.body.models["poyo-nano-banana-2"]?.api).toBeUndefined();
  });

  it("管理员可以持久化用户端模型顺序且不打乱内部模型", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const headers = { Authorization: `Bearer ${adminLogin.body.accessToken}` };
    for (const [modelId, label] of [["order-test-a", "排序测试 A"], ["order-test-b", "排序测试 B"]]) {
      const created = await request("POST", "/api/admin/models", {
        headers,
        body: { modelId, config: { label, role: "generate", active: true, visible: true } },
      });
      expect(created.status).toBe(200);
    }

    const before = await request("GET", "/api/admin/models", { headers });
    const originalPublicOrder = before.body.publicModelOrder;
    const publicSet = new Set(originalPublicOrder);
    const internalBefore = before.body.modelOrder.filter(id => !publicSet.has(id));
    const desired = [
      "order-test-b",
      "order-test-a",
      ...originalPublicOrder.filter(id => id !== "order-test-a" && id !== "order-test-b"),
    ];

    const incomplete = await request("POST", "/api/admin/models/reorder", {
      headers,
      body: { publicOnly: true, order: desired.slice(1) },
    });
    expect(incomplete.status).toBe(400);

    const saved = await request("POST", "/api/admin/models/reorder", {
      headers,
      body: { publicOnly: true, order: desired },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.publicModelOrder).toEqual(desired);

    const after = await request("GET", "/api/admin/models", { headers });
    expect(after.body.publicModelOrder).toEqual(desired);
    expect(after.body.modelOrder.filter(id => !publicSet.has(id))).toEqual(internalBefore);
    const publicModels = await request("GET", "/api/models");
    const publicIds = publicModels.body.models.map(model => model.id);
    expect(publicIds.indexOf("order-test-b")).toBeLessThan(publicIds.indexOf("order-test-a"));
    expect(publicModels.body.defaultModelId).toBe("order-test-b");
  });

  it("注册必须先完成邮箱验证", async () => {
    const res = await request("POST", "/auth/register", { body: { email: "new@walangx.test", password, name: "New" } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("参数验证失败");
  });

  it("登录、当前用户和刷新令牌链路正常", async () => {
    const login = await request("POST", "/auth/login", { body: { email, password } });
    expect(login.status).toBe(200);
    accessToken = login.body.accessToken;
    refreshToken = login.body.refreshToken;

    const me = await request("GET", "/auth/me", { headers: { Authorization: `Bearer ${accessToken}` } });
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(email);
    expect(me.body.emailVerified).toBe(true);

    const refresh = await request("POST", "/auth/refresh", { body: { refreshToken } });
    expect(refresh.status).toBe(200);
    expect(refresh.body.accessToken).toBeDefined();
    expect(refresh.body.refreshToken).toBeDefined();

    const reused = await request("POST", "/auth/refresh", { body: { refreshToken } });
    expect(reused.status).toBe(401);
  });

  it("未验证用户 /auth/me 返回 emailVerified=false", async () => {
    const login = await request("POST", "/auth/login", { body: { email: unverifiedEmail, password } });
    expect(login.status).toBe(200);

    const me = await request("GET", "/auth/me", { headers: { Authorization: `Bearer ${login.body.accessToken}` } });
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(unverifiedEmail);
    expect(me.body.emailVerified).toBe(false);
  });

  it("软件 Key 要求登录和已验证邮箱", async () => {
    const anonymous = await request("POST", "/api/user/software-key/claim");
    expect(anonymous.status).toBe(401);

    const login = await request("POST", "/auth/login", { body: { email: unverifiedEmail, password } });
    expect(login.status).toBe(200);
    const unverified = await request("POST", "/api/user/software-key/claim", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
    });
    expect(unverified.status).toBe(403);
    expect(unverified.body.code).toBe("EMAIL_NOT_VERIFIED");
  });

  it("软件 Key 原文只在首次领取返回，确认与状态均不泄露原文或哈希", async () => {
    const login = await request("POST", "/auth/login", { body: { email, password } });
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });

    const first = await request("POST", "/api/user/software-key/claim", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
    });
    expect(first.status).toBe(201);
    expect(first.body.key).toMatch(/^ecom_v1_/);
    expect(first.body.keyHash).toBeUndefined();
    expect(first.body.acknowledged).toBe(false);

    const second = await request("POST", "/api/user/software-key/claim", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
    });
    expect(second.status).toBe(200);
    expect(second.body.keyId).toBe(first.body.keyId);
    expect(second.body.key).toBeUndefined();
    expect(second.body.keyHash).toBeUndefined();

    const otherUserAck = await request("POST", "/api/user/software-key/acknowledge", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: { keyId: first.body.keyId },
    });
    expect(otherUserAck.status).toBe(404);

    const otherUserStatus = await request("GET", "/api/user/software-key", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
    });
    expect(otherUserStatus.status).toBe(200);
    expect(otherUserStatus.body).toEqual({ issued: false });

    const acknowledge = await request("POST", "/api/user/software-key/acknowledge", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
      body: { keyId: first.body.keyId },
    });
    expect(acknowledge.status).toBe(200);
    expect(acknowledge.body.acknowledged).toBe(true);
    expect(acknowledge.body.key).toBeUndefined();
    expect(acknowledge.body.keyHash).toBeUndefined();

    const status = await request("GET", "/api/user/software-key", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
    });
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({
      issued: true,
      keyId: first.body.keyId,
      acknowledged: true,
    });
    expect(status.body.key).toBeUndefined();
    expect(status.body.keyHash).toBeUndefined();

    const stored = JSON.parse(fs.readFileSync(
      path.join(process.env.DATA_DIR, "collection-rpa-software-keys.json"),
      "utf8",
    ));
    expect(stored).toHaveLength(1);
    expect(stored[0]).toEqual(expect.objectContaining({
      id: first.body.keyId,
      purpose: "desktop-rpa",
      keyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    }));
    expect(JSON.stringify(stored)).not.toContain(first.body.key);
    expect(stored[0]).not.toHaveProperty("key");
    expect(stored[0]).not.toHaveProperty("encryptedBackup");
  });

  it("软件 Key 可按当前 Key ID 安全重置并保留吊销审计", async () => {
    const resetEmail = "api-reset@walangx.test";
    createCollection("users").insert({
      email: resetEmail,
      passwordHash: await hashPassword(password),
      name: "API Reset",
      roles: ["user"],
      credits: 100,
      emailVerified: true,
      createdAt: new Date().toISOString(),
    }, { encryptFields: ["email"] });
    const login = await request("POST", "/auth/login", { body: { email: resetEmail, password } });
    expect(login.status).toBe(200);

    const anonymous = await request("POST", "/api/user/software-key/reset", {
      body: { currentKeyId: "missing", confirmation: "RESET_LOCAL_KEY" },
    });
    expect(anonymous.status).toBe(401);

    const unverifiedLogin = await request("POST", "/auth/login", { body: { email: unverifiedEmail, password } });
    const unverified = await request("POST", "/api/user/software-key/reset", {
      headers: { Authorization: `Bearer ${unverifiedLogin.body.accessToken}` },
      body: { currentKeyId: "missing", confirmation: "RESET_LOCAL_KEY" },
    });
    expect(unverified.status).toBe(403);
    expect(unverified.body.code).toBe("EMAIL_NOT_VERIFIED");

    const first = await request("POST", "/api/user/software-key/claim", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
    });
    expect(first.status).toBe(201);
    const originalKey = first.body.key;

    const stale = await request("POST", "/api/user/software-key/reset", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
      body: { currentKeyId: "stale-key-id", confirmation: "RESET_LOCAL_KEY" },
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("SOFTWARE_KEY_CHANGED");

    const reset = await request("POST", "/api/user/software-key/reset", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
      body: { currentKeyId: first.body.keyId, confirmation: "RESET_LOCAL_KEY" },
    });
    expect(reset.status).toBe(201);
    expect(reset.body.key).toMatch(/^ecom_v1_/);
    expect(reset.body.key).not.toBe(originalKey);
    expect(reset.body.keyHash).toBeUndefined();
    expect(reset.body.replacedKeyId).toBe(first.body.keyId);

    const repeated = await request("POST", "/api/user/software-key/reset", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
      body: { currentKeyId: first.body.keyId, confirmation: "RESET_LOCAL_KEY" },
    });
    expect(repeated.status).toBe(409);
    expect(repeated.body.code).toBe("SOFTWARE_KEY_CHANGED");

    const secondClaim = await request("POST", "/api/user/software-key/claim", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
    });
    expect(secondClaim.status).toBe(200);
    expect(secondClaim.body.keyId).toBe(reset.body.keyId);
    expect(secondClaim.body.key).toBeUndefined();
    expect(secondClaim.body.keyHash).toBeUndefined();

    const stored = JSON.parse(fs.readFileSync(
      path.join(process.env.DATA_DIR, "collection-rpa-software-keys.json"),
      "utf8",
    ));
    const oldRecord = stored.find(item => item.id === first.body.keyId);
    const newRecord = stored.find(item => item.id === reset.body.keyId);
    expect(oldRecord).toEqual(expect.objectContaining({
      revokedReason: "local-credential-recovery",
    }));
    expect(oldRecord.revokedAt).toEqual(expect.any(String));
    expect(newRecord).toEqual(expect.objectContaining({
      replacesKeyId: first.body.keyId,
      keyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    }));
    const serialized = JSON.stringify(stored);
    expect(serialized).not.toContain(originalKey);
    expect(serialized).not.toContain(reset.body.key);
    expect(serialized).not.toContain("encryptedBackup");
  });

  it("GET /api/service-access 未提供 X-API-Key 时返回 401 而不是 404", async () => {
    const res = await request("GET", "/api/service-access");
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("MISSING_API_KEY");
  });

  it("GET /api/service-access 拒绝无效、吊销和过期的 Software Key", async () => {
    ensureServiceAccessFixtures();
    const invalid = await request("GET", "/api/service-access", { headers: { "X-API-Key": "ecom_v1_invalid" } });
    const revoked = await request("GET", "/api/service-access", { headers: { "X-API-Key": serviceAccessKeys.revoked } });
    const expired = await request("GET", "/api/service-access", { headers: { "X-API-Key": serviceAccessKeys.expired } });
    expect(invalid.status).toBe(401);
    expect(invalid.body.code).toBe("INVALID_API_KEY");
    expect(revoked.status).toBe(401);
    expect(revoked.body.code).toBe("API_KEY_REVOKED");
    expect(expired.status).toBe(401);
    expect(expired.body.code).toBe("API_KEY_EXPIRED");
  });

  it("有效普通用户返回 200 且所有会员专属能力关闭", async () => {
    const res = await request("GET", "/api/service-access", { headers: { "X-API-Key": serviceAccessKeys.ordinary } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      schemaVersion: 1,
      requestedApiRoute: "softwareBackend",
      membershipStage: "ordinary",
      agentRuntimeAllowed: false,
      customApiAllowed: false,
      imageGenerationAllowed: false,
      membership: { status: "inactive", period: "none" },
      permissions: {
        agentRuntimeAllowed: false,
        customApiAllowed: false,
        customApiConfigured: false,
        imageGenerationAllowed: false,
      },
    });
    const serialized = JSON.stringify(res.body).toLowerCase();
    expect(serialized).not.toContain("keyhash");
    expect(serialized).not.toContain("accesstoken");
    expect(serialized).not.toContain(serviceAccessKeys.ordinary.toLowerCase());

    const runtime = await request("POST", "/api/agent/execute", {
      headers: { "X-API-Key": serviceAccessKeys.ordinary },
      body: { prompt: "test" },
    });
    expect(runtime.status).toBe(403);
    expect(runtime.body.code).toBe("AGENT_RUNTIME_NOT_ALLOWED");
  });

  it("有效会员返回 200 且 Agent Runtime 能力开启", async () => {
    const res = await request("GET", "/api/service-access", { headers: { "X-API-Key": serviceAccessKeys.member } });
    expect(res.status).toBe(200);
    expect(res.body.membershipStage).toBe("member");
    expect(res.body.agentRuntimeAllowed).toBe(true);
    expect(res.body.permissions.agentRuntimeAllowed).toBe(true);
    expect(res.body.membership).toMatchObject({ status: "active", period: "month" });
  });

  it("旧付费等级数据通过统一能力判定兼容为 member", async () => {
    const res = await request("GET", "/api/service-access", { headers: { "X-API-Key": serviceAccessKeys.legacy } });
    expect(res.status).toBe(200);
    expect(res.body.membershipStage).toBe("member");
    expect(res.body.agentRuntimeAllowed).toBe(true);
    expect(res.body.membership.status).toBe("active");
  });

  it("桌面设备授权使用 PKCE、邮箱验证和一次性令牌交换", async () => {
    const codeVerifier = crypto.randomBytes(32).toString("base64url");
    const codeChallenge = crypto.createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
    const started = await request("POST", "/api/desktop-auth/device/start", {
      body: { codeChallenge, deviceName: "Windows test workstation" },
    });
    expect(started.status).toBe(201);
    expect(started.body.userCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(started.body.verificationUri).toBe("https://desktop.walangx.cn/connect");
    expect(started.body.verificationUriComplete).toContain(encodeURIComponent(started.body.userCode));
    expect(started.body.deviceCode).toBeTruthy();
    expect(started.body.interval).toBe(3);

    const wrongVerifier = crypto.randomBytes(32).toString("base64url");
    const wrongPkce = await request("POST", "/api/desktop-auth/device/token", {
      body: { deviceCode: started.body.deviceCode, codeVerifier: wrongVerifier },
    });
    expect(wrongPkce.status).toBe(400);
    expect(wrongPkce.body.code).toBe("INVALID_GRANT");

    const unverifiedLogin = await request("POST", "/auth/login", { body: { email: unverifiedEmail, password } });
    const unverifiedApproval = await request("POST", "/api/desktop-auth/device/approve", {
      headers: { Authorization: `Bearer ${unverifiedLogin.body.accessToken}` },
      body: { userCode: started.body.userCode, decision: "approve" },
    });
    expect(unverifiedApproval.status).toBe(403);
    expect(unverifiedApproval.body.code).toBe("EMAIL_NOT_VERIFIED");

    const login = await request("POST", "/auth/login", { body: { email, password } });
    const approved = await request("POST", "/api/desktop-auth/device/approve", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
      body: { userCode: started.body.userCode, decision: "approve" },
    });
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ ok: true, status: "approved", deviceName: "Windows test workstation" });

    const exchanged = await request("POST", "/api/desktop-auth/device/token", {
      body: { deviceCode: started.body.deviceCode, codeVerifier },
    });
    expect(exchanged.status).toBe(200);
    expect(exchanged.body.accessToken).toBeTruthy();
    expect(exchanged.body.refreshToken).toBeTruthy();

    const me = await request("GET", "/auth/me", {
      headers: { Authorization: `Bearer ${exchanged.body.accessToken}` },
    });
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(email);

    const collection = createCollection("desktop-device-authorizations");
    const record = collection.find(row => row.deviceName === "Windows test workstation")[0];
    expect(record).toMatchObject({ status: "consumed", purpose: "desktop-login" });
    collection.update(record.id, { lastPollAt: new Date(Date.now() - 5000).toISOString() });
    const reused = await request("POST", "/api/desktop-auth/device/token", {
      body: { deviceCode: started.body.deviceCode, codeVerifier },
    });
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe("CODE_ALREADY_USED");

    const storedText = fs.readFileSync(
      path.join(process.env.DATA_DIR, "collection-desktop-device-authorizations.json"),
      "utf8",
    );
    expect(storedText).not.toContain(started.body.deviceCode);
    expect(storedText).not.toContain(started.body.userCode.replace("-", ""));
    expect(storedText).not.toContain(codeVerifier);
    expect(storedText).not.toContain(exchanged.body.accessToken);
    expect(storedText).not.toContain(exchanged.body.refreshToken);
  });

  it("桌面设备授权支持等待与拒绝状态且限制轮询频率", async () => {
    const codeVerifier = crypto.randomBytes(32).toString("base64url");
    const codeChallenge = crypto.createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
    const started = await request("POST", "/api/desktop-auth/device/start", {
      body: { codeChallenge, deviceName: "Denied workstation" },
    });

    const pending = await request("POST", "/api/desktop-auth/device/token", {
      body: { deviceCode: started.body.deviceCode, codeVerifier },
    });
    expect(pending.status).toBe(400);
    expect(pending.body.code).toBe("AUTHORIZATION_PENDING");

    const tooFast = await request("POST", "/api/desktop-auth/device/token", {
      body: { deviceCode: started.body.deviceCode, codeVerifier },
    });
    expect(tooFast.status).toBe(429);
    expect(tooFast.body.code).toBe("SLOW_DOWN");

    const login = await request("POST", "/auth/login", { body: { email, password } });
    const denied = await request("POST", "/api/desktop-auth/device/approve", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
      body: { userCode: started.body.userCode, decision: "deny" },
    });
    expect(denied.status).toBe(200);
    expect(denied.body.status).toBe("denied");

    const collection = createCollection("desktop-device-authorizations");
    const record = collection.find(row => row.deviceName === "Denied workstation")[0];
    collection.update(record.id, { lastPollAt: new Date(Date.now() - 5000).toISOString() });
    const rejected = await request("POST", "/api/desktop-auth/device/token", {
      body: { deviceCode: started.body.deviceCode, codeVerifier },
    });
    expect(rejected.status).toBe(403);
    expect(rejected.body.code).toBe("ACCESS_DENIED");
  });

  it("错误密码和缺少 token 均被拒绝", async () => {
    const login = await request("POST", "/auth/login", { body: { email, password: "wrong-password" } });
    expect(login.status).toBe(401);
    const me = await request("GET", "/auth/me");
    expect(me.status).toBe(401);
  });

  it("普通用户不能访问管理员维护配置", async () => {
    const res = await request("GET", "/api/admin/maintenance", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(res.status).toBe(403);
  });

  it("维护模式拦截普通聊天请求并放行管理员和内部测试账号", async () => {
    const ordinary = await request("POST", "/api/chat", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { messages: [] },
    });
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const internalLogin = await request("POST", "/auth/login", {
      body: { email: "api-internal@walangx.test", password },
    });
    const admin = await request("POST", "/api/chat", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: { messages: [] },
    });
    const internal = await request("POST", "/api/chat", {
      headers: { Authorization: `Bearer ${internalLogin.body.accessToken}` },
      body: { messages: [] },
    });

    expect(ordinary.status).toBe(503);
    expect(ordinary.body.code).toBe("MAINTENANCE_MODE");
    expect(admin.status).toBe(400);
    expect(internal.status).toBe(400);
  });

  it("开启维护模式时只暂停 queued 任务且不强杀运行中任务", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const jobsFile = path.join(process.env.DATA_DIR, "jobs.json");
    fs.writeFileSync(jobsFile, JSON.stringify([
      { jobId: "job-maint-queued", status: "queued", workflowId: "wf", modelId: "m", createdAt: "2026-07-10T00:00:00.000Z" },
      { jobId: "job-maint-running", status: "running", workflowId: "wf", modelId: "m", createdAt: "2026-07-10T00:00:00.000Z" },
      { jobId: "job-maint-validating", status: "validating", workflowId: "wf", modelId: "m", createdAt: "2026-07-10T00:00:00.000Z" },
      { jobId: "job-maint-completed", status: "completed", workflowId: "wf", modelId: "m", createdAt: "2026-07-10T00:00:00.000Z" },
    ]), "utf8");

    const saved = await request("POST", "/api/admin/maintenance", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: { enabled: true, message: "系统升级维护中", allowAdmin: true, allowInternalTest: true },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.maintenance.enabled).toBe(true);

    const jobs = JSON.parse(fs.readFileSync(jobsFile, "utf8"));
    const byId = Object.fromEntries(jobs.map(job => [job.jobId, job]));
    expect(byId["job-maint-queued"].status).toBe("paused");
    expect(byId["job-maint-running"].status).toBe("running");
    expect(byId["job-maint-validating"].status).toBe("validating");
    expect(byId["job-maint-completed"].status).toBe("completed");

    const state = await request("GET", "/api/admin/maintenance", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
    });
    expect(state.status).toBe(200);
    expect(state.body.runningJobs.map(job => job.jobId)).toEqual(expect.arrayContaining([
      "job-maint-running",
      "job-maint-validating",
    ]));
    expect(state.body.runningJobs.map(job => job.jobId)).not.toContain("job-maint-queued");
  });

  it("管理员可以配置通知、发送测试消息并查看通知记录", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const token = adminLogin.body.accessToken;
    const saved = await request("PUT", "/api/admin/notify/config", {
      headers: { Authorization: `Bearer ${token}` },
      body: {
        enabled: true,
        channel: "wechat",
        contactName: "Admin WeChat",
        quietStart: "20:00",
        quietEnd: "07:00",
        dailyReportTimes: ["07:00", "19:30"],
        minInspectIntervalMinutes: 210,
      },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.config.enabled).toBe(true);
    expect(saved.body.config.dailyReportTimes).toEqual(["07:00", "19:30"]);

    const test = await request("POST", "/api/admin/notify/test", {
      headers: { Authorization: `Bearer ${token}` },
      body: { content: "notify api test" },
    });
    expect(test.status).toBe(200);
    expect(test.body.record.type).toBe("test");
    expect(["stored", "sent", "failed"]).toContain(test.body.record.status);

    const records = await request("GET", "/api/admin/notify/records", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(records.status).toBe(200);
    expect(records.body.records.some(row => row.type === "test" && row.content === "notify api test")).toBe(true);

    const wechat = await request("GET", "/api/admin/wechat/status", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(wechat.status).toBe(200);
    expect(wechat.body.channel).toBe("wechat");
  });

  it("ClawBot 状态接口已挂载且不暴露身份或凭据", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const response = await request("GET", "/api/admin/clawbot/status", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      ok: true,
      status: {
        autoDiscovered: false,
        loggedIn: false,
        contextReady: false,
        listening: false,
        incomingCount: 0,
        blockedCount: 0,
        sessionState: "unknown",
      },
    });
    expect(response.body.status).not.toHaveProperty("botId");
    expect(response.body.status).not.toHaveProperty("ownerId");
    expect(response.body.status).not.toHaveProperty("apiToken");
    expect(response.body.status).not.toHaveProperty("authFile");
  });

  it("ClawBot 通道加密保存 Token 并按个人微信 API 协议发送", async () => {
    const http = await import("node:http");
    let received = null;
    const clawbotServer = http.default.createServer((req, res) => {
      let body = "";
      req.on("data", chunk => { body += chunk; });
      req.on("end", () => {
        received = {
          url: req.url,
          authorization: req.headers.authorization,
          body: JSON.parse(body),
        };
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: 200, message: "OK" }));
      });
    });
    await new Promise(resolve => clawbotServer.listen(0, "127.0.0.1", resolve));
    const port = clawbotServer.address().port;
    const tokenValue = "clawbot-test-token-value";

    try {
      const adminLogin = await request("POST", "/auth/login", {
        body: { email: "api-admin@walangx.test", password },
      });
      const token = adminLogin.body.accessToken;
      const saved = await request("PUT", "/api/admin/notify/config", {
        headers: { Authorization: `Bearer ${token}` },
        body: {
          enabled: true,
          channel: "clawbot",
          contactName: "Admin ClawBot",
          clawbot: {
            baseUrl: `http://127.0.0.1:${port}`,
            botId: "test@im.bot",
            apiToken: tokenValue,
          },
        },
      });

      expect(saved.status).toBe(200);
      expect(saved.body.config.clawbot).toMatchObject({
        baseUrl: `http://127.0.0.1:${port}`,
        botId: "test@im.bot",
        hasApiToken: true,
      });
      expect(JSON.stringify(saved.body)).not.toContain(tokenValue);
      expect(saved.body.config.clawbot.apiTokenEncrypted).toBeUndefined();

      const stored = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, "notify-config.json"), "utf8"));
      expect(JSON.stringify(stored)).not.toContain(tokenValue);
      expect(stored.clawbot.apiTokenEncrypted).toMatchObject({ iv: expect.any(String), data: expect.any(String), tag: expect.any(String) });

      const sent = await request("POST", "/api/admin/notify/test", {
        headers: { Authorization: `Bearer ${token}` },
        body: { content: "clawbot notify test" },
      });
      expect(sent.status).toBe(200);
      expect(sent.body.delivered).toBe(true);
      expect(JSON.stringify(sent.body)).not.toContain(tokenValue);
      expect(received).toMatchObject({
        url: "/bots/test%40im.bot/messages",
        authorization: `Bearer ${tokenValue}`,
        body: { text: "测试通知\nclawbot notify test" },
      });

      const rejected = await request("PUT", "/api/admin/notify/config", {
        headers: { Authorization: `Bearer ${token}` },
        body: { channel: "clawbot", clawbot: { baseUrl: "http://example.com:26322" } },
      });
      expect(rejected.status).toBe(400);
    } finally {
      await new Promise(resolve => clawbotServer.close(resolve));
    }
  });

  it("日报调度会选择当前已到达但尚未发送的最近时间", () => {
    const due = latestDueDailyTime(new Date("2026-07-17T02:31:00.000Z"), ["07:00", "10:30", "14:00"]);
    expect(due).toMatchObject({ value: "10:30" });
  });

  it("管理员 Skill API 分域列出能力且不允许删除内置 Skill", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const headers = { Authorization: `Bearer ${adminLogin.body.accessToken}` };
    const frontend = await request("GET", "/api/admin/skills?domain=frontend", { headers });
    const maintenance = await request("GET", "/api/admin/skills?domain=maintenance", { headers });

    expect(frontend.status).toBe(200);
    expect(frontend.body.skills).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "ecommerce-ai-image-prompts", source: "built_in", uploaded: false }),
      expect.objectContaining({ name: "walangx-video-pp", source: "built_in", uploaded: false }),
    ]));
    expect(maintenance.status).toBe(200);
    expect(maintenance.body.skills).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "walangx-image-router-verify", source: "built_in", uploaded: false }),
    ]));
    expect(frontend.body.skills.map(item => item.name)).not.toContain("walangx-image-router-verify");
    expect(maintenance.body.skills.map(item => item.name)).not.toContain("ecommerce-ai-image-prompts");

    const missingFile = await request("POST", "/api/admin/skills/upload", {
      headers,
      body: { domain: "frontend" },
    });
    expect(missingFile.status).toBe(400);

    const removeBuiltIn = await request("DELETE", "/api/admin/skills/frontend/ecommerce-ai-image-prompts", { headers });
    expect(removeBuiltIn.status).toBe(404);
  });

  it("管理员可以测试受控网络搜索配置缺口且不回显密钥", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const token = adminLogin.body.accessToken;
    const saved = await request("PUT", "/api/admin/agent/config", {
      headers: { Authorization: `Bearer ${token}` },
      body: { webSearch: { enabled: true, endpoint: "", apiKey: "sk-test-web-search-key" } },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.config.webSearch.hasApiKey).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain("sk-test-web-search-key");

    const ping = await request("POST", "/api/admin/agent/web-search/ping", {
      headers: { Authorization: `Bearer ${token}` },
      body: { query: "latest ecommerce trend" },
    });
    expect(ping.status).toBe(200);
    expect(ping.body).toMatchObject({ ok: false, endpointConfigured: false, hasApiKey: true, reason: "endpoint_missing" });
    expect(JSON.stringify(ping.body)).not.toContain("sk-test-web-search-key");
  });

  it("未登录用户不能写入或枚举任务结果", async () => {
    const write = await request("POST", "/api/task-results", { body: { taskId: "anonymous", result: {} } });
    const list = await request("GET", "/api/task-results");
    expect(write.status).toBe(401);
    expect(list.status).toBe(401);
  });

  it("公开定价入口不再暴露已废弃的定价项目", async () => {
    const obsolete = ["ai-extract", "ai-extract-12", "ai-extract-20", "qianwen", "detail"];
    for (const endpoint of ["/api/pricing", "/api/credits/pricing"]) {
      const res = await request("GET", endpoint);
      expect(res.status).toBe(200);
      const features = (res.body.pricing || []).map(item => item.feature);
      expect(features).not.toEqual(expect.arrayContaining(obsolete));
    }
  });

  it("任务详情递归脱敏密钥、提示词和签名 URL", async () => {
    const login = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    adminAccessToken = login.body.accessToken;
    const jobsFile = path.join(process.env.DATA_DIR, "jobs.json");
    fs.writeFileSync(jobsFile, JSON.stringify([{
      jobId: "job-sensitive-test",
      userId: "missing-user",
      workflowId: "image_generate",
      modelId: "test-model",
      status: "completed",
      routeAttempts: [
        { providerId: "ga", index: 0, status: "failed", failures: 1 },
        { providerId: "poyo", index: 1, status: "success", successes: 1 },
      ],
      requestSnapshot: {
        resolution: "1024x1024",
        ratio: "1:1",
        routePlan: ["ga", "poyo"],
        prompt: "private prompt",
        api: { apiKey: "sk-private-key", headers: { authorization: "Bearer private" } },
      },
      outputs: [{ url: "https://example.test/output.png?signature=private" }],
      createdAt: "2026-07-10T00:00:00.000Z",
      completedAt: "2026-07-10T00:00:01.000Z",
    }]), "utf8");
    fs.writeFileSync(path.join(process.env.DATA_DIR, "credit-ledger.json"), JSON.stringify([
      {
        id: "ledger-debit",
        userId: "missing-user",
        jobId: "job-sensitive-test",
        chargeType: "generation",
        type: "debit",
        amount: 20,
        reason: "image_generate",
        idempotencyKey: "idem-sensitive",
        dedupeKey: "job-sensitive-test:generation",
        meta: { apiKey: "sk-ledger-private", prompt: "ledger private prompt" },
      },
      {
        id: "ledger-refund",
        userId: "missing-user",
        jobId: "job-sensitive-test",
        chargeType: "generation_refund",
        type: "refund",
        amount: 5,
        reason: "image_generate_failed",
        idempotencyKey: "idem-sensitive",
        dedupeKey: "job-sensitive-test:generation_refund",
        meta: { authorization: "Bearer ledger-private" },
      },
    ]), "utf8");

    const res = await request("GET", "/api/admin/jobs/job-sensitive-test", {
      headers: { Authorization: `Bearer ${adminAccessToken}` },
    });
    const serialized = JSON.stringify(res.body);
    expect(res.status).toBe(200);
    expect(res.body.job.requestSummary.resolution).toBe("1024x1024");
    expect(res.body.job.requestSummary.routePlan).toEqual(["ga", "poyo"]);
    expect(res.body.job.routeAttempts.map(item => item.status)).toEqual(["failed", "success"]);
    expect(res.body.job.outputs[0].url).toBe("https://example.test/output.png");
    expect(res.body.summary).toMatchObject({ durationMs: 1000, outputCount: 1, charged: 20, refunded: 5 });
    expect(serialized).not.toContain("private prompt");
    expect(serialized).not.toContain("ledger private prompt");
    expect(serialized).not.toContain("sk-private-key");
    expect(serialized).not.toContain("sk-ledger-private");
    expect(serialized).not.toContain("Bearer private");
    expect(serialized).not.toContain("Bearer ledger-private");
    expect(serialized).not.toContain("signature=private");
  });

  it("管理员任务日志支持分页", async () => {
    const login = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const jobsFile = path.join(process.env.DATA_DIR, "jobs.json");
    fs.writeFileSync(jobsFile, JSON.stringify([
      { jobId: "job-page-1", userId: "u1", workflowId: "wf", modelId: "m", status: "completed", createdAt: "2026-07-10T00:00:00.000Z", updatedAt: "2026-07-10T00:00:00.000Z" },
      { jobId: "job-page-2", userId: "u1", workflowId: "wf", modelId: "m", status: "completed", createdAt: "2026-07-10T00:00:01.000Z", updatedAt: "2026-07-10T00:00:01.000Z" },
      { jobId: "job-page-3", userId: "u1", workflowId: "wf", modelId: "m", status: "completed", createdAt: "2026-07-10T00:00:02.000Z", updatedAt: "2026-07-10T00:00:02.000Z" },
    ]), "utf8");

    const res = await request("GET", "/api/admin/jobs?page=2&limit=1", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.totalPages).toBe(3);
    expect(res.body.jobs).toHaveLength(1);
    expect(res.body.jobs[0].jobId).toBe("job-page-2");
  });

  it("管理员卡密列表支持搜索、状态筛选和分页", async () => {
    const login = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const codesFile = path.join(process.env.DATA_DIR, "redeem-codes.json");
    fs.writeFileSync(codesFile, JSON.stringify([
      { id: "redeem-1", code: "WX-AAA", status: "active", note: "promo", grant: { credits: 1 }, maxRedemptions: 1, redeemedCount: 0 },
      { id: "redeem-2", code: "WX-BBB", status: "disabled", note: "promo", grant: { credits: 1 }, maxRedemptions: 1, redeemedCount: 0 },
      { id: "redeem-3", code: "WX-CCC", status: "active", note: "other", grant: { credits: 1 }, maxRedemptions: 1, redeemedCount: 0 },
    ]), "utf8");

    const res = await request("GET", "/api/admin/redeem-codes?q=promo&status=active&page=1&limit=1", {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.codes[0].code).toBeUndefined();
    expect(res.body.codes[0].codeHash).toBeUndefined();
    expect(res.body.codes[0].codePreview).toBe("WX...AA");
  });

  it("卡密兑换接口重复提交不重复发放积分和流水", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const generated = await request("POST", "/api/admin/redeem-codes/generate", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: {
        count: 1,
        prefix: "API",
        maxRedemptions: 1,
        grant: { credits: 20 },
      },
    });
    expect(generated.status).toBe(200);
    const code = generated.body.codes[0].code;

    const first = await request("POST", "/api/membership/redeem", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { code },
    });
    const duplicate = await request("POST", "/api/membership/redeem", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { code },
    });

    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, reused: false, credits: 120 });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body).toMatchObject({ ok: true, reused: true, credits: 120 });

    const ledger = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, "credit-ledger.json"), "utf8"));
    const rows = ledger.filter(row => row.idempotencyKey === first.body.record.codeId && row.chargeType === "redeem_code");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "credit", amount: 20, reason: "卡密兑换积分" });
  });

  it("卡密兑换接口拒绝过期、停用、绑定用户不符和次数耗尽", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const users = createCollection("users");
    const target = users.find(() => true, { decryptFields: ["email"] }).find(user => user.email === email);
    const another = users.find(() => true, { decryptFields: ["email"] }).find(user => user.email === "api-internal@walangx.test");
    const internalLogin = await request("POST", "/auth/login", {
      body: { email: "api-internal@walangx.test", password },
    });

    async function makeCode(payload) {
      const res = await request("POST", "/api/admin/redeem-codes/generate", {
        headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
        body: { count: 1, prefix: "BAD", ...payload },
      });
      expect(res.status).toBe(200);
      return res.body.codes[0];
    }

    const expired = await makeCode({ expiresAt: "2020-01-01T00:00:00.000Z", grant: { credits: 1 } });
    const expiredRes = await request("POST", "/api/membership/redeem", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { code: expired.code },
    });
    expect(expiredRes).toMatchObject({ status: 400, body: { error: "卡密已过期" } });

    const disabled = await makeCode({ grant: { credits: 1 } });
    const disabledRes = await request("POST", `/api/admin/redeem-codes/${disabled.id}/disable`, {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: {},
    });
    expect(disabledRes.status).toBe(200);
    const disabledRedeem = await request("POST", "/api/membership/redeem", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { code: disabled.code },
    });
    expect(disabledRedeem).toMatchObject({ status: 400, body: { error: "卡密已停用" } });

    const bound = await makeCode({ boundUserId: target.id, grant: { credits: 1 } });
    const boundRes = await request("POST", "/api/membership/redeem", {
      headers: { Authorization: `Bearer ${internalLogin.body.accessToken}` },
      body: { code: bound.code },
    });
    expect(another.id).not.toBe(target.id);
    expect(boundRes).toMatchObject({ status: 403, body: { error: "卡密不属于当前用户" } });

    const singleUse = await makeCode({ maxRedemptions: 1, grant: { credits: 1 } });
    const firstUse = await request("POST", "/api/membership/redeem", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { code: singleUse.code },
    });
    expect(firstUse.status).toBe(200);
    const exhausted = await request("POST", "/api/membership/redeem", {
      headers: { Authorization: `Bearer ${internalLogin.body.accessToken}` },
      body: { code: singleUse.code },
    });
    expect(exhausted).toMatchObject({ status: 400, body: { error: "卡密已被兑换完" } });
  });

  it("管理员可把旧等级统一设置为单一会员并保存个人额度加成", async () => {
    const login = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const users = createCollection("users");
    const target = users.find(() => true, { decryptFields: ["email"] }).find(user => user.email === email);

    const res = await request("POST", `/api/admin/users/${target.id}/membership`, {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
      body: {
        tier: "member",
        expiresAt: "2030-01-01T15:59:59.000Z",
        quotaBonus: { chat: 9 },
      },
    });

    expect(res.status).toBe(200);
    const updated = users.findById(target.id);
    expect(updated.quotaBonus.chat).toBe(9);
    expect(updated.membership).toMatchObject({ tier: "member", status: "active", expiresAt: "2030-01-01T15:59:59.000Z" });
    expect(updated.roles).toContain("member");
    expect(updated.roles).not.toEqual(expect.arrayContaining(["silver", "gold", "diamond"]));
  });

  it("当前会员接口返回可展示的会员、权益和额度结构", async () => {
    const res = await request("GET", "/api/membership/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.tier).toBeDefined();
    expect(res.body.currentTier).toBe(res.body.tier);
    expect(res.body.membership.tier).toBe(res.body.tier);
    expect(res.body.effectiveMembership.tier).toBe(res.body.tier);
    expect(res.body.benefitsCatalog.tiers).toHaveProperty("free");
    expect(res.body.benefitsCatalog.tiers).toHaveProperty("member");
    expect(res.body.benefitsCatalog.tiers).not.toHaveProperty("silver");
    expect(res.body.benefitsCatalog.tiers).not.toHaveProperty("gold");
    expect(res.body.benefitsCatalog.tiers).not.toHaveProperty("diamond");
    expect(Array.isArray(res.body.quotas)).toBe(true);
    expect(res.body.quotaSummary).toHaveProperty("chat");
  });

  it("免费额度接口同一幂等键只消耗一次并只写一条流水", async () => {
    const key = "quota-api-idem-1";
    const first = await request("POST", "/api/membership/free-quota/consume", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { workflowId: "chat", idempotencyKey: key },
    });
    const duplicate = await request("POST", "/api/membership/free-quota/consume", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { workflowId: "chat", idempotencyKey: key },
    });

    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, consumed: true, reused: false });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body).toMatchObject({ ok: true, consumed: false, reused: true });

    const ledgerFile = path.join(process.env.DATA_DIR, "credit-ledger.json");
    const ledger = JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
    const rows = ledger.filter(row => row.idempotencyKey === key && row.meta?.freeRound === true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "free", amount: 0, reason: "免费额度消耗" });
  });

  it("免费额度耗尽后不继续消耗也不新增免费流水", async () => {
    const users = createCollection("users");
    const target = users.find(() => true, { decryptFields: ["email"] }).find(user => user.email === email);
    const userBefore = users.findById(target.id);
    const userId = userBefore.id;
    const usageFile = path.join(process.env.DATA_DIR, "membership-usage.json");
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    fs.writeFileSync(usageFile, JSON.stringify({
      [userId]: {
        [today]: { chat: 999 },
      },
      _dedupe: {},
    }), "utf8");

    const res = await request("POST", "/api/membership/free-quota/consume", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { workflowId: "chat", idempotencyKey: "quota-api-exhausted" },
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, consumed: false, reused: false, remaining: 0 });
    const ledgerFile = path.join(process.env.DATA_DIR, "credit-ledger.json");
    const ledger = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, "utf8")) : [];
    expect(ledger.some(row => row.idempotencyKey === "quota-api-exhausted")).toBe(false);
  });

  it("模型列表不按会员身份限制可用状态", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const saved = await request("POST", "/api/admin/models", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: {
        modelId: "premium_model",
        config: {
          active: true,
          visible: true,
          label: "Premium",
          role: "generate",
          minTier: "gold",
          requiredFeature: "premiumModels",
          resourcePricing: { category: "image", mode: "per_request", amount: 30 },
        },
      },
    });
    expect(saved.status).toBe(200);

    const freeRes = await request("GET", "/api/models", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(freeRes.status).toBe(200);
    const freeModel = freeRes.body.models.find(model => model.id === "premium_model");
    expect(freeModel).toMatchObject({ available: true, unavailableReason: "" });

    const users = createCollection("users");
    const target = users.find(() => true, { decryptFields: ["email"] }).find(user => user.email === email);
    users.update(target.id, {
      membership: { tier: "member", status: "active", expiresAt: null },
      roles: ["user", "member"],
      featureOverrides: { premiumModels: true },
    });

    const memberRes = await request("GET", "/api/models", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(memberRes.status).toBe(200);
    const memberModel = memberRes.body.models.find(model => model.id === "premium_model");
    expect(memberModel.available).toBe(true);
    expect(memberModel.resourcePricing).toMatchObject({ category: "image", mode: "per_request" });
  });

  it("模型健康只按配置可用性判定且不读取用户任务文件", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const modelIds = [
      "health_green_model",
      "health_red_model",
      "health_orange_model",
      "health_yellow_model",
    ];
    for (const modelId of modelIds) {
      const saved = await request("POST", "/api/admin/models", {
        headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
        body: {
          modelId,
          config: {
            active: true,
            visible: true,
            label: modelId,
            role: "generate",
            api: { endpoint: "https://api.example.test/v1", apiKey: "sk-test-model-key", model: modelId },
          },
        },
      });
      expect(saved.status).toBe(200);
    }

    const jobsFile = path.join(process.env.DATA_DIR, "jobs.json");
    fs.writeFileSync(jobsFile, JSON.stringify([
      { jobId: "job-red-old-ok", modelId: "health_red_model", workflowId: "image_generate", status: "completed", createdAt: "2026-07-10T00:00:00.000Z", updatedAt: "2026-07-10T00:00:00.000Z" },
      { jobId: "job-green-new-ok", modelId: "health_green_model", workflowId: "image_generate", status: "completed", createdAt: "2026-07-11T00:00:00.000Z", updatedAt: "2026-07-11T00:00:00.000Z" },
      { jobId: "job-yellow-new-fail", modelId: "health_yellow_model", workflowId: "image_generate", status: "failed", error: { code: "BACKEND_FILE_SAVE", message: "file save failed" }, createdAt: "2026-07-11T00:00:00.000Z", updatedAt: "2026-07-11T00:00:00.000Z" },
      { jobId: "job-orange-new-fail", modelId: "health_orange_model", workflowId: "image_generate", status: "failed", error: { code: "BAD_REQUEST_PARAM", message: "invalid input param" }, createdAt: "2026-07-11T00:00:00.000Z", updatedAt: "2026-07-11T00:00:00.000Z" },
      { jobId: "job-red-new-fail", modelId: "health_red_model", workflowId: "image_generate", status: "failed", error: { code: "UPSTREAM_502", message: "provider 502" }, createdAt: "2026-07-12T00:00:00.000Z", updatedAt: "2026-07-12T00:00:00.000Z" },
    ]), "utf8");

    const res = await request("GET", "/api/models?role=generate", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
    });
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.models.filter(model => modelIds.includes(model.id)).map(model => [model.id, model]));
    expect(byId.health_green_model.health).toMatchObject({ level: "green", source: "config" });
    expect(byId.health_red_model.health).toMatchObject({ level: "green", source: "config" });
    expect(byId.health_orange_model.health).toMatchObject({ level: "green", source: "config" });
    expect(byId.health_yellow_model.health).toMatchObject({ level: "green", source: "config" });
  });

  it("生成接口同一 idempotencyKey 复用同一个 job 且不重复创建任务", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const saved = await request("POST", "/api/admin/models", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: {
        modelId: "expensive_idem_model",
        config: {
          active: true,
          visible: true,
          label: "Expensive Idempotent Model",
          role: "generate",
          minTier: "free",
          resourcePricing: { category: "image", mode: "per_request", amount: 9999 },
        },
      },
    });
    expect(saved.status).toBe(200);
    const maintenanceOff = await request("POST", "/api/admin/maintenance", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: { enabled: false },
    });
    expect(maintenanceOff.status).toBe(200);
    const userLogin = await request("POST", "/auth/login", {
      body: { email, password },
    });
    expect(userLogin.status).toBe(200);

    const body = {
      modelId: "expensive_idem_model",
      idempotencyKey: "generate-idem-local-1",
      prompt: "local idempotency test",
      resolution: "1024x1024",
      n: 1,
    };
    const first = await request("POST", "/api/generate/image2", {
      headers: { Authorization: `Bearer ${userLogin.body.accessToken}` },
      body,
    });
    const duplicate = await request("POST", "/api/generate/image2", {
      headers: { Authorization: `Bearer ${userLogin.body.accessToken}` },
      body,
    });

    expect(first.status).toBe(402);
    expect(duplicate.status).toBe(202);
    expect(duplicate.body.reused).toBe(true);
    expect(duplicate.body.job).toMatchObject({
      workflowId: "image_generate",
      modelId: "expensive_idem_model",
      idempotencyKey: "generate-idem-local-1",
      status: "failed",
      error: { code: "INSUFFICIENT_CREDITS" },
    });

    const jobs = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, "jobs.json"), "utf8"));
    const rows = jobs.filter(job => job.idempotencyKey === "generate-idem-local-1");
    expect(rows).toHaveLength(1);
  });

  it("浪浪收到两张产品图时先创建待确认任务，取消前不会提交生成", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    await request("POST", "/api/admin/maintenance", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: { enabled: false },
    });
    const userLogin = await request("POST", "/auth/login", { body: { email, password } });
    const jobsFile = path.join(process.env.DATA_DIR, "jobs.json");
    const beforeJobs = fs.existsSync(jobsFile) ? JSON.parse(fs.readFileSync(jobsFile, "utf8")).length : 0;
    const tinyImage = value => `data:image/png;base64,${Buffer.from(value).toString("base64")}`;

    const draft = await request("POST", "/api/chat", {
      headers: { Authorization: `Bearer ${userLogin.body.accessToken}` },
      body: {
        messages: [{
          role: "user",
          content: "帮我把图一的旧包装替换为图二产品，保持背景",
          images: [tinyImage("base"), tinyImage("product")],
        }],
      },
    });

    expect(draft.status).toBe(200);
    expect(draft.body).toContain("confirmation_required");
    expect(draft.body).toContain("回复“确认”执行");
    const afterDraftJobs = fs.existsSync(jobsFile) ? JSON.parse(fs.readFileSync(jobsFile, "utf8")).length : 0;
    expect(afterDraftJobs).toBe(beforeJobs);

    const cancelled = await request("POST", "/api/chat", {
      headers: { Authorization: `Bearer ${userLogin.body.accessToken}` },
      body: { messages: [{ role: "user", content: "取消" }] },
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toContain("不会扣除图片生成积分");
  });

  it("失败任务停止退款接口幂等且只返还一次积分", async () => {
    const adminLogin = await request("POST", "/auth/login", {
      body: { email: "api-admin@walangx.test", password },
    });
    const maintenanceOff = await request("POST", "/api/admin/maintenance", {
      headers: { Authorization: `Bearer ${adminLogin.body.accessToken}` },
      body: { enabled: false },
    });
    expect(maintenanceOff.status).toBe(200);

    const userLogin = await request("POST", "/auth/login", {
      body: { email, password },
    });
    const users = createCollection("users");
    const target = users.find(() => true, { decryptFields: ["email"] }).find(user => user.email === email);
    users.update(target.id, { credits: 10 });

    const jobsFile = path.join(process.env.DATA_DIR, "jobs.json");
    fs.writeFileSync(jobsFile, JSON.stringify([{
      jobId: "job-stop-refund-idem",
      userId: target.id,
      workflowId: "image_generate",
      modelId: "premium_model",
      status: "failed_recoverable",
      idempotencyKey: "idem-stop-refund-idem",
      requestSnapshot: { role: "generate", resolution: "1024x1024" },
      createdAt: "2026-07-10T00:00:00.000Z",
      updatedAt: "2026-07-10T00:00:00.000Z",
    }]), "utf8");
    fs.writeFileSync(path.join(process.env.DATA_DIR, "credit-ledger.json"), JSON.stringify([{
      id: "ledger-stop-refund-debit",
      userId: target.id,
      jobId: "job-stop-refund-idem",
      chargeType: "generation",
      type: "debit",
      amount: 25,
      reason: "image_generate",
      idempotencyKey: "idem-stop-refund-idem",
      dedupeKey: "job-stop-refund-idem:generation",
      meta: {},
      createdAt: "2026-07-10T00:00:01.000Z",
    }]), "utf8");

    const first = await request("POST", "/api/jobs/job-stop-refund-idem/stop-refund", {
      headers: { Authorization: `Bearer ${userLogin.body.accessToken}` },
      body: { reason: "test stop refund" },
    });
    const duplicate = await request("POST", "/api/jobs/job-stop-refund-idem/stop-refund", {
      headers: { Authorization: `Bearer ${userLogin.body.accessToken}` },
      body: { reason: "test stop refund duplicate" },
    });

    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, reused: false, refunded: 25, charged: 25, alreadyRefunded: true });
    expect(first.body.advice).toMatchObject({ alreadyRefunded: true, canRefund: false, charged: 25, refunded: 25 });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body).toMatchObject({ ok: true, reused: true, refunded: 25, charged: 25, alreadyRefunded: true });

    const ledger = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, "credit-ledger.json"), "utf8"));
    const refunds = ledger.filter(row => row.jobId === "job-stop-refund-idem" && row.chargeType === "user_stop_refund");
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ type: "refund", amount: 25 });
    expect(users.findById(target.id).credits).toBe(35);
  });

  describe("Canvas image upload (user-bound, 24h)", () => {
    it("rejects upload without token", async () => {
      const res = await request("POST", "/api/canvas/images", {
        body: { images: [{ base64: "iVBORw0KGgo=", name: "t.png", mime: "image/png" }] },
      });
      expect(res.status).toBe(401);
    });

    it("uploads image bound to user and serves by id", async () => {
      const png =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      const up = await request("POST", "/api/canvas/images", {
        headers: { Authorization: `Bearer ${accessToken}` },
        body: { images: [{ base64: png, name: "dot.png", mime: "image/png" }] },
      });
      expect(up.status).toBe(200);
      expect(up.body.ok).toBe(true);
      expect(up.body.items?.length).toBe(1);
      expect(up.body.items[0].url).toMatch(/^\/api\/canvas\/images\//);
      expect(up.body.ttlHours).toBe(null);

      const id = up.body.items[0].id;
      const get = await request("GET", `/api/canvas/images/${id}`);
       const invalidCrop = await request("GET", `/api/canvas/images/${id}/crop?x=0&y=0&w=0&h=1`);
       expect(invalidCrop.status).toBe(400);
       expect(invalidCrop.body.code).toBe("invalid");
      expect(get.status).toBe(200);
    });


      it("rejects empty batch", async () => {
      const res = await request("POST", "/api/canvas/images", {
        headers: { Authorization: `Bearer ${accessToken}` },
        body: { images: [] },
      });
      expect(res.status).toBe(400);
    });
  });
});
