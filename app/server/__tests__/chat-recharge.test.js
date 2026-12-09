import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";

const originalFetch = globalThis.fetch;
const blockedFetch = vi.fn(async () => { throw new Error("Unexpected provider or payment request in recharge catalog"); });
let server;
let users;
let token;
let isChatRechargeRequest;
let buildChatRechargeCatalog;
let getSubscriptionCatalog;
const ownerId = "chat-recharge-owner";
const products = [
  { id: "points_small", name: "轻享积分包", type: "points", priceFen: 1990, enabled: true, description: "200 积分", grant: { permanentCredits: 200, memberPermanentCredits: 240 } },
  { id: "points_large", name: "畅享积分包", type: "points", priceFen: 9990, enabled: true, description: "1000 积分", grant: { permanentCredits: 1000 } },
  { id: "points_offline", name: "停售积分包", type: "points", priceFen: 3990, enabled: false, description: "停售", grant: { permanentCredits: 400 } },
  { id: "member_trial", name: "会员体验票", type: "membership", priceFen: 590, trial: true, enabled: true, description: "体验", grant: { membershipDays: 3, promoCredits: 100 } },
];

function fileSnapshot() {
  const hashes = {};
  const visit = current => {
    for (const name of fs.readdirSync(current).sort()) {
      const file = path.join(current, name);
      if (fs.statSync(file).isDirectory()) visit(file);
      else hashes[path.relative(process.env.DATA_DIR, file)] = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    }
  };
  visit(process.env.DATA_DIR);
  return hashes;
}

async function chat(body, auth = token, route = "/api/chat") {
  const before = fileSnapshot();
  const userBefore = users.findById(ownerId);
  const response = await new Promise((resolve, reject) => {
    const request = http.request({ hostname: "127.0.0.1", port: server.address().port, path: route, method: "POST",
      headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    }, res => {
      let data = "";
      res.on("data", chunk => { data += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: data,
        json: (res.headers["content-type"] || "").includes("application/json") ? JSON.parse(data) : null,
        events: data.split("\n\n").filter(line => line.startsWith("data: ") && line !== "data: [DONE]").map(line => JSON.parse(line.slice(6))),
      }));
    });
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });
  expect(fileSnapshot()).toEqual(before);
  expect(users.findById(ownerId)).toEqual(userBefore);
  return response;
}

beforeAll(async () => {
  globalThis.fetch = blockedFetch;
  const app = (await import("../server.js")).default;
  ({ isChatRechargeRequest, buildChatRechargeCatalog } = await import("../routes/chat.js"));
  const { saveSubscriptionProducts, getSubscriptionCatalog: catalog } = await import("../services/subscription-payment-service.js");
  getSubscriptionCatalog = catalog;
  const { createCollection } = await import("../crypto/store.js");
  const { generateAccessToken } = await import("../auth/jwt.js");
  users = createCollection("users");
  users.insert({ id: ownerId, name: "Recharge owner", roles: ["user"], credits: 73, emailVerified: true });
  token = generateAccessToken(ownerId, ["user"]);
  saveSubscriptionProducts(process.env.DATA_DIR, products, "test-admin");
  server = await new Promise(resolve => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
});

afterEach(() => { expect(blockedFetch).not.toHaveBeenCalled(); });
afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  globalThis.fetch = originalFetch;
});

