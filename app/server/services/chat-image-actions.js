import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

export const CHAT_IMAGE_ACTION_TTL_MS = 30 * 60 * 1000;
export const CHAT_IMAGE_ACTION_HISTORY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_IMAGES = 10;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
// 持久资产（已上传到认证媒体/OSS 的引用）只携带 assetId/URL，不落入请求体与草稿 JSON，
// 因此允许更大的源图；上游生成仍按 URL 读取。上限仅用于防止无意义的大文件进入生成流程。
const MAX_DURABLE_IMAGE_BYTES = 24 * 1024 * 1024;
const MAX_DURABLE_TOTAL_BYTES = 50 * 1024 * 1024;

const DURABLE_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

function actionFileName(userId) {
  return createHash("sha256").update(String(userId || "")).digest("hex").slice(0, 32) + ".json";
}

function atomicWrite(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, file);
}

function normalizeImage(image, index, { userId = "", resolveAssetImage } = {}) {
  // 持久资产引用：{ assetId, url, name, type } —— 服务端必须校验资产属于当前用户。
  if (image && typeof image === "object") {
    const assetId = String(image.assetId || "").trim();
    const rawUrl = String(image.url || image.originalUrl || "").trim();
    if (!assetId && /^https?:\/\//i.test(rawUrl)) {
      return {
        url: rawUrl,
        originalUrl: rawUrl,
        previewUrl: rawUrl,
        name: String(image.name || `图${index + 1}`).slice(0, 120) || `图${index + 1}`,
        mimeType: String(image.mimeType || image.mime || "image/jpeg").toLowerCase(),
        type: index === 0 ? "reference" : "product",
        bytes: 0,
        durable: true,
        external: true,
      };
    }
    if (!assetId && !/^\/api\/canvas\/images\//.test(rawUrl)) {
      throw new Error(`图${index + 1}引用无效`);
    }
    const resolved = resolveAssetImage ? resolveAssetImage(userId, { assetId, url: rawUrl }) : null;
    if (!resolved || !resolved.ok) {
      throw new Error(`图${index + 1}：${resolved?.reason || "图片引用无效"}`);
    }
    const mimeType = String(resolved.mimeType || "").toLowerCase();
    if (!DURABLE_IMAGE_MIME_TYPES.has(mimeType)) throw new Error(`图${index + 1}不是受支持的图片格式`);
    const bytes = Number(resolved.bytes) || 0;
    if (!bytes || bytes > MAX_DURABLE_IMAGE_BYTES) throw new Error(`图${index + 1}超过大小限制`);
    return {
      assetId,
      url: resolved.url || rawUrl,
      previewUrl: resolved.previewUrl || "",
      originalUrl: resolved.originalUrl || resolved.url || rawUrl,
      name: String(image.name || `图${index + 1}`).slice(0, 120) || `图${index + 1}`,
      mimeType,
      type: index === 0 ? "reference" : "product",
      bytes,
      durable: true,
    };
  }
  const source = String(image || "");
  const match = source.match(/^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\r\n]+)$/i);
  if (!match) throw new Error(`图${index + 1}不是有效图片`);
  const base64 = match[2].replace(/\s+/g, "");
  const bytes = Buffer.byteLength(base64, "base64");
  if (!bytes || bytes > MAX_IMAGE_BYTES) throw new Error(`图${index + 1}超过大小限制`);
  return {
    base64,
    mimeType: match[1].toLowerCase(),
    name: `图${index + 1}`,
    type: index === 0 ? "reference" : "product",
    bytes,
    durable: false,
  };
}

export function isChatImageEditDraft(message, imageCount = 0) {
  if (Number(imageCount) < 1) return false;
  return /替换|换成|改为|改成|融图|合成|编辑|把图|帮我.*(?:做|改|换)|图\s*[一1].*图\s*[二2]|字体|字号|文字|文案|放大|变大|缩小/i.test(String(message || ""));
}

