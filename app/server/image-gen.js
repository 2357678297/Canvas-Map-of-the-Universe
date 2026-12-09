import { join, dirname } from "path"
import { fileURLToPath } from "url"
import fs from "fs"
import { buildRequest, extractImages, BUILTIN_TEMPLATES } from "./utils/model-template.js"
import { persistResultImagesForUser, saveCanvasImage, ensurePublicImageUrl, materializeImageToBase64, extractCanvasImageId } from "./utils/canvas-image-store.js"
import {
  buildGenerationRequestForModel,
  extractGenerationImagesForModel,
  getModelRequestAdapter,
  resolveGenerationAdapterId,
} from "./utils/model-request-adapters.js"
import {
  commitBillingOutput,
  releaseBillingOutput,
  releaseBillingReservation,
} from "./services/billing-wallet-service.js"
import { formatImageGenerationSubmission, isSubmitAuditDecision } from "./services/image-generation-audit.js"
import { validateTemporaryImageReference } from "./utils/temp-image-reference.js"
import { optimizeReferenceImageBuffer } from "./utils/reference-image-optimizer.js"
import { validateModelRequest } from "../shared/model-capability-schema.js"
import { deepPathGet, extractResponseError, renderProtocolRequest } from "./services/protocol-template-engine.js"

const __dirname = dirname(fileURLToPath(import.meta.url))
const DATA_DIR = process.env.DATA_DIR || join(__dirname, "data")
const PRICING_FILE = join(DATA_DIR, "pricing.json")

function getCost(feature) {
  try { const d = JSON.parse(fs.readFileSync(PRICING_FILE, "utf8")); return d[feature] ?? 30; } catch { return 30; }
}