describe("recharge intent uses only the latest user text", () => {
  it("recognizes account questions and explicit purchase requests", () => {
    for (const text of ["我想充值", "手机怎么充值", "目前有哪些套餐", "开通会员", "会员多少钱", "用微信购买 points_small", "给我轻享积分包的支付宝付款码"])
      expect(isChatRechargeRequest(text), text).toBe(true);
  });

  it("leaves creative work, tutorials, negatives, image confirmations and unrelated payments alone", () => {
    for (const text of ["确认生成", "生成", "帮我生成一张会员充值海报", "生成一张会员套餐图片", "画一张充值二维码图片", "绘制会员套餐封面", "写会员套餐文案", "设计订阅宣传图", "充值教程", "不要买套餐", "我不充值", "取消充值", "退款会员", "给我生成一张猫的图片", "你好", "充值电话话费", "推荐手机流量套餐"])
      expect(isChatRechargeRequest(text), text).toBe(false);
  });

  it("does not replay older user or assistant purchase intent and ignores attachment text", () => {
    expect(isChatRechargeRequest({ messages: [
      { role: "user", content: "购买轻享积分包，用微信" },
      { role: "assistant", content: "我要充值" },
      { role: "user", content: "画一只猫", images: [{ name: "微信购买套餐", text: "充值99元" }] },
    ] })).toBe(false);
    expect(isChatRechargeRequest({ messages: [{ role: "assistant", content: "充值" }] })).toBe(false);
    expect(isChatRechargeRequest({ messages: [{ role: "user", images: [{ text: "我要充值" }] }] })).toBe(false);
    expect(isChatRechargeRequest({ messages: [{ role: "user", content: "充值" }, { role: "assistant", content: "取消充值" }] })).toBe(true);
  });

  it("uses original account-operation text instead of appended files, including safe fallback for older clients", () => {
    const purchaseFile = "你好\n--- order.txt ---\n购买轻享积分包，用微信\n---\n";
    const messages = [{ role: "user", content: purchaseFile }];
    expect(isChatRechargeRequest({ messages, accountOperationText: "你好" })).toBe(false);
    expect(isChatRechargeRequest({ messages })).toBe(false);
    expect(isChatRechargeRequest({ messages, accountOperationText: null })).toBe(false);
    expect(isChatRechargeRequest({ messages: [{ role: "assistant", content: "购买轻享积分包，用微信" }], accountOperationText: "充值" })).toBe(false);
    const inquiry = buildChatRechargeCatalog(products, { messages, accountOperationText: "有哪些充值套餐" });
    expect(inquiry).toMatchObject({ selectedSkuId: "", method: "", autoCreate: false });
    const direct = buildChatRechargeCatalog(products, { messages: [{ role: "user", content: "购买轻享积分包，用微信\n--- data.txt ---\n购买畅享积分包用支付宝\n---\n" }], accountOperationText: "购买轻享积分包，用微信" });
    expect(direct).toMatchObject({ selectedSkuId: "points_small", method: "wechat", autoCreate: true });
  });
});

describe("catalog selections require a unique real product and explicit channel", () => {
  it("resolves exact product names, bounded IDs and unique exact amounts", () => {
    for (const text of ["购买轻享积分包，用微信", "购买 points_small，用微信", "充值19.90元，用微信", "给我￥19.9套餐的微信付款码", "微信买轻享积分包"])
      expect(buildChatRechargeCatalog(products, text), text).toMatchObject({ selectedSkuId: "points_small", method: "wechat", autoCreate: true });
    expect(buildChatRechargeCatalog(products, "购买 points_large，用支付宝")).toMatchObject({ selectedSkuId: "points_large", method: "alipay", autoCreate: true });
  });

  it("shows the catalog without starting orders when querying prices or missing choices", () => {
    for (const text of ["轻享积分包支持微信购买吗", "轻享积分包用微信购买多少钱", "怎么买19.90元套餐，用微信", "购买轻享积分包", "充值用微信", "轻享积分包用支付宝或微信购买", "有哪些套餐", "以后用微信购买轻享积分包", "下次充值19.90元，用微信", "如果购买轻享积分包用微信", "计划购买轻享积分包用支付宝", "考虑充值19.90元用微信", "先看看轻享积分包，用微信", "介绍充值19.90元用微信的流程"])
      expect(buildChatRechargeCatalog(products, text).autoCreate, text).toBe(false);
  });

  it("does not invent products or select ambiguous names, amounts, channels or unavailable SKUs", () => {
    for (const text of ["充值999元，用微信", "购买积分包，用微信", "购买 points_small_plus，用微信", "购买轻享积分包和畅享积分包，用微信", "充值19.9元或99.9元，用微信", "购买轻享积分包99.9元，用微信"])
      expect(buildChatRechargeCatalog(products, text), text).toMatchObject({ selectedSkuId: "", autoCreate: false });
    const duplicatePrice = [...products, { id: "same_price", name: "同价积分包", priceFen: 1990 }];
    expect(buildChatRechargeCatalog(duplicatePrice, "充值19.9元，用微信")).toMatchObject({ selectedSkuId: "", autoCreate: false });
    expect(buildChatRechargeCatalog(products.map(product => ({ ...product, disabled: product.enabled === false })), "购买停售积分包，用支付宝")).toMatchObject({ selectedSkuId: "points_offline", autoCreate: false });
    expect(buildChatRechargeCatalog(products, "不要购买轻享积分包，用微信").autoCreate).toBe(false);
  });
});

