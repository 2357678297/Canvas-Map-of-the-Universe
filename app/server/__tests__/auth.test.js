import { describe, it, expect } from "vitest";
import {
  generateAccessToken, generateRefreshToken,
  verifyAccessToken, verifyRefreshToken, decodeToken,
} from "../auth/jwt.js";

describe("JWT 认证", () => {
  const userId = "user-123";
  const roles = ["user", "admin"];

  it("生成并验证 Access Token", () => {
    const token = generateAccessToken(userId, roles);
    expect(typeof token).toBe("string");

    const payload = verifyAccessToken(token);
    expect(payload.sub).toBe(userId);
    expect(payload.roles).toEqual(roles);
    expect(payload.type).toBe("access");
  });

  it("生成并验证 Refresh Token", () => {
    const token = generateRefreshToken(userId);
    const payload = verifyRefreshToken(token);
    expect(payload.sub).toBe(userId);
    expect(payload.type).toBe("refresh");
  });

  it("用 access secret 验证 refresh token 失败", () => {
    const token = generateRefreshToken(userId);
    expect(() => verifyAccessToken(token)).toThrow();
  });

  it("decodeToken 不验证签名", () => {
    const token = generateAccessToken(userId, roles);
    const decoded = decodeToken(token);
    expect(decoded.payload.sub).toBe(userId);
    expect(decoded.header.alg).toBe("HS256");
  });
});

describe("API 密钥管理", () => {
  // 注意: 需要在运行前设置环境变量
  it("createApiKey 生成密钥并记录", async () => {
    // 动态导入以避免 env 初始化问题
    const { createApiKey, listApiKeys, revokeApiKey } = await import("../auth/api-keys.js");
    const { hashApiKey } = await import("../crypto/index.js");

    const testUserId = "test-user-" + Date.now();
    const result = createApiKey(testUserId, { name: "test-key", scopes: ["read", "write"] });

    expect(result.key).toMatch(/^ecom_/);
    expect(result.record.name).toBe("test-key");
    expect(result.record.scopes).toEqual(["read", "write"]);

    // 列出密钥
    const keys = listApiKeys(testUserId);
    expect(keys.length).toBe(1);

    // 吊销密钥
    const success = revokeApiKey(result.record.id, testUserId);
    expect(success).toBe(true);
  });
});
