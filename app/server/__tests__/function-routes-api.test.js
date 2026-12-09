import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { readFileSync } from "node:fs";
import app from "../server.js";
import { createCollection } from "../crypto/store.js";
import { hashPassword } from "../crypto/password.js";
import { billingWalletFiles } from "../services/billing-wallet-service.js";
import * as canvasImageStore from "../utils/canvas-image-store.js";

const { realFetch, guardedFetch } = vi.hoisted(() => {
  const realFetch = globalThis.fetch;
  const guardedFetch = async () => { throw new Error("Unexpected outbound fetch in real-app test"); };
  globalThis.fetch = guardedFetch;
  return { realFetch, guardedFetch };
});

function request(method, route, { body, token, multipart } = {}) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const req = http.request({
        hostname: "127.0.0.1", port: server.address().port, path: route, method,
        headers: { "Content-Type": multipart ? "multipart/form-data; boundary=semantic-test" : "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      }, res => {
        let data = "";
        res.on("data", chunk => { data += chunk; });
        res.on("end", () => {
          server.close();
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); } catch { resolve({ status: res.statusCode, body: data }); }
        });
      });
      req.on("error", error => { server.close(); reject(error); });
      if (multipart) req.write(multipart);
      else if (body !== undefined) req.write(JSON.stringify(body));
      req.end();
    });
  });
}

const password = "securePassword123!";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const FOREIGN_IMAGE = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="red"/></svg>').toString("base64")}`;