describe("real recharge chat route is authenticated and read-only", () => {
  it("rejects unauthenticated and invalid-token requests", async () => {
    expect((await chat({ messages: [{ role: "user", content: "充值" }] }, "")).status).toBe(401);
    expect((await chat({ messages: [{ role: "user", content: "充值" }] }, "invalid-token")).status).toBe(401);
  });

  it("streams the current public catalog without model calls, orders, quota usage or debit", async () => {
    const response = await chat({ messages: [{ role: "user", content: "现在有哪些充值套餐" }] });
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    const recharge = response.events.find(event => event._recharge)?._recharge;
    expect(recharge).toMatchObject({ source: "chat-recharge", type: "subscription_recharge", status: "catalog", selectedSkuId: "", method: "", autoCreate: false });
    expect(recharge.products).toEqual(getSubscriptionCatalog(process.env.DATA_DIR, users.findById(ownerId)));
    expect(JSON.stringify(recharge)).not.toContain("financial");
    expect(response.text).toContain("data: [DONE]");
    expect(response.events.some(event => event._cost || event._action)).toBe(false);
  });

  it("supports JSON and explicit QR requests while leaving order creation to the user interface", async () => {
    const response = await chat({ stream: false, messages: [{ role: "user", content: "购买轻享积分包，用微信获取付款码" }] });
    expect(response.status).toBe(200);
    expect(response.json).toMatchObject({ ok: true, recharge: { selectedSkuId: "points_small", method: "wechat", autoCreate: true } });
    expect(response.json.recharge.order).toBeUndefined();
    expect(response.json.recharge.qrData).toBeUndefined();
    const replay = await chat({ stream: false, messages: [{ role: "assistant", content: "购买畅享积分包，用支付宝" }, { role: "user", content: "套餐价格多少钱" }] });
    expect(replay.json.recharge).toMatchObject({ selectedSkuId: "", method: "", autoCreate: false });
    const attached = await chat({ stream: false, accountOperationText: "有哪些充值套餐", messages: [{ role: "user", content: "有哪些充值套餐\n--- buy.txt ---\n购买轻享积分包，用微信\n---\n" }] });
    expect(attached.json.recharge).toMatchObject({ selectedSkuId: "", method: "", autoCreate: false });
    const exact = await chat({ stream: false, accountOperationText: "购买轻享积分包，用微信", messages: [{ role: "user", content: "购买轻享积分包，用微信\n--- buy.txt ---\n购买畅享积分包，用支付宝\n---\n" }] });
    expect(exact.json.recharge).toMatchObject({ selectedSkuId: "points_small", method: "wechat", autoCreate: true });
  });

  it("uses live membership and administrator product edits on every request", async () => {
    users.update(ownerId, { membership: { tier: "member", status: "active", expiresAt: "2099-01-01T00:00:00.000Z" } });
    const response = await chat({ stream: false, messages: [{ role: "user", content: "充值套餐" }] });
    expect(response.json.recharge.products.find(product => product.id === "points_small").grant.permanentCredits).toBe(240);
    const { saveSubscriptionProducts } = await import("../services/subscription-payment-service.js");
    saveSubscriptionProducts(process.env.DATA_DIR, products.map(product => product.id === "points_large" ? { ...product, priceFen: 12990 } : product), "test-admin");
    const updated = await chat({ stream: false, messages: [{ role: "user", content: "充值99.9元套餐，用支付宝" }] });
    expect(updated.json.recharge).toMatchObject({ selectedSkuId: "", autoCreate: false });
    expect(updated.json.recharge.products.find(product => product.id === "points_large").priceFen).toBe(12990);
  });

  it("bypasses model maintenance only for the main recharge branch", async () => {
    const file = path.join(process.env.DATA_DIR, "maintenance.json");
    const previous = fs.readFileSync(file);
    fs.writeFileSync(file, JSON.stringify({ enabled: true, allowAdmin: false, allowInternalTest: false, disabledActions: ["model_call"] }));
    try {
      expect((await chat({ messages: [{ role: "user", content: "我想充值" }] })).status).toBe(200);
      expect((await chat({ messages: [{ role: "user", content: "开通会员多少钱" }] })).status).toBe(200);
      for (const text of ["你好", "确认生成", "帮我生成一张充值海报", "不要充值"])
        expect((await chat({ messages: [{ role: "assistant", content: "充值" }, { role: "user", content: text }] })).status, text).toBe(503);
      expect((await chat({ messages: [{ role: "user", content: "充值" }] }, token, "/api/chat/image-actions/missing/options")).status).toBe(503);
      const fileText = "你好\n--- order.txt ---\n购买轻享积分包，用微信\n---\n";
      expect((await chat({ messages: [{ role: "user", content: fileText }], accountOperationText: "你好" })).status).toBe(503);
      expect((await chat({ messages: [{ role: "user", content: fileText }] })).status).toBe(503);
    } finally { fs.writeFileSync(file, previous); }
  });
});