// 对话框内文生图：没有附图，用户明确要求「生成/画/做一张……图」。
// 疑问句（怎么、如何、能不能、可以吗…）与能力咨询不触发，交给聊天模型回答。
export function isChatImageGenerateRequest(message, imageCount = 0) {
  if (Number(imageCount) > 0) return false;
  const text = String(message || "").trim();
  if (text.length < 4 || text.length > 2000) return false;
  if (/怎么|怎样|如何|为什么|能不能|可不可以|是否|有没有|在哪|哪里|教程|教我|介绍|支持吗|吗\s*[？?]?\s*$|[？?]\s*$/.test(text)) return false;
  // “生成一张……场景”可以省略“图片”，仍然是明确的出图请求。
  const sceneRequest = text.match(/^(?:请\s*)?(?:帮我|给我)?\s*(?:生成|绘制|制作|画|做|创作|设计)\s*(?:[一二两三四五六七八九十]|\d{1,2})?\s*[张幅]\s*(.+)/u);
  if (sceneRequest && /场景|画面|视觉|静物|构图/.test(sceneRequest[1])
    && !/代码|脚本|程序|文案|文章|故事|小说|提示词|描述稿|介绍|分析|视频|动画|表格|图表|清单/.test(sceneRequest[1])) return true;
  // 完整的视觉规格是一个新任务；其中的 logo、文字或模型名不是旧图的修改指令。
  const visualType = /(?:^|\n)\s*type\s*:\s*[^\n]*(?:mockup|poster|illustration|photograph|portrait|wallpaper|image|scene|render)\b/i.test(text);
  const visualFields = [...text.matchAll(/(?:^|\n)\s*(subject|background|composition|lighting|style|palette|logo|text_elements|sample_images|icons|aspect_ratio|resolution)\s*:/gi)].map(match => match[1].toLowerCase());
  if (visualType && new Set(visualFields).size >= 2) return true;
  if (/^(?:please\s+)?(?:generate|draw|create|render|design)\s+(?:an?\s+|\d+\s+)?[^\n]{0,100}\b(?:image|picture|poster|illustration|portrait|mockup|wallpaper|logo)\b/i.test(text)) return true;
  // 用户常直接说“生成一个美女/人物”，省略“图片”；仍排除代码、文案等非图片任务。
  if (/^(?:请|帮我|给我)?\s*(?:生成|画|绘制|制作|做|创作|设计)\s*(?:一|1|两|二|2|三|3|四|4)?\s*[个位名只条]?/.test(text)
    && /美女|帅哥|女孩|男孩|女士|女性|男性|人物|角色|模特|风景|肖像|卡通|动漫|插画/.test(text)
    && !/代码|脚本|程序|文案|文章|故事|小说|提示词|描述|介绍|分析|视频/.test(text)) return true;
  return /(?:生成|画|绘制|绘画|制作|做|出|来|创作|设计)\s*(?:一|1|两|二|2|三|3|四|4|五|5)?\s*[张幅个套组]?[^，。！!？?\n]{0,40}(?:图片?|图像|海报|插画|主图|场景图|效果图|照片|头像|壁纸|logo|详情页)|文生图|帮我画|给我画|^(?:请)?画一?[张幅个只条匹头座辆棵朵]/i.test(text);
}

export function inferChatImageActionMode(message, imageCount = 0) {
  if (Number(imageCount) < 2) return "edit";
  return /多图|融合|融图|合成|组合|拼合|替换|换成|把图|图\s*[一1].*图\s*[二2]|产品.*(?:替换|换)/i.test(String(message || ""))
    ? "fusion"
    : "edit";
}

export function hasChatImageActionDetails(message) {
  return /替换|换成|改为|改成|融入|融合|融图|多图|合成|保留|去掉|删除|移动|增加|减少|背景|产品|主体|文字|文案|字体|字号|放大|变大|缩小|logo/i.test(String(message || ""));
}

