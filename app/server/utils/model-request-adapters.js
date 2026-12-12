import { effectiveCapabilities } from "../../shared/model-capability-schema.js";
import { geminiImageBackground, resolveImageOutputFields, withPromptHints } from "../../shared/image-output-fields.js";
import { renderProtocolRequest } from '../services/protocol-template-engine.js';

const COMMON_RATIOS = new Set([
  "auto", "1:1", "2:3", "3:2", "4:3", "3:4", "4:5", "5:4", "16:9", "9:16", "21:9",
]);
const BANANA_2_RATIOS = new Set([...COMMON_RATIOS, "1:4", "4:1", "1:8", "8:1"]);
const RESOLUTION_EDGES = { "1K": 1024, "2K": 2048, "3K": 3072, "4K": 4096 };
const SEEDREAM_PIXEL_SIZES = Object.freeze({
  "2K": Object.freeze({
    "1:1": "2048x2048", "4:3": "2304x1728", "3:4": "1728x2304",
    "16:9": "2848x1600", "9:16": "1600x2848", "3:2": "2496x1664",
    "2:3": "1664x2496", "21:9": "3136x1344",
  }),
  "3K": Object.freeze({
    "1:1": "3072x3072", "4:3": "3456x2592", "3:4": "2592x3456",
    "16:9": "4096x2304", "9:16": "2304x4096", "3:2": "3744x2496",
    "2:3": "2496x3744", "21:9": "4704x2016",
  }),
  "4K": Object.freeze({
    "1:1": "4096x4096", "4:3": "4704x3520", "3:4": "3520x4704",
    "16:9": "5504x3040", "9:16": "3040x5504", "3:2": "4992x3328",
    "2:3": "3328x4992", "21:9": "6240x2656",
  }),
});

function normalizeRatio(value, allowed = COMMON_RATIOS) {
  const ratio = String(value || "").trim().toLowerCase();
  return allowed.has(ratio) ? ratio : "1:1";
}

function namedResolution(value = "") {
  const raw = String(value || "").trim().toUpperCase();
  if (RESOLUTION_EDGES[raw]) return raw;
  const match = raw.match(/^(\d+)X(\d+)$/);
  const edge = match ? Math.max(Number(match[1]), Number(match[2])) : 0;
  if (edge >= 3840) return "4K";
  if (edge >= 2560) return "3K";
  if (edge >= 1536) return "2K";
  return "1K";
}

function pixelSize(resolution = "", ratio = "1:1") {
  const raw = String(resolution || "").trim();
  const namedEdge = RESOLUTION_EDGES[raw.toUpperCase()];
  const match = raw.match(/^(\d+)x(\d+)$/i);
  const width = namedEdge || Number(match?.[1] || 0);
  const height = namedEdge || Number(match?.[2] || 0);
  if (!width || !height) return raw || "2048x2048";

  const normalized = normalizeRatio(ratio);
  if (normalized === "auto") return `${width}x${height}`;
  const [rw, rh] = normalized.split(":").map(Number);
  const longEdge = Math.max(width, height);
  if (rw > rh) return `${longEdge}x${Math.round(longEdge * rh / rw)}`;
  if (rw < rh) return `${Math.round(longEdge * rw / rh)}x${longEdge}`;
  return `${longEdge}x${longEdge}`;
}

function endpointWithPath(endpoint = "", path = "") {
  const base = String(endpoint || "").replace(/\/+$/, "");
  if (!base) return path;
  if (base.toLowerCase().endsWith(path.toLowerCase())) return base;
  return base + path;
}

function arkImageEndpoint(endpoint = "") {
  const base = String(endpoint || "").replace(/\/+$/, "");
  if (/\/images\/generations$/i.test(base)) return base;
  if (/\/api\/v3$/i.test(base)) return `${base}/images/generations`;
  return `${base}/api/v3/images/generations`;
}

function authHeaders(upstream = {}, contentType = "application/json") {
  const headers = contentType ? { "Content-Type": contentType } : {};
  if (upstream.authMode === "xApiKey") headers["X-API-Key"] = upstream.apiKey || "";
  else headers.Authorization = `Bearer ${upstream.apiKey || ""}`;
  return headers;
}