describe("function routes (real app)", () => {
  let adminToken;
  let userToken;
  let primaryChannelModelId;
  let ownedMediaUrl;
  let fallbackGroupReady = false;

  function reservation(requestKey) {
    const file = billingWalletFiles(process.env.DATA_DIR).reservations;
    return JSON.parse(readFileSync(file, "utf8")).reservations[requestKey];
  }

  async function credits() {
    const response = await request("GET", "/api/user/overview", { token: userToken });
    expect(response.status).toBe(200);
    return {
      permanent: response.body.ledgers.permanent.remaining,
      monthly: response.body.ledgers.monthly.totalRemaining,
      promo: response.body.ledgers.promo.totalRemaining,
    };
  }

  async function uploadImage(token, name = "source.png", base64 = PNG) {
    const response = await request("POST", "/api/canvas/images", {
      token, body: { images: [{ base64, mime: base64.startsWith("data:image/svg+xml") ? "image/svg+xml" : "image/png", name }] },
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return `https://walangx.cn/api/canvas/images/${response.body.items[0].id}/preview?ref=private-token`;
  }

  function mockUpstream(respond) {
    const mock = vi.fn(async (url, init) => {
      if (!/^https:\/\/gemini(?:-backup)?\.relay\.test\/v1beta\/models\//.test(String(url))) {
        throw new Error("Unexpected outbound URL; canvas images must be read locally");
      }
      return respond(String(url), init);
    });
    globalThis.fetch = mock;
    return mock;
  }

  async function configureFallbackGroup() {
    if (fallbackGroupReady) return;
    const channel = await request("POST", "/api/admin/provider-connections", {
      token: adminToken,
      body: { id: "gem-backup", label: "gemini backup", presetId: "gemini-generate-content", capabilityProfileId: "multimodal", endpoint: "https://gemini-backup.relay.test", apiKey: "sk-test-backup", enabled: true },
    });
    expect(channel.status, JSON.stringify(channel.body)).toBe(200);
    const published = await request("POST", "/api/admin/resources/supplier-flow/publish", {
      token: adminToken,
      body: {
        channelId: "gem-backup",
        models: [{
          upstreamModel: "gemini-3.7-flash", capabilityProfileId: "multimodal",
          capabilitySpec: { capabilityStatus: "declared" }, capabilityConfirmed: true,
          supplierPricing: { category: "multimodal", mode: "per_request", amount: 0.01 },
          userPricing: { category: "multimodal", mode: "per_request", amount: 3 },
          logicalModel: { id: "gemini-backup", label: "Gemini backup" },
        }],
      },
    });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    const group = await request("POST", "/api/admin/route-groups", {
      token: adminToken,
      body: { id: "fr-describe-fallback", capabilityProfileId: "multimodal", members: [{ channelModelId: primaryChannelModelId }, { channelModelId: published.body.published[0].channelModelId }] },
    });
    expect(group.status, JSON.stringify(group.body)).toBe(200);
    const binding = await request("PUT", "/api/admin/model-route-bindings/gemini-3.7-flash", {
      token: adminToken, body: { mode: "group", routeGroupId: "fr-describe-fallback" },
    });
    expect(binding.status, JSON.stringify(binding.body)).toBe(200);
    fallbackGroupReady = true;
  }

  async function login(email) {
    const res = await request("POST", "/auth/login", { body: { email, password } });
    expect(res.status).toBe(200);
    return res.body.accessToken;
  }

  beforeAll(async () => {
    const users = createCollection("users");
    for (const [email, roles, credits] of [["fr-admin@walangx.test", ["user", "admin"], 1000], ["fr-user@walangx.test", ["user"], 100]]) {
      users.insert({ email, passwordHash: await hashPassword(password), name: email, roles, credits, emailVerified: true, createdAt: new Date().toISOString() }, { encryptFields: ["email"] });
    }
    adminToken = await login("fr-admin@walangx.test");
    userToken = await login("fr-user@walangx.test");
    // 默认数据是维护模式（生产已关闭）；这里关闭它，才能测到真实的模型调用链路
    const off = await request("POST", "/api/admin/maintenance", { token: adminToken, body: { enabled: false } });
    expect(off.status).toBe(200);
  });
  afterAll(() => { globalThis.fetch = realFetch; });

  it("guards the admin endpoints", async () => {
    expect((await request("GET", "/api/admin/function-routes")).status).toBe(401);
    expect((await request("GET", "/api/admin/function-routes", { token: userToken })).status).toBe(403);
    expect((await request("PUT", "/api/admin/function-routes/media-description", { token: userToken, body: { modelId: "x" } })).status).toBe(403);
    expect((await request("GET", "/api/function-routes")).status).toBe(401);
  });

  it('rejects retired editor IDs before fetching images or charging accounts', async () => {
    const before = await credits();
    for (const modelId of ['seedream-5.0-pro', 'nano-banana-pro-vip', 'retired-edit-model']) {
      const response = await request('POST', '/api/ai-edit', { token: userToken, body: { modelId, prompt: 'edit', imageUrl: 'https://must-not-fetch.test/source.png', editMode: 'brush' } });
      expect(response.status).toBe(400);expect(response.body.code).toBe('EDIT_MODEL_UNAVAILABLE');
    }
    const response = await request('POST', '/api/ai-edit', { token: userToken, body: { prompt: 'edit', imageUrl: 'https://must-not-fetch.test/source.png' } });
    expect(response.status).toBe(503);expect(response.body.code).toBe('EDIT_ROUTE_UNAVAILABLE');expect(await credits()).toEqual(before);
  });
  it("starts unconfigured, then publish → choose → AI describe works through the Gemini protocol", async () => {
    const before = await request("GET", "/api/admin/function-routes", { token: adminToken });
    expect(before.status).toBe(200);
    const describeBefore = before.body.functions.find(item => item.key === "media-description");
    expect(describeBefore).toMatchObject({ source: "none", effectiveModelId: "", status: "error" });
    expect(before.body.functions.map(item => item.key).sort()).toEqual(["image-compose", "image-edit", "image-local-edit", "image-to-prompt", "lalang-chat", "lalang-image", "media-description", "video-generate"]);

    // 与用户一致的真实操作：建渠道（Gemini 官方协议）→ 发布一个多模态模型
    const channel = await request("POST", "/api/admin/provider-connections", {
      token: adminToken,
      body: { id: "gem-ch", label: "gemini", presetId: "gemini-generate-content", capabilityProfileId: "multimodal", endpoint: "https://gemini.relay.test", apiKey: "sk-gem-secret-123456", enabled: true },
    });
    expect(channel.status, JSON.stringify(channel.body)).toBe(200);
    const rule = amount => ({ category: "multimodal", mode: "per_request", amount });
    const published = await request("POST", "/api/admin/resources/supplier-flow/publish", {
      token: adminToken,
      body: {
        channelId: "gem-ch",
        models: [{
          upstreamModel: "gemini-3.7-flash", capabilityProfileId: "multimodal",
          capabilitySpec: { capabilityStatus: "declared" }, capabilityConfirmed: true,
          supplierPricing: rule(0.01), userPricing: rule(3),
          logicalModel: { id: "gemini-3.7-flash", label: "Gemini 3.7 Flash" },
        }],
      },
    });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    primaryChannelModelId = published.body.published[0].channelModelId;

    const listed = await request("GET", "/api/admin/function-routes", { token: adminToken });
    const option = listed.body.functions.find(item => item.key === "media-description").options.find(item => item.id === "gemini-3.7-flash");
    expect(option, JSON.stringify(listed.body.functions.map(f => f.options.map(o => [o.id, o.eligible, o.routeReady, o.reason])))).toMatchObject({ eligible: true, routeReady: true });
    const destination = listed.body.destinations.find(item => item.id === "gemini-3.7-flash");
    expect(destination.routes[0]).toMatchObject({ state: "ready", host: "gemini.relay.test", upstreamModel: "gemini-3.7-flash" });
    expect(JSON.stringify(listed.body)).not.toContain("sk-gem-secret-123456");

    const chosen = await request("PUT", "/api/admin/function-routes/media-description", { token: adminToken, body: { modelId: "gemini-3.7-flash" } });
    expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
    expect(chosen.body.function).toMatchObject({ source: "configured", effectiveModelId: "gemini-3.7-flash", status: "ok" });

    const visible = await request("GET", "/api/function-routes", { token: userToken });
    expect(visible.body.routes["media-description"]).toEqual({ modelId: "gemini-3.7-flash", source: "configured", ready: true });
    expect(JSON.stringify(visible.body)).not.toContain("gemini.relay.test");

    // 用户端预览价：旧前端写死的模型 ID 不再导致「未配置」
    const preview = await request("POST", "/api/billing/preview", { token: userToken, body: { items: [{ key: "mediaDescription", kind: "media-description", modelId: "gpt-5.5-vision", mediaType: "image" }] } });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const priced = (preview.body.previews || []).find(item => item.key === "mediaDescription");
    expect(priced, JSON.stringify(preview.body)).toBeTruthy();
    expect(priced.error, JSON.stringify(priced)).toBeFalsy();

    // AI 描述：假 Gemini 上游，校验请求确实按 generateContent 协议发出
    const upstream = [];
    mockUpstream(async (url, init) => {
      upstream.push({ url: String(url), headers: init?.headers, body: String(init?.body || "") });
      return { ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "一只写实风格的猴子，半边脸被磨砂玻璃遮挡。" }] } }] }) };
    });
    let described;
    try {
      described = await request("POST", "/api/media/describe", { token: userToken, body: { modelId: "gpt-5.5-vision", mediaType: "image", mediaUrl: PNG, idempotencyKey: "fr-describe-1" } });
    } finally { globalThis.fetch = guardedFetch; }
    expect(described.status, JSON.stringify(described.body)).toBe(200);
    expect(described.body).toMatchObject({ ok: true, modelId: "gemini-3.7-flash", mediaType: "image" });
    expect(described.body.prompt).toContain("猴子");
    expect(upstream).toHaveLength(1);
    expect(upstream[0].url).toBe("https://gemini.relay.test/v1beta/models/gemini-3.7-flash:generateContent");
    expect(upstream[0].body).toContain("inline_data");
    expect(Number(described.body.totalCost)).toBe(3);
    expect(Number(described.body.remaining)).toBe(97);
  });

  it("reads an owned absolute canvas URL locally and commits one charge", async () => {
    ownedMediaUrl = await uploadImage(userToken);
    const before = await credits();
    const upstream = mockUpstream(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "自有图片描述" }] } }] }) }));
    let response;
    try {
      response = await request("POST", "/api/media/describe", { token: userToken, body: { mediaType: "image", mediaUrl: ownedMediaUrl, idempotencyKey: "fr-owned-source" } });
    } finally { globalThis.fetch = guardedFetch; }
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
    const body = JSON.parse(upstream.mock.calls[0][1].body);
    const image = body.contents[0].parts.find(part => part.inline_data)?.inline_data;
    expect(image).toEqual({ mime_type: "image/png", data: PNG.split(",")[1] });
    expect(JSON.stringify(body)).not.toContain("private-token");
    expect((await credits()).permanent).toBe(before.permanent - 3);
    expect(reservation("fr-owned-source")).toMatchObject({ status: "committed", totals: { permanentCredits: 3 } });
  });

  it.each(["foreign", "expired"])("fails before upstream for a %s asset and releases reserved credits", async kind => {
    const mediaUrl = kind === "foreign" ? await uploadImage(adminToken, "foreign.svg", FOREIGN_IMAGE) : "https://walangx.cn/api/canvas/images/does_not_exist_123/preview";
    const before = await credits();
    const upstream = mockUpstream(async () => { throw new Error("upstream must not run"); });
    const requestKey = `fr-${kind}-source`;
    let response;
    try {
      response = await request("POST", "/api/media/describe", { token: userToken, body: { mediaType: "image", mediaUrl, idempotencyKey: requestKey } });
    } finally { globalThis.fetch = guardedFetch; }
    expect(response.status, JSON.stringify(response.body)).toBe(502);
    expect(response.body.error).toMatch(kind === "foreign" ? /无权读取/ : /不存在或已过期/);
    expect(upstream).not.toHaveBeenCalled();
    expect(await credits()).toEqual(before);
    const released = reservation(requestKey);
    expect(released).toMatchObject({ status: "settled", totals: { permanentCredits: 3 } });
    expect(released.outputs.every(output => output.status === "released" && output.releaseReason === "media-description-failed")).toBe(true);
  });

  it.each(["empty", "500"])("tries the next real route after %s and reuses image input with one charge", async failure => {
    await configureFallbackGroup();
    const before = await credits();
    const upstream = mockUpstream(async url => {
      if (url.startsWith("https://gemini.relay.test/")) {
        return failure === "500"
          ? { ok: false, status: 500, text: async () => JSON.stringify({ error: { message: "upstream error: do request failed" } }) }
          : { ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "  " }] } }] }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "备用线路图片描述" }] } }] }) };
    });
    const requestKey = `fr-fallback-${failure}`;
    const materialize = vi.spyOn(canvasImageStore, "materializeImageToBase64");
    let response;
    try {
      response = await request("POST", "/api/media/describe", { token: userToken, body: { mediaType: "image", mediaUrl: ownedMediaUrl, idempotencyKey: requestKey } });
      expect(materialize).toHaveBeenCalledTimes(1);
    } finally { globalThis.fetch = guardedFetch; materialize.mockRestore(); }
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.prompt).toBe("备用线路图片描述");
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(upstream.mock.calls.map(([url]) => new URL(url).hostname)).toEqual(["gemini.relay.test", "gemini-backup.relay.test"]);
    const bodies = upstream.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(bodies[0].contents).toEqual(bodies[1].contents);
    expect(bodies[0].contents[0].parts.find(part => part.inline_data)?.inline_data.data).toBe(PNG.split(",")[1]);
    expect((await credits()).permanent).toBe(before.permanent - 3);
    expect(reservation(requestKey)).toMatchObject({ status: "committed", totals: { permanentCredits: 3 } });
  });

  it("releases the original reservation after all real routes fail", async () => {
    const before = await credits();
    const upstream = mockUpstream(async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ error: { message: "upstream error: do request failed" } }) }));
    let response;
    try {
      response = await request("POST", "/api/media/describe", { token: userToken, body: { mediaType: "image", mediaUrl: ownedMediaUrl, idempotencyKey: "fr-all-failed" } });
    } finally { globalThis.fetch = guardedFetch; }
    expect(response.status).toBe(502);
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(await credits()).toEqual(before);
    const released = reservation("fr-all-failed");
    expect(released).toMatchObject({ status: "settled", totals: { permanentCredits: 3 } });
    expect(released.outputs.every(output => output.status === "released")).toBe(true);
  });

  it("recognizes owned canvas labels with the current model and one charge", async () => {
    const before = await credits();
    const upstream = mockUpstream(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: '```json\n{"tags":[{"en":"Gorilla","zh":"大猩猩"},{"en":"glass","zh":"玻璃"},{"en":"gorilla","zh":"重复"}]}\n```' }] } }] }) }));
    let response;
    try {
      response = await request("POST", "/api/gpt-semantic", { token: userToken, body: { canvasAssetId: ownedMediaUrl.match(/images\/([^/]+)/)[1], modelId: "missing-retired-vision", prompt: "client prompt must be ignored", count: 9, idempotencyKey: "fr-semantic-owned" } });
    } finally { globalThis.fetch = guardedFetch; }
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body).toMatchObject({ ok: true, modelId: "gemini-3.7-flash", cost: 3, tags: [{ en: "gorilla", zh: "大猩猩", selected: true }, { en: "glass", zh: "玻璃", selected: true }] });
    expect(upstream).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(upstream.mock.calls[0][1].body);
    expect(sent.contents[0].parts.find(part => part.inline_data)?.inline_data.data).toBe(PNG.split(",")[1]);
    expect(JSON.stringify(sent)).not.toContain("client prompt");
    expect(JSON.stringify(sent)).toContain('最多12类');
    expect((await credits()).permanent).toBe(before.permanent - 3);
    expect(reservation("fr-semantic-owned")).toMatchObject({ status: "committed", totals: { permanentCredits: 3 } });
  });

  it("accepts multipart image uploads and legacy label responses", async () => {
    const multipart = Buffer.concat([Buffer.from('--semantic-test\r\nContent-Disposition: form-data; name="image"; filename="source.png"\r\nContent-Type: image/png\r\n\r\n'), Buffer.from(PNG.split(',')[1], 'base64'), Buffer.from('\r\n--semantic-test--\r\n')]);
    const upstream = mockUpstream(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Object 1:\ncat\n\nObject 2:\nphone' }] } }] }) }));
    let response;
    try { response = await request("POST", "/api/gpt-semantic", { token: userToken, multipart }); }
    finally { globalThis.fetch = guardedFetch; }
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.tags.map(tag => tag.en)).toEqual(["cat", "phone"]);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each(['{"tags":[]}', '{"tags":[{"en":"大猩猩","zh":"大猩猩"}]}', 'I could not identify any objects.'])("releases credits for unusable labels: %s", async text => {
    const before = await credits(), requestKey = 'fr-semantic-invalid-' + Buffer.from(text).toString('hex').slice(0, 60);
    mockUpstream(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) }));
    let response;
    try { response = await request("POST", "/api/gpt-semantic", { token: userToken, body: { canvasAssetId: ownedMediaUrl.match(/images\/([^/]+)/)[1], idempotencyKey: requestKey } }); }
    finally { globalThis.fetch = guardedFetch; }
    expect(response.status).toBe(502);
    expect(response.body.error).toContain("有效对象标签");
    expect(await credits()).toEqual(before);
    expect(reservation(requestKey).outputs.every(output => output.status === "released")).toBe(true);
  });

  it("rejects foreign and missing assets before semantic requests or billing", async () => {
    const before = await credits(), foreign = await uploadImage(adminToken, "semantic-foreign.svg", FOREIGN_IMAGE);
    for (const [body, status] of [[{ canvasAssetId: foreign.match(/images\/([^/]+)/)[1] }, 403], [{ canvasAssetId: "semantic-expired" }, 400], [{}, 400]]) {
      expect((await request("POST", "/api/gpt-semantic", { token: userToken, body })).status).toBe(status);
    }
    expect(await credits()).toEqual(before);
  });

  it("releases failed semantic requests and permits a fresh retry", async () => {
    const before = await credits();
    mockUpstream(async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ error: { message: "upstream unavailable" } }) }));
    let failed;
    try { failed = await request("POST", "/api/gpt-semantic", { token: userToken, body: { canvasAssetId: ownedMediaUrl.match(/images\/([^/]+)/)[1], idempotencyKey: "fr-semantic-failed" } }); }
    finally { globalThis.fetch = guardedFetch; }
    expect(failed.status).toBe(502);
    expect(await credits()).toEqual(before);
    expect(reservation("fr-semantic-failed").outputs.every(output => output.status === "released")).toBe(true);
    mockUpstream(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"tags":[{"en":"gorilla","zh":"大猩猩"}]}' }] } }] }) }));
    let retried;
    try { retried = await request("POST", "/api/gpt-semantic", { token: userToken, body: { canvasAssetId: ownedMediaUrl.match(/images\/([^/]+)/)[1], idempotencyKey: "fr-semantic-retry" } }); }
    finally { globalThis.fetch = guardedFetch; }
    expect(retried.status, JSON.stringify(retried.body)).toBe(200);
    expect((await credits()).permanent).toBe(before.permanent - 3);
  });

  it("rejects a model the admin cannot actually route to, with a readable reason", async () => {
    const res = await request("PUT", "/api/admin/function-routes/media-description", { token: adminToken, body: { modelId: "does-not-exist" } });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("模型不存在");
    const unknownKey = await request("PUT", "/api/admin/function-routes/nope", { token: adminToken, body: { modelId: "x" } });
    expect(unknownKey.status).toBe(400);
  });

  it('publishes an edit model, saves all editor routes and prices the canonical selected model', async () => {
    const before = await credits();
    const channel = await request('POST', '/api/admin/provider-connections', {
      token: adminToken,
      body: { id: 'edit-fixture', label: 'Editor fixture', presetId: 'openai-images', capabilityProfileId: 'image-generation', endpoint: 'https://edit.relay.test', apiKey: 'sk-edit-private', enabled: true },
    });
    expect(channel.status, JSON.stringify(channel.body)).toBe(200);
    const published = await request('POST', '/api/admin/resources/supplier-flow/publish', {
      token: adminToken,
      body: { channelId: 'edit-fixture', models: [{
        upstreamModel: 'gpt-image-fixture', capabilityProfileId: 'image-generation', capabilityConfirmed: true,
        capabilitySpec: { capabilityStatus: 'declared', operations: ['text-to-image', 'image-to-image', 'masked-edit'], inputs: { referenceImages: { enabled: true, max: 4 }, mask: { enabled: true } } },
        supplierPricing: { category: 'image', mode: 'per_request', amount: 0.01 },
        userPricing: { category: 'image', mode: 'per_request', amount: 7 },
        logicalModel: { id: 'Current-Editor', label: '当前编辑模型' },
      }] },
    });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    for (const key of ['image-edit', 'image-local-edit', 'image-compose']) {
      const saved = await request('PUT', '/api/admin/function-routes/' + key, { token: adminToken, body: { modelId: 'Current-Editor' } });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      expect(saved.body.function).toMatchObject({ effectiveModelId: 'Current-Editor', source: 'configured', status: 'ok' });
    }
    const catalog = await request('GET', '/api/function-routes', { token: userToken });
    for (const key of ['image-edit', 'image-local-edit', 'image-compose']) {
      expect(catalog.body.routes[key]).toMatchObject({ modelId: 'Current-Editor', ready: true, options: [{ id: 'Current-Editor', label: '当前编辑模型' }] });
    }
    expect(JSON.stringify(catalog.body)).not.toMatch(/edit\.relay\.test|sk-edit-private/);
    const preview = await request('POST', '/api/billing/preview', { token: userToken, body: { items: [
      { key: 'full', kind: 'ai-edit', modelId: 'current-editor', editMode: 'full', referenceImageCount: 1 },
      { key: 'local', kind: 'ai-edit', editMode: 'brush', referenceImageCount: 1 },
      { key: 'compose', kind: 'ai-edit', operation: 'compose', referenceImageCount: 2 },
    ] } });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.previews).toHaveLength(3);
    for (const item of preview.body.previews) {
      expect(item, JSON.stringify(item)).toMatchObject({ modelId: 'Current-Editor', unitCost: 7 });
      expect(item.error).toBeFalsy();
    }
    expect(await credits()).toEqual(before);
  });
  it('saves multiple checked models, filters the public editor catalog and blocks an unchecked live model before debit', async () => {
    const before = await credits();
    const published = await request('POST', '/api/admin/resources/supplier-flow/publish', {
      token: adminToken, body: { channelId: 'edit-fixture', models: [{
        upstreamModel: 'gpt-image-fixture-2', capabilityProfileId: 'image-generation', capabilityConfirmed: true,
        capabilitySpec: { capabilityStatus: 'declared', operations: ['text-to-image','image-to-image','masked-edit'], inputs: { referenceImages: { enabled:true,max:4 }, mask: { enabled:true } } },
        supplierPricing: { category:'image',mode:'per_request',amount:0.01 }, userPricing: { category:'image',mode:'per_request',amount:9 },
        logicalModel: { id:'Second-Editor',label:'第二编辑模型' },
      }] },
    });
    expect(published.status,JSON.stringify(published.body)).toBe(200);
    const save = selection => request('PUT','/api/admin/function-routes/image-edit',{token:adminToken,body:selection});
    const saved = await save({modelIds:['current-editor','Second-Editor'],defaultModelId:'Second-Editor'});
    expect(saved.status,JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.function).toMatchObject({configuredModelIds:['Current-Editor','Second-Editor'],effectiveModelId:'Second-Editor'});
    expect((await request('GET','/api/function-routes',{token:userToken})).body.routes['image-edit'].options.map(o=>o.id).sort()).toEqual(['Current-Editor','Second-Editor']);
    const quote = await request('POST','/api/billing/preview',{token:userToken,body:{items:[{key:'pool',kind:'ai-edit',editMode:'full'}]}});
    expect(quote.body.previews[0]).toMatchObject({modelId:'Second-Editor',unitCost:9});
    expect((await save({modelIds:['Second-Editor'],defaultModelId:'Current-Editor'})).status).toBe(400);
    expect((await request('GET','/api/admin/function-routes',{token:adminToken})).body.functions.find(f=>f.key==='image-edit').configuredModelIds).toEqual(['Current-Editor','Second-Editor']);
    expect((await save({modelIds:['Second-Editor'],defaultModelId:'Second-Editor'})).status).toBe(200);
    const catalog=await request('GET','/api/function-routes',{token:userToken});
    expect(catalog.body.routes['image-edit'].options.map(o=>o.id)).toEqual(['Second-Editor']);
    const rejected=await request('POST','/api/ai-edit',{token:userToken,body:{modelId:'Current-Editor',prompt:'edit',imageUrl:'https://must-not-fetch.test/source.png',editMode:'full'}});
    expect(rejected).toMatchObject({status:400,body:{code:'EDIT_MODEL_NOT_SELECTED'}});
    expect(await credits()).toEqual(before);
  });
});
