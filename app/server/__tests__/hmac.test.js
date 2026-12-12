import { describe, it, expect } from "vitest";
import { sign, verify, signRequest, verifyRequest } from "../crypto/hmac.js";

const SECRET = "test-hmac-secret-key-32bytes!";

describe("HMAC 签名", () => {
  it("生成并验证签名", () => {
    const data = "important data to sign";
    const signature = sign(data, SECRET);
    expect(typeof signature).toBe("string");
    expect(signature).toMatch(/^[a-f0-9]{64}$/);
    expect(verify(data, signature, SECRET)).toBe(true);
  });

  it("不同数据产生不同签名", () => {
    const s1 = sign("data1", SECRET);
    const s2 = sign("data2", SECRET);
    expect(s1).not.toBe(s2);
  });

  it("错误密钥验证失败", () => {
    const signature = sign("data", SECRET);
    expect(verify("data", signature, "wrong-secret")).toBe(false);
  });

  it("篡改签名后验证失败", () => {
    const signature = sign("data", SECRET);
    const tampered = signature.slice(0, -2) + "ff";
    expect(verify("data", tampered, SECRET)).toBe(false);
  });

  it("JSON 数据签名", () => {
    const data = { action: "transfer", amount: 100 };
    const sig = sign(data, SECRET);
    expect(verify(data, sig, SECRET)).toBe(true);
  });
});

describe("请求签名", () => {
  it("生成并验证请求签名", () => {
    const method = "POST";
    const path = "/api/test";
    const body = { key: "value" };

    const headers = signRequest(method, path, body, SECRET);
    expect(headers["X-Signature"]).toBeDefined();
    expect(headers["X-Timestamp"]).toBeDefined();
    expect(headers["X-Nonce"]).toBeDefined();

    const valid = verifyRequest(method, path, body, headers, SECRET);
    expect(valid).toBe(true);
  });

  it("过期时间戳验证失败", () => {
    const method = "GET";
    const path = "/api/test";
    const headers = {
      "X-Signature": "fake",
      "X-Timestamp": String(Math.floor(Date.now() / 1000) - 600),
      "X-Nonce": "test",
    };

    const valid = verifyRequest(method, path, {}, headers, SECRET, 300);
    expect(valid).toBe(false);
  });

  it("缺少 headers 验证失败", () => {
    const valid = verifyRequest("GET", "/test", {}, {}, SECRET);
    expect(valid).toBe(false);
  });
});
