import { describe, it, expect } from "vitest";
import {
  encrypt, decrypt,
  encryptJSON, decryptJSON,
  generateSecret, generateApiKey, hashApiKey,
} from "../crypto/index.js";

const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("AES-256-GCM 加密", () => {
  it("加密并解密字符串", () => {
    const plaintext = "Hello, 这是敏感数据!";
    const ciphertext = encrypt(plaintext, TEST_KEY);
    expect(ciphertext).not.toBe(plaintext);
    expect(decrypt(ciphertext, TEST_KEY)).toBe(plaintext);
  });

  it("不同密文 (随机 IV + salt)", () => {
    const plaintext = "same content";
    const a = encrypt(plaintext, TEST_KEY);
    const b = encrypt(plaintext, TEST_KEY);
    expect(a).not.toBe(b);
    expect(decrypt(a, TEST_KEY)).toBe(plaintext);
    expect(decrypt(b, TEST_KEY)).toBe(plaintext);
  });

  it("错误密钥解密失败", () => {
    const ciphertext = encrypt("secret", TEST_KEY);
    const wrongKey = "1111111111111111111111111111111111111111111111111111111111111111";
    expect(() => decrypt(ciphertext, wrongKey)).toThrow();
  });

  it("加密并解密 JSON", () => {
    const data = { apiKey: "sk-12345", name: "测试" };
    const ciphertext = encryptJSON(data, TEST_KEY);
    const decrypted = decryptJSON(ciphertext, TEST_KEY);
    expect(decrypted).toEqual(data);
  });

  it("篡改密文后解密失败", () => {
    const ciphertext = encrypt("data", TEST_KEY);
    const buf = Buffer.from(ciphertext, "base64");
    buf[40] ^= 0xff; // 篡改一个字节
    expect(() => decrypt(buf.toString("base64"), TEST_KEY)).toThrow();
  });
});

describe("工具函数", () => {
  it("generateSecret 生成指定长度的随机字符串", () => {
    const s = generateSecret(32);
    expect(typeof s).toBe("string");
    expect(s.length).toBeGreaterThan(0);
  });

  it("generateApiKey 生成 ecom_ 前缀的密钥", () => {
    const key = generateApiKey();
    expect(key).toMatch(/^ecom_/);
  });

  it("hashApiKey 生成一致的哈希", () => {
    const key = "ecom_test123";
    const h1 = hashApiKey(key);
    const h2 = hashApiKey(key);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
  });
});