async function curlFetch(url, opts = {}) {
  // Use native fetch instead of spawning curl to avoid child-process kill issues under PM2
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 250_000);
  try {
    return await fetch(url, {
      method: opts.method || "POST",
      headers: opts.headers || {},
      body: opts.body || undefined,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function isFormDataBody(body) {
  return typeof FormData !== "undefined" && body instanceof FormData;
}

function apiErrorMessage(payload) {
  const error = payload?.error;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") return error.message || error.code || JSON.stringify(error);
  if (payload?.status === "failed") return payload.message || "Upstream generation failed";
  return "";
}

function poyoResolution(size = "") {
  const named = String(size || "").trim().toUpperCase();
  if (["1K", "2K", "4K"].includes(named)) return named;
  const match = String(size).match(/^(\d+)x(\d+)$/i);
  const edge = match ? Math.max(Number(match[1]), Number(match[2])) : 0;
  if (edge >= 3840) return "4K";
  if (edge >= 1536) return "2K";
  return "1K";
}

const GENERATION_RATIOS = new Set(["auto", "1:1", "2:3", "3:2", "4:3", "3:4", "4:5", "5:4", "16:9", "9:16", "21:9"]);
const GENERATION_RESOLUTION_PIXELS = { "1K": 1024, "2K": 2048, "4K": 4096 };

function normalizeGenerationRatio(ratio = "") {
  const normalized = String(ratio || "").trim().toLowerCase();
  return GENERATION_RATIOS.has(normalized) ? normalized : "1:1";
}

export function resolveGenerationImageSize(resolution = "", ratio = "1:1") {
  const rawResolution = String(resolution || "").trim();
  const namedEdge = GENERATION_RESOLUTION_PIXELS[rawResolution.toUpperCase()];
  const pixelMatch = rawResolution.match(/^(\d+)x(\d+)$/i);
  const width = namedEdge || Number(pixelMatch?.[1] || 0);
  const height = namedEdge || Number(pixelMatch?.[2] || 0);
  if (!width || !height) return rawResolution || "2048x2048";

  const normalizedRatio = normalizeGenerationRatio(ratio);
  if (normalizedRatio === "auto") return `${width}x${height}`;
  const [ratioWidth, ratioHeight] = normalizedRatio.split(":").map(Number);
  const longEdge = Math.max(width, height);
  if (ratioWidth > ratioHeight) return `${longEdge}x${Math.round(longEdge * ratioHeight / ratioWidth)}`;
  if (ratioWidth < ratioHeight) return `${Math.round(longEdge * ratioWidth / ratioHeight)}x${longEdge}`;
  return `${longEdge}x${longEdge}`;
}

function getPublicImageOrigin() {
  return String(
    process.env.RPA_PUBLIC_IMAGE_ORIGIN
    || process.env.PUBLIC_BASE_URL
    || process.env.APP_URL
    || "https://walangx.cn"
  ).replace(/\/+$/, "")
}

function stripDataUrlBase64(input = "") {
  const text = String(input || "")
  const idx = text.indexOf("base64,")
  return idx >= 0 ? text.slice(idx + 7) : text
}

function imageMimeType(value, fallback = "image/png") {
  const mime = String(value || "").split(";")[0].trim().toLowerCase()
  return /^image\/[a-z0-9.+-]+$/.test(mime) ? mime : fallback
}

/**
 * Image edit endpoints in the configured relay accept multipart image bytes,
 * but may reject the image_url[] form used by some OpenAI-compatible APIs.
 */
async function materializeImageEditReferences(refImages = []) {
  const materialized = []
  for (let index = 0; index < (Array.isArray(refImages) ? refImages.length : 0); index++) {
    const image = refImages[index]
    const source = typeof image === "string" ? image : image?.upstreamUrl || image?.url || image?.originalUrl || image?.publicUrl || ""
    const existingBase64 = typeof image === "string" ? "" : image?.base64 || image?.data || ""
    let bytes
    let contentType
    if (existingBase64 && !/^https?:\/\//i.test(existingBase64)) {
      bytes = Buffer.from(stripDataUrlBase64(existingBase64), "base64")
      contentType = imageMimeType(typeof image === "object" ? (image.mime || image.mimeType || image.type) : "")
    } else {
      if (!/^https?:\/\//i.test(String(source))) throw new Error("image2 reference is not a downloadable image URL")
      const response = await curlFetch(source, { method: "GET", headers: { Accept: "image/*" } })
      if (!response.ok) throw new Error("image2 reference download failed (" + response.status + ")")
      bytes = Buffer.from(await response.arrayBuffer())
      contentType = imageMimeType(response.headers.get("content-type"), imageMimeType(image?.mime || image?.mimeType || ""))
    }
    if (!bytes.length) throw new Error("image2 reference download returned empty data")
    const optimized = await optimizeReferenceImageBuffer(bytes)
    const outputMime = optimized.mime || contentType
    const fallbackName = "reference-" + (index + 1) + "." + (outputMime === "image/jpeg" ? "jpg" : "png")
    const priorUrl = typeof image === "object" ? String(image.publicUrl || image.originalUrl || image._originalUrl || image.url || image.upstreamUrl || "").trim() : ""
    materialized.push({ ...(typeof image === "object" ? image : {}), upstreamUrl: priorUrl, url: priorUrl, base64: optimized.buffer.toString("base64"), mime: outputMime, name: optimized.optimized ? fallbackName : (typeof image === "object" && image.name ? image.name : fallbackName) })
  }
  return materialized
}/**
 * Upstream image_urls often require public http(s).
 * Convert data/base64/relative canvas paths into absolute https URLs.
 */
export async function resolveHttpReferenceUrls(refImages = [], { userId, forceRefresh = false, ossExpiresInSeconds = 900 } = {}) {
  const out = []
  for (const image of (Array.isArray(refImages) ? refImages : [])) {
    try {
      const resolved = await ensurePublicImageUrl(image, { userId, forceRefresh, ossExpiresInSeconds })
      const url = String(resolved?.url || "").trim()
      if (!url) continue
      if (!/^https?:\/\//i.test(url)) {
        // last-ditch absolutize relative paths
        const origin = getPublicImageOrigin()
        out.push(url.startsWith("/") ? origin + url : origin + "/" + url)
      } else {
        out.push(url)
      }
    } catch (e) {
      console.warn("[ref-url] resolve failed:", e?.message || e)
    }
  }
  return out
}

/** @deprecated prefer resolveHttpReferenceUrls — kept for sync call sites / tests fallback */
function poyoReferenceUrls(refImages = []) {
  return refImages.map(image => {
    if (typeof image === "string") {
      if (/^https?:\/\//i.test(image)) return image
      if (image.startsWith("/api/canvas/images/")) return getPublicImageOrigin() + image
      return image.startsWith("data:") ? image : `data:image/jpeg;base64,${image}`
    }
    if (image?.url) {
      const u = String(image.url)
      if (/^https?:\/\//i.test(u)) return u
      if (u.startsWith("/api/canvas/images/")) return getPublicImageOrigin() + u
      return u
    }
    const base64 = String(image?.base64 || "")
    if (!base64) return ""
    if (base64.startsWith("data:")) return base64
    const explicitMime = String(image.mime || image.mimeType || image.type || "").toLowerCase()
    const name = String(image.name || "").toLowerCase()
    const mime = /^image\/(png|jpe?g|webp|gif|bmp)$/.test(explicitMime)
      ? explicitMime
      : name.endsWith(".png") ? "image/png"
        : name.endsWith(".webp") ? "image/webp"
          : name.endsWith(".gif") ? "image/gif"
            : name.endsWith(".bmp") ? "image/bmp"
              : "image/jpeg"
    return `data:${mime};base64,${base64}`
  }).filter(Boolean)
}

function upstreamError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

const CONTENT_POLICY_REVIEW_CODE = "CONTENT_POLICY_REVIEW";
const CONTENT_POLICY_REVIEW_MESSAGE = "内容被供应商安全审核拦截，如确认内容无异常可重试。";

export async function pollPoyoTask({ upstream, taskId, onProgress }) {
  const endpoint = String(upstream.endpoint || "https://api.poyo.ai").replace(/\/+$/, "");
  const headers = { Authorization: `Bearer ${upstream.apiKey || ""}` };
  const pollIntervalMs = Math.max(0, Number(upstream.pollIntervalMs ?? 2500));
  const deadline = Date.now() + Math.max(10_000, Number(upstream.timeoutSeconds || 600) * 1000);
  let retryDelay = pollIntervalMs;
  while (Date.now() < deadline) {
    if (retryDelay > 0) await new Promise(resolve => setTimeout(resolve, retryDelay));
    const statusResponse = await curlFetch(`${endpoint}/api/generate/status/${encodeURIComponent(taskId)}`, {
      method: "GET",
      headers,
    });
    if (statusResponse.status === 429 || statusResponse.status >= 500) {
      onProgress?.({ taskId, status: "retrying", httpStatus: statusResponse.status, polledAt: new Date().toISOString() });
      retryDelay = Math.min(Math.max(1000, retryDelay * 2), 10_000);
      continue;
    }
    const statusText = await statusResponse.text();
    let statusBody;
    try { statusBody = JSON.parse(statusText); }
    catch { return { images: null, error: upstreamError("Poyo status returned invalid JSON", "UPSTREAM_STATUS_INVALID") }; }
    if (!statusResponse.ok) return { images: null, error: upstreamError(apiErrorMessage(statusBody) || `Poyo status failed (${statusResponse.status})`, "UPSTREAM_STATUS_ERROR") };
    const data = statusBody?.data || {};
    onProgress?.({ taskId, status: data.status || "processing", polledAt: new Date().toISOString() });
    if (data.status === "finished") {
      const images = (Array.isArray(data.files) ? data.files : [])
        .filter(file => file?.file_type === "image" && file.file_url)
        .map(file => ({ url: file.file_url }));
      return images.length ? { images, error: null, taskId } : { images: null, error: upstreamError("Poyo finished without image files", "UPSTREAM_EMPTY_RESULT"), taskId };
    }
    if (data.status === "failed") return { images: null, error: upstreamError(data.error_message || "Poyo task failed", "UPSTREAM_TASK_FAILED"), taskId };
    retryDelay = pollIntervalMs;
  }
  return { images: null, error: upstreamError("Poyo task timed out", "UPSTREAM_POLL_TIMEOUT"), taskId };
}

export async function submitAndPollPoyo({ upstream, model, input, onAccepted, onProgress }) {
  const endpoint = String(upstream.endpoint || "https://api.poyo.ai").replace(/\/+$/, "");
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${upstream.apiKey || ""}` };
  const submitResponse = await curlFetch(`${endpoint}/api/generate/submit`, {
    method: "POST",
    headers,
    body: JSON.stringify({ model, input }),
  });
  const submitText = await submitResponse.text();
  let submitBody;
  try { submitBody = JSON.parse(submitText); }
  catch { return { images: null, error: upstreamError("Poyo submit returned invalid JSON", "UPSTREAM_SUBMIT_INVALID") }; }
  if (!submitResponse.ok) return { images: null, error: upstreamError(apiErrorMessage(submitBody) || `Poyo submit failed (${submitResponse.status})`, "UPSTREAM_SUBMIT_FAILED") };
  const taskId = submitBody?.data?.task_id;
  if (!taskId) return { images: null, error: upstreamError(apiErrorMessage(submitBody) || "Poyo submit returned no task_id", "UPSTREAM_TASK_ID_MISSING") };
  onAccepted?.({ taskId, status: submitBody?.data?.status || "accepted", acceptedAt: new Date().toISOString() });
  return pollPoyoTask({ upstream, taskId, onProgress });
}

async function requestPoyoImage({ upstream, prompt, genParams, size, refImages, hasRef, userId, onAccepted, onProgress }) {
  const ratio = String(genParams.ratio || "").trim();
  const allowedRatios = new Set(["auto", "1:1", "2:3", "3:2", "4:3", "3:4", "4:5", "5:4", "16:9", "9:16", "21:9"]);
  const input = {
    prompt,
    quality: ["low", "medium", "high"].includes(genParams.quality) ? genParams.quality : "low",
    size: allowedRatios.has(ratio) ? ratio : size,
    resolution: poyoResolution(size),
  };
  const imageUrls = hasRef ? await resolveHttpReferenceUrls(refImages, { userId }) : [];
  if (hasRef && !imageUrls.length) return { images: null, error: new Error("Poyo edit requires public http(s) reference image URLs") };
  if (hasRef) input.image_urls = imageUrls;
  return submitAndPollPoyo({
    upstream,
    model: hasRef ? "gpt-image-2-edit" : "gpt-image-2",
    input,
    onAccepted,
    onProgress,
  });
}

export async function requestPoyoNanoBanana2({ upstream, prompt, genParams = {}, size, refImages = [], hasRef, userId, onAccepted, onProgress }) {
  const ratio = String(genParams.ratio || "auto").trim();
  const allowedRatios = new Set(["auto", "1:1", "2:3", "3:2", "4:3", "3:4", "4:5", "5:4", "16:9", "9:16", "21:9"]);
  const input = {
    prompt,
    size: allowedRatios.has(ratio) ? ratio : "auto",
    resolution: poyoResolution(size),
  };
  if (typeof genParams.googleSearch === "boolean") input.google_search = genParams.googleSearch;
  else if (typeof genParams.google_search === "boolean") input.google_search = genParams.google_search;
  const imageUrls = hasRef ? await resolveHttpReferenceUrls(refImages, { userId }) : [];
  if (hasRef && !imageUrls.length) return { images: null, error: new Error("Poyo Nano Banana 2 edit requires public http(s) reference image URLs") };
  if (imageUrls.length > 14) return { images: null, error: new Error("Poyo Nano Banana 2 supports at most 14 reference images") };
  if (hasRef) input.image_urls = imageUrls;
  return submitAndPollPoyo({
    upstream,
    model: hasRef ? "nano-banana-2-new-edit" : (upstream.model || "nano-banana-2-new"),
    input,
    onAccepted,
    onProgress,
  });
}

export async function requestNanoBanana2EditCandidates({ upstreams = [], modelId = "nano-banana-2", prompt, ratio = "1:1", size = "1024x1024", imageSize = "", refImages = [], userId, onFallback }) {
  let lastError = null;
  for (let index = 0; index < upstreams.length; index++) {
    const upstream = upstreams[index];
    try {
      if (isVelApiBananaEditRoute(upstream)) {
        const result = await requestVelApiBananaEdit({ upstream, prompt, ratio, size: imageSize || size, refImages });
        if (result.url) return result;
        lastError = result.error;
        if (index < upstreams.length - 1) onFallback?.(upstream, lastError);
        continue;
      }
      if (isOpenAiImageEditRoute(upstream)) {
        const result = await requestOpenAiEditWithMask({ upstream, prompt, ratio, size: imageSize || size, refImages });
        if (result.url) return result;
        lastError = result.error;
        if (index < upstreams.length - 1) onFallback?.(upstream, lastError);
        continue;
      }
      const adapterId = resolveGenerationAdapterId(modelId, upstream);
      const adapter = getModelRequestAdapter(adapterId);
      if (adapter?.protocol === "poyo-nano-banana2") {
        const result = await requestPoyoNanoBanana2({
          upstream,
          prompt,
          genParams: { ratio },
          size,
          refImages,
          hasRef: true,
          userId,
        });
        const url = result?.images?.[0]?.url || "";
        if (url) return { url, providerId: upstream.providerId || "model-config", error: null };
        lastError = result?.error || new Error("Poyo returned no image");
      } else {
        const built = buildGenerationRequestForModel(adapterId || modelId, {
          prompt,
          ratio,
          resolution: imageSize || size,
          pixelSize: resolveGenerationImageSize(size, ratio),
          count: 1,
        }, upstream, refImages);
        if (built.unsupported) throw built.error;
        const response = await curlFetch(built.url, {
          method: "POST",
          headers: built.headers,
          body: isFormDataBody(built.body) ? built.body : JSON.stringify(built.body),
        });
        const raw = await response.text();
        if (!response.ok) lastError = new Error(`API ${response.status}`);
        else {
          let data = {};
          try { data = JSON.parse(raw); } catch {}
          const url = extractGenerationImagesForModel(adapterId || modelId, data)?.[0]?.url || "";
          if (url) return { url, providerId: upstream.providerId || "model-config", error: null };
          lastError = new Error("Upstream returned no image");
        }
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error || "Upstream request failed"));
    }
    if (index < upstreams.length - 1) onFallback?.(upstream, lastError);
  }
  return { url: "", providerId: "", error: lastError || new Error("All Banana 2 providers failed") };
}

function stripB64(value = "") {
  const text = String(value || "");
  const idx = text.indexOf("base64,");
  return idx >= 0 ? text.slice(idx + 7) : text;
}

function firstImageUrl(images) {
  if (!Array.isArray(images) || !images.length) return "";
  const first = images[0];
  if (typeof first === "string") return first;
  return first?.url || first?.image || (first?.b64_json ? `data:image/png;base64,${first.b64_json}` : "") || "";
}

function imageDataUrl(image) {
  if (typeof image === "string") {
    if (/^(?:data:|https?:\/\/)/i.test(image)) return image;
    return `data:image/jpeg;base64,${stripB64(image)}`;
  }
  const url = String(image?.url || "").trim();
  if (url) return url;
  const base64 = stripB64(image?.base64 || "");
  if (!base64) return "";
  const mime = String(image?.mime || image?.mimeType || image?.type || "image/jpeg");
  return `data:${mime.startsWith("image/") ? mime : "image/jpeg"};base64,${base64}`;
}

/** Strict Ark adapter for Seedream 5.0 Pro image editing. */
export async function requestSeedreamEdit({ upstream, prompt, size = "2K", refImages = [], strategy = "seedream-edit" } = {}) {
  const providerId = upstream?.providerId || "model:seedream-5.0-pro";
  const expectedModel = "doubao-seedream-5-0-pro-260628";
  if (!upstream?.endpoint || !upstream?.apiKey) {
    return { url: "", providerId, error: new Error("Seedream 5.0 Pro is not configured"), strategy };
  }
  if (String(upstream.model || "") !== expectedModel) {
    return { url: "", providerId, error: new Error("Seedream edit route requires the exact Pro model"), strategy };
  }
  const images = (refImages || []).slice(0, 10).map(imageDataUrl).filter(Boolean);
  if (!images.length) {
    return { url: "", providerId, error: new Error("Seedream edit requires one source image"), strategy };
  }

  const namedSize = ["1K", "2K", "4K"].includes(String(size || "").toUpperCase())
    ? String(size).toUpperCase()
    : poyoResolution(size);
  const base = String(upstream.endpoint || "").replace(/\/+$/, "");
  const endpoint = /\/api\/v3$/i.test(base)
    ? `${base}/images/generations`
    : `${base}/api/v3/images/generations`;
  try {
    const response = await curlFetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${upstream.apiKey}`,
      },
      body: JSON.stringify({
        model: expectedModel,
        prompt,
        image: images.length === 1 ? images[0] : images,
        size: namedSize,
        output_format: "png",
        response_format: "url",
        watermark: false,
      }),
    });
    const raw = await response.text();
    let data = {};
    try { data = JSON.parse(raw); } catch {}
    if (!response.ok) {
      return { url: "", providerId, error: new Error(apiErrorMessage(data) || `Seedream edit failed (${response.status})`), strategy };
    }
    const url = firstImageUrl(data?.data);
    if (!url) {
      return { url: "", providerId, error: new Error("Seedream edit returned no image"), strategy };
    }
    return { url, providerId, error: null, strategy };
  } catch (error) {
    return {
      url: "",
      providerId,
      error: error instanceof Error ? error : new Error(String(error || "Seedream edit failed")),
      strategy,
    };
  }
}

export async function requestSeedreamBBoxEdit(args = {}) {
  return requestSeedreamEdit({ ...args, strategy: "seedream-bbox" });
}

// 协议与编辑端口优先于旧的模型适配器 ID（导入模型可能仍带有历史 adapterId）。
export function isVelApiBananaEditRoute(upstream = {}) {
  const protocol = String(upstream.protocol || upstream.presetId || "");
  if (protocol && protocol !== "velapi-images") return false;
  if (isGeminiImageRoute(upstream)) return false;
  try {
    return new URL(upstream.endpoint).hostname.toLowerCase() === "api.velapi.cc"
      && /^nano-banana-(?:2|pro)(?:-(?:2k|4k))?$/i.test(String(upstream.model || ""));
  } catch { return false; }
}

export function isGeminiImageRoute(upstream = {}) {
  const protocol = String(upstream.protocol || upstream.presetId || "");
  return protocol ? protocol === 'gemini-images' : upstream.adapterId === 'google.gemini-image';
}

export async function requestGeminiImageEdit({ upstream, prompt, ratio = '1:1', size = '1K', refImages = [], mask = null }) {
  const references = await materializeImageEditReferences(refImages);
  if (mask?.base64 || mask?.url) references.push(...await materializeImageEditReferences([mask]));
  const instruction = mask ? `${prompt}\n第一张图是原图，最后一张黑白图是编辑区域参考：白色修改、黑色保留。不要输出遮罩图，只输出编辑后的原图。` : prompt;
  const built = buildGenerationRequestForModel('google.gemini-image', { prompt: instruction, ratio, resolution: size, count: 1 }, upstream, references);
  const response = await curlFetch(built.url, { method: 'POST', headers: built.headers, body: JSON.stringify(built.body) });
  let data = {}; try { data = await response.json(); } catch {}
  const requestMeta = { providerModelId: upstream.model, protocol: 'gemini-images', requestPath: new URL(built.url).pathname, referenceImageCount: references.length, ratio, resolution: size, count: 1 };
  const url = extractGenerationImagesForModel('google.gemini-image', data)[0]?.url || '';
  return { url: response.ok ? url : '', providerId: upstream.providerId, strategy: mask ? 'gemini-local' : 'gemini-edit', upstreamStatus: response.status, requestMeta, error: !response.ok ? upstreamError(apiErrorMessage(data) || `Gemini image edit failed (${response.status})`, `UPSTREAM_HTTP_${response.status}`) : url ? null : new Error(data.promptFeedback?.blockReason || 'Gemini 返回成功但没有图片') };
}

/** VelAPI 的 Banana 图生图走多模态对话；局部遮罩作为普通参考图提供。 */
export async function requestVelApiBananaEdit({ upstream, prompt, ratio = "1:1", size = "1K", refImages = [], mask = null }) {
  const references = mask?.base64 ? [...refImages, { ...mask, name: "edit-region.png" }] : refImages;
  const instruction = mask?.base64
    ? `${prompt}\n图一是原图，最后一张黑白图仅用于指示编辑区域：白色为修改区域，黑色为保留区域。只输出编辑后的图一，不输出遮罩图。`
    : prompt;
  const configuredPath = String(upstream.requestPath || upstream.requestTemplate?.path || "/v1/chat/completions");
  const requestPath = configuredPath.replace(/\/images\/(?:edits|generations)(?=$|[?])/i, "/chat/completions");
  const built = buildGenerationRequestForModel("velapi-images", { prompt: instruction, ratio, resolution: size, count: 1 }, { ...upstream, requestPath }, references);
  const rendered = renderProtocolRequest({ preset: { ...upstream, requestTemplate: { ...upstream.requestTemplate, path: requestPath } }, endpoint: upstream.endpoint, apiKey: upstream.apiKey || "", unified: { model: built.body.model } });
  const requestMeta = { providerModelId: built.body.model, protocol: "velapi-images", method: rendered.method, requestPath: new URL(rendered.url).pathname, resolution: poyoResolution(size), size: resolveGenerationImageSize(size, ratio), ratio, referenceImageCount: references.length, count: 1 };
  const response = await curlFetch(rendered.url, { method: rendered.method, headers: rendered.headers, body: JSON.stringify(built.body) });
  let data = {}; try { data = JSON.parse(await response.text()); } catch {}
  const strategy = mask?.base64 ? "velapi-banana-local" : "velapi-banana-edit";
  if (!response.ok) return { url: "", providerId: upstream.providerId, strategy, requestMeta, upstreamStatus: response.status, error: upstreamError(apiErrorMessage(data) || `Banana edit failed (${response.status})`, `UPSTREAM_HTTP_${response.status}`) };
  const url = firstImageUrl(extractGenerationImagesForModel("velapi-images", data));
  return { url, providerId: upstream.providerId, strategy, requestMeta, upstreamStatus: response.status, error: url ? null : new Error("Banana edit returned no image") };
}

export function isOpenAiImageEditRoute(upstream = {}) {
  if (isVelApiBananaEditRoute(upstream)) return false;
  const protocol = String(upstream.protocol || upstream.presetId || upstream.template || "");
  const path = String(upstream.requestPath || upstream.requestTemplate?.path || upstream.generationPath || "");
  return ["openai-images", "openai-images-sudocode"].includes(protocol) || /\/images\/edits(?:[/?]|$)/i.test(path);
}

/** 构造 OpenAI 编辑请求：配置中的路径、鉴权和字段映射与原图/遮罩共同生效。 */
export function buildOpenAiImageEditRequest({ upstream, prompt, ratio = "1:1", size = "1024x1024", refImages = [], mask = null }) {
  const template = BUILTIN_TEMPLATES["openai-images"];
  if (!template) throw new Error("openai-images template missing");
  const refs = (refImages || []).map((img) => {
    if (typeof img === "string") return { base64: stripB64(img), mime: imageMimeType(img.match(/^data:([^;]+);/i)?.[1]), name: "image.png" };
    return {
      base64: stripB64(img?.base64 || img?.data || ""),
      mime: imageMimeType(img?.mime || img?.mimeType || img?.type),
      name: img?.name || "image.png",
    };
  }).filter((img) => img.base64);
  if (!refs.length) throw new Error("OpenAI edit requires source image");

  const tplParams = {
    prompt,
    size: resolveGenerationImageSize(size, ratio),
    count: 1,
    mask: mask?.base64 ? { base64: stripB64(mask.base64), mime: mask.mime || "image/png", name: mask.name || "mask.png" } : undefined,
  };
  const built = buildRequest(template, tplParams, refs, {
    endpoint: String(upstream.endpoint || "").replace(/\/+$/, ""),
    apiKey: upstream.apiKey || "",
    model: upstream.model || "gpt-image-2",
    authMode: upstream.authMode || "bearer",
  });

  const configuredPath = String(upstream.requestPath || upstream.requestTemplate?.path || upstream.generationPath || "/v1/images/edits");
  const path = configuredPath.replace(/\/images\/generations(?=$|[?])/i, "/images/edits");
  const rendered = renderProtocolRequest({
    preset: { ...upstream, requestTemplate: { ...upstream.requestTemplate, path } },
    endpoint: upstream.endpoint,
    apiKey: upstream.apiKey || "",
    unified: { model: upstream.model || "gpt-image-2", prompt, size: tplParams.size, resolution: poyoResolution(size), ratio, count: 1, n: 1 },
  });
  if (isFormDataBody(built.body)) {
    for (const [key, value] of Object.entries(rendered.body || {})) {
      if (value !== undefined && value !== null && !/^(?:image(?:\[\])?|image_url(?:\[\])?|mask)$/i.test(key)) {
        built.body.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
      }
    }
    built.body.set("n", "1");
  }
  const headers = { Accept: "application/json", ...rendered.headers };
  // Let fetch set multipart boundary when body is FormData
  if (isFormDataBody(built.body)) {
    delete headers["Content-Type"];
    delete headers["content-type"];
  }
  return { ...built, url: rendered.url, method: rendered.method, headers };
}

/** OpenAI-compatible image edit with optional mask multipart */
export async function requestOpenAiEditWithMask(args) {
  const { upstream, mask, ratio = "1:1", size = "1024x1024", refImages = [] } = args;
  const strategy = mask ? "openai-mask" : "openai-edit";
  // URL 素材下载为原始字节，避免压缩/缩放后与遮罩尺寸不一致。
  const materialize = async (image) => {
    if (typeof image === "object" && (image?.base64 || image?.data)) return image;
    const url = typeof image === "string" ? image : image?.upstreamUrl || image?.url || image?.originalUrl || image?.publicUrl || "";
    if (!/^https?:\/\//i.test(url)) return image;
    const response = await curlFetch(url, { method: "GET", headers: { Accept: "image/*" } });
    if (!response.ok) throw upstreamError(`OpenAI edit reference download failed (${response.status})`, `UPSTREAM_HTTP_${response.status}`);
    return { ...(typeof image === "object" ? image : {}), base64: Buffer.from(await response.arrayBuffer()).toString("base64"), mime: imageMimeType(response.headers.get("content-type")) };
  };
  const built = buildOpenAiImageEditRequest({ ...args, refImages: await Promise.all(refImages.map(materialize)), mask: mask ? await materialize(mask) : null });
  const requestMeta = { providerModelId: built.body.get("model"), protocol: "openai-images", method: built.method, requestPath: new URL(built.url).pathname, size: built.body.get("size"), resolution: poyoResolution(size), ratio, referenceImageCount: refImages.length, count: 1 };
  const response = await curlFetch(built.url, {
    method: built.method,
    headers: built.headers,
    body: built.body,
  });
  const raw = await response.text();
  let data = {};
  try { data = JSON.parse(raw); } catch { data = {}; }
  if (!response.ok) {
    return {
      url: "",
      providerId: upstream.providerId || "openai-mask",
      error: upstreamError(extractResponseError({ preset: upstream, payload: data }) || apiErrorMessage(data) || `OpenAI edit failed (${response.status})`, `UPSTREAM_HTTP_${response.status}`),
      strategy,
      requestMeta,
    };
  }
  const configuredImages = upstream.responseTemplate?.content?.path ? deepPathGet(data, upstream.responseTemplate.content.path) : null;
  const images = extractImages(BUILTIN_TEMPLATES["openai-images"], data, { isStream: false });
  const url = firstImageUrl(Array.isArray(configuredImages) ? configuredImages : configuredImages ? [configuredImages] : []) || firstImageUrl(images) || firstImageUrl(data?.data);
  if (!url) {
    return {
      url: "",
      providerId: upstream.providerId || "openai-mask",
      error: new Error(apiErrorMessage(data) || "OpenAI edit returned no image"),
      strategy,
      requestMeta,
    };
  }
  return { url, providerId: upstream.providerId || "openai-mask", error: null, strategy, requestMeta };
}

/** Poyo gpt-4o-image-edit with mask_url (data URL or public URL) */
export async function requestPoyoGpt4oImageEdit({ upstream, prompt, ratio = "1:1", size = "1024x1024", refImages = [], mask = null, userId } = {}) {
  const imageUrls = await resolveHttpReferenceUrls(refImages, { userId });
  if (!imageUrls.length) {
    return { url: "", providerId: upstream?.providerId || "poyo-4o", error: new Error("Poyo 4o edit requires source image"), strategy: "poyo-4o-mask" };
  }
  let maskUrl = String(mask?.url || "").trim();
  if (!maskUrl && mask?.base64) {
    const clean = stripB64(mask.base64);
    const mime = mask.mime || "image/png";
    maskUrl = clean.startsWith("data:") ? clean : `data:${mime};base64,${clean}`;
  }
  if (!maskUrl) {
    return { url: "", providerId: upstream?.providerId || "poyo-4o", error: new Error("Poyo 4o edit requires mask"), strategy: "poyo-4o-mask" };
  }

  const allowedRatios = new Set(["auto", "1:1", "2:3", "3:2", "4:3", "3:4", "4:5", "5:4", "16:9", "9:16", "21:9"]);
  const ratioKey = String(ratio || "").trim();
  const input = {
    prompt,
    image_urls: imageUrls,
    mask_url: maskUrl,
    size: allowedRatios.has(ratioKey) ? ratioKey : "auto",
    resolution: poyoResolution(size),
  };
  const result = await submitAndPollPoyo({
    upstream,
    model: "gpt-4o-image-edit",
    input,
  });
  const url = result?.images?.[0]?.url || "";
  if (!url) {
    return {
      url: "",
      providerId: upstream?.providerId || "poyo-4o",
      error: result?.error || new Error("Poyo 4o edit returned no image"),
      strategy: "poyo-4o-mask",
    };
  }
  return { url, providerId: upstream?.providerId || "poyo-4o", error: null, strategy: "poyo-4o-mask" };
}

/**
 * AI edit router:
 * - with mask: OpenAI edits+mask → Poyo gpt-4o-image-edit → Banana/full prompt fallback
 * - without mask: existing Banana2 / full edit path
 */
export async function requestAiEditCandidates({
  upstreams = [],
  modelId = "nano-banana-2",
  maskUpstreams = [],
  poyoUpstream = null,
  prompt,
  ratio = "1:1",
  size = "1024x1024",
  imageSize = "",
  refImages = [],
  mask = null,
  openAiMask = null,
  userId,
  onFallback,
  onAttempt,
}) {
  const hasMask = !!(mask?.base64 || mask?.url);
  const steps = [];
  const geminiUpstreams = upstreams.filter(isGeminiImageRoute);
  for (const upstream of geminiUpstreams) steps.push({ kind: 'gemini-edit', upstream });
  const bananaUpstreams = upstreams.filter(isVelApiBananaEditRoute);
  for (const upstream of bananaUpstreams) steps.push({ kind: hasMask ? "velapi-banana-local" : "velapi-banana-edit", upstream });
  const openAiUpstreams = [...new Map([...maskUpstreams.filter(upstream => !isVelApiBananaEditRoute(upstream) && !isGeminiImageRoute(upstream)), ...upstreams.filter(upstream => !isGeminiImageRoute(upstream) && isOpenAiImageEditRoute(upstream))].map(upstream => [upstream.providerId || upstream.endpoint, upstream])).values()];
  for (const upstream of openAiUpstreams) {
    if (upstream?.endpoint) steps.push({ kind: hasMask ? "openai-mask" : "openai-edit", upstream });
  }
  if (hasMask) {
    if (poyoUpstream?.apiKey) steps.push({ kind: "poyo-4o-mask", upstream: poyoUpstream });
  }
  for (const upstream of upstreams || []) {
    if (openAiUpstreams.includes(upstream) || bananaUpstreams.includes(upstream) || geminiUpstreams.includes(upstream)) continue;
    steps.push({ kind: "full-or-prompt", upstream });
  }

  let lastError = null;
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    const plannedProviderId = step.upstream?.providerId || "model-config";
    const attemptBase = {
      index,
      providerId: plannedProviderId,
      adapterId: step.upstream?.adapterId || "",
      strategy: step.kind,
    };
    try { onAttempt?.({ ...attemptBase, status: "requesting", attemptedAt: new Date().toISOString() }); } catch {}
    let result = null;
    try {
      if (step.kind === 'gemini-edit') {
        result = await requestGeminiImageEdit({ upstream: step.upstream, prompt, ratio, size, refImages, mask });
      } else if (step.kind === "velapi-banana-local" || step.kind === "velapi-banana-edit") {
        result = await requestVelApiBananaEdit({ upstream: step.upstream, prompt, ratio, size, refImages, mask });
      } else if (step.kind === "openai-mask" || step.kind === "openai-edit") {
        result = await requestOpenAiEditWithMask({
          upstream: step.upstream,
          prompt,
          ratio,
          size,
          refImages,
          mask: openAiMask || mask,
        });
      } else if (step.kind === "poyo-4o-mask") {
        result = await requestPoyoGpt4oImageEdit({
          upstream: step.upstream,
          prompt,
          ratio,
          size,
          refImages,
          mask,
          userId,
        });
      } else {
        result = await requestNanoBanana2EditCandidates({
          upstreams: [step.upstream],
          modelId,
          prompt,
          ratio,
          size,
          imageSize,
          refImages,
          userId,
        });
        if (result.url) {
          result = {
            url: result.url,
            providerId: result.providerId,
            error: null,
            strategy: hasMask ? "prompt-mask-fallback" : "full-edit",
          };
        }
      }
      if (result?.url) {
        const providerId = result.providerId || plannedProviderId;
        try { onAttempt?.({ ...attemptBase, ...result.requestMeta, requestMeta: result.requestMeta, providerId, status: "success", attemptedAt: new Date().toISOString() }); } catch {}
        return result;
      }
      lastError = result?.error || new Error("AI edit provider returned no image");
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error || "edit failed"));
    }
    try {
      onAttempt?.({
        ...attemptBase,
        ...result?.requestMeta,
        requestMeta: result?.requestMeta,
        status: "failed",
        attemptedAt: new Date().toISOString(),
        errorCode: lastError?.code || "",
        error: lastError?.message || String(lastError || "edit failed"),
      });
    } catch {}
    if (index < steps.length - 1) onFallback?.(step, lastError);
  }
  return {
    url: "",
    providerId: "",
    error: lastError || new Error("All AI edit providers failed"),
    strategy: hasMask ? "mask-exhausted" : "full-exhausted",
  };
}

