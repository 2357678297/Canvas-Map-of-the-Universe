import { createCollection } from "../crypto/store.js";
import {
  lalangDocFromPlainPrompt,
  normalizeLalangPromptDoc,
  normalizeLalangReferenceSlots,
  plainPromptFromLalangDoc,
} from "../../shared/lalang-preset-schema.js";

const PLATFORM_ALL = "all";
const MAX_TITLE = 60;
const MAX_DESCRIPTION = 180;
const MAX_PROMPT = 4000;
const MAX_IMAGE_URL = 800;
const SCHEMA_V2_MARKER = "__schema-v2__";

export const DEFAULT_LALANG_INPUT_PRESETS = [
  { id: "main-image", value: "main-image", title: "生成卖点图", description: "帮我生成 4 张上架商品的卖点主图", prompt: "我想为一个电商商品生成一套主图卖点方案，请先分析平台规则、产品信息和缺失素材，再给出可执行的中文提示词。", imageUrl: "/subscription/trial-city.webp", platform: PLATFORM_ALL, enabled: true, sortOrder: 10 },
  { id: "detail-page", value: "detail-page", title: "多图融合", description: "将包装、墨镜合成到模特图中", prompt: "我想把当前参考素材融合成一张电商详情页视觉，请先明确每张图的角色、位置和融合关系，再给出中文提示词。", imageUrl: "/hero-bg.png", platform: PLATFORM_ALL, enabled: true, sortOrder: 20 },
  { id: "social-commerce", value: "social-commerce", title: "生成服装套图", description: "为我生成一组适合社媒发布的服装图", prompt: "我想生成一组适合社媒发布的电商服装套图，请结合当前平台、品牌信息和使用场景分析构图与比例。", imageUrl: "/bj.png", platform: PLATFORM_ALL, enabled: true, sortOrder: 30 },
  { id: "brand-kit", value: "brand-kit", title: "品牌素材包", description: "建立统一的品牌视觉素材方向", prompt: "请根据当前品牌信息，帮我建立一套统一的品牌素材包方向，先列出视觉规则和需要补充的产品信息。", imageUrl: "/背景.png", platform: PLATFORM_ALL, enabled: true, sortOrder: 40 },
  {
    id: "product-replacement",
    value: "product-replacement",
    title: "产品替换",
    description: "用第二张产品图替换第一张场景图中的产品",
    prompt: "把 @图一 的产品替换成 @图二，保持原场景的构图、光线与透视。",
    promptDoc: {
      type: "doc",
      content: [{ type: "paragraph", content: [
        { type: "text", text: "把 " },
        { type: "imageMention", attrs: { slotId: "image-1", label: "图一" } },
        { type: "text", text: " 的产品替换成 " },
        { type: "imageMention", attrs: { slotId: "image-2", label: "图二" } },
        { type: "text", text: "，保持原场景的构图、光线与透视。" },
      ] }],
    },
    referenceSlots: [
      { id: "image-1", label: "图一", role: "待编辑场景图", required: true, referenceImageUrl: "", sortOrder: 10 },
      { id: "image-2", label: "图二", role: "替换产品图", required: true, referenceImageUrl: "", sortOrder: 20 },
    ],
    imageUrl: "/hero-bg.png",
    platform: PLATFORM_ALL,
    enabled: true,
    sortOrder: 25,
  },
];

function cleanText(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, max);
}

function cleanSlug(value) {
  const slug = cleanText(value, 80).toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,79}$/.test(slug)) throw new Error("预设标识只能使用小写字母、数字、横线和下划线");
  return slug;
}

function cleanImageUrl(value) {
  const url = cleanText(value, MAX_IMAGE_URL);
  if (!url) return "";
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return url;
  } catch {}
  throw new Error("封面地址仅支持本站相对路径或 HTTP/HTTPS 地址");
}

function cleanPlatform(value) {
  return cleanText(value || PLATFORM_ALL, 40) || PLATFORM_ALL;
}

