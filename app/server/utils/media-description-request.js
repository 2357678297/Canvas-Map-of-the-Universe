import { renderProtocolRequest, extractResponseContent, extractResponseError } from "../services/protocol-template-engine.js";
import { defaultMediaDescriptionPrompt, extractVideoUnderstandingText, isVideoUnderstandingUnreadable, stripVideoUnderstandingMarker } from "./video-model-runtime.js";

function canvasAssetId(mediaUrl) {
  let pathname;
  try { pathname = new URL(mediaUrl, "https://canvas.invalid").pathname; } catch { return ""; }
  return pathname.match(/^\/api\/canvas\/images\/([a-zA-Z0-9_-]+)(?:\/|$)/)?.[1] || "";
}

function sourceError(message, code, cause) {
  return Object.assign(new Error(message, cause ? { cause } : undefined), { code });
}

/** Read canvas assets directly; upstream services cannot authenticate our image URLs. */
export async function materializeMediaDescriptionSource(mediaUrl, {
  userId,
  getCanvasImage,
  materializeImageToBase64,
} = {}) {
  const url = String(mediaUrl || "").trim();
  if (!url) throw sourceError("媒体地址不可用", "MEDIA_DESCRIPTION_SOURCE_MISSING");
  if (url.startsWith("data:")) return url;

  const assetId = canvasAssetId(url);
  let sourceUrl = url;
  if (assetId) {
    const asset = await getCanvasImage(assetId);
    if (!asset) throw sourceError("来源素材不存在或已过期，请重新上传", "MEDIA_DESCRIPTION_SOURCE_MISSING");
    if (!userId || String(asset.userId) !== String(userId)) {
      throw sourceError("无权读取该来源素材", "MEDIA_DESCRIPTION_SOURCE_FORBIDDEN");
    }
    sourceUrl = `/api/canvas/images/${assetId}`;
  }

  let media;
  try {
    media = await materializeImageToBase64(sourceUrl, { userId });
  } catch (error) {
    throw sourceError("来源素材读取失败，请重新上传后再试", "MEDIA_DESCRIPTION_SOURCE_UNAVAILABLE", error);
  }
  if (!media?.base64) {
    throw sourceError("来源素材读取失败，请重新上传后再试", "MEDIA_DESCRIPTION_SOURCE_UNAVAILABLE");
  }
  return `data:${media.mime || "image/png"};base64,${media.base64}`;
}

/** Safe diagnostics only: never emit image contents or signed URL query strings. */
export function mediaDescriptionSourceSummary(mediaUrl) {
  const url = String(mediaUrl || "").trim();
  const inline = url.match(/^data:([^;,]+);base64,([\s\S]*)$/);
  if (inline) {
    const base64 = inline[2].replace(/\s/g, "");
    const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
    return { sourceKind: "inline", mime: inline[1], bytes: Math.max(0, Math.floor(base64.length * 3 / 4) - padding) };
  }
  return { sourceKind: canvasAssetId(url) ? "canvas" : /^https?:\/\//i.test(url) ? "remote" : "other" };
}

/**
 * 通过协议模板引擎发起「AI 描述」请求。
 *
 * 渠道可能是 OpenAI Chat、Gemini generateContent 或自定义模板；这里只构造统一消息
 * （文字 + image_url），由协议层转成各上游需要的形态，与「测试连接」和浪浪对话同一条链路。
 * 视频先在服务端抽帧成故事板图片，所以这里只处理图片输入。
 */
export function buildTemplateMediaDescriptionRequest(candidate = {}, input = {}) {
  const mediaUrl = String(input.mediaUrl || "").trim();
  if (!mediaUrl) throw new Error("媒体地址不可用");
  const mediaType = String(input.mediaType || "image").toLowerCase() === "video" ? "video" : "image";
  const prompt = String(input.prompt || defaultMediaDescriptionPrompt(mediaType)).trim();
  const endpoint = String(candidate.endpoint || "").replace(/\/+$/, "");
  return renderProtocolRequest({
    preset: { requestTemplate: candidate.requestTemplate, authMode: candidate.authMode, defaultBaseUrl: endpoint },
    endpoint,
    apiKey: candidate.apiKey,
    unified: {
      model: candidate.model,
      messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: mediaUrl } }] }],
      maxTokens: 4096,
      temperature: 0.2,
      stream: false,
    },
    defaultModel: candidate.model,
  });
}

