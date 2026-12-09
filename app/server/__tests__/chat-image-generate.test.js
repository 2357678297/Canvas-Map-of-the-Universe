import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import app from "../server.js";
import { createCollection } from "../crypto/store.js";
import { hashPassword } from "../crypto/password.js";
import { visualSpec } from "./fixtures/chat-visual-spec.js";
import {
  buildChatImageGenerationRequest,
  chatImageActionPreview,
  createChatImageActionStore,
  isChatImageActionConfirmation,
  isChatImageActionRevision,
  isChatImageGenerateRequest,
} from "../services/chat-image-actions.js";

describe("浪浪对话框内文生图：意图识别", () => {
  it("明确的出图要求才触发", () => {
    for (const text of [
      "帮我生成一张猴子的图片",
      "画一只赛博朋克风格的猫",
      "生成一张白底香水主图，16:9",
      "做一张618促销海报",
      "给我画一幅山水插画",
      "生成一个哇浪美女提着酒杯",
      "帮我生成一个动漫角色",
      "生成2张咖啡杯的场景图",
    ]) expect(isChatImageGenerateRequest(text, 0), text).toBe(true);
  });

  it("咨询、疑问、闲聊与带图编辑不触发", () => {
    for (const text of ["怎么生成图片", "你能生成图片吗", "如何做海报？", "你好", "介绍一下画布", "画布怎么用", "画面太暗了", "这张图片很好看", "生成一个美女介绍文案", "生成一个动漫角色的故事", "帮我生成一个角色控制脚本"]) {
      expect(isChatImageGenerateRequest(text, 0), text).toBe(false);
    }
    expect(isChatImageGenerateRequest("画一只猫", 1)).toBe(false);
  });

  it("“生成”可作为确认词，比例也算补充修改", () => {
    expect(isChatImageActionConfirmation("生成")).toBe(true);
    expect(isChatImageActionConfirmation("确认生成")).toBe(true);
    expect(isChatImageActionConfirmation("生成一张猫")).toBe(false);
    expect(isChatImageActionRevision("16:9")).toBe(true);
  });

  it("完整英文视觉规格与英文生图命令创建新任务，正文关键词不会续改", () => {
    expect(isChatImageGenerateRequest(visualSpec)).toBe(true);
    expect(isChatImageGenerateRequest("Create a YouTube UI mockup with a logo")).toBe(true);
    expect(isChatImageGenerateRequest(visualSpec, 1)).toBe(false);
    for (const text of [visualSpec, "logo: YouTube", "介绍 GPT-Image-2 的模型能力", "背景资料里的产品文字是什么", "type: application\nlogo: YouTube\nsubject: request validation", "请分析这份画面描述"]) {
      expect(isChatImageActionRevision(text), text).toBe(false);
    }
    for (const text of ["改成16:9", "比例 16:9，2张", "使用 Nano-Banana-pro", "把背景换成白色", "补充要求：保留原来的光影"]) expect(isChatImageActionRevision(text), text).toBe(true);
  });
});

