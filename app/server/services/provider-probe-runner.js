import sharp from "sharp";
import {
  buildChatRequestForModel,
  buildHunyuanOcrRequest,
  buildQwenLayeredRequest,
  buildSam3Request,
  getModelRequestAdapter,
} from "../utils/model-request-adapters.js";
import { renderProtocolRequest, extractResponseContent, extractResponseError } from "./protocol-template-engine.js";
import {
  buildVideoGenerationCancelRequest,
  buildVideoGenerationRequest,
  buildVideoGenerationStatusRequest,
  buildMediaDescriptionRequest,
  extractVideoUnderstandingText,
  parseVideoGenerationCancel,
  parseVideoGenerationStatus,
  parseVideoGenerationSubmit,
  requestJson,
  summarizeVideoGenerationRequest,
} from "../utils/video-model-runtime.js";

const PROBE_OUTPUT_UNITS = Object.freeze({
  "image-generation": "张图片",
  "video-generation": "个视频",
  text: "段文本",
  vision: "段识别文本",
  "video-understanding": "段识别文本",
  "media-understanding": "段识别文本",
  segmentation: "个分割对象",
  "layer-decompose": "个图层",
  ocr: "段识别文本",
});

let fixturePromise;

export function inferProviderProbeKind(modelId, model = {}) {
  const profileKind = {
    "image-generation": "image-generation",
    "video-generation": "video-generation",
    "media-understanding": "media-understanding",
    "text-generation": "text",
    vision: "vision",
    ocr: "ocr",
    segmentation: "segmentation",
    "layer-decompose": "layer-decompose",
  }[String(model.capabilityProfileId || "").trim()];
  if (profileKind) return profileKind;
  const adapter = getModelRequestAdapter(modelId);
  const role = String(adapter?.role || model.role || "generate").trim().toLowerCase();
  const protocol = String(adapter?.protocol || model.protocol || model.api?.protocol || "").trim().toLowerCase();

  if (role === "text") return "text";
  if (role === "multimodal") return "media-understanding";
  if (role === "vision") return "vision";
  if (role === "video-understanding") return "media-understanding";
  if (role === "video-generate") return "video-generation";
  if (role === "ocr") return protocol === "hunyuan-ocr-multipart" ? "ocr" : "unsupported";
  if (role === "segment") {
    if (protocol === "qwen-layered-multipart") return "layer-decompose";
    if (protocol === "sam3-multipart") return "segmentation";
    return "unsupported";
  }
  if (["generate", "cross-border", "domestic"].includes(role)) return "image-generation";
  return "unsupported";
}

export function providerProbeOutputUnit(kind) {
  return PROBE_OUTPUT_UNITS[kind] || "项结果";
}

export async function providerProbeFixture() {
  if (!fixturePromise) {
    const svg = Buffer.from(`
      <svg xmlns="http://www.w3.org/2000/svg" width="640" height="400">
        <rect width="640" height="400" fill="#ffffff"/>
        <circle cx="155" cy="200" r="92" fill="#1769d1"/>
        <rect x="300" y="108" width="250" height="184" rx="16" fill="#ef4444"/>
        <text x="320" y="205" fill="#ffffff" font-family="Arial, sans-serif" font-size="38" font-weight="700">WALANGX</text>
        <text x="382" y="252" fill="#ffffff" font-family="Arial, sans-serif" font-size="34">2026</text>
      </svg>
    `, "utf8");
    fixturePromise = sharp(svg).png().toBuffer();
  }
  return fixturePromise;
}

function upstreamFor(modelId, model = {}) {
  const api = model.api || {};
  const endpoint = api.endpoint || model.endpoint || "";
  const apiKey = api.apiKey || model.apiKey || "";
  if (!endpoint) throw new Error(`${modelId} 未配置接口地址`);
  if (!apiKey) throw new Error(`${modelId} 未配置供应商凭证`);
  return {
    ...api,
    endpoint,
    apiKey,
    model: api.model || model.name || modelId,
    authMode: api.authMode || model.authMode || "bearer",
    requestTemplate: model.requestTemplate || api.requestTemplate || undefined,
    responseTemplate: model.responseTemplate || api.responseTemplate || undefined,
  };
}

async function responsePayload(fetchImpl, request, timeoutMs = 180000) {
  const response = await fetchImpl(request.url, {
    method: request.method || "POST",
    headers: request.headers,
    body: Buffer.isBuffer(request.body) ? request.body : JSON.stringify(request.body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await response.text();
  let payload = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = { raw: raw.slice(0, 500) }; }
  if (!response.ok) {
    const message = payload?.error?.message || payload?.error || payload?.message || raw || `HTTP ${response.status}`;
    throw new Error(`API returned ${response.status}: ${String(message).slice(0, 300)}`);
  }
  return payload;
}

function extractChatText(payload = {}) {
  const content = payload?.choices?.[0]?.message?.content ?? payload?.output?.text ?? payload?.output_text ?? payload?.text ?? "";
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) return content.map(item => item?.text || item?.content || "").filter(Boolean).join("\n").trim();
  return "";
}

function extractOcrText(payload = {}) {
  const candidates = [payload?.text, payload?.result?.text, payload?.data?.text, payload?.data?.result, payload?.result, payload?.output?.text, payload?.output_text];
  for (const value of candidates) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (Array.isArray(value)) {
      const text = value.map(item => typeof item === "string" ? item : item?.text || item?.content || "").filter(Boolean).join("\n").trim();
      if (text) return text;
    }
  }
  return "";
}