/** 发送请求并取出正文；失败时抛出带上游错误摘要的中文错误 */
export async function requestTemplateMediaDescription(candidate, input, { fetchImpl = fetch, timeoutMs = 180000 } = {}) {
  const request = buildTemplateMediaDescriptionRequest(candidate, input);
  const response = await fetchImpl(request.url, {
    method: request.method || "POST",
    headers: request.headers,
    body: typeof request.body === "string" ? request.body : JSON.stringify(request.body || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await response.text();
  let payload = null;
  try { payload = JSON.parse(raw); } catch { /* 非 JSON 响应按失败处理 */ }
  const preset = { requestTemplate: candidate.requestTemplate, responseTemplate: candidate.responseTemplate };
  if (!response.ok) {
    const upstream = payload ? (extractResponseError({ preset, payload }) || payload?.error?.message || payload?.message) : raw.slice(0, 160);
    throw Object.assign(new Error(`上游返回 HTTP ${response.status}${upstream ? `：${String(upstream).slice(0, 160)}` : ""}`), {
      code: "MEDIA_DESCRIPTION_UPSTREAM_ERROR",
      upstreamStatus: response.status,
      upstreamRequestId: String(payload?.id || response.headers?.get?.("x-request-id") || "").replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 120),
    });
  }
  if (!payload) throw new Error("上游响应不是 JSON，可能协议形态不匹配");
  const text = String(extractResponseContent({ preset, payload }) || "").trim();
  if (!text) throw Object.assign(new Error("供应商未返回可用描述文本"), { code: "MEDIA_DESCRIPTION_EMPTY_RESPONSE" });
  return { text, payload };
}

/** A 200 response is usable only when it contains a readable description. */
export async function requestMediaDescriptionWithFallback(candidates, {
  requestCandidate,
  mediaType = "image",
  onFailure = () => {},
} = {}) {
  let lastError = null;
  for (const candidate of candidates || []) {
    const startedAt = Date.now();
    try {
      const payload = await requestCandidate(candidate);
      let prompt = extractVideoUnderstandingText(payload);
      if (mediaType === "video" && isVideoUnderstandingUnreadable(prompt)) {
        throw Object.assign(new Error("供应商未能读取视频内容，请确认视频编码或稍后重试"), { code: "MEDIA_DESCRIPTION_UNREADABLE" });
      }
      if (mediaType === "video") prompt = stripVideoUnderstandingMarker(prompt);
      if (!prompt) {
        throw Object.assign(new Error(mediaType === "video"
          ? "供应商未返回可用视频描述文本，请稍后重试"
          : "供应商未返回可用图片描述文本，请稍后重试"), { code: "MEDIA_DESCRIPTION_EMPTY_RESPONSE" });
      }
      return { payload, prompt, candidate };
    } catch (error) {
      lastError = error;
      onFailure(candidate, error, Date.now() - startedAt);
    }
  }
  throw lastError || new Error("AI 描述供应商均未返回结果");
}

export function mediaDescriptionAttemptSummary(candidate = {}, error = {}, elapsedMs = 0) {
  let endpointHost = "";
  let requestPath = "";
  try { endpointHost = new URL(candidate.endpoint).hostname; } catch { /* no endpoint */ }
  try { requestPath = new URL(candidate.requestTemplate?.path || candidate.requestPath || "/v1/chat/completions", "https://upstream.invalid").pathname; } catch { /* no path */ }
  return {
    channelModelId: candidate.channelModelId || candidate.modelId || "",
    providerId: candidate.providerId || "",
    presetId: candidate.presetId || candidate.template || "",
    dialect: candidate.requestTemplate?.dialect || "openai",
    endpointHost,
    requestPath,
    code: error.code || "MEDIA_DESCRIPTION_REQUEST_FAILED",
    ...(Number.isFinite(error.upstreamStatus) ? { upstreamStatus: error.upstreamStatus } : {}),
    ...(error.upstreamRequestId ? { upstreamRequestId: error.upstreamRequestId } : {}),
    elapsedMs,
  };
}

/** SAM labels are English object nouns; Chinese names are display-only. */
export const SEMANTIC_LABEL_PROMPT = '识别图片中真实可见、可独立分割的视觉对象，按主要对象排序，最多12类。每类只保留一个具体英文名词，相同类别只列一次，不输出动作、属性、位置、完整句子或解释。英文仅含字母、数字、空格和连字符，长度不超过48字符。中文为简短名词。只输出JSON：{"tags":[{"en":"gorilla","zh":"大猩猩"},{"en":"glass","zh":"玻璃"}]}。未发现对象则输出{"tags":[]}。';

export function normalizeSemanticLabel(value) {
  const label = String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return /^[a-z][a-z0-9 -]{0,47}$/.test(label) ? label : '';
}

export function parseSemanticLabels(input) {
  let parsed = input;
  if (typeof input === 'string') {
    const text = input.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try { parsed = JSON.parse(text); } catch {
      const json = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/)?.[0];
      try { parsed = json ? JSON.parse(json) : null; } catch { parsed = null; }
      if (!parsed) {
        // Compatibility with the previous Object 1: / Object 2: response.
        parsed = /^object\s*\d+\s*[:：]/im.test(text)
          ? text.split(/object\s*\d+\s*[:：]\s*/i).slice(1).map(part => part.trim().split(/[\r\n]/)[0])
          : [];
      }
    }
  }
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.tags) ? parsed.tags : [];
  const seen = new Set(), tags = [];
  for (const row of rows) {
    const en = normalizeSemanticLabel(typeof row === 'string' ? row : row?.en || row?.tag);
    if (!en || seen.has(en)) continue;
    seen.add(en);
    tags.push({ en, zh: String(row?.zh || row?.label || '').trim().slice(0, 32), selected: true });
    if (tags.length === 12) break;
  }
  return tags;
}
