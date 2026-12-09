import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFunctionRouteService, profileOfModel, readConfiguredFunctionModelId } from "../services/function-route-service.js";
import { SYSTEM_PROVIDER_PRESETS } from "../services/model-routing-service.js";
import { buildTemplateMediaDescriptionRequest, requestTemplateMediaDescription } from "../utils/media-description-request.js";

const ready = (id, extra = {}) => ({
  channelModelId: id, modelId: id, providerName: `渠道-${id}`, endpoint: "https://up.example.com/v1", model: `up-${id}`,
  presetId: "openai-chat", apiKey: "sk-must-never-leak", ...extra,
});

function setup({ models, routes = {}, lalang = { id: "" } } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "fr-"));
  const store = models;
  const service = createFunctionRouteService({
    dataDir,
    getModelStore: () => store,
    previewRoute: (modelId) => {
      const route = routes[modelId];
      return route
        ? { binding: { mode: "direct", channelModelId: modelId }, candidates: route.candidates || [], skipped: route.skipped || [] }
        : { binding: { mode: "direct", channelModelId: modelId }, candidates: [], skipped: [{ reason: "channel_model_missing" }] };
    },
    getLalangChatModelId: () => lalang.id,
    saveLalangChatModelId: id => { lalang.id = id; },
  });
  return { service, dataDir, store, lalang };
}

const mm = (extra = {}) => ({ role: "multimodal", active: true, resourcePricing: { category: "multimodal", mode: "per_request", amount: 3 }, ...extra });

describe("function routes: eligibility", () => {
  it("maps legacy roles to the multimodal profile", () => {
    expect(profileOfModel({ role: "vision" })).toBe("multimodal");
    expect(profileOfModel({ role: "video-understanding" })).toBe("multimodal");
    expect(profileOfModel({ role: "text" })).toBe("text-generation");
    expect(profileOfModel({ role: "generate" })).toBe("image-generation");
    expect(profileOfModel({ capabilityProfileId: "multimodal", role: "text" })).toBe("multimodal");
  });

  it("explains why a model cannot serve AI describe", () => {
    const { service } = setup({
      models: {
        llm: { role: "text", active: true, resourcePricing: { mode: "per_request" } },
        tokenPriced: mm({ resourcePricing: { category: "multimodal", mode: "per_token" } }),
        unpriced: mm({ resourcePricing: undefined }),
        off: mm({ active: false }),
        good: mm(),
      },
      routes: { good: { candidates: [ready("good")] }, tokenPriced: { candidates: [ready("tokenPriced")] }, unpriced: { candidates: [ready("unpriced")] } },
    });
    const options = Object.fromEntries(service.list().find(f => f.key === "media-description").options.map(o => [o.id, o]));
    expect(options.llm).toMatchObject({ eligible: false });
    expect(options.llm.reason).toContain("大语言模型");
    expect(options.tokenPriced.reason).toContain("按 Token");
    expect(options.unpriced.reason).toContain("尚未配置用户收费");
    expect(options.off).toMatchObject({ eligible: false, reason: "模型已停用" });
    expect(options.good).toMatchObject({ eligible: true, routeReady: true, providerCount: 1 });
  });
});

describe("function routes: resolution", () => {
  let ctx;
  beforeEach(() => {
    ctx = setup({
      models: { "gemini-3.1-pro": mm(), "mm-2": mm(), "no-route": mm() },
      routes: { "gemini-3.1-pro": { candidates: [ready("g")] }, "mm-2": { candidates: [ready("m")] } },
    });
  });
  afterEach(() => fs.rmSync(ctx.dataDir, { recursive: true, force: true }));

  it("uses the default when nothing is configured, and says so", () => {
    expect(ctx.service.resolve("media-description")).toMatchObject({ modelId: "gemini-3.1-pro", source: "default" });
  });

  it("uses the admin choice once set, persists it, and exposes it to routes", () => {
    ctx.service.set("media-description", "mm-2", "admin-1");
    expect(ctx.service.resolve("media-description")).toMatchObject({ modelId: "mm-2", source: "configured" });
    expect(readConfiguredFunctionModelId(ctx.dataDir, "media-description")).toBe("mm-2");
    expect(JSON.parse(fs.readFileSync(path.join(ctx.dataDir, "function-routes.json"), "utf8")).routes["media-description"].updatedBy).toBe("admin-1");
  });

  it("refuses models that cannot work and never silently swaps", () => {
    expect(() => ctx.service.set("media-description", "no-route", "a")).toThrow(/没有可用线路/);
    expect(() => ctx.service.set("media-description", "ghost", "a")).toThrow(/模型不存在/);
    expect(readConfiguredFunctionModelId(ctx.dataDir, "media-description")).toBe("");
  });

  it("reports a configured-but-broken choice as a warning and falls back to the default", () => {
    ctx.service.set("media-description", "mm-2", "a");
    ctx.store["mm-2"].active = false;
    const view = ctx.service.list().find(f => f.key === "media-description");
    expect(view).toMatchObject({ status: "warn", effectiveModelId: "gemini-3.1-pro", source: "default" });
    expect(view.message).toContain("当前不可用");
  });

  it("becomes unconfigured (not a random model) when neither choice nor default works", () => {
    ctx.store["gemini-3.1-pro"].active = false;
    expect(ctx.service.resolve("media-description")).toMatchObject({ modelId: "", source: "none" });
    expect(ctx.service.list().find(f => f.key === "media-description")).toMatchObject({ status: "error", effectiveModelId: "" });
  });

  it("clearing the choice returns to the default", () => {
    ctx.service.set("media-description", "mm-2", "a");
    ctx.service.set("media-description", "", "a");
    expect(ctx.service.resolve("media-description")).toMatchObject({ modelId: "gemini-3.1-pro", source: "default" });
  });
});

