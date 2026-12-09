import { afterEach, describe, expect, it, vi } from "vitest";
import { planConnectionProbes, probeChannelConnection, resolveProbeTarget } from "../services/channel-connection-probe.js";
import { resolveRequestTemplate, SYSTEM_PROVIDER_PRESETS } from "../services/model-routing-service.js";
import { modelProtocolPreset } from "../../shared/model-protocol-selection.js";
import { normalizeCapabilitySpec } from "../../shared/model-capability-schema.js";
import sharp from "sharp";

describe("resolveProbeTarget", () => {
  const persisted = [{ id: "vel-gem", channelId: "vel-gem", upstreamModel: "gemini-3.7-flash", capabilityProfileId: "text-generation" }];

  it("returns the persisted channel model by id", () => {
    expect(resolveProbeTarget({ channelModels: persisted, id: "vel-gem" })).toBe(persisted[0]);
  });

  it("accepts the object-map shape as well as an array", () => {
    expect(resolveProbeTarget({ channelModels: { "vel-gem": persisted[0] }, id: "vel-gem" })).toBe(persisted[0]);
  });

  it("builds an ephemeral target for an unpublished candidate", () => {
    const target = resolveProbeTarget({
      channelModels: persisted,
      id: "candidate:vel-gem:gemini-3.7-pro",
      draft: { channelId: "vel-gem", upstreamModel: "gemini-3.7-pro", capabilityProfileId: "text-generation", requestPath: "/v1/responses" },
    });
    expect(target).toMatchObject({
      id: "candidate:vel-gem:gemini-3.7-pro",
      channelId: "vel-gem",
      upstreamModel: "gemini-3.7-pro",
      capabilityProfileId: "text-generation",
      requestPath: "/v1/responses",
      candidate: true,
    });
  });

  it("rejects unknown ids that are not candidates, and candidates without channel or model", () => {
    expect(resolveProbeTarget({ channelModels: persisted, id: "missing", draft: { channelId: "vel-gem", upstreamModel: "x" } })).toBeNull();
    expect(resolveProbeTarget({ channelModels: persisted, id: "candidate:x", draft: { channelId: "", upstreamModel: "x" } })).toBeNull();
    expect(resolveProbeTarget({ channelModels: persisted, id: "candidate:x", draft: { channelId: "vel-gem" } })).toBeNull();
    expect(resolveProbeTarget({ channelModels: persisted, id: "candidate:x" })).toBeNull();
    expect(resolveProbeTarget({ channelModels: persisted, id: "" })).toBeNull();
  });
});

describe("planConnectionProbes", () => {
  it("does not fall back to a chat probe when the profile forbids chat (image / video)", () => {
    const { items } = planConnectionProbes({}, { profileId: "image-generation", allowedOperations: ["text-to-image", "image-to-image"] });
    expect(items).toEqual([]);
  });

  it("still falls back to chat when no profile restricts operations", () => {
    const { items } = planConnectionProbes({});
    expect(items.map(item => item.operation)).toEqual(["chat"]);
  });

  it("selects only requested declared operations for a partial retry", () => {
    const capabilitySpec = normalizeCapabilitySpec({}, { profileId: "multimodal", family: "multimodal" });
    const { items } = planConnectionProbes(capabilitySpec, {
      profileId: "multimodal",
      operations: ["ocr"],
    });
    expect(items.map(item => item.operation)).toEqual(["ocr"]);
  });

  it("rejects a partial retry outside the declared plan", () => {
    expect(() => planConnectionProbes({ operations: ["chat"] }, {
      profileId: "text-generation",
      allowedOperations: ["chat"],
      operations: ["ocr"],
    })).toThrow("当前模型声明的能力范围");
  });
});