export function isChatImageActionConfirmation(message) {
  return /^(确认|确认执行|执行任务|开始生成|同意执行|生成|确认生成|好的?，?生成)[。！!\s]*$/i.test(String(message || "").trim());
}

export function isChatImageActionCancellation(message) {
  return /^(取消|取消任务|不要了|停止执行)$/i.test(String(message || "").trim());
}

export function isChatImageActionRetry(message) {
  return /^(重试|重新生成|再次生成|再试一次)$/i.test(String(message || "").trim());
}

export function isChatImageActionControl(message) {
  return isChatImageActionConfirmation(message)
    || isChatImageActionCancellation(message)
    || isChatImageActionRetry(message);
}

export function isChatImageActionRevision(message) {
  const text = String(message || "").trim();
  if (!text || text.length > 240 || /[\r\n]/.test(text)) return false;
  // 没有 actionId 时只接受明确续改指令或纯参数，不能靠正文中碰巧出现的词关联旧任务。
  if (/^(?:请|帮我)?\s*(?:改成|改为|修改|换成|替换|把(?:这张|这幅|图|背景|产品|主体|文字)|去掉|删除|增加|减少|保留|保持|放大|缩小|调整|补充(?:要求)?[：:]|change\b|replace\b|remove\b|keep\b|adjust\b)/i.test(text)) return true;
  return /^(?:(?:需要|用|使用|模型|比例|尺寸|分辨率|数量|改成|改为)\s*[：:]?\s*|(?:1\s*k|2\s*k|4\s*k|21:9|16:9|9:16|1:1|2:3|3:2|4:3|3:4|4:5|5:4|[1-5]\s*张|(?:nano[-\s]?)?banana(?:[-\s]?(?:2|pro))?|seedream[-\w.]*|gpt[-\s]?image[-\w.]*)|[，,、。！!\s])+$/i.test(text)
    && /\d|banana|seedream|gpt[-\s]?image/i.test(text);
}