/**
 * 共享图片生成逻辑，已模板化改造。
 *
 * 运作顺序：
 *   1. options.buildRequestBody 存在 → 旧回调方式 (向后兼容)
 *   2. modelStore[modelId].template 存在 → 用模板引擎 (新方式)
 *   3. 都没有 → DashScope 兼容回退
 */
export async function generateImage(ctx, modelId, req, res, options = {}) {
  const {
    logApiCall, logPrompt, env, KEYS_FILE, keyStore, saveJSON,
    enqueueAppend, buildRow, updateCell, resolveApiConfig, recordTransaction, adminUsers, modelStore
  } = ctx;
  const runtimeDataDir = ctx.dataDir || DATA_DIR;

  let chargedAmount = 0;
  let refunded = false;
  try {
    const failBeforeUpstream = ({ status, error, code, details = {} }) => {
      let reservationReleased = false;
      if (req._billingReservation && req.user?.id && adminUsers) {
        try {
          const released = releaseBillingReservation({
            dataDir: runtimeDataDir,
            userId: req.user.id,
            userStore: adminUsers,
            jobId: req._billingReservation.id,
            reason: code,
          });
          const currentUser = adminUsers.findById(req.user.id);
          options.onRefunded?.({ totalCost: 0, modelId, error, releasedOutputs: released?.released || 0 });
          reservationReleased = true;
        } catch (releaseError) {
          console.error("[BILLING/RELEASE/EARLY_FAILURE]", releaseError);
        }
      }
      options.onFailed?.({ modelId, error, errorCode: code, refunded: reservationReleased, terminal: true });
      return res.status(status).json({ error, code, ...details });
    };
    const requestReferenceCount = [req.body?.referenceImages, req.body?.images, req.body?.imageIds, req.body?.fileIds]
      .reduce((count, entries) => count + (Array.isArray(entries) ? entries.filter(item => item && !(typeof item === "object" && String(item.type || "").toLowerCase() === "layout")).length : 0), 0);
    const apiCfg = resolveApiConfig(req.keyData, modelId, {
      operation: requestReferenceCount > 0 ? "image-to-image" : "text-to-image",
      resolution: req.body?.resolution || req.body?.size || "",
      quality: req.body?.quality || "",
      ratio: req.body?.ratio || "",
      referenceImageCount: requestReferenceCount,
      // 能力校验需要真实提示词，否则声明了「提示词必填」的渠道会被判为能力不匹配
      prompt: typeof req.body?.prompt === "string" ? req.body.prompt : "",
    });
    if (!apiCfg) return failBeforeUpstream({ status: 500, error: "Model API not configured", code: "MODEL_API_NOT_CONFIGURED" });
    if (apiCfg.routeBlocked) {
      const requestedQuality = String(req.body?.quality || "").trim().toLowerCase();
      const qualityRouteReasons = new Set([
        "quality_capability_unconfigured",
        "quality_capability_mismatch",
        "request_constraints_mismatch",
      ]);
      const qualityRouteUnavailable = requestedQuality
        && requestedQuality !== "low"
        && (apiCfg.routeSkipReasons || []).some(item => qualityRouteReasons.has(item.reason));
      if (qualityRouteUnavailable) {
        return failBeforeUpstream({
          status: 503,
          error: `当前没有支持 ${requestedQuality} 质量的可用线路`,
          code: "QUALITY_ROUTE_UNAVAILABLE",
          details: { quality: requestedQuality },
        });
      }
      return failBeforeUpstream({
        status: 503,
        error: "当前模型没有可用供应商，请检查模型启用、供应商配置或请求参数",
        code: "MODEL_ROUTE_UNAVAILABLE",
      });
    }
    let apiCandidates = [apiCfg, ...(apiCfg.fallbacks || [])];

    const { fileIds, imageIds, images, platform, subCategory, subCategoryLabel, resolution, language, ...rest } = req.body;
    const userPrompt = rest.prompt || rest.prompt === "" ? rest.prompt : undefined;
    const genParams = { ...rest };
    if (userPrompt !== undefined) genParams.prompt = userPrompt;
    const prompt = genParams.prompt || "";
    const n = parseInt(genParams.n ?? genParams.count) || 1;
	    // 如果前端传了 imageIds（预上传的图片），从临时文件加载 base64
	    // referenceImages: 对象数组 {base64,name,type,url,id}；images: base64/url 字符串数组（兼容旧版）
    // IMPORTANT: empty array [] is truthy for Array.isArray — must fall through to images when length=0
    const rawRefs = Array.isArray(req.body.referenceImages) ? req.body.referenceImages : null;
    const rawImgs = Array.isArray(images) ? images : null;
    let refImages = (rawRefs && rawRefs.length)
      ? rawRefs
      : (rawImgs && rawImgs.length)
        ? rawImgs
        : (rawRefs || rawImgs || []);
    if (imageIds || fileIds) {
      const ids = imageIds || fileIds || [];
      const loaded = [];
      for (const id of ids) {
        try {
          const fp = join(runtimeDataDir, "temp-imgs", id + ".json");
           if (fs.existsSync(fp)) {
             const data = JSON.parse(fs.readFileSync(fp, "utf8"));
             const validation = validateTemporaryImageReference(data);
             if (!validation.ok) {
               const error = new Error(validation.error);
               error.code = validation.code;
               throw error;
             }
             if (data.base64) loaded.push({ base64: data.base64, name: data.name || "ref", type: data.type || "reference" });
           }
         } catch (error) {
           if (error?.code === "TEMP_LAYOUT_IMAGE_TOO_LARGE" || error?.code === "TEMP_LAYOUT_IMAGE_INVALID") throw error;
         }
       }
      if (loaded.length) refImages = [...refImages, ...loaded];
    }
    const layoutReferenceCount = refImages.filter(img => typeof img === "object" && String(img.type || "").toLowerCase() === "layout").length;
    if (layoutReferenceCount) {
      refImages = refImages.filter(img => !(img && typeof img === "object" && String(img.type || "").toLowerCase() === "layout"));
      logApiCall?.("[IMAGE/REF-LAYOUT-SKIP]", { count: layoutReferenceCount });
    }

    // Reference images are the authoritative signal for image-to-image. Some
    // clients omit referenceMode, but Poyo must still use gpt-image-2-edit.
    const hasRef = refImages.length > 0;
    const originalRefImages = [...refImages];
    if (hasRef) {
      try {
        const ownerId = req.user?.id || req.keyId || "ref-system";
        // 编辑类上游（/v1/images/edits）只认 multipart 二进制：只有 URL 的参考图先物化为 base64，
        // 否则适配器会发成 image_url[]，velapi 类上游会返回 500 image is required。
        const hydrated = [];
        for (const img of refImages) {
          if (!img || typeof img !== "object" || String(img.base64 || img.data || "").trim()) {
            hydrated.push(img);
            continue;
          }
          const source = String(img.upstreamUrl || img.originalUrl || img._originalUrl || img.publicUrl || img.url || "").trim();
          if (!source) {
            hydrated.push(img);
            continue;
          }
          try {
            const canvasId = extractCanvasImageId(source);
            const materializeTarget = canvasId ? `/api/canvas/images/${canvasId}` : source;
            const materialized = await materializeImageToBase64(materializeTarget, { userId: ownerId });
            hydrated.push(materialized?.base64
              ? { ...img, base64: materialized.base64, mime: img.mime || materialized.mime || "image/png", name: img.name || materialized.name }
              : img);
          } catch (error) {
            console.warn("[REF-MATERIALIZE] failed:", error?.message || error);
            hydrated.push(img);
          }
        }
        const absUrls = [];
        const nextRefs = [];
        for (const img of hydrated) {
          const resolved = await resolveHttpReferenceUrls([img], { userId: ownerId });
          const abs = resolved[0] || "";
          if (abs) absUrls.push(abs);
          if (typeof img === "string") {
            const isData = img.startsWith("data:") || (!/^https?:\/\//i.test(img) && !img.startsWith("/"));
            // 同时保留绝对 URL 与 base64：适配器按上游协议决定用二进制还是链接
            nextRefs.push({
              upstreamUrl: abs || "",
              url: abs || img,
              base64: isData ? img : "",
              name: "ref.jpg",
              type: "reference",
            });
          } else {
            nextRefs.push({
              ...img,
              upstreamUrl: abs || "",
              url: abs || img.url || "",
              base64: img.base64 || "",
            });
          }
        }
        refImages = nextRefs;
        if (absUrls.length) {
          logApiCall("[REF-URL]", {
            count: absUrls.length,
            sample: absUrls.slice(0, 2).map((u) => String(u).slice(0, 64)),
            allHttp: absUrls.every((u) => /^https?:\/\//i.test(u)),
          });
        }
      } catch (e) {
        console.warn("[REF-URL] normalize failed:", e?.message || e);
      }
    }
    const model = modelStore?.[modelId];
    const templateKey = hasRef && model?.refTemplate ? model.refTemplate : model?.template;
    const tplConfig = templateKey ? BUILTIN_TEMPLATES[templateKey] : null;

    let _feishuRow = 0;
    if (env.FEISHU_LOG_ENABLED) {
      const feishuPrompt = `[提示词已脱敏，${prompt.length} 字]`;
      const rowData = options.buildFeishuRow
        ? options.buildFeishuRow(req, feishuPrompt, genParams)
        : buildRow({
          timestamp: new Date().toISOString(), prompt: feishuPrompt,
          model: options.getFeishuModelName?.(), resolution,
          ratio: genParams.ratio, refImages: images
        });
      enqueueAppend(rowData, (r) => { if (r.ok) _feishuRow = r.rowNumber; });
    }

    let enhancedPrompt = prompt || "Generate image";
    let submissionAudit = null;
    if (typeof options.buildSubmission === "function") {
      const audit = options.buildSubmission({
        modelId,
        prompt,
        genParams,
        referenceCount: refImages.length,
        hasReferences: hasRef,
        platform,
        subCategory,
        subCategoryLabel,
      });
      submissionAudit = audit;
      options.onAudit?.(audit);
      if (!isSubmitAuditDecision(audit?.decision) || !audit?.submission?.prompt) {
        const error = audit?.userMessage || "图片审查未通过，请调整后重试。";
        if (req._billingReservation && req.user?.id && adminUsers) {
          releaseBillingReservation({
            dataDir: DATA_DIR,
            userId: req.user.id,
            userStore: adminUsers,
            jobId: req._billingReservation.id,
            reason: audit?.code || "image-audit-blocked",
          });
          refunded = true;
          options.onRefunded?.({ totalCost: 0, modelId, error });
        }
        options.onFailed?.({ modelId, error, code: audit?.code || "IMAGE_AUDIT_BLOCKED", refunded, audit });
        return res.status(422).json({
          error,
          code: audit?.code || "IMAGE_AUDIT_BLOCKED",
          audit: {
            decision: audit?.decision || "block",
            mode: audit?.mode || (hasRef ? "image_to_image" : "text_to_image"),
            matchedRuleRefs: audit?.matchedRuleRefs || [],
          },
        });
      }
      enhancedPrompt = formatImageGenerationSubmission(audit.submission);
    } else if (options.enhancePrompt) {
      enhancedPrompt = options.enhancePrompt(enhancedPrompt, req, genParams);
    } else {
      if (subCategoryLabel) enhancedPrompt = "[" + subCategoryLabel + "] " + enhancedPrompt;
      if (platform && !/平台[:：]/.test(enhancedPrompt)) enhancedPrompt += " \n平台:" + platform;
    }

    const size = resolution || "2048x2048";
    const perImage = req._creditCost?.perImage ?? getCost(modelId);
    const totalCost = req._creditCost?.totalCost ?? (perImage * n);
    const isDirectUser = req._directUserCredit;
    const billingReservation = req._billingReservation || null;
    const keyData = req.keyData;
    if (!billingReservation && keyData.credits < totalCost) {
      return failBeforeUpstream({ status: 402, error: "余额不足", code: "INSUFFICIENT_CREDITS" });
    }

    if (!isDirectUser) {
      keyData.credits -= totalCost;
      keyData.totalUsed = (keyData.totalUsed || 0) + totalCost;
      saveJSON(KEYS_FILE, keyStore);
    }

    if (!billingReservation && typeof recordTransaction === "function" && req.user && req.user.id) {
      try {
        recordTransaction(req.user.id, -totalCost, "consume", "AI image generation", {
          modelId, resolution: size, keyId: req.keyId,
        });
      } catch (txErr) { console.error("[TX] record failed:", txErr); }
    }

    let newCreditsAfter = 0;
    if (!billingReservation && req.user && req.user.id && adminUsers) {
      try {
        const userRecord = adminUsers.findById(req.user.id);
        if (userRecord) {
          newCreditsAfter = Math.max(0, (userRecord.credits || 0) - totalCost);
          adminUsers.update(req.user.id, { credits: newCreditsAfter });
          logApiCall("[CREDIT/USER]", { userId: req.user.id, deducted: totalCost, remaining: newCreditsAfter });
        }
      } catch (userErr) { console.error("[CREDIT/USER] failed:", userErr); }
    }
    if (billingReservation) {
      newCreditsAfter = Number(adminUsers?.findById(req.user.id)?.credits || 0);
    } else {
      options.onCharged?.({ totalCost, perImage, count: n, remaining: newCreditsAfter || keyData.credits, modelId, resolution: size });
      chargedAmount = totalCost;
    }

    logApiCall("[GENERATE/" + modelId + "]", {
      model: apiCfg.model, promptLen: prompt.length,
	      n, size, hasRef,
	      imgCount: (refImages || []).length,
      platform, subCategory, cost: totalCost, remaining: newCreditsAfter || keyData.credits
    });

    const writeDelay = (ms) => new Promise((r) => setTimeout(r, ms));

    // 审核/安全类错误直接返回（内容违规不重试）
    const isAuditBlock = (msg) => /inappropriate|violat|policy|sensitive|risk|审核|违规|敏感/i.test(msg);

    let lastRequestMeta = null;
    const perRequest = async (upstream, candidateIndex) => {
      let requestBody, requestUrl, requestHeaders, isStream = false, apiError = null;
      const adapterId = resolveGenerationAdapterId(modelId, upstream);
      const modelAdapter = getModelRequestAdapter(adapterId);
      const providerId = upstream.providerId || `channel-${candidateIndex + 1}`;
      let requestRefImages = refImages;
      if (["openai-images-sudocode", "velapi-images", "gemini-images"].includes(modelAdapter?.protocol) && hasRef) {
        try {
          requestRefImages = await materializeImageEditReferences(refImages);
          logApiCall?.("[IMAGE/REF-MATERIALIZE]", {
            providerId,
            imageCount: requestRefImages.length,
            byteCount: requestRefImages.reduce((total, image) => total + Math.floor(String(image.base64 || "").length * 0.75), 0),
          });
        } catch (error) {
          return { images: null, error: new Error(`image2 reference upload preparation failed: ${error.message}`) };
        }
      }
      if (upstream.capabilitySpec) {
        const capabilityResult = validateModelRequest(upstream.capabilitySpec, {
          ...genParams,
          prompt: enhancedPrompt,
          operation: hasRef ? "image-to-image" : "text-to-image",
          resolution: size,
          referenceImages: requestRefImages,
          count: genParams.count ?? genParams.n ?? n,
        });
        if (!capabilityResult.ok) {
          const detail = capabilityResult.errors[0]?.message || "图片模型能力不匹配";
          const error = new Error(detail);
          error.code = "MODEL_CAPABILITY_UNSUPPORTED";
          return { images: null, error };
        }
      }
      const upstreamCallbacks = {
        onAccepted: info => options.onUpstreamAccepted?.({ ...info, providerId, adapterId }),
        onProgress: info => options.onUpstreamProgress?.({ ...info, providerId, adapterId }),
      };
      if (modelAdapter?.protocol === "poyo-gpt-image2") {
        return requestPoyoImage({ upstream, prompt: enhancedPrompt, genParams, size, refImages, hasRef, userId: req.user?.id || req.keyId, ...upstreamCallbacks });
      }
      if (modelAdapter?.protocol === "poyo-nano-banana2") {
        return requestPoyoNanoBanana2({ upstream, prompt: enhancedPrompt, genParams, size, refImages, hasRef, userId: req.user?.id || req.keyId, ...upstreamCallbacks });
      }
      const upstreamTplConfig = upstream.template && BUILTIN_TEMPLATES[upstream.template]
        ? BUILTIN_TEMPLATES[upstream.template]
        : tplConfig;

      if (options.buildRequestBody) {
        requestBody = options.buildRequestBody(enhancedPrompt, genParams, hasRef);
        requestUrl = requestBody.endpoint || (upstream.endpoint || "");
        requestHeaders = { "Content-Type": "application/json", "Authorization": "Bearer " + (upstream.apiKey || "") };
        if (requestBody._accept) requestHeaders["Accept"] = requestBody._accept;
        isStream = requestBody._accept === "text/event-stream";
        const actualBody = requestBody.body || requestBody;
        const { endpoint, _accept, ...cleanBody } = actualBody;
        requestBody = Object.keys(cleanBody).length > 0 ? cleanBody : actualBody;
      }
      else if (adapterId) {
        const requestedRatio = String(genParams.ratio || "1:1").trim();
        const pixelSize = resolveGenerationImageSize(size, requestedRatio);
        const built = buildGenerationRequestForModel(adapterId, {
          ...genParams,
          prompt: enhancedPrompt,
          resolution: size,
          pixelSize,
          ratio: requestedRatio,
        }, upstream, requestRefImages);
        if (built.unsupported) return { images: null, error: built.error };
        requestUrl = built.url;
        requestHeaders = built.headers;
        requestBody = built.body;
        isStream = !!built.isStream;
      }
      else if (upstreamTplConfig) {
        const normalizedRatio = normalizeGenerationRatio(genParams.ratio);
        const pixelSize = resolveGenerationImageSize(size, normalizedRatio);
        const tplParams = { ...genParams, prompt: enhancedPrompt, size: pixelSize, ratio: normalizedRatio };
        const tplResult = buildRequest(upstreamTplConfig, tplParams, refImages, upstream);
        requestUrl = tplResult.url;
        requestHeaders = tplResult.headers;
        requestBody = tplResult.body;
        isStream = tplResult.isStream;
      }
      else {
	        requestBody = { model: upstream.model || "gpt-image-2", prompt: enhancedPrompt, images: (refImages || []).map(i => typeof i === 'string' ? i : i.base64), aspectRatio: size, replyType: "json" };
        requestUrl = upstream.endpoint || "";
        requestHeaders = { "Content-Type": "application/json", "Authorization": "Bearer " + (upstream.apiKey || "") };
      }

      const requestPath = (() => {
        try { return new URL(requestUrl).pathname; } catch { return String(requestUrl || "").split(/[?#]/, 1)[0]; }
      })();
      const readFormValue = (key) => isFormDataBody(requestBody) ? requestBody.get(key) : requestBody?.[key];
      const requestMeta = {
        providerModelId: upstream.model || "",
        protocol: modelAdapter?.protocol || upstream.protocol || upstream.template || "",
        requestPath,
        method: "POST",
        resolution: size,
        size: readFormValue("size") || requestBody?.size || size,
        quality: readFormValue("quality") || requestBody?.quality || genParams.quality || "",
        ratio: genParams.ratio || requestBody?.ratio || requestBody?.aspectRatio || "",
        responseFormat: readFormValue("response_format") || requestBody?.response_format || "",
        referenceImageCount: hasRef ? refImages.length : 0,
        count: n,
      };
      lastRequestMeta = requestMeta;
      options.onUpstreamRequest?.({ providerId, adapterId, submittedAt: new Date().toISOString(), requestMeta });
      const sendRequest = () => curlFetch(requestUrl, {
        method: "POST",
        headers: requestHeaders || { "Content-Type": "application/json", "Authorization": "Bearer " + (upstream.apiKey || "") },
        body: isFormDataBody(requestBody) ? requestBody : JSON.stringify(requestBody),
      });
      let resp = await sendRequest();
      let rawText = await resp.text();
      let initialErrorCode = "";
      try { initialErrorCode = String(JSON.parse(rawText)?.error?.code || "").toLowerCase(); } catch {}
      const shouldRetryProviderUnavailable = resp.status === 503
        && (initialErrorCode === "provider_unavailable" || /provider_unavailable/i.test(rawText));
      if (shouldRetryProviderUnavailable) {
        options.onRouteAttempt?.({
          providerId,
          providerLabel: upstream.providerName || upstream.channelLabel || "",
          index: candidateIndex,
          status: "failed",
          errorCode: "provider_unavailable",
          error: "供应商临时不可用，正在重试",
          attemptedAt: new Date().toISOString(),
          requestMeta,
        });
        logApiCall("[IMAGE_ROUTER/RETRY]", { modelId, providerId, reason: "provider_unavailable" });
        await writeDelay(500);
        resp = await sendRequest();
        rawText = await resp.text();
      }
      let seedreamUrlError = null;
      try { seedreamUrlError = JSON.parse(rawText)?.error || null; } catch {}
      const shouldRefreshSeedreamUrl = !resp.ok
        && modelAdapter?.protocol === "volcano-seedream"
        && hasRef
        && String(seedreamUrlError?.code || "").toLowerCase() === "invalidparameter"
        && /invalid url specified|error while downloading:/i.test(String(seedreamUrlError?.message || ""));
      if (shouldRefreshSeedreamUrl) {
        const refreshedUrls = await resolveHttpReferenceUrls(originalRefImages, {
          userId: req.user?.id || req.keyId || "ref-system",
          forceRefresh: true,
          ossExpiresInSeconds: 1200,
        });
        if (refreshedUrls.length === originalRefImages.length && refreshedUrls.length > 0) {
          requestBody = {
            ...requestBody,
            image: refreshedUrls.length === 1 ? refreshedUrls[0] : refreshedUrls,
          };
          logApiCall("[SEEDREAM/REF-URL-RETRY]", {
            modelId,
            providerId,
            imageCount: refreshedUrls.length,
          });
          resp = await sendRequest();
          rawText = await resp.text();
        }
      }
      if (!resp.ok) {
        const snippet = rawText.substring(0, 500);
        // 审核/安全类错误直接返回，不切换模型
        if (isAuditBlock(snippet)) {
          return {
            images: null,
            error: upstreamError("API 返回 " + resp.status + ": " + snippet.substring(0, 200), CONTENT_POLICY_REVIEW_CODE),
          };
        }
        return { images: null, error: new Error("API 返回 " + resp.status + ": " + snippet.substring(0, 200)) };
      }

      let resultImages;

      if (options.parseResponse) {
        const parsed = options.parseResponse(rawText, isStream, resp);
        if (parsed) resultImages = Array.isArray(parsed) ? parsed : [parsed];
      }
      else if (adapterId) {
        let d;
        try { d = JSON.parse(rawText); }
        catch { return { images: null, error: new Error("Upstream returned invalid JSON") }; }
        const errMsg = apiErrorMessage(d);
        if (errMsg) apiError = new Error(errMsg);
        resultImages = extractGenerationImagesForModel(adapterId, d);
      }
      else if (upstreamTplConfig) {
        if (isStream) {
          resultImages = extractImages(upstreamTplConfig, {}, { sseText: rawText, isStream: true });
        } else {
          let d;
          try { d = JSON.parse(rawText); }
          catch { return { images: null, error: new Error("Upstream returned invalid JSON") }; }
          const errMsg = apiErrorMessage(d);
          if (errMsg) apiError = new Error(errMsg);
          resultImages = extractImages(upstreamTplConfig, d, { proxyImages: upstreamTplConfig.response?.proxyImages });
          if (upstreamTplConfig.response?.proxyImages) {
            resultImages = await (resultImages);
          }
        }
      }
      else {
        let d;
        try { d = JSON.parse(rawText); }
        catch { return { images: null, error: new Error("Upstream returned invalid JSON") }; }
        const errMsg = apiErrorMessage(d);
        if (errMsg) apiError = new Error(errMsg);
        resultImages = [];
        const choice = d.output?.choices?.[0];
        const msgContent = choice?.message?.content;
        if (msgContent && Array.isArray(msgContent)) {
          for (const item of msgContent) {
            if (item.image) {
              try { const ir = await fetch(item.image); const buf = Buffer.from(await ir.arrayBuffer()); resultImages.push({ url: "data:image/png;base64," + buf.toString("base64") }); }
              catch { resultImages.push({ url: item.image }); }
            }
          }
        }
      }

      if (resultImages?.length > 0) return { images: resultImages, error: null };
      return { images: null, error: apiError || new Error("Upstream returned no images") };
    };

    const batch = [];
    let lastApiError = null;
    for (let i = 0; i < n; i++) {
      let result = null;
      for (let candidateIndex = 0; candidateIndex < apiCandidates.length; candidateIndex++) {
        const upstream = apiCandidates[candidateIndex];
        try {
          result = await perRequest(upstream, candidateIndex);
        } catch (error) {
          result = {
            images: null,
            error: error instanceof Error ? error : new Error(String(error || "Upstream request failed")),
          };
        }
        if (result?.error && isAuditBlock(result.error.message || "")) {
          result.error.code = CONTENT_POLICY_REVIEW_CODE;
        }
        options.onRouteAttempt?.({
          providerId: upstream.providerId || `channel-${candidateIndex + 1}`,
          providerLabel: upstream.providerName || upstream.channelLabel || "",
          index: candidateIndex,
          status: result?.images ? "success" : "failed",
          errorCode: result?.error?.code || "",
          error: result?.images ? "" : String(result?.error?.message || "Upstream returned no images"),
          attemptedAt: new Date().toISOString(),
          requestMeta: lastRequestMeta,
        });
        if (result?.images || isAuditBlock(result?.error?.message || "")) break;
        if (candidateIndex < apiCandidates.length - 1) {
          logApiCall("[IMAGE_ROUTER/FALLBACK]", { modelId, failedProviderId: upstream.providerId || "model-config" });
        }
      }
      if (result?.images) {
        batch.push(...result.images);
        if (i < n - 1) await writeDelay(1000);
      }
      if (result?.error && !lastApiError) lastApiError = result.error;
    }

    if (batch.length > n) batch.splice(n);

    logApiCall("[CREDIT/DEDUCT/" + modelId + "]", {
      cost: totalCost, remaining: keyData.credits, model: apiCfg.model
    });

    if (batch.length === 0) {
      if (billingReservation && req.user?.id) {
        const released = releaseBillingReservation({
          dataDir: DATA_DIR,
          userId: req.user.id,
          userStore: adminUsers,
          jobId: billingReservation.id,
          reason: lastApiError?.message || "no-output",
        });
        const currentUser = adminUsers.findById(req.user.id);
        logApiCall("[BILLING/RELEASE]", { jobId: billingReservation.id, released: released?.released || 0, reason: lastApiError?.message || "no-output" });
        refunded = true;
        const errorCode = lastApiError?.code || "UPSTREAM_FAILED";
        options.onFailed?.({ modelId, error: lastApiError?.message || "AI 返回异常，请重试", errorCode, refunded: true });
        return res.status(502).json({
          error: errorCode === CONTENT_POLICY_REVIEW_CODE ? CONTENT_POLICY_REVIEW_MESSAGE : (lastApiError?.message || "AI 返回异常，请重试"),
          code: errorCode,
          refunded: true,
        });
      }
      if (lastApiError) {
        try {
          if (req.user && req.user.id) {
            const userRecord = adminUsers?.findById(req.user.id);
            if (userRecord) {
              const newCredits = (userRecord.credits || 0) + totalCost;
              adminUsers.update(req.user.id, { credits: newCredits });
            }
            if (typeof recordTransaction === "function") {
              recordTransaction(req.user.id, totalCost, "refund", "AI image generation failed", {
                modelId, resolution: size, error: lastApiError.message,
              });
            }
          }
          if (keyData && !isDirectUser) {
            keyData.credits += totalCost;
            saveJSON(KEYS_FILE, keyStore);
          }
          logApiCall("[REFUND/" + modelId + "]", { reason: lastApiError.message, amount: totalCost });
          options.onRefunded?.({ totalCost, modelId, error: lastApiError.message });
          refunded = true;
        } catch (refundErr) { console.error("[REFUND/ERR]", refundErr); }
        const errorCode = lastApiError.code || "UPSTREAM_FAILED";
        options.onFailed?.({ modelId, error: lastApiError.message, errorCode, refunded: true });
        return res.status(502).json({
          error: errorCode === CONTENT_POLICY_REVIEW_CODE ? CONTENT_POLICY_REVIEW_MESSAGE : lastApiError.message,
          code: errorCode,
          refunded: true,
        });
      }
      if (req.user && req.user.id) {
        const userRecord = adminUsers?.findById(req.user.id);
        if (userRecord) {
          adminUsers.update(req.user.id, { credits: (userRecord.credits || 0) + totalCost });
        }
      }
      if (keyData && !isDirectUser) {
        keyData.credits += totalCost;
        saveJSON(KEYS_FILE, keyStore);
      }
      options.onRefunded?.({ totalCost, modelId, error: "AI 返回异常，请重试" });
      refunded = true;
      options.onFailed?.({ modelId, error: "AI 返回异常，请重试", refunded: true });
      return res.status(502).json({ error: "AI 返回异常，请重试", refunded: true });
    }

    // Persist results before billing commit. Cloud failure releases the reservation.
    let outputBatch = batch;
    try {
      if (req.user?.id) {
        outputBatch = await persistResultImagesForUser(req.user.id, batch);
        const storedCount = outputBatch.filter(x => x && x.stored).length;
        logApiCall("[CANVAS/STORE]", { userId: String(req.user.id).slice(0, 8), total: outputBatch.length, stored: storedCount });
      }
    } catch (storeErr) {
      console.warn("[CANVAS/STORE/ERR]", storeErr?.message || storeErr);
      outputBatch = batch;
    }

    let settlement = null;
    if (billingReservation && req.user?.id) {
      let latestReservation = billingReservation;
      for (let index = 0; index < n; index += 1) {
        const result = index < outputBatch.length
          ? commitBillingOutput({ dataDir: DATA_DIR, userId: req.user.id, userStore: adminUsers, jobId: billingReservation.id, outputIndex: index })
          : releaseBillingOutput({ dataDir: DATA_DIR, userId: req.user.id, userStore: adminUsers, jobId: billingReservation.id, outputIndex: index, reason: "missing-output" });
        latestReservation = result.reservation;
      }
      const committedOutputs = latestReservation.outputs.filter(item => item.status === "committed");
      const totals = { promoCredits: 0, monthlyCredits: 0, timesCardUses: 0, permanentCredits: 0 };
      for (const output of committedOutputs) {
        for (const source of output.sources || []) {
          if (source.type === "promo") totals.promoCredits += Number(source.amount || 0);
          if (source.type === "monthly") totals.monthlyCredits += Number(source.amount || 0);
          if (source.type === "times_card") totals.timesCardUses += Number(source.units || 1);
          if (source.type === "permanent") totals.permanentCredits += Number(source.amount || 0);
        }
      }
      const committedCreditCost = totals.promoCredits + totals.monthlyCredits + totals.permanentCredits;
      const currentUser = adminUsers.findById(req.user.id);
      newCreditsAfter = Number(currentUser?.credits || 0);
      settlement = {
        reservationId: billingReservation.id,
        committedOutputs: committedOutputs.length,
        releasedOutputs: latestReservation.outputs.filter(item => item.status === "released").length,
        ...totals,
      };
      if (typeof recordTransaction === "function" && committedCreditCost > 0) {
        recordTransaction(req.user.id, -committedCreditCost, "consume", "AI image generation", { modelId, resolution: size, keyId: req.keyId, settlement });
      }
      chargedAmount = committedCreditCost;
      options.onCharged?.({ totalCost: committedCreditCost, perImage, count: committedOutputs.length, remaining: newCreditsAfter, modelId, resolution: size, settlement });
      logApiCall("[BILLING/COMMIT]", { jobId: billingReservation.id, ...settlement });
    }

    const taskId = req.body._taskId;
    if (taskId) {
      try {
        const CACHE_DIR = join(DATA_DIR, "gen-cache");
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        const cacheFile = join(CACHE_DIR, taskId.replace(/[^a-zA-Z0-9_-]/g, '') + ".json");
        fs.writeFileSync(cacheFile, JSON.stringify({
          id: taskId,
          images: outputBatch.map(b => b.url || b),
          promptLength: Number(submissionAudit?.promptLength || prompt.length),
          promptHash: submissionAudit?.promptHash || "",
          auditDecision: submissionAudit?.decision || "",
          matchedRuleRefs: submissionAudit?.matchedRuleRefs || [],
          model: modelId,
          resolution: size,
          count: n,
          createdAt: new Date().toISOString(),
          userId: req.user?.id || null,
        }, null, 2), 'utf8');
        logApiCall("[CACHE/SAVE]", { taskId, images: outputBatch.length });
      } catch (cacheErr) { console.error("[CACHE/SAVE/ERR]", cacheErr); }
    }

    const responseCost = settlement
      ? settlement.promoCredits + settlement.monthlyCredits + settlement.permanentCredits
      : totalCost;
    options.onCompleted?.({ modelId, outputs: outputBatch, totalCost: responseCost, taskId, resolution: size, count: outputBatch.length, settlement });
    const responseRemaining = isDirectUser ? newCreditsAfter : keyData.credits;
    res.json({ data: outputBatch, remaining: responseRemaining, totalCost: responseCost, settlement, taskId, resolutionAdjusted: req._resolutionAdjusted || null });
  } catch (e) {
    console.error("[GENERATE/" + modelId + "]", e);
    if (req._billingReservation && !refunded && req.user?.id && adminUsers) {
      try {
        const released = releaseBillingReservation({ dataDir: DATA_DIR, userId: req.user.id, userStore: adminUsers, jobId: req._billingReservation.id, reason: e.message });
        const currentUser = adminUsers.findById(req.user.id);
        options.onRefunded?.({ totalCost: 0, modelId, error: e.message, releasedOutputs: released?.released || 0 });
        refunded = true;
      } catch (releaseError) {
        console.error("[BILLING/RELEASE/UNEXPECTED]", releaseError);
      }
    } else if (chargedAmount > 0 && !refunded && req.user?.id && adminUsers) {
      try {
        const userRecord = adminUsers.findById(req.user.id);
        if (userRecord) {
          const restored = (userRecord.credits || 0) + chargedAmount;
          adminUsers.update(req.user.id, { credits: restored });
        }
        options.onRefunded?.({ totalCost: chargedAmount, modelId, error: e.message });
        refunded = true;
      } catch (refundError) {
        console.error("[REFUND/UNEXPECTED/ERR]", refundError);
      }
    }
    options.onFailed?.({ modelId, error: e.message, refunded });
    res.status(500).json({ error: e.message });
  }
}

// ─── SSE helpers ───

export async function* readSse(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || "";
    for (const frame of frames) {
      const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
      if (data && data !== "[DONE]") yield data;
    }
  }
}

// ─── Admin generate  ───

export async function adminGenerateImage(ctx, modelId, params) {
  const { resolveApiConfig, modelStore } = ctx;
  const model = modelStore?.[modelId];
  const directApi = model?.api || {};
  const apiCfg = directApi.endpoint && (directApi.apiKey || model?.apiKey)
    ? {
        modelId,
        adapterId: modelId,
        model: directApi.model || model.name || modelId,
        endpoint: directApi.endpoint,
        apiKey: directApi.apiKey || model.apiKey || "",
        authMode: directApi.authMode || model.authMode || "bearer",
        template: model.template || "",
        pollIntervalMs: directApi.pollIntervalMs,
        timeoutSeconds: directApi.timeoutSeconds,
      }
    : resolveApiConfig(null, modelId, { operation: "text-to-image", resolution: params.resolution || params.size || "", ratio: params.ratio || "" });
  if (!apiCfg) throw new Error("Model API not configured");

  const tplConfig = model?.template ? BUILTIN_TEMPLATES[model.template] : null;
  const prompt = params.prompt || "Generate image";
  const size = params.resolution || "1024x1024";
  const adapterId = resolveGenerationAdapterId(modelId, apiCfg);
  const adapter = getModelRequestAdapter(adapterId);

  let requestBody, requestUrl, requestHeaders;

  if (adapter?.protocol === "poyo-gpt-image2") {
    const result = await requestPoyoImage({
      upstream: apiCfg,
      prompt,
      genParams: params,
      size,
      refImages: [],
      hasRef: false,
      userId: "admin-test",
    });
    if (result?.images?.length) return result.images;
    throw result?.error || new Error("Poyo returned no images");
  }
  if (adapter?.protocol === "poyo-nano-banana2") {
    const result = await requestPoyoNanoBanana2({
      upstream: apiCfg,
      prompt,
      genParams: params,
      size,
      refImages: [],
      hasRef: false,
      userId: "admin-test",
    });
    if (result?.images?.length) return result.images;
    throw result?.error || new Error("Poyo returned no images");
  }
  if (adapterId) {
    const ratio = String(params.ratio || "1:1").trim();
    const built = buildGenerationRequestForModel(adapterId, {
      ...params,
      prompt,
      resolution: size,
      pixelSize: resolveGenerationImageSize(size, ratio),
      ratio,
    }, apiCfg, []);
    if (built.unsupported) throw built.error;
    requestUrl = built.url;
    requestHeaders = built.headers;
    requestBody = built.body;
  } else if (tplConfig) {
    const tplResult = buildRequest(tplConfig, { prompt, size }, [], apiCfg);
    requestUrl = tplResult.url;
    requestHeaders = tplResult.headers;
    requestBody = tplResult.body;
  } else {
    requestBody = { model: apiCfg.model || "gpt-image-2", prompt, images: [], aspectRatio: size, replyType: "json" };
    requestUrl = apiCfg.endpoint || "";
    requestHeaders = { "Content-Type": "application/json", "Authorization": "Bearer " + (apiCfg.apiKey || "") };
  }

  const resp = await curlFetch(requestUrl, {
    method: "POST",
    headers: requestHeaders,
    body: isFormDataBody(requestBody) ? requestBody : JSON.stringify(requestBody),
  });

  const rawText = await resp.text();
  if (!resp.ok) throw new Error("API returned " + resp.status + ": " + rawText.substring(0, 200));

  let resultImages = [];

  if (adapterId) {
    let d;
    try { d = JSON.parse(rawText); } catch { }
    if (d) resultImages = extractGenerationImagesForModel(adapterId, d);
  } else if (tplConfig) {
    let d;
    try { d = JSON.parse(rawText); } catch { }
    if (d) {
      resultImages = extractImages(tplConfig, d, { proxyImages: tplConfig.response?.proxyImages });
      if (tplConfig.response?.proxyImages) resultImages = await resultImages;
    }
  }

  if (resultImages.length === 0) {
    try {
      const d = JSON.parse(rawText);
      if (d.output?.choices?.[0]?.message?.content) {
        for (const item of d.output.choices[0].message.content) {
          if (item.image) resultImages.push({ url: item.image });
        }
      }
    } catch { }
  }

  return { images: resultImages, rawText };
}