describe("function routes: default model matching", () => {
  it("matches the default model ignoring case and falls back to any ready image model", () => {
    const img = { role: "generate", active: true };
    const { service } = setup({
      models: { "Nano-Banana-2": img, "gpt-image-2.5-c": img },
      routes: { "Nano-Banana-2": { candidates: [ready("n")] }, "gpt-image-2.5-c": { candidates: [ready("g")] } },
    });
    expect(service.resolve("lalang-image")).toMatchObject({ modelId: "Nano-Banana-2", source: "default" });
    const { service: onlyOther } = setup({ models: { "gpt-image-2.5-c": img }, routes: { "gpt-image-2.5-c": { candidates: [ready("g")] } } });
    expect(onlyOther.resolve("lalang-image")).toMatchObject({ modelId: "gpt-image-2.5-c", source: "fallback" });
  });
});

describe("function routes: Lalang chat reuses the existing config", () => {
  it("writes through to the Lalang config and falls back to any ready model", () => {
    const lalang = { id: "" };
    const { service } = setup({
      lalang,
      models: { a: { role: "text", active: true }, b: { role: "text", active: true } },
      routes: { b: { candidates: [ready("b")] } },
    });
    expect(service.resolve("lalang-chat")).toMatchObject({ modelId: "b", source: "fallback" });
    service.set("lalang-chat", "b", "admin");
    expect(lalang.id).toBe("b");
    expect(service.resolve("lalang-chat")).toMatchObject({ modelId: "b", source: "configured" });
    expect(() => service.set("lalang-chat", "", "admin")).toThrow(/必须指定/);
  });
});

describe("function routes: destinations", () => {
  it("shows where each model goes without leaking credentials", () => {
    const { service } = setup({
      models: { "gem-flash": mm({ usageSlots: ["prompt-reasoning"] }), orphan: { role: "generate", active: true } },
      routes: { "gem-flash": { candidates: [ready("gem-flash")], skipped: [{ channelModelId: "bak", reason: "channel_or_model_disabled" }] } },
    });
    service.set("media-description", "gem-flash", "admin");
    const out = service.destinations();
    const gem = out.find(item => item.id === "gem-flash");
    expect(gem.routes).toEqual([
      expect.objectContaining({ state: "ready", host: "up.example.com", upstreamModel: "up-gem-flash", protocol: "openai-chat" }),
      expect.objectContaining({ state: "skipped", reason: "渠道或渠道模型已停用" }),
    ]);
    expect(gem.usedBy.map(item => item.key).sort()).toEqual(["lalang-chat", "media-description"]);
    expect(gem.profileLabel).toBe("多模态模型");
    expect(out.find(item => item.id === "orphan")).toMatchObject({ routeReady: false });
    expect(JSON.stringify(out)).not.toContain("sk-must-never-leak");
  });
});

describe("AI describe via protocol templates", () => {
  const geminiPreset = SYSTEM_PROVIDER_PRESETS["gemini-generate-content"];
  const candidate = {
    endpoint: "https://api.velapi.cc", apiKey: "sk-test", authMode: geminiPreset.authMode, model: "gemini-3.7-flash",
    requestTemplate: geminiPreset.requestTemplate, responseTemplate: geminiPreset.responseTemplate,
  };

  it("renders the Gemini request with the image inlined", () => {
    const request = buildTemplateMediaDescriptionRequest(candidate, { mediaUrl: "data:image/png;base64,QUJD", mediaType: "image" });
    expect(request.url).toContain("/v1beta/models/gemini-3.7-flash:generateContent");
    const body = JSON.stringify(request.body);
    expect(body).toContain("inline_data");
    expect(body).toContain("QUJD");
    expect(body).toContain("提示词");
  });

  it("renders an OpenAI chat request for chat-style channels", () => {
    const openai = SYSTEM_PROVIDER_PRESETS["openai-chat"];
    const request = buildTemplateMediaDescriptionRequest(
      { endpoint: "https://up.example.com", apiKey: "sk-test", authMode: "bearer", model: "m1", requestTemplate: openai.requestTemplate, responseTemplate: openai.responseTemplate },
      { mediaUrl: "data:image/png;base64,QUJD", mediaType: "image", prompt: "描述" },
    );
    expect(request.url).toBe("https://up.example.com/v1/chat/completions");
    expect(request.headers.Authorization).toBe("Bearer sk-test");
    expect(JSON.stringify(request.body)).toContain("image_url");
  });

  it("extracts text from a Gemini response and surfaces upstream errors", async () => {
    const okFetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "  一只猴子  " }] } }] }) }));
    const result = await requestTemplateMediaDescription(candidate, { mediaUrl: "data:image/png;base64,QUJD" }, { fetchImpl: okFetch });
    expect(result.text).toBe("一只猴子");

    const badFetch = vi.fn(async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: { message: "invalid key" } }) }));
    await expect(requestTemplateMediaDescription(candidate, { mediaUrl: "data:image/png;base64,QUJD" }, { fetchImpl: badFetch }))
      .rejects.toThrow(/HTTP 401.*invalid key/);

    const htmlFetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => "<html>" }));
    await expect(requestTemplateMediaDescription(candidate, { mediaUrl: "data:image/png;base64,QUJD" }, { fetchImpl: htmlFetch }))
      .rejects.toThrow(/不是 JSON/);
  });

  it("requires a media address", () => {
    expect(() => buildTemplateMediaDescriptionRequest(candidate, {})).toThrow(/媒体地址/);
  });
});