export async function runProviderCapabilityProbe({
  modelId,
  modelStore,
  probe = {},
  fetchImpl = fetch,
  adminGenerateImage,
  resolveApiConfig,
  publicAppUrl = "",
  persistVideoResults = null,
}) {
  const model = modelStore?.[modelId];
  if (!model) throw new Error("供应商模型不存在");
  const kind = inferProviderProbeKind(modelId, model);
  const outputUnit = providerProbeOutputUnit(kind);

  if (kind === "image-generation") {
    const result = await adminGenerateImage({ resolveApiConfig, modelStore }, modelId, {
      prompt: probe.prompt,
      resolution: probe.resolution,
      ratio: probe.ratio,
      ...(probe.quality ? { quality: probe.quality } : {}),
    });
    const images = Array.isArray(result)
      ? result
      : Array.isArray(result?.images)
        ? result.images
        : [];
    return { probeKind: kind, outputUnit, outputCount: images.length, images };
  }

  if (kind === "video-generation") {
    const request = buildVideoGenerationRequest(modelId, model, {
      prompt: probe.videoPrompt,
      aspectRatio: probe.ratio,
      resolution: probe.resolution,
      duration: probe.duration,
      generateAudio: false,
      watermark: false,
      idempotencyKey: `provider-health-${modelId}-${Date.now()}`,
    });
    const requestSummary = summarizeVideoGenerationRequest(request, {
      prompt: probe.videoPrompt,
      resolution: probe.resolution,
      aspectRatio: probe.ratio,
      duration: probe.duration,
    }, {
      source: "provider-health",
      protocol: model.protocol || model.api?.protocol || "",
      providerModelId: modelId,
      upstreamModel: model.api?.model || model.name || modelId,
    });
    const submitted = await requestJson(fetchImpl, request, 180000);
    const upstreamTaskId = parseVideoGenerationSubmit(model, submitted);
    const timeoutMs = Math.min(15 * 60_000, Math.max(30_000, Number(probe.timeoutMs) || 10 * 60_000));
    const pollIntervalMs = Math.min(15_000, Math.max(0, Number(probe.pollIntervalMs) || 3_000));
    const deadline = Date.now() + timeoutMs;
    try {
      while (Date.now() < deadline) {
        const statusRequest = buildVideoGenerationStatusRequest(modelId, model, upstreamTaskId);
        const statusPayload = await requestJson(fetchImpl, statusRequest, 120000);
        const state = parseVideoGenerationStatus(model, statusPayload);
        if (state.status === "failed") throw new Error(state.error || "视频生成健康检查失败");
        if (state.status === "finished") {
          const outputs = typeof persistVideoResults === "function"
            ? await persistVideoResults({ urls: state.urls, upstreamTaskId, modelId, model })
            : [];
          return {
            probeKind: kind,
            outputUnit,
            outputCount: state.urls.length,
            urls: state.urls,
            outputs: Array.isArray(outputs) ? outputs : [],
            upstreamTaskId,
            requestSummary,
            summary: `视频任务完成，返回 ${state.urls.length} 个视频结果`,
          };
        }
        await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
      }
      throw new Error("视频生成健康检查等待结果超时");
    } catch (error) {
      try {
        const cancelRequest = buildVideoGenerationCancelRequest(modelId, model, upstreamTaskId);
        const cancelPayload = await requestJson(fetchImpl, cancelRequest, 120000);
        parseVideoGenerationCancel(model, cancelPayload);
      } catch {}
      const failure = error instanceof Error ? error : new Error(String(error || "视频生成健康检查失败"));
      failure.probeAudit = { upstreamTaskId, requestSummary };
      throw failure;
    }
  }

  const upstream = upstreamFor(modelId, model);
  const fixture = await providerProbeFixture();
  const fixtureDataUrl = `data:image/png;base64,${fixture.toString("base64")}`;

  if (kind === "text" || kind === "vision") {
    let request
    let payload
    let text = ""
    // 模板优先：模型/协议声明了 requestTemplate 时走 sub2api 式字段映射渲染
    if (upstream.requestTemplate) {
      request = renderProtocolRequest({
        preset: { requestTemplate: upstream.requestTemplate, defaultBaseUrl: upstream.endpoint, authMode: upstream.authMode },
        endpoint: upstream.endpoint,
        apiKey: upstream.apiKey,
        unified: {
          model: upstream.model,
          messages: [{ role: "user", content: kind === "vision" ? probe.visionPrompt : probe.textPrompt }],
          maxTokens: 256,
          stream: false,
        },
      })
      const body = JSON.parse(JSON.stringify(request.body))
      if (kind === "vision" && Array.isArray(body.messages)) {
        body.messages = [{ role: "user", content: probe.visionPrompt, images: [{ base64: fixture.toString("base64"), mime: "image/png" }] }]
      }
      request.body = body
      payload = await responsePayload(fetchImpl, request, 120000)
      text = extractResponseContent({ preset: { responseTemplate: upstream.responseTemplate }, payload }) || extractChatText(payload)
    } else {
      request = buildChatRequestForModel(modelId, {
        upstream,
        prompt: kind === "vision" ? probe.visionPrompt : probe.textPrompt,
        refImages: kind === "vision" ? [{ base64: fixture.toString("base64"), mime: "image/png" }] : [],
        maxTokens: 256,
      })
      payload = await responsePayload(fetchImpl, request, 120000)
      text = extractChatText(payload)
    }
    if (!text) throw new Error(`${kind === "vision" ? "视觉推理" : "文本模型"}没有返回文本`);
    if (kind === "vision" && !text.replace(/\s+/g, "").toLowerCase().includes("walangx")) {
      throw new Error("视觉推理模型返回了文本，但未识别出样本中的 WALANGX");
    }
    return { probeKind: kind, outputUnit, outputCount: 1, summary: text.slice(0, 160) };
  }

  if (kind === "media-understanding") {
    const base = String(publicAppUrl || "").replace(/\/+$/, "");
    if (!base) throw new Error("视频理解探测需要配置可被供应商访问的 PUBLIC_APP_URL");
    const mediaUrl = `${base}/api/provider-health/fixture.mp4`;
    const request = buildMediaDescriptionRequest(modelId, model, {
      mediaType: "video",
      mediaUrl,
      prompt: probe.mediaPrompt || probe.visionPrompt,
    });
    const payload = await requestJson(fetchImpl, request, 180000);
    const text = extractVideoUnderstandingText(payload);
    if (!text) throw new Error("视频理解模型没有返回文本");
    const expected = String(probe.expectedMediaText || "GREEN").replace(/\s+/g, "").toLowerCase();
    if (expected && !text.replace(/\s+/g, "").toLowerCase().includes(expected)) {
      throw new Error(`视频理解模型返回了文本，但未识别出样本中的 ${probe.expectedMediaText || "GREEN"}`);
    }
    return { probeKind: kind, outputUnit, outputCount: 1, summary: text.slice(0, 160) };
  }

  if (kind === "layer-decompose") {
    const request = buildQwenLayeredRequest({
      upstream,
      imageBuffer: fixture,
      prompt: probe.instruction || "Split the image into distinct non-overlapping editable layers.",
      negativePrompt: "Do not duplicate the same object across layers.",
      layers: Math.min(6, Math.max(2, Number(probe.layers) || 4)),
      steps: 20,
      cfg: 4,
      seed: 1,
    });
    const payload = await responsePayload(fetchImpl, request);
    const layers = Array.isArray(payload?.images) ? payload.images : [];
    if (!layers.length) throw new Error("图层分解模型没有返回图层");
    return { probeKind: kind, outputUnit, outputCount: layers.length, summary: `成功返回 ${layers.length} 个图层` };
  }

  if (kind === "segmentation") {
    const request = buildSam3Request({ upstream, imageBuffer: fixture, prompt: probe.target || "blue circle" });
    const payload = await responsePayload(fetchImpl, request);
    const segments = Array.isArray(payload?.segments) ? payload.segments : Array.isArray(payload?.objects) ? payload.objects : [];
    const valid = segments.filter(item => item && (item.mask || item.rle || item.segmentation || item.bbox || item.box));
    if (!valid.length) throw new Error("分割模型没有返回可用 mask 或边界框");
    return { probeKind: kind, outputUnit, outputCount: valid.length, summary: `识别到 ${valid.length} 个目标` };
  }

  if (kind === "ocr") {
    const request = buildHunyuanOcrRequest({ upstream, imageBuffer: fixture, mime: "image/png" });
    const payload = await responsePayload(fetchImpl, request);
    const text = extractOcrText(payload);
    if (!text) throw new Error("OCR 模型没有返回识别文本");
    const expected = String(probe.expectedText || "WALANGX").replace(/\s+/g, "").toLowerCase();
    const normalized = text.replace(/\s+/g, "").toLowerCase();
    if (expected && !normalized.includes(expected)) throw new Error(`OCR 返回了文本，但未识别出校验内容 ${probe.expectedText || "WALANGX"}`);
    return { probeKind: kind, outputUnit, outputCount: 1, summary: text.slice(0, 160) };
  }

  throw new Error(`该模型角色暂未配置健康检查协议：${model.role || "unknown"}`);
}