function referenceValue(image, { dataUrl = false } = {}) {
  if (!image) return "";
  if (typeof image === "string") {
    if (/^(?:https?:\/\/|data:image\/)/i.test(image)) return image;
    return dataUrl ? `data:image/jpeg;base64,${image}` : image;
  }
  const url = String(image.upstreamUrl || image.originalUrl || image._originalUrl || image.publicUrl || image.url || "").trim();
  const base64 = String(image.base64 || image.data || "").replace(/^data:[^;]+;base64,/, "").trim();
  if (/^https?:\/\//i.test(url)) return url;
  if (base64) {
    if (!dataUrl) return base64;
    const mime = String(image.mime || image.mimeType || image.type || "image/jpeg");
    return `data:${mime.startsWith("image/") ? mime : "image/jpeg"};base64,${base64}`;
  }
  if (url) return url;
  return "";
}

function referenceValues(images = [], options = {}) {
  return (Array.isArray(images) ? images : []).map(image => referenceValue(image, options)).filter(Boolean);
}

// 参考图载荷判定：URL（含相对路径）绝不能被当作 base64 解码，
// 否则会向上游提交一段无效字节，表现为上游报「image is required」。
function looksLikeBase64(value) {
  const text = String(value || "").replace(/^data:[^;]+;base64,/, "").trim();
  return text.length >= 64 && /^[A-Za-z0-9+/=\r\n]+$/.test(text);
}

function referenceBase64(image, resolved = "") {
  const inline = String(image?.base64 || image?.data || "");
  if (looksLikeBase64(inline)) return inline.replace(/^data:[^;]+;base64,/, "").trim();
  if (looksLikeBase64(resolved)) return String(resolved).replace(/^data:[^;]+;base64,/, "").trim();
  return "";
}

// 校验 data:image/... 的 base64 载荷是否真的解码出图片魔数
function isVelApiNanoBananaModel(model = "") {
  return /^nano-banana-(?:2|pro)(?:-(?:2k|4k))?$/i.test(String(model || "").trim());
}

function velApiBananaAspectRatio(ratio = "") {
  return ({
    "1:1": "square",
    "16:9": "landscape",
    "9:16": "portrait",
    "4:3": "four_three",
    "3:4": "three_four",
  })[String(ratio || "").trim()] || "";
}

function isValidImageDataUrl(dataUrl = "") {
  const b64 = String(dataUrl).replace(/^data:[^;]+;base64,/, "").trim();
  if (!b64) return false;
  let bytes;
  try { bytes = Buffer.from(b64, "base64"); } catch { return false; }
  if (bytes.length < 12) return false;
  const m = bytes;
  if (m[0] === 0x89 && m[1] === 0x50 && m[2] === 0x4e && m[3] === 0x47) return true;
  if (m[0] === 0xff && m[1] === 0xd8 && m[2] === 0xff) return true;
  if (m[0] === 0x47 && m[1] === 0x49 && m[2] === 0x46) return true;
  if (m[0] === 0x52 && m[1] === 0x49 && m[2] === 0x46 && m[3] === 0x46) return true;
  if (m[0] === 0x42 && m[1] === 0x4d) return true;
  if (m.slice(4, 12).toString("ascii") === "ftypavif") return true;
  if (m.slice(4, 12).toString("ascii") === "ftypheic") return true;
  return false;
}

function appendMultipart(parts, boundary, name, value, crlf = "\r\n") {
  parts.push(Buffer.from(`--${boundary}${crlf}Content-Disposition: form-data; name="${name}"${crlf}${crlf}${value}${crlf}`));
}

export const MODEL_REQUEST_ADAPTERS = Object.freeze({
  "gpt-image-2": { role: "generate", protocol: "grsai-gpt-image2", paramMap: { count: "n" } },
  "gpt-image2": { role: "generate", protocol: "openai-images-bytecat", paramMap: { count: "n" } },
  "velapi-images": { role: "generate", protocol: "velapi-images", paramMap: { count: "n" } },
  "openai.gpt-image": { role: "generate", protocol: "openai-images-bytecat", paramMap: { count: "n" } },
  "google.nano-banana": { role: "generate", protocol: "velapi-images", paramMap: { count: "n" } },
  "google.gemini-image": { role: "generate", protocol: "gemini-images", paramMap: {} },
  "volcengine.seedream": { role: "generate", protocol: "volcano-seedream", paramMap: { count: "n" } },
  "velapi.image": { role: "generate", protocol: "velapi-images", paramMap: { count: "n" } },
  image2: { role: "generate", protocol: "openai-images-sudocode", paramMap: { count: "n" } },
  "poyo-gpt-image2": { role: "generate", protocol: "poyo-gpt-image2", paramMap: { count: "n" } },
  "nano-banana-2": { role: "generate", protocol: "grsai-nano-banana", paramMap: { count: "n" } },
  "poyo-nano-banana-2": { role: "generate", protocol: "poyo-nano-banana2", paramMap: { count: "n" } },
  "nano-banana-pro": { role: "generate", protocol: "grsai-nano-banana", paramMap: { count: "n" } },
  "nano-banana-pro-vip": { role: "generate", protocol: "grsai-nano-banana", paramMap: { count: "n" } },
  "seedream-5.0-lite": { role: "generate", protocol: "volcano-seedream", paramMap: { count: "n" } },
  "seedream-5.0-pro": { role: "generate", protocol: "volcano-seedream", paramMap: { count: "n" } },
  "happyhorse-1.1-t2v": { role: "video-generate", protocol: "dashscope-happyhorse", paramMap: {} },
  "happyhorse-1.1-i2v": { role: "video-generate", protocol: "dashscope-happyhorse", paramMap: {} },
  "happyhorse-1.1-r2v": { role: "video-generate", protocol: "dashscope-happyhorse", paramMap: {} },
  "minimax-h3": { role: "video-generate", protocol: "walangx-video-generations", paramMap: {} },
  "happy-horse-1.1": { role: "video-generate", protocol: "walangx-video-generations", paramMap: {} },
  "seedance-2-fast": { role: "video-generate", protocol: "poyo-seedance", paramMap: {} },
  "seedance-2": { role: "video-generate", protocol: "xhhai-video-tasks", paramMap: {} },
  "gemini-3.1-pro": { role: "video-understanding", protocol: "grsai-video-understanding", paramMap: {} },
  "gemini-3.5-flash": { role: "video-understanding", protocol: "grsai-video-understanding", paramMap: {} },
  "qwen-3.7-plus": { role: "text", protocol: "openai-compatible-chat", paramMap: {} },
  "gpt-5.5-vision": { role: "vision", protocol: "openai-compatible-vision", paramMap: {} },
  "qwen-image-layered": {
    role: "segment",
    protocol: "qwen-layered-multipart",
    paramMap: { steps: "num_inference_steps", cfg: "true_cfg_scale", negativePrompt: "negative_prompt" },
  },
  "SAM3 图层分解": { role: "segment", protocol: "sam3-multipart", paramMap: {} },
  HunyuanOCR: { role: "ocr", protocol: "hunyuan-ocr-multipart", paramMap: {} },
});

export function getModelRequestAdapter(modelId = "") {
  return MODEL_REQUEST_ADAPTERS[String(modelId || "").trim()] || null;
}

export function getModelParamMap(modelId = "") {
  return { ...(getModelRequestAdapter(modelId)?.paramMap || {}) };
}

export function auditModelAdapterCoverage(modelStore = {}) {
  const configured = Object.entries(modelStore || {})
    .filter(([id, model]) => id && !id.startsWith("_") && model && model.active !== false && model.role)
    .map(([id, model]) => ({ id, role: model.role }));
  const missing = configured.filter(({ id, role }) => {
    const adapter = getModelRequestAdapter(id);
    return !adapter || adapter.role !== role;
  });
  return { configured, missing, covered: configured.length - missing.length };
}

function providerModelId(providerId = "") {
  const value = String(providerId || "");
  return value.startsWith("model:") ? value.slice(6) : "";
}

export function resolveGenerationAdapterId(logicalModelId, upstream = {}) {
  const protocol = String(upstream.protocol || upstream.presetId || '');
  if (protocol === 'gemini-images') return 'google.gemini-image';
  if (protocol === 'openai-images') return 'openai.gpt-image';
  if (protocol === 'velapi-images') return 'velapi-images';
  const explicit = [upstream.adapterId, upstream.modelId, providerModelId(upstream.providerId)]
    .map(value => String(value || "").trim())
    .find(value => getModelRequestAdapter(value)?.role === "generate");
  if (explicit) return explicit;

  if (upstream.template === "poyo-gpt-image2") return "poyo-gpt-image2";
  if (upstream.template === "poyo-nano-banana2") return "poyo-nano-banana-2";
  if (upstream.template === "grsai-generate") {
    const upstreamModel = String(upstream.model || "").toLowerCase();
    if (upstreamModel === "nano-banana-pro-vip") return "nano-banana-pro-vip";
    if (upstreamModel === "nano-banana-pro") return "nano-banana-pro";
    if (upstreamModel.includes("nano-banana-2")) return "nano-banana-2";
    return "gpt-image-2";
  }
  if (getModelRequestAdapter(logicalModelId)?.role === "generate") return logicalModelId;
  return "";
}

export function buildGenerationRequestForModel(modelId, canonical = {}, upstream = {}, refImages = []) {
  const adapter = getModelRequestAdapter(modelId);
  if (!adapter || adapter.role !== "generate") {
    throw new Error(`Missing generation adapter for model: ${modelId}`);
  }

  const prompt = String(canonical.prompt || "");
  const capability = upstream.capabilitySpec || upstream.capabilities
    ? effectiveCapabilities(upstream)
    : null;
  const declaredRatios = capability?.outputs?.ratio?.enabled !== false ? capability?.outputs?.ratio?.values : null;
  const ratio = normalizeRatio(canonical.ratio, Array.isArray(declaredRatios) && declaredRatios.length ? new Set(declaredRatios) : (modelId === "nano-banana-2" ? BANANA_2_RATIOS : COMMON_RATIOS));
  const resolution = namedResolution(canonical.resolution || canonical.size || "2K");
  const resolvedPixelSize = canonical.pixelSize || pixelSize(canonical.resolution || canonical.size || "2K", ratio);
  // 模型 ID 由渠道配置决定；分辨率参数不能改写模型名称或大小写。
  const model = upstream.model || modelId;
  const controls = capability?.controls || {};
  const controlEnabled = key => controls[key]?.enabled !== false;
  const quality = String(canonical.quality || "").trim().toLowerCase();
  const countMax = Number(capability?.outputs?.count?.max || 0);

  if (adapter.protocol === 'gemini-images') {
    if (Number(canonical.n ?? canonical.count ?? 1) !== 1) throw new Error('Gemini 原生图片每次请求仅支持一张图片');
    const backgroundConfig = geminiImageBackground(model, canonical.background);
    const output = resolveImageOutputFields('gemini-images', {
      background: backgroundConfig.background ? 'auto' : canonical.background,
      acceptSvg: canonical.acceptSvg === true,
    });
    const finalPrompt = withPromptHints(prompt, output.promptHints);
    const parts = [{ text: finalPrompt }, ...refImages.map(image => {
      const inline = typeof image === 'object' ? referenceBase64(image) : '';
      const value = inline ? `data:${image.mime || image.mimeType || 'image/png'};base64,${inline}` : referenceValue(image, { dataUrl: true });
      const match = value.match(/^data:(image\/[^;]+);base64,([\s\S]+)$/i);
      if (!match) throw new Error('Gemini 原生图片需要已读取的参考图字节');
      return { inlineData: { mimeType: match[1], data: match[2] } };
    })];
    const contents = [{ role: 'user', parts }];
    const imageConfig = { ...(ratio !== 'auto' ? { aspectRatio: ratio } : {}), imageSize: resolution, ...backgroundConfig };
    const generationConfig = { responseModalities: output.fields.responseModalities || ['TEXT', 'IMAGE'], imageConfig };
    const template = upstream.requestTemplate || {};
    const rendered = renderProtocolRequest({
      preset: { ...upstream, authMode: upstream.authMode || 'googleApiKey', requestTemplate: { ...template, dialect: undefined, path: upstream.requestPath || template.path || '/v1beta/models/$model:generateContent' } },
      endpoint: upstream.endpoint, apiKey: upstream.apiKey || '',
      unified: { model, prompt: finalPrompt, resolution, ratio, extra: { contents, generationConfig } },
    });
    return { adapterId: modelId, adapter, url: rendered.url, headers: rendered.headers, body: { contents, generationConfig, ...rendered.body } };
  }

  if (adapter.protocol === "poyo-gpt-image2" || adapter.protocol === "poyo-nano-banana2") {
    return { adapterId: modelId, adapter, transport: adapter.protocol };
  }

  if (adapter.protocol === "grsai-gpt-image2") {
    if (resolution !== "1K") {
      return {
        adapterId: modelId,
        adapter,
        unsupported: true,
        error: new Error(`GRSAI gpt-image-2 does not support requested ${resolution} resolution`),
      };
    }
    return {
      adapterId: modelId,
      adapter,
      url: endpointWithPath(upstream.endpoint, "/v1/api/generate"),
      headers: authHeaders(upstream),
      body: {
        model,
        prompt,
        images: referenceValues(refImages),
        aspectRatio: ratio,
        replyType: "json",
      },
    };
  }

  if (adapter.protocol === "grsai-nano-banana") {
    return {
      adapterId: modelId,
      adapter,
      url: endpointWithPath(upstream.endpoint, "/v1/api/generate"),
      headers: authHeaders(upstream),
      body: {
        model,
        prompt,
        images: referenceValues(refImages),
        aspectRatio: ratio,
        imageSize: resolution,
        replyType: "json",
      },
    };
  }

  if (adapter.protocol === "velapi-images") {
    // 模型级端口覆盖：只替换端口，body 结构仍由适配器按协议决定
    const portOverride = String(upstream.requestPath || "").trim();
    // 生成端口和编辑端口是两个不同的协议。后台配置通常只保存生成端口，
    // 带参考图时必须把同一路径规范化为 edits，不能把参考图请求发到 generations。
    const port = (fallback, operation = "generate") => {
      if (!portOverride) return fallback;
      if (operation === "edit") return portOverride.replace(/\/images\/generations(?=$|[?])/i, "/images/edits");
      return portOverride.replace(/\/images\/edits(?=$|[?])/i, "/images/generations");
    };
    const qualityValue = controlEnabled("quality") && ["auto", "low", "medium", "high"].includes(quality) ? quality : "";
    const outputFormat = controlEnabled("outputFormat") ? String(canonical.outputFormat || canonical.output_format || "").trim().toLowerCase() : "";
    const background = controlEnabled("background") ? String(canonical.background || "").trim().toLowerCase() : "";
    const compression = controlEnabled("outputCompression") && Number.isFinite(Number(canonical.outputCompression)) ? Math.max(0, Math.min(100, Number(canonical.outputCompression))) : null;
    const count = Math.max(1, Math.min(countMax || 8, Number.parseInt(canonical.n ?? canonical.count, 10) || 1));
    if (isVelApiNanoBananaModel(model)) {
      const images = referenceValues(refImages, { dataUrl: true });
      for (const image of images) {
        if (/^https?:\/\//i.test(image)) continue;
        if (!(/^data:image\//i.test(image) && isValidImageDataUrl(image))) {
          throw new Error("Reference images must use an absolute HTTP(S) URL or valid image base64 data");
        }
      }
      const content = images.length
        ? [
            { type: "text", text: prompt },
            ...images.map(image => ({ type: "image_url", image_url: { url: image } })),
          ]
        : prompt;
      const aspectRatio = velApiBananaAspectRatio(ratio);
      return {
        adapterId: modelId,
        adapter,
        url: endpointWithPath(upstream.endpoint, port("/v1/chat/completions")),
        headers: authHeaders(upstream),
        body: {
          model,
          messages: [{ role: "user", content }],
          stream: false,
          ...(aspectRatio ? { generationConfig: { aspectRatio } } : {}),
          ...(count > 1 ? { n: count } : {}),
        },
      };
    }
    if (refImages.length) {
      // velapi gpt-image2 系：带参考图必须走 /v1/images/edits(multipart image[]/image，base64 Blob)。
      // images/generations 不认参考图(400 请上传参考图)。image_url[] 也不被 velapi 接受(500 image is required)。
      const form = new FormData();
      form.append("model", model);
      form.append("prompt", prompt);
      form.append("size", resolvedPixelSize);
      if (qualityValue) form.append("quality", qualityValue);
      if (background) form.append("background", background);
      if (outputFormat) form.append("output_format", outputFormat);
      if (compression !== null) form.append("output_compression", String(compression));
      for (let index = 0; index < refImages.length; index++) {
        const image = refImages[index];
        const data = referenceValue(image, { dataUrl: true });
        const b64 = referenceBase64(image, data);
        if (!b64) continue; // velapi edits 不吃 URL，取不到字节就跳过(不再把链接当 base64)
        const mime = String(image?.mime || image?.type || "image/png");
        const bytes = Buffer.from(b64, "base64");
        if (!bytes.length) continue;
        form.append("image[]", new Blob([bytes], { type: mime }), image?.name || `image-${index + 1}.png`);
      }
      if (!form.has("image[]")) form.append("image[]", new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")], { type: "image/png" }), "ref.png");
      if (canonical.mask?.base64) {
        const mime = String(canonical.mask.mime || canonical.mask.type || "image/png");
        const mb = Buffer.from(String(canonical.mask.base64).replace(/^data:[^;]+;base64,/, ""), "base64");
        form.append("mask", new Blob([mb], { type: mime }), canonical.mask.name || "mask.png");
      }
      return {
        adapterId: modelId,
        adapter,
        url: endpointWithPath(upstream.endpoint, port("/v1/images/edits", "edit")),
        headers: authHeaders(upstream, ""),
        body: form,
      };
    }
    return {
      adapterId: modelId,
      adapter,
      url: endpointWithPath(upstream.endpoint, port("/v1/images/generations", "generate")),
      headers: authHeaders(upstream),
      body: {
        model,
        prompt,
        size: resolvedPixelSize,
        ...(qualityValue ? { quality: qualityValue } : {}),
        ...(background ? { background } : {}),
        ...(outputFormat ? { output_format: outputFormat } : {}),
        ...(compression !== null ? { output_compression: compression } : {}),
        n: count,
      },
    };
  }

  if (adapter.protocol === "openai-images-bytecat" || adapter.protocol === "openai-images-sudocode") {
    const openAiQuality = controlEnabled("quality") && ["auto", "low", "medium", "high"].includes(quality) ? quality : "";
    const openAiBackground = controlEnabled("background") ? String(canonical.background || "").trim().toLowerCase() : "";
    const openAiFormat = controlEnabled("outputFormat") ? String(canonical.outputFormat || canonical.output_format || "").trim().toLowerCase() : "";
    const openAiCompression = controlEnabled("outputCompression") && Number.isFinite(Number(canonical.outputCompression)) ? Math.max(0, Math.min(100, Number(canonical.outputCompression))) : null;
    const hasRef = refImages.length > 0;
    const configuredPath = String(upstream.requestPath || "").trim();
    const path = configuredPath
      ? (hasRef
        ? configuredPath.replace(/\/images\/generations(?=$|[?])/i, "/images/edits")
        : configuredPath.replace(/\/images\/edits(?=$|[?])/i, "/images/generations"))
      : (hasRef ? "/v1/images/edits" : "/v1/images/generations");
    if (hasRef) {
      const form = new FormData();
      form.append("model", model);
      form.append("prompt", prompt);
      for (let index = 0; index < refImages.length; index++) {
        const image = refImages[index];
        const data = referenceValue(image, { dataUrl: true });
        const b64 = referenceBase64(image, data);
        if (!b64) {
          // 只拿到链接时按 URL 提交；上游若不接受链接会明确报错，好过提交无效字节
          if (/^https?:\/\//i.test(data)) form.append("image_url[]", data);
          continue;
        }
        const mime = String(image?.mime || image?.type || "image/png");
        const bytes = Buffer.from(b64, "base64");
        if (!bytes.length) continue;
        form.append("image[]", new Blob([bytes], { type: mime }), image?.name || `image-${index + 1}.png`);
      }
      form.append("size", resolvedPixelSize);
      if (openAiQuality) form.append("quality", openAiQuality);
      if (openAiBackground) form.append("background", openAiBackground);
      if (openAiFormat) form.append("output_format", openAiFormat);
      if (openAiCompression !== null) form.append("output_compression", String(openAiCompression));
      return {
        adapterId: modelId,
        adapter,
        url: endpointWithPath(upstream.endpoint, path),
        headers: authHeaders(upstream, ""),
        body: form,
      };
    }
    return {
      adapterId: modelId,
      adapter,
      url: endpointWithPath(upstream.endpoint, path),
      headers: authHeaders(upstream),
      body: {
         model,
         prompt,
         size: resolvedPixelSize,
         ...(openAiQuality ? { quality: openAiQuality } : {}),
         ...(openAiBackground ? { background: openAiBackground } : {}),
         ...(openAiFormat ? { output_format: openAiFormat } : {}),
         ...(openAiCompression !== null ? { output_compression: openAiCompression } : {}),
         n: Math.max(1, Math.min(countMax || 1, Number.parseInt(canonical.n ?? canonical.count, 10) || 1)),
       },
    };
  }

  if (adapter.protocol === "volcano-seedream") {
    if (resolution === "1K") {
      return {
        adapterId: modelId,
        adapter,
        unsupported: true,
        error: new Error("Seedream 5.0 does not support 1K; choose 2K, 3K or 4K"),
      };
    }
    const images = referenceValues(refImages, { dataUrl: true }).slice(0, 10);
    const seedreamSize = ratio === "auto" || ratio === "1:1"
      ? resolution.toLowerCase()
      : (SEEDREAM_PIXEL_SIZES[resolution]?.[ratio] || resolvedPixelSize);
    const body = {
      model,
      prompt,
      size: seedreamSize,
      output_format: canonical.outputFormat || "png",
      response_format: "url",
      watermark: false,
    };
    if (images.length) body.image = images.length === 1 ? images[0] : images;
    return {
      adapterId: modelId,
      adapter,
      url: arkImageEndpoint(upstream.endpoint),
      headers: authHeaders(upstream),
      body,
    };
  }

  throw new Error(`Unsupported generation adapter protocol: ${adapter.protocol}`);
}

function imageItem(item) {
  if (!item) return null;
  if (typeof item === "string") return { url: item };
  if (item.url) return { url: item.url };
  if (item.image) return { url: item.image };
  if (item.b64_json) return { url: `data:image/png;base64,${item.b64_json}` };
  return null;
}

function responseImageItem(item) {
  const direct = imageItem(item);
  if (direct) return direct;
  const text = String(item?.text || "").trim();
  const markdownImage = text.match(/!\[[^\]]*\]\((data:image\/[^)\s]+|https?:\/\/[^\s)\]]+)\)/i);
  const value = String(item?.image_url || item?.data || item?.image_base64 || item?.result || markdownImage?.[1] || "").trim();
  if (!value) return null;
  return { url: /^(?:https?:\/\/|data:image\/)/i.test(value) ? value : `data:image/png;base64,${value}` };
}

function velApiResponseImages(payload = {}) {
  const output = Array.isArray(payload.output) ? payload.output : [];
  return output.flatMap(item => {
    const content = Array.isArray(item?.content) ? item.content : [];
    return [item, ...content];
  }).filter(item => item?.type === "output_image" || item?.type === "image_generation_call" || item?.type === "output_text")
    .map(responseImageItem)
    .filter(Boolean);
}

function velApiChatImages(payload = {}) {
  const choices = Array.isArray(payload.choices) ? payload.choices : [];
  return choices.flatMap(choice => {
    const content = choice?.message?.content;
    return Array.isArray(content) ? content : [{ text: content }];
  }).map(responseImageItem).filter(Boolean);
}

export function extractGenerationImagesForModel(modelId, payload = {}) {
  const protocol = getModelRequestAdapter(modelId)?.protocol || "";
  if (protocol === 'gemini-images') return (payload.candidates || []).flatMap(candidate => candidate.content?.parts || []).map(part => {
    const inline = part.inlineData || part.inline_data;
    return inline?.data && /^image\//i.test(inline.mimeType || inline.mime_type || '') ? { url: `data:${inline.mimeType || inline.mime_type};base64,${inline.data}` } : null;
  }).filter(Boolean);
  let values = [];
  if (protocol.startsWith("grsai-")) values = payload.results || [];
  else if (protocol === "velapi-images" && Array.isArray(payload.choices)) return velApiChatImages(payload);
  else if (protocol === "velapi-images" && Array.isArray(payload.output)) return velApiResponseImages(payload);
  else if (protocol.startsWith("openai-images-") || protocol === "velapi-images" || protocol === "volcano-seedream") values = payload.data || [];
  return (Array.isArray(values) ? values : [values]).map(imageItem).filter(Boolean);
}

export function buildChatRequestForModel(modelId, { upstream = {}, prompt = "", refImages = [], maxTokens = 4096 } = {}) {
  const adapter = getModelRequestAdapter(modelId);
  if (!adapter || !["text", "vision"].includes(adapter.role)) throw new Error(`Missing chat adapter for model: ${modelId}`);
  const content = referenceValues(refImages, { dataUrl: true }).map(url => ({ type: "image_url", image_url: { url } }));
  content.push({ type: "text", text: String(prompt || "") });
  const endpoint = /\/chat\/completions$/i.test(String(upstream.endpoint || ""))
    ? String(upstream.endpoint)
    : endpointWithPath(upstream.endpoint, "/v1/chat/completions");
  return {
    adapterId: modelId,
    adapter,
    url: endpoint,
    headers: authHeaders(upstream),
    body: {
      model: upstream.model || modelId,
      messages: [{ role: "user", content: content.length === 1 ? content[0].text : content }],
      max_tokens: maxTokens,
    },
  };
}

export function buildQwenLayeredRequest({ upstream = {}, imageBuffer, prompt, negativePrompt, layers, steps, cfg, seed }) {
  const boundary = `----QwenLayerBoundary${Math.random().toString(36).slice(2)}`;
  const crlf = "\r\n";
  const parts = [];
  appendMultipart(parts, boundary, "model", upstream.model || "Qwen-Image-Layered", crlf);
  appendMultipart(parts, boundary, "prompt", prompt, crlf);
  appendMultipart(parts, boundary, "layers", layers, crlf);
  appendMultipart(parts, boundary, "num_inference_steps", steps, crlf);
  appendMultipart(parts, boundary, "true_cfg_scale", cfg, crlf);
  appendMultipart(parts, boundary, "negative_prompt", negativePrompt, crlf);
  appendMultipart(parts, boundary, "seed", seed, crlf);
  parts.push(Buffer.from(`--${boundary}${crlf}Content-Disposition: form-data; name="image"; filename="input.png"${crlf}Content-Type: image/png${crlf}${crlf}`));
  parts.push(imageBuffer);
  parts.push(Buffer.from(`${crlf}--${boundary}--${crlf}`));
  return {
    adapterId: "qwen-image-layered",
    url: upstream.endpoint,
    headers: { Authorization: `Bearer ${upstream.apiKey || ""}`, "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat(parts),
  };
}

export function buildSam3Request({ upstream = {}, imageBuffer, prompt }) {
  const boundary = `----Sam3Boundary${Math.random().toString(36).slice(2)}`;
  const crlf = "\r\n";
  const parts = [];
  appendMultipart(parts, boundary, "model", upstream.model || "sam3", crlf);
  appendMultipart(parts, boundary, "prompt", String(prompt || "").replace(/\n/g, " ").trim(), crlf);
  parts.push(Buffer.from(`--${boundary}${crlf}Content-Disposition: form-data; name="image"; filename="input.jpg"${crlf}Content-Type: image/jpeg${crlf}${crlf}`));
  parts.push(imageBuffer);
  parts.push(Buffer.from(`${crlf}--${boundary}--${crlf}`));
  return {
    adapterId: "SAM3 图层分解",
    url: upstream.endpoint,
    headers: { Authorization: `Bearer ${upstream.apiKey || ""}`, "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat(parts),
  };
}

export function buildHunyuanOcrRequest({ upstream = {}, imageBuffer, mime = "image/png" }) {
  const boundary = `----HunyuanOcrBoundary${Math.random().toString(36).slice(2)}`;
  const crlf = "\r\n";
  const parts = [];
  appendMultipart(parts, boundary, "model", upstream.model || "HunyuanOCR", crlf);
  parts.push(Buffer.from(`--${boundary}${crlf}Content-Disposition: form-data; name="image"; filename="input.png"${crlf}Content-Type: ${mime}${crlf}${crlf}`));
  parts.push(imageBuffer);
  parts.push(Buffer.from(`${crlf}--${boundary}--${crlf}`));
  return {
    adapterId: "HunyuanOCR",
    url: upstream.endpoint,
    headers: { Authorization: `Bearer ${upstream.apiKey || ""}`, "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat(parts),
  };
}