describe("浪浪对话框内文生图：任务存储", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chat-gen-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("草稿 → 补充要求 → 请求体不含参考图，且不会被改写成编辑任务", () => {
    const store = createChatImageActionStore(dir);
    const draft = store.saveGenerateDraft("u1", { message: "生成一张白底香水主图" });
    expect(draft).toMatchObject({ type: "ecommerce_image_generate", mode: "generate", status: "ready", images: [] });
    const preview = chatImageActionPreview(draft);
    expect(preview).toMatchObject({ title: "文字生图任务", status: "confirmation_required", inputs: [], type: "ecommerce_image_generate" });

    const revised = store.updateDetails("u1", "比例 16:9，2张");
    expect(revised.mode).toBe("generate");
    expect(revised.prompt).toContain("白底香水主图");
    expect(revised.prompt).toContain("补充要求：比例 16:9，2张");
    expect(chatImageActionPreview(revised)).toMatchObject({ ratio: "16:9", count: 2 });

    const request = buildChatImageGenerationRequest(revised);
    expect(request).toMatchObject({ modelId: "nano-banana-2", ratio: "16:9", count: 2, idempotencyKey: draft.id });
    expect(request.referenceImages).toBeUndefined();
    expect(request.referenceMode).toBeUndefined();
    expect(request.prompt).toContain("白底香水主图");
    expect(request._taskId).toMatch(/^chat_gen_/);
  });

  it("提交后可从历史任务创建重试，无需参考图", () => {
    const store = createChatImageActionStore(dir);
    const draft = store.saveGenerateDraft("u2", { message: "画一只猫" });
    const claimed = store.claim("u2", draft.id);
    expect(claimed.status).toBe("submitting");
    store.markSubmitted(claimed, { taskId: "t-1" });
    const retry = store.createRetry("u2", draft.id);
    expect(retry).toMatchObject({ mode: "generate", status: "ready", parentActionId: draft.id });
    expect(retry.id).not.toBe(draft.id);
  });

  it("终态任务不能续改，显式修改历史草稿不覆盖另一个当前任务", () => {
    const store = createChatImageActionStore(dir);
    for (const status of ["submitted", "cancelled", "submitting"]) {
      const draft = store.saveGenerateDraft("terminal-" + status, { message: "画一只猫" });
      if (status === "submitted") store.markSubmitted(draft, { taskId: "existing-task", jobId: "existing-job" });
      if (status === "cancelled") store.cancel(draft.userId, draft.id);
      if (status === "submitting") store.claim(draft.userId, draft.id);
      const before = store.get(draft.userId, draft.id);
      expect(store.updateDetails(draft.userId, "改成16:9", draft.id)).toBeNull();
      expect(store.get(draft.userId, draft.id)).toEqual(before);
      expect(store.updateDetails(draft.userId, "改成16:9")).toBeNull();
    }
    const older = store.saveGenerateDraft("history", { message: "画一只猫" });
    const current = store.saveGenerateDraft("history", { message: "画一只狗" });
    const revised = store.updateDetails("history", "比例16:9", older.id);
    expect(revised.id).toBe(older.id);
    expect(revised.options.ratio).toBe("16:9");
    expect(store.get("history")).toEqual(current);
    expect(store.updateDetails("history", "改成4K", "missing")).toBeNull();
  });
});

function request(method, route, { body, token } = {}) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const req = http.request({
        hostname: "127.0.0.1", port: server.address().port, path: route, method,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      }, res => {
        let data = "";
        res.on("data", chunk => { data += chunk; });
        res.on("end", () => {
          server.close();
          resolve({ status: res.statusCode, body: data });
        });
      });
      req.on("error", error => { server.close(); reject(error); });
      if (body !== undefined) req.write(JSON.stringify(body));
      req.end();
    });
  });
}

function actionOf(sse) {
  const events = String(sse).split("\n").filter(line => line.startsWith("data: ")).map(line => line.slice(6)).filter(line => line !== "[DONE]");
  const parsed = events.map(line => { try { return JSON.parse(line); } catch { return {}; } });
  return { action: parsed.map(item => item._action).filter(Boolean).pop() || null, text: parsed.map(item => item.content || "").join("") };
}