function normalizeInput(input, existing = {}) {
  const value = cleanSlug(input.value ?? input.slug ?? existing.value ?? existing.id);
  const title = cleanText(input.title ?? existing.title, MAX_TITLE);
  const description = cleanText(input.description ?? existing.description, MAX_DESCRIPTION);
  const fallbackPrompt = cleanText(input.prompt ?? existing.prompt, MAX_PROMPT);
  const referenceSlots = normalizeLalangReferenceSlots(input.referenceSlots ?? existing.referenceSlots ?? []);
  const promptDoc = normalizeLalangPromptDoc(input.promptDoc ?? existing.promptDoc, referenceSlots, fallbackPrompt);
  const prompt = cleanText(plainPromptFromLalangDoc(promptDoc), MAX_PROMPT);
  if (!title) throw new Error("预设标题不能为空");
  if (!prompt) throw new Error("预设输入内容不能为空");
  const sortOrderValue = Number(input.sortOrder ?? existing.sortOrder ?? 0);
  return {
    value,
    title,
    description,
    prompt,
    promptDoc,
    referenceSlots,
    imageUrl: cleanImageUrl(input.imageUrl ?? existing.imageUrl ?? ""),
    platform: cleanPlatform(input.platform ?? existing.platform),
    enabled: input.enabled === undefined ? existing.enabled !== false : input.enabled === true,
    sortOrder: Number.isFinite(sortOrderValue) ? Math.max(-9999, Math.min(9999, Math.trunc(sortOrderValue))) : 0,
  };
}

function sorted(records) {
  return [...records].sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")) || String(a.id).localeCompare(String(b.id)));
}

function publicPreset(record) {
  const referenceSlots = normalizeLalangReferenceSlots(record.referenceSlots || []);
  const promptDoc = normalizeLalangPromptDoc(record.promptDoc, referenceSlots, record.prompt || "");
  return {
    id: record.id,
    value: record.value,
    title: record.title,
    description: record.description || "",
    prompt: plainPromptFromLalangDoc(promptDoc),
    promptDoc,
    referenceSlots,
    imageUrl: record.imageUrl || "",
    platform: record.platform || PLATFORM_ALL,
    enabled: record.enabled !== false,
    sortOrder: Number(record.sortOrder || 0),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function createLalangInputPresetService({ collection = createCollection("lalang-input-presets"), now = () => new Date() } = {}) {
  function ensureSeeded() {
    const existing = collection.find(() => true);
    const timestamp = now().toISOString();
    if (!existing.length) {
      for (const item of DEFAULT_LALANG_INPUT_PRESETS) collection.insert({ ...item, createdAt: timestamp, updatedAt: timestamp });
      collection.insert({ id: SCHEMA_V2_MARKER, schemaVersion: 2, createdAt: timestamp, updatedAt: timestamp });
      return;
    }
    if (!existing.some(item => item.id === SCHEMA_V2_MARKER)) {
      const replacement = DEFAULT_LALANG_INPUT_PRESETS.find(item => item.id === "product-replacement");
      if (replacement && !existing.some(item => item.id === replacement.id)) collection.insert({ ...replacement, createdAt: timestamp, updatedAt: timestamp });
      collection.insert({ id: SCHEMA_V2_MARKER, schemaVersion: 2, createdAt: timestamp, updatedAt: timestamp });
    }
  }

  function all() {
    ensureSeeded();
    return sorted(collection.find(item => item.id !== SCHEMA_V2_MARKER)).map(publicPreset);
  }

  return {
    listAdmin: all,
    listEnabled(platform = PLATFORM_ALL) {
      const target = cleanPlatform(platform);
      return all().filter(item => item.enabled && (item.platform === PLATFORM_ALL || target === PLATFORM_ALL || item.platform === target));
    },
    create(input) {
      ensureSeeded();
      const normalized = normalizeInput(input);
      if (collection.find(item => item.value === normalized.value).length) throw new Error("预设标识已存在");
      const timestamp = now().toISOString();
      return publicPreset(collection.insert({ ...normalized, id: normalized.value, createdAt: timestamp, updatedAt: timestamp }));
    },
    update(id, input) {
      ensureSeeded();
      const current = collection.findById(String(id || ""));
      if (!current) throw new Error("预设不存在");
      const normalized = normalizeInput(input, current);
      if (normalized.value !== current.value && collection.find(item => item.id !== current.id && item.value === normalized.value).length) throw new Error("预设标识已存在");
      return publicPreset(collection.update(current.id, { ...normalized, updatedAt: now().toISOString() }));
    },
    remove(id) {
      ensureSeeded();
      if (!collection.delete(String(id || ""))) throw new Error("预设不存在");
      return { id: String(id) };
    },
  };
}