export const CHAT_IMAGE_RATIOS = Object.freeze(["auto", "1:1", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9", "4:5", "5:4", "21:9"]);
export const CHAT_IMAGE_RESOLUTIONS = Object.freeze(["1K", "2K", "4K"]);

export function inferChatImageActionOptions(message, action = {}) {
  const text = String(message || "");
  const seedreamFusion = String(action?.modelId || "").trim() === "seedream-5.0-pro";
  const requestedResolution = /4\s*k/i.test(text) ? "4K"
    : /3\s*k/i.test(text) ? "3K"
      : /2\s*k/i.test(text) ? "2K"
        : /1\s*k/i.test(text) ? "1K" : "";
  const resolution = seedreamFusion
    ? (requestedResolution === "4K" || requestedResolution === "3K" ? requestedResolution : "2K")
    : (requestedResolution || "1K");
  const ratio = text.match(/(?:比例|尺寸)?\s*(21:9|16:9|9:16|1:1|2:3|3:2|4:3|3:4|4:5|5:4)/i)?.[1] || "auto";
  const requestedCount = Number(text.match(/([1-5])\s*张/)?.[1] || 1);
  const inferred = { resolution, ratio, count: Math.max(1, Math.min(5, requestedCount)) };
  const chosen = action?.options && typeof action.options === "object" ? action.options : {};
  return {
    resolution: CHAT_IMAGE_RESOLUTIONS.includes(chosen.resolution) ? chosen.resolution : inferred.resolution,
    ratio: CHAT_IMAGE_RATIOS.includes(chosen.ratio) ? chosen.ratio : inferred.ratio,
    count: action?.editSelection?.annotations?.length ? 1 : (Number.isInteger(chosen.count) && chosen.count >= 1 && chosen.count <= 4 ? chosen.count : inferred.count),
  };
}

export const CHAT_IMAGE_GENERATE_DEFAULT_MODEL = "nano-banana-2";

function buildChatTextToImageRequest(action) {
  const options = inferChatImageActionOptions(action?.prompt, action);
  return {
    modelId: action?.modelId || CHAT_IMAGE_GENERATE_DEFAULT_MODEL,
    prompt: String(action?.prompt || "").trim(),
    resolution: options.resolution,
    ratio: options.ratio,
    count: options.count,
    n: options.count,
    idempotencyKey: String(action?.id || ""),
    _taskId: `chat_gen_${Date.now().toString(36)}_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
  };
}

export function buildChatImageGenerationRequest(action) {
  if (action?.mode === "generate") return buildChatTextToImageRequest(action);
  const options = inferChatImageActionOptions(action?.prompt, action);
  const references = (action?.images || []).map((image, index) => image.durable
    ? {
      url: image.url || image.originalUrl || "",
      id: image.assetId || "",
      name: image.name || `图${index + 1}`,
      type: image.type || (index === 0 ? "reference" : "product"),
      assetId: image.assetId || "",
    }
    : {
      base64: image.base64,
      name: image.name || `图${index + 1}`,
      type: index === 0 ? "reference" : "product",
    });
  const singleImage = references.length === 1;
  return {
    modelId: action?.modelId || (action?.mode === "fusion" ? "gpt-image-2.5-c" : "nano-banana-2"),
    prompt: [
      "执行已由用户明确确认的电商参考图生成任务。",
      singleImage
        ? "以图一为唯一原始底图，只修改用户明确要求的内容；未提及区域保持原构图、背景、机位、光线、文字与整体视觉风格。"
        : "以图一为原始底图，保持其构图、背景、机位、光线和整体视觉风格。",
      singleImage
        ? "严格保持原图中产品、包装、Logo、可读文字、图案、比例和材质，除非用户明确要求修改。"
        : "图二及后续产品图是产品外观的唯一依据；严格保持包装结构、颜色、Logo位置、可读文字、图案、比例和真实材质，不得臆造品牌信息或参数。",
      singleImage ? "编辑结果必须与原图保持一致的排版、透视、阴影、景深和环境色。" : "替换后必须统一透视、尺度、接触阴影、反射、景深和环境色溢出，使产品真实存在于图一场景中。",
      `用户任务：${String(action?.prompt || "").trim()}`,
    ].join("\n"),
    resolution: options.resolution,
    ratio: options.ratio,
    count: options.count,
    n: options.count,
    referenceMode: true,
    referenceImages: references,
    images: references.map(image => image.base64 || image.url || ""),
    idempotencyKey: String(action?.id || ""),
    _taskId: `chat_edit_${Date.now().toString(36)}_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
  };
}

// 提交成功动作的前端绑定元数据：taskId/jobId/idempotencyKey 均可在 jobs 与 gen-cache 中查询。
export function chatImageSubmittedMetadata(action, submitted = {}, inferred = {}) {
  return {
    ...chatImageActionPreview(action, { status: "submitted" }),
    id: action?.id || "",
    status: "submitted",
    source: "chat-image-action",
    taskId: String(submitted.taskId || ""),
    jobId: String(submitted.jobId || ""),
    idempotencyKey: String(action?.id || ""),
    modelId: submitted.modelId || action?.modelId || (action?.mode === "fusion" ? "gpt-image-2.5-c" : "nano-banana-2"),
    type: action?.type || "ecommerce_image_edit",
    ratio: inferred.ratio || "auto",
    resolution: inferred.resolution || "1K",
    count: Math.max(1, Number(inferred.count || 1)),
    actionId: action?.id || "",
    mode: action?.mode || "edit",
    assetIds: (action?.images || []).map(image => image.assetId).filter(Boolean),
  };
}

export function chatImageActionPreview(action, overrides = {}) {
  if (!action) return null;
  const options = inferChatImageActionOptions(action.prompt, action);
  return {
    id: action.id || "",
    type: action.type || "ecommerce_image_edit",
    source: "chat-image-action",
    status: overrides.status || (action.status === "ready" ? "confirmation_required" : action.status),
    // 重复确认与历史读取也必须返回原任务的轮询标识；同步编辑可由动作幂等键读取已有 job。
    taskId: String(action.taskId || (action.status === 'submitted' && action.jobId ? action.id : '') || ''),
    jobId: String(action.jobId || ''),
    mode: action.mode || "edit",
    title: action.mode === "generate" ? "文字生图任务" : action.mode === "fusion" ? "多图参考生成任务" : ((action.images || []).length === 1 ? "图片编辑任务" : "参考图生成任务"),
    instruction: String(action.prompt || "").trim(),
    modelId: action.modelId || (action.mode === "fusion" ? "gpt-image-2.5-c" : "nano-banana-2"),
    editable: action.status === "ready" && (!overrides.status || overrides.status === "confirmation_required"),
    modelLabel: String(overrides.modelLabel || ""),
    modelChoices: Array.isArray(overrides.modelChoices) ? overrides.modelChoices : [],
    modelUnavailable: Boolean(overrides.modelUnavailable),
    ratioChoices: overrides.ratioChoices || CHAT_IMAGE_RATIOS,
    resolutionChoices: overrides.resolutionChoices || CHAT_IMAGE_RESOLUTIONS,
    countChoices: overrides.countChoices || (action.editSelection?.annotations?.length ? [1] : [1, 2, 3, 4]),
    configurationError: String(overrides.configurationError || ''),
    ratio: options.ratio,
    resolution: options.resolution,
    count: options.count,
    inputs: (action.images || []).map((image, index) => ({
      label: `图${["一", "二", "三", "四", "五"][index] || index + 1}`,
      role: index === 0 ? ((action.images || []).length === 1 ? "待编辑图片" : "待编辑底图") : "产品参考",
      name: String(image.name || `图${index + 1}`).slice(0, 120),
      previewUrl: image.previewUrl || image.url || "",
      url: image.url || image.originalUrl || "",
      assetId: image.assetId || "",

    })),
    billingText: "按当前定价或免费次数结算",
    expiresAt: action.expiresAt || null,
    // 局部编辑框选：把选区摘要透出给前端任务卡（不含底图像素）
    ...(action.editSelection?.annotations?.length ? {
      localEdit: {
        regionCount: action.editSelection.annotations.length,
        selectionMode: action.editSelection.selectionMode || "local",
        feather: Number(action.editSelection.feather) || 0,
        regions: action.editSelection.annotations.map(item => ({
          label: item.label,
          type: item.type,
          imageIndex: item.imageIndex,
          instruction: item.instruction || "",
          bounds: item.bounds,
        })),
      },
    } : {}),
    ...(overrides.error ? { error: String(overrides.error) } : {}),
  };
}

export function formatChatImageAction(action) {
  if (action?.mode === "generate") {
    return "已根据你的描述准备好图片生成任务，直接在这个对话框里生成，不会创建画布节点。可点击卡片「确认生成」，或回复“生成”；想改比例、数量、画面细节，直接告诉我即可。回复“取消”放弃。";
  }
  if (!action?.prompt) {
    return "我已暂存这组图片。请先说明本次要修改的具体内容，例如：把图一的瓶子替换为图二产品，并保持图一背景和光影。说明完成后，我会列出任务内容，再等你确认执行。";
  }
  if (action.mode === "fusion") {
    return "已准备好多图参考生成任务。确认后只会在当前对话中提交，结果保存到共享素材资产库；不会自动创建或修改画布。回复“确认”执行或回复“取消”放弃。";
  }
  return `请确认以下参考图生成任务。可直接点击卡片操作，也可回复“确认”执行或回复“取消”放弃。`;
}

export function createChatImageActionStore(dataDir, { now = () => Date.now(), resolveAssetImage } = {}) {
  const root = join(dataDir, "chat-image-actions");
  const fileFor = userId => join(root, actionFileName(userId));
  const historyFileFor = (userId, actionId) => join(root, "history", actionFileName(userId), `${actionFileName(actionId)}.json`);

  function write(action, { current = true } = {}) {
    if (!action?.userId || !action?.id) return null;
    if (current) atomicWrite(fileFor(action.userId), action);
    atomicWrite(historyFileFor(action.userId, action.id), action);
    return action;
  }

  function remove(userId) {
    try { fs.unlinkSync(fileFor(userId)); } catch {}
  }

  function get(userId, actionId = "", { cleanupExpired = true } = {}) {
    const file = actionId ? historyFileFor(userId, actionId) : fileFor(userId);
    try {
      const action = JSON.parse(fs.readFileSync(file, "utf8"));
      if (action.userId !== String(userId) || (actionId && action.id !== String(actionId))) return null;
      if (Number(action.expiresAt || 0) <= now()) {
        if (cleanupExpired) {
          if (!actionId) remove(userId);
          else try { fs.unlinkSync(file); } catch {}
        }
        return null;
      }
      return action;
    } catch {
      return null;
    }
  }

  function saveDraft(userId, { message, images, editSelection = null, ready = false, modelId = "" }) {
    const normalized = (images || []).slice(0, MAX_IMAGES).map((image, index) => normalizeImage(image, index, { userId, resolveAssetImage }));
    if (normalized.length < 1) throw new Error("图片编辑至少需要一张图片");
    const maxTotal = normalized.some(image => image.durable) ? MAX_DURABLE_TOTAL_BYTES : MAX_TOTAL_BYTES;
    const totalBytes = normalized.reduce((sum, image) => sum + image.bytes, 0);
    if (totalBytes > maxTotal) throw new Error("图片总大小超过限制");
    const timestamp = now();
    // 结构化选区（局部编辑框选）本身就是明确的任务意图，不必再靠关键词判断是否有细节
    const trimmed = String(message || "").trim().slice(0, 2000);
    const prompt = (hasChatImageActionDetails(message) || (ready && trimmed)) ? trimmed : "";
    const mode = inferChatImageActionMode(prompt || message, normalized.length);
    const action = {
      id: `chat_action_${timestamp.toString(36)}_${randomUUID().replace(/-/g, "").slice(0, 8)}`,
      userId: String(userId),
      type: "ecommerce_image_edit",
      mode,
      status: prompt ? "ready" : "awaiting_details",
      prompt,
      modelId: String(modelId || (mode === "fusion" ? "gpt-image-2.5-c" : "nano-banana-2")),
      images: normalized,
      editSelection: editSelection || null,
      createdAt: timestamp,
      updatedAt: timestamp,
      expiresAt: timestamp + CHAT_IMAGE_ACTION_TTL_MS,
      attemptId: `chat_attempt_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
    };
    return write(action);
  }

  function saveGenerateDraft(userId, { message, modelId = "" }) {
    const prompt = String(message || "").trim().slice(0, 2000);
    if (!prompt) throw new Error("请先描述要生成的画面");
    const timestamp = now();
    return write({
      id: `chat_action_${timestamp.toString(36)}_${randomUUID().replace(/-/g, "").slice(0, 8)}`,
      userId: String(userId),
      type: "ecommerce_image_generate",
      mode: "generate",
      status: "ready",
      prompt,
      modelId: String(modelId || CHAT_IMAGE_GENERATE_DEFAULT_MODEL),
      images: [],
      editSelection: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      expiresAt: timestamp + CHAT_IMAGE_ACTION_TTL_MS,
      attemptId: `chat_attempt_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
    });
  }

  // 所有待确认图片任务均可修改配置；已提交、取消、过期的任务保持不可修改。
  function setOptions(userId, actionId, { modelId, ratio, resolution, count } = {}) {
    const action = get(userId, actionId);
    if (!action || !["generate", "edit", "fusion"].includes(action.mode) || action.status !== "ready") return null;
    const options = { ...(action.options || {}) };
    if (ratio !== undefined) options.ratio = ratio;
    if (resolution !== undefined) options.resolution = resolution;
    if (count !== undefined) options.count = count;
    return write({
      ...action,
      ...(modelId ? { modelId: String(modelId) } : {}),
      options,
      updatedAt: now(),
      expiresAt: now() + CHAT_IMAGE_ACTION_TTL_MS,
    }, { current: get(userId)?.id === action.id });
  }

  function updateDetails(userId, message, actionId = "") {
    const action = get(userId, actionId);
    if (!action || !["ready", "awaiting_details"].includes(action.status)) return null;
    const current = get(userId)?.id === action.id;
    const revision = String(message || "").trim().slice(0, 2000);
    if (!revision) return action;
    if (action.mode === "generate") {
      // 文生图的补充要求累加到原描述；新说的比例 / 分辨率 / 数量覆盖卡片上之前手动选的值
      const spoken = inferChatImageActionOptions(revision);
      const options = { ...(action.options || {}) };
      const spokenRatio = revision.match(/(21:9|16:9|9:16|1:1|2:3|3:2|4:3|3:4|4:5|5:4)/)?.[1];
      if (spokenRatio) options.ratio = spokenRatio;
      if (/[1-4]\s*k/i.test(revision) && CHAT_IMAGE_RESOLUTIONS.includes(spoken.resolution)) options.resolution = spoken.resolution;
      if (/[1-5]\s*张/.test(revision) && spoken.count <= 4) options.count = spoken.count;
      return write({
        ...action,
        options,
        prompt: `${action.prompt}\n补充要求：${revision}`.slice(0, 2000),
        status: "ready",
        updatedAt: now(),
        expiresAt: now() + CHAT_IMAGE_ACTION_TTL_MS,
      }, { current });
    }
    const parameterOnly = /^(?:需要[，,、\s]*)?(?:用|使用|模型)?\s*(?:banana\s*2|nano[-\s]?banana[-\s]?2|seedream[^，,。]*|gpt.?image[^，,。]*)[。！!\s]*$/i.test(revision);
    const prompt = parameterOnly && action.prompt
      ? `${action.prompt}\n模型要求：${revision}`.slice(0, 2000)
      : revision;
    const mode = inferChatImageActionMode(prompt, (action.images || []).length);
    const next = {
      ...action,
      prompt,
      mode,
      modelId: mode === "fusion" ? "gpt-image-2.5-c" : (/banana\s*2|nano[-\s]?banana[-\s]?2/i.test(revision) ? "nano-banana-2" : action.modelId),
      status: "ready",
      updatedAt: now(),
      expiresAt: now() + CHAT_IMAGE_ACTION_TTL_MS,
    };
    return write(next, { current });
  }

  function claim(userId, actionId = "") {
    const action = get(userId, actionId);
    if (!action || action.status !== "ready" || !action.prompt) return null;
    const next = { ...action, status: "submitting", updatedAt: now() };
    return write(next);
  }

  function restore(action) {
    if (!action?.userId) return null;
    const next = { ...action, status: "ready", updatedAt: now(), expiresAt: now() + CHAT_IMAGE_ACTION_TTL_MS };
    return write(next);
  }

  function markSubmitted(action, submitted = {}) {
    if (!action?.userId || !action?.id) return null;
    const timestamp = now();
    const next = {
      ...action,
      status: "submitted",
      modelId: String(submitted.modelId || action.modelId || ""),
      options: { ...inferChatImageActionOptions(action.prompt, action), ...Object.fromEntries(["ratio", "resolution", "count"].filter(key => submitted[key] !== undefined).map(key => [key, submitted[key]])) },
      taskId: String(submitted.taskId || ""),
      jobId: String(submitted.jobId || ""),
      submittedAt: timestamp,
      updatedAt: timestamp,
      expiresAt: timestamp + CHAT_IMAGE_ACTION_HISTORY_TTL_MS,
    };
    return write(next);
  }

  function cancel(userId, actionId = "") {
    const action = get(userId, actionId);
    if (!action || !["ready", "awaiting_details"].includes(action.status)) return null;
    const next = {
      ...action,
      status: "cancelled",
      updatedAt: now(),
      expiresAt: now() + CHAT_IMAGE_ACTION_HISTORY_TTL_MS,
    };
    return write(next);
  }

  function bindWorkspace(userId, actionId, workspace = {}) {
    const action = get(userId, actionId);
    if (!action || action.mode !== "fusion") return null;
    if (!["ready", "awaiting_details", "submitting", "submitted"].includes(action.status)) return null;
    const cleanIds = (values, limit = 20) => [...new Set((Array.isArray(values) ? values : []).map(value => String(value || "").trim()).filter(Boolean))].slice(0, limit);
    const next = {
      ...action,
      workspace: {
        ...(action.workspace || {}),
        actionId: action.id,
        projectId: String(workspace.projectId || action.workspace?.projectId || "").slice(0, 160),
        frameId: String(workspace.frameId || action.workspace?.frameId || "").slice(0, 160),
        operationNodeId: String(workspace.operationNodeId || action.workspace?.operationNodeId || "").slice(0, 160),
        sourceNodeIds: cleanIds(workspace.sourceNodeIds || action.workspace?.sourceNodeIds),
        ownedNodeIds: cleanIds(workspace.ownedNodeIds || action.workspace?.ownedNodeIds),
        taskId: String(workspace.taskId || action.workspace?.taskId || "").slice(0, 180),
        taskIds: cleanIds(workspace.taskIds || action.workspace?.taskIds),
        resultCardIds: cleanIds(workspace.resultCardIds || action.workspace?.resultCardIds),
        status: String(workspace.status || action.workspace?.status || "draft").slice(0, 40),
        error: String(workspace.error || "").slice(0, 500),
        updatedAt: now(),
      },
      updatedAt: now(),
      expiresAt: now() + CHAT_IMAGE_ACTION_HISTORY_TTL_MS,
    };
    return write(next);
  }

  function restoreWorkspace(userId, actionId, workspace = {}) {
    const action = get(userId, actionId);
    if (!action || action.mode !== "fusion" || action.status !== "submitting") return null;
    const rebound = bindWorkspace(userId, actionId, { ...workspace, status: "failed" });
    return restore(rebound || action);
  }

  function createRetry(userId, actionId) {
    const source = get(userId, actionId);
    if (!source || !["submitted", "cancelled"].includes(source.status) || !source.prompt || (!(source.images || []).length && source.mode !== "generate")) return null;
    const timestamp = now();
    const next = {
      ...source,
      id: `chat_action_${timestamp.toString(36)}_${randomUUID().replace(/-/g, "").slice(0, 8)}`,
      status: "ready",
      parentActionId: source.id,
      attemptId: `chat_attempt_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      taskId: "",
      jobId: "",
      workspace: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      expiresAt: timestamp + CHAT_IMAGE_ACTION_TTL_MS,
    };
    delete next.submittedAt;
    return write(next);
  }

  function createLegacyRetry(userId, snapshot = {}) {
    const prompt = String(snapshot.instruction || "").trim().slice(0, 2000);
    const assetIds = [...new Set((snapshot.assetIds || []).map(value => String(value || "").trim()).filter(Boolean))].slice(0, MAX_IMAGES);
    if (!prompt || !assetIds.length) return null;
    const action = saveDraft(userId, {
      message: prompt,
      images: assetIds.map((assetId, index) => ({
        assetId,
        sourceNodeId: String(snapshot.sourceNodeIds?.[index] || "").slice(0, 120),
        name: `图${index + 1}`,
      })),
    });
    const next = {
      ...action,
      parentActionId: String(snapshot.actionId || "").slice(0, 160),
      legacyRetry: true,
    };
    return write(next);
  }

  return { get, saveDraft, saveGenerateDraft, setOptions, updateDetails, claim, restore, markSubmitted, bindWorkspace, restoreWorkspace, cancel, createRetry, createLegacyRetry, remove };
}
