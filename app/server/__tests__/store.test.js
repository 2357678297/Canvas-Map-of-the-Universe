import { describe, it, expect, beforeEach } from "vitest";
import { createCollection, clearAll } from "../crypto/store.js";

describe("加密数据存储", () => {
  beforeEach(() => {
    clearAll();
  });

  it("插入并查询文档", () => {
    const users = createCollection("test-users");
    const doc = users.insert({ name: "Alice", email: "alice@test.com" });
    expect(doc.id).toBeDefined();

    const found = users.findById(doc.id);
    expect(found.name).toBe("Alice");
  });

  it("自动加密和解密敏感字段", () => {
    const users = createCollection("test-encrypt");
    const doc = users.insert(
      { name: "Bob", ssn: "123-456-7890", apiKey: "sk-secret" },
      { encryptFields: ["ssn", "apiKey"] }
    );

    // 原始字段不应存储
    expect(doc.ssn).toBeUndefined();
    expect(doc.apiKey).toBeUndefined();
    expect(doc._ssn_encrypted).toBeDefined();
    expect(doc._apiKey_encrypted).toBeDefined();

    // 解密后应恢复
    const found = users.findById(doc.id, { decryptFields: ["ssn", "apiKey"] });
    expect(found.ssn).toBe("123-456-7890");
    expect(found.apiKey).toBe("sk-secret");
  });

  it("更新文档", () => {
    const users = createCollection("test-update");
    const doc = users.insert({ name: "Charlie", credits: 100 });
    const updated = users.update(doc.id, { credits: 200 });
    expect(updated.credits).toBe(200);
  });

  it("删除文档", () => {
    const users = createCollection("test-delete");
    const doc = users.insert({ name: "Dave" });
    expect(users.delete(doc.id)).toBe(true);
    expect(users.findById(doc.id)).toBeNull();
  });

  it("查询匹配的文档", () => {
    const users = createCollection("test-find");
    users.insert({ name: "Eve", role: "admin" });
    users.insert({ name: "Frank", role: "user" });
    users.insert({ name: "Grace", role: "admin" });

    const admins = users.find((u) => u.role === "admin");
    expect(admins.length).toBe(2);
  });

  it("clearAll 清空所有存储", () => {
    const col1 = createCollection("test-clear1");
    const col2 = createCollection("test-clear2");
    col1.insert({ data: 1 });
    col2.insert({ data: 2 });

    clearAll();

    const reCol1 = createCollection("test-clear1");
    expect(reCol1.find(() => true).length).toBe(0);
  });
});