describe("浪浪对话框内文生图：真实 /api/chat 链路", () => {
  const password = "securePassword123!";
  const realFetch = globalThis.fetch;
  let token;
  let adminToken;

  async function login(email) {
    const res = await request("POST", "/auth/login", { body: { email, password } });
    expect(res.status).toBe(200);
    return JSON.parse(res.body).accessToken;
  }

  beforeAll(async () => {
    const users = createCollection("users");
    for (const [email, roles] of [["cg-admin@walangx.test", ["user", "admin"]], ["cg-user@walangx.test", ["user"]]]) {
      users.insert({ email, passwordHash: await hashPassword(password), name: email, roles, credits: 100, emailVerified: true, createdAt: new Date().toISOString() }, { encryptFields: ["email"] });
    }
    adminToken = await login("cg-admin@walangx.test");
    token = await login("cg-user@walangx.test");
    await request("POST", "/api/admin/maintenance", { token: adminToken, body: { enabled: false } });
    // 与管理员一致的真实操作：建渠道 → 发布两个生图模型（ID 大小写与线上一致）
    const channel = await request("POST", "/api/admin/provider-connections", {
      token: adminToken,
      body: { id: "img-ch", label: "img", presetId: "openai-images", capabilityProfileId: "image-generation", endpoint: "https://img.relay.test", apiKey: "sk-img-secret-123456", enabled: true },
    });
    expect(channel.status, channel.body).toBe(200);
    const rule = { category: "image", mode: "per_request", amount: 5 };
    const published = await request("POST", "/api/admin/resources/supplier-flow/publish", {
      token: adminToken,
      body: {
        channelId: "img-ch",
        models: ["Nano-Banana-2", "gpt-image-2.5-c"].map(id => ({
          upstreamModel: id, capabilityProfileId: "image-generation",
          capabilitySpec: { capabilityStatus: "declared" }, capabilityConfirmed: true,
          supplierPricing: { ...rule, amount: 1 }, userPricing: rule,
          logicalModel: { id, label: id },
        })),
      },
    });
    expect(published.status, published.body).toBe(200);
  });
  afterAll(() => { globalThis.fetch = realFetch; });

  it("说一句话 → 对话里出确认卡 → 补充比例 → 回复“生成”才提交，且不涉及画布节点", async () => {
    const draft = await request("POST", "/api/chat", { token, body: { messages: [{ role: "user", content: "帮我生成一张猴子的图片" }] } });
    expect(draft.status).toBe(200);
    const first = actionOf(draft.body);
    expect(first.action).toMatchObject({ type: "ecommerce_image_generate", mode: "generate", status: "confirmation_required", title: "文字生图任务", modelId: "Nano-Banana-2", editable: true, modelLabel: "Nano-Banana-2" });
    expect(first.action.modelChoices.map(item => item.id).sort()).toEqual(["Nano-Banana-2", "gpt-image-2.5-c"]);
    expect(first.text).toContain("不会创建画布节点");
    expect(first.text).toContain("生成");

    // 任务卡上手动选模型 / 比例 / 分辨率 / 数量
    const bad = await request("POST", `/api/chat/image-actions/${first.action.id}/options`, { token, body: { modelId: "no-such-model" } });
    expect(bad.status).toBe(400);
    const picked = await request("POST", `/api/chat/image-actions/${first.action.id}/options`, { token, body: { modelId: "gpt-image-2.5-c", ratio: "2:3", resolution: "2K", count: 2 } });
    expect(picked.status, picked.body).toBe(200);
    expect(JSON.parse(picked.body).action).toMatchObject({ modelId: "gpt-image-2.5-c", ratio: "2:3", resolution: "2K", count: 2, editable: true });

    const revised = actionOf((await request("POST", "/api/chat", { token, body: { messages: [{ role: "user", content: "改成16:9" }] } })).body);
    expect(revised.action).toMatchObject({ id: first.action.id, ratio: "16:9", resolution: "2K", count: 2, modelId: "gpt-image-2.5-c", status: "confirmation_required" });
    expect(revised.action.instruction).toContain("猴子");

    const submittedCalls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      if (!String(url).includes("/api/generate/image2")) return realFetch(url, init);
      submittedCalls.push(JSON.parse(String(init.body)));
      return { ok: true, status: 200, json: async () => ({ taskId: "gen-task-1", jobId: "job-1" }) };
    });
    const confirmed = actionOf((await request("POST", "/api/chat", { token, body: { messages: [{ role: "user", content: "生成" }], actionId: first.action.id } })).body);
    globalThis.fetch = realFetch;

    expect(submittedCalls).toHaveLength(1);
    expect(submittedCalls[0]).toMatchObject({ modelId: "gpt-image-2.5-c", ratio: "16:9", resolution: "2K", count: 2, idempotencyKey: first.action.id });
    expect(submittedCalls[0].prompt).toContain("猴子");
    expect(submittedCalls[0].referenceImages).toBeUndefined();
    expect(confirmed.action).toMatchObject({ status: "submitted", type: "ecommerce_image_generate", taskId: "gen-task-1", mode: "generate" });
    expect(confirmed.text).toContain("gen-task-1");
  });

  it("取消草稿不会提交任何生成", async () => {
    const draft = actionOf((await request("POST", "/api/chat", { token, body: { messages: [{ role: "user", content: "画一只赛博朋克风格的猫" }] } })).body);
    expect(draft.action).toMatchObject({ status: "confirmation_required", mode: "generate" });
    const cancelled = actionOf((await request("POST", "/api/chat", { token, body: { messages: [{ role: "user", content: "取消" }], actionId: draft.action.id } })).body);
    expect(cancelled.action).toMatchObject({ status: "cancelled" });
  });
});
