import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDesktopUsage } from "../../desktop/usage.mjs";
import { generateAccessToken } from "../auth/jwt.js";
import { createCollection } from "../crypto/store.js";
import { DESKTOP_USAGE_RETENTION_MS, openDesktopUsageStore } from "../services/desktop-usage-store.js";
import { consumeFreeQuota, getQuotaSnapshot } from "../services/membership-service.js";
import { deleteCanvasImage } from "../utils/canvas-image-store.js";

const statsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-desktop-usage-"));
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("桌面云端链路", () => {
  const assetOwners = new Map();
  let listener;
  let origin;
  let firstUser;
  let secondUser;
  let admin;
  let statisticsStore;
  let web;

  function createAccount(roles) {
    const account = createCollection("users").insert({ roles, emailVerified: true });
    return { id: account.id, token: generateAccessToken(account.id, roles) };
  }

  beforeAll(async () => {
    process.env.DESKTOP_USAGE_DIR = statsDirectory;
    const { default: app, getDesktopUsageStore } = await import("../server.js");
    web = app;
    statisticsStore = await getDesktopUsageStore();
    listener = app.listen(0, "127.0.0.1");
    await once(listener, "listening");
    origin = "http://127.0.0.1:" + listener.address().port;
    firstUser = createAccount(["user"]);
    secondUser = createAccount(["user"]);
    admin = createAccount(["user", "admin"]);
  });

  afterAll(async () => {
    delete process.env.DESKTOP_USAGE_DIR;
    if (listener) await new Promise(resolve => listener.close(resolve));
    for (const [id, userId] of assetOwners) await deleteCanvasImage(id, { userId });
    statisticsStore?.close();
    fs.rmSync(statsDirectory, { recursive: true, force: true });
  });

  async function request(route, { method = "GET", user, body, headers = {} } = {}) {
    const response = await fetch(origin + route, {
      method,
      headers: {
        ...(user ? { Authorization: "Bearer " + user.token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    return {
      status: response.status,
      data: response.headers.get("content-type")?.includes("application/json") ? JSON.parse(bytes) : bytes,
    };
  }

  it("用桌面客户端完成首次启用、离线任务重试和两个独立计数", async () => {
    const usageRoute = "/api/desktop-studio/usage";
    const totalsRoute = usageRoute + "/totals";
    let failOnce = true;
    const usage = createDesktopUsage({
      databasePath: ":memory:",
      endpoint: origin + usageRoute,
      termsVersion: "test-terms",
      async fetchImpl(url, options) {
        const payload = JSON.parse(options.body);
        const response = await fetch(url, options);
        if (payload.kind === "tasks" && failOnce) {
          failOnce = false;
          await response.arrayBuffer();
          throw new Error("Connection lost after accepting the batch");
        }
        return response;
      },
    });
    try {
      expect(usage.hasAccepted()).toBe(false);
      expect(await usage.accept()).toEqual({ ok: true });
      expect(await usage.accept()).toEqual({ ok: true });
      usage.recordCreativeTask("test-1");
      usage.recordCreativeTask("test-1");
      usage.recordCreativeTask("test-2");
      await usage.flush();
      await usage.flush();
      expect((await request(totalsRoute)).status).toBe(401);
      expect((await request(totalsRoute, { user: firstUser })).status).toBe(403);
      expect(await request(totalsRoute, { user: admin })).toEqual({
        status: 200, data: { ok: true, installs: 1, tasks: 2 },
      });
      const invalid = await request(usageRoute, {
        method: "POST",
        body: { kind: "install", count: 1, batchId: randomUUID(), userId: firstUser.id },
      });
      expect(invalid).toMatchObject({ status: 400, data: { code: "USAGE_REPORT_INVALID" } });
    } finally {
      await usage.close();
    }
  });

  it("桌面请求使用选中的公开模型并按其价格扣费，拒绝无效选择时不扣费", async () => {
    const setup = await request('/api/admin/maintenance', { method: 'POST', user: admin, body: { enabled: false } });
    expect(setup.status).toBe(200);
    const modelsFile = path.join(process.env.DATA_DIR, 'models.json');
    const original = fs.existsSync(modelsFile) ? fs.readFileSync(modelsFile) : null;
    const routeModels = web.locals.desktopLalangChatRouting;
    const fetchImpl = globalThis.fetch;
    const users = createCollection('users');
    users.update(firstUser.id, { credits: 30 });
    const debitUser = users.findById(firstUser.id);
    for (let i = 0, remaining = getQuotaSnapshot(process.env.DATA_DIR, debitUser, 'chat').remaining; i < remaining; i++) {
      consumeFreeQuota(process.env.DATA_DIR, debitUser, 'chat', 'fixture-free-round-' + i);
    }
    const upstream = [];
    try {
      fs.writeFileSync(modelsFile, JSON.stringify({ ...JSON.parse(original || '{}'),
        'desktop-selected': { active: true, role: 'text', resourcePricing: { category: 'reasoning', mode: 'per_request', amount: 7 } },
      }));
      web.locals.desktopLalangChatRouting = user => ({ select(id, input) {
        expect(user.id).toBe(firstUser.id);
        expect(input.referenceImageCount).toBe(0);
        if (id !== 'desktop-selected') return null;
        return { option: { id, routeOperation: 'chat' }, candidates: [{ apiKey: 'fixture-key', endpoint: 'https://chat.fixture.test', model: 'selected-upstream' }] };
      } });
      globalThis.fetch = async (url, init) => {
        if (String(url).startsWith(origin + '/')) return fetchImpl(url, init);
        expect(String(url)).toBe('https://chat.fixture.test/v1/chat/completions');
        upstream.push(JSON.parse(init.body));
        return new Response('data: {"choices":[{"delta":{"content":"选中模型答复"}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
      };
      const route = '/api/chat/desktop';
      const conversation = { messages: [{ role: 'user', content: '你好' }] };
      expect((await request(route, { method: 'POST', body: conversation })).status).toBe(401);
      const invalid = await request(route, { method: 'POST', user: firstUser, body: { ...conversation, modelId: 'inactive' } });
      expect(invalid).toMatchObject({ status: 400, data: { code: 'MODEL_UNAVAILABLE' } });
      expect(users.findById(firstUser.id).credits).toBe(30);
      const served = await request(route, { method: 'POST', user: firstUser, body: { ...conversation, modelId: 'desktop-selected', idempotencyKey: 'desktop-route-fixture' } });
      expect(served.status).toBe(200);
      expect(served.data.toString()).toContain('选中模型答复');
      expect(upstream).toHaveLength(1);
      expect(upstream[0].model).toBe('selected-upstream');
      expect(users.findById(firstUser.id).credits).toBe(23);
    } finally {
      web.locals.desktopLalangChatRouting = routeModels;
      globalThis.fetch = fetchImpl;
      if (original) fs.writeFileSync(modelsFile, original);
      else fs.rmSync(modelsFile, { force: true });
    }
  });

  it("区分素材归属，旧版画布保存保留会话，并拒绝过期版本覆盖", async () => {
    const assets = "/api/desktop-studio/assets";
    const projects = "/api/canvas/projects";
    expect((await request(assets, { method: "POST", body: { base64: PNG, mime: "image/png" } })).status).toBe(401);
    const ids = [];
    for (const user of [firstUser, secondUser]) {
      const response = await request(assets, {
        method: "POST", user, body: { name: "test.png", base64: PNG, mime: "image/png" },
      });
      expect(response.status).toBe(200);
      const { id } = response.data.item;
      ids.push(id);
      assetOwners.set(id, user.id);
    }
    expect(ids[0]).not.toBe(ids[1]);
    expect((await request(assets + "/" + ids[0], { user: secondUser })).status).toBe(404);
    const original = await request(assets + "/" + ids[0], { user: firstUser });
    expect(original.status).toBe(200);
    expect(original.data.toString("base64")).toBe(PNG);

    const conversations = [{ id: "thread-1", messages: [
      { id: "first", role: "user", text: "同步这张图", assetIds: [ids[0]] },
      { id: "second", role: "assistant", card: {
        kind: "image", status: "completed", source: "custom", assetIds: [ids[0]], apiKey: "not-stored",
      } },
    ] }];
    const forbidden = await request(projects, {
      method: "POST", user: secondUser, body: { document: { desktopConversations: conversations } },
    });
    expect(forbidden).toMatchObject({ status: 409, data: { code: "PROJECT_SYNC_ASSET_UNAVAILABLE" } });
    const created = await request(projects, {
      method: "POST", user: firstUser, body: { document: { desktopConversations: conversations } },
    });
    expect(created.status).toBe(201);
    const { id, revision } = created.data.project;
    const route = projects + "/" + id;
    const saveBody = { revision, document: { nodes: [{ id: "old-client", kind: "prompt" }] } };
    const oldClientSave = await request(route + "/document", { method: "PUT", user: firstUser, body: saveBody });
    expect(oldClientSave.status).toBe(200);
    const loaded = await request(route, { user: firstUser });
    const stored = loaded.data.project.document;
    expect(stored.nodes[0].id).toBe("old-client");
    expect(stored.desktopConversations[0].messages[1].card).toMatchObject({ readOnly: true, assetIds: [ids[0]] });
    expect(JSON.stringify(stored)).not.toContain("not-stored");
    expect((await request(route, { user: secondUser })).status).toBe(404);
    expect(await request(route + "/document", { method: "PUT", user: firstUser, body: saveBody }))
      .toMatchObject({ status: 409, data: { code: "REVISION_CONFLICT" } });
  });

  it("浏览器仅向已登录用户显示待授权设备并拒绝兑换过期授权", async () => {
    const route = "/api/desktop-auth/device";
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const deviceName = "Desktop test " + randomUUID();
    const started = await request(route + "/start", {
      method: "POST", body: { deviceName, codeChallenge: challenge, client: "walangx-studio" },
    });
    expect(started.status).toBe(201);
    expect(started.data.verificationUri).toBe("https://walangx.cn/connect");
    const code = { userCode: started.data.userCode };
    expect((await request(route + "/inspect", { method: "POST", body: code })).status).toBe(401);
    expect(await request(route + "/inspect", { method: "POST", user: firstUser, body: code }))
      .toMatchObject({ status: 200, data: { ok: true, deviceName } });
    expect((await request(route + "/approve", { method: "POST", user: firstUser, body: { ...code, decision: "approve" } })).status).toBe(200);
    const collection = createCollection("desktop-device-authorizations");
    const pending = collection.find(row => row.deviceName === deviceName)[0];
    collection.update(pending.id, { expiresAt: new Date(Date.now() - 1_000).toISOString() });
    expect(await request(route + "/token", {
      method: "POST", body: { deviceCode: started.data.deviceCode, codeVerifier: verifier },
    })).toMatchObject({ status: 410, data: { code: "EXPIRED_TOKEN" } });
  });
});

it("统计存储在 168 小时时删除原始 IP 并保留汇总", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-usage-retention-"));
  const startedAt = Date.UTC(2026, 0, 1);
  const sourceAddress = "192.0.2.71";
  const store = await openDesktopUsageStore({ directory, now: () => startedAt, startPruner: false });
  const databasePath = path.join(directory, "desktop-usage.sqlite");
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const install = { kind: "install", count: 1, batchId: randomUUID() };
    store.report(install, sourceAddress);
    store.report({ kind: "tasks", count: 7, batchId: randomUUID() }, sourceAddress);
    store.report(install, "192.0.2.72");
    expect(() => store.report({ ...install, kind: "tasks" }, sourceAddress)).toThrow(/已提交其他数量/);
    expect(database.prepare("SELECT DISTINCT ip FROM recent_reports").get().ip).toBe(sourceAddress);
    expect(store.prune(startedAt + DESKTOP_USAGE_RETENTION_MS - 1)).toBe(0);
    expect(store.prune(startedAt + DESKTOP_USAGE_RETENTION_MS)).toBe(2);
    expect(database.prepare("SELECT COUNT(*) AS count FROM recent_reports").get().count).toBe(0);
    expect(fs.readFileSync(databasePath).includes(Buffer.from(sourceAddress))).toBe(false);
    expect(store.totals()).toEqual({ installs: 1, tasks: 7 });
    await expect(openDesktopUsageStore({ directory, excludedRoots: [directory] }))
      .rejects.toMatchObject({ code: "USAGE_DIRECTORY_NOT_ISOLATED" });
  } finally {
    database.close();
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