describe("probeChannelConnection", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("uses native contents and usable attachments for a multimodal model with the legacy Gemini image preset", async () => {
    const channel = { endpoint: "https://fixture.invalid", presetId: "gemini-images", apiKey: "fixture-key" };
    const channelModel = { upstreamModel: "gemini-4-carbon", capabilityProfileId: "multimodal", protocolPresetId: "gemini-images" };
    const preset = modelProtocolPreset(channelModel, channel, SYSTEM_PROVIDER_PRESETS);
    const calls = [];
    vi.stubGlobal("fetch", async (url, request) => {
      expect(new URL(url).pathname).toBe("/v1beta/models/gemini-4-carbon:generateContent");
      expect(request.headers["x-goog-api-key"]).toBe("fixture-key");
      const body = JSON.parse(request.body);
      expect(body).not.toHaveProperty("messages");
      expect(body.contents[0].role).toBe("user");
      expect(body.contents[0].parts[0].text).toBeTruthy();
      calls.push(body.contents[0].parts[1]?.inline_data);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "可用" }] } }] }));
    });
    const capabilitySpec = normalizeCapabilitySpec({}, { profileId: "multimodal", family: "multimodal" });
    const result = await probeChannelConnection({ channel, channelModel, capabilitySpec, preset });
    expect(result).toMatchObject({ ok: true, protocol: "gemini-generate-content" });
    const attachments = Object.fromEntries(result.items.map((item, index) => [item.operation, calls[index]]));
    expect(attachments.chat).toBeUndefined();
    for (const operation of ["image-understanding", "ocr"]) {
      expect(attachments[operation].mime_type).toBe("image/png");
      const image = Buffer.from(attachments[operation].data, "base64");
      expect((await sharp(image).stats()).channels[0]).toMatchObject({ min: 0, max: 255 });
    }
    expect(attachments["video-understanding"].mime_type).toBe("video/mp4");
    expect(Buffer.from(attachments["video-understanding"].data, "base64").toString("ascii", 4, 8)).toBe("ftyp");
    expect(attachments["document-understanding"].mime_type).toBe("application/pdf");
    const pdf = Buffer.from(attachments["document-understanding"].data, "base64").toString("ascii");
    expect(pdf).toContain("/Type /Page /Parent");
    const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
    expect(pdf.slice(xref, xref + 4)).toBe("xref");
  });

  it("sends only the requested failed multimodal operation", async () => {
    const channel = { endpoint: "https://fixture.invalid", presetId: "gemini-generate-content", apiKey: "fixture-key" };
    const channelModel = { upstreamModel: "gemini-4-carbon", capabilityProfileId: "multimodal", protocolPresetId: "gemini-generate-content" };
    const preset = modelProtocolPreset(channelModel, channel, SYSTEM_PROVIDER_PRESETS);
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "TEST" }] } }] })));
    vi.stubGlobal("fetch", fetchSpy);
    const capabilitySpec = normalizeCapabilitySpec({}, { profileId: "multimodal", family: "multimodal" });
    const result = await probeChannelConnection({ channel, channelModel, capabilitySpec, preset, operations: ["ocr"] });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result.items.map(item => item.operation)).toEqual(["ocr"]);
    expect(result.ok).toBe(true);
  });

  it("does not probe an image model with no declared operation", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const result = await probeChannelConnection({
      channel: { endpoint: "https://up.example.com", apiKey: "sk-test", presetId: "openai-image" },
      channelModel: { upstreamModel: "gpt-image-2", capabilityProfileId: "image-generation" },
      capabilitySpec: { operations: [] },
      preset: { authMode: "bearer", requestTemplate: { path: "/v1/images/generations", body: { model: "$model" } } },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, supported: false, items: [] });
  });

  it("probes chat against the model-level port override", async () => {
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: "可用" } }] }),
    }));
    vi.stubGlobal("fetch", fetchSpy);
    const basePreset = {
      authMode: "bearer",
      requestTemplate: { path: "/v1/chat/completions", body: { model: "$model", messages: "$messages" } },
      responseTemplate: { contentPath: "choices.0.message.content" },
    };
    const requestTemplate = resolveRequestTemplate({ requestPath: "/v1/proxy/chat" }, basePreset);
    const result = await probeChannelConnection({
      channel: { endpoint: "https://up.example.com", apiKey: "sk-test", presetId: "openai-chat" },
      channelModel: { upstreamModel: "gemini-3.7-flash", capabilityProfileId: "text-generation" },
      capabilitySpec: {},
      preset: { ...basePreset, requestTemplate },
    });
    expect(result.supported).toBe(true);
    expect(result.ok).toBe(true);
    expect(String(fetchSpy.mock.calls[0][0])).toContain("/v1/proxy/chat");
  });
});
