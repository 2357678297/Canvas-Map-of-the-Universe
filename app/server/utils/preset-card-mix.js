/**
 * 浪浪「从一个想法开始」预设卡的抽调规则（纯函数层，便于单测）
 *
 * 需求：三张预设卡从提示词库（1718 条 / 80 标签 / 带 coverUrl）按**类型百分比**随机抽调，
 * 默认 40% 电商 / 30% 商业 / 20% 编辑 / 10% 趣味；后台预设不完善时优先显示抽调内容。
 *
 * 设计要点：
 * - 「电商/商业/编辑/趣味」不是提示词库里现成的分类，而是**标签映射**，因此映射与权重
 *   都是配置（可由后台调整），不硬编码在选择逻辑里；
 * - 池子按**槽位独立加权抽样**，所以多批次的类型分布收敛到给定百分比（见单测）；
 * - 同一批内不重复选同一条提示词；
 * - 某个类型可用条目为空时，它的权重按比例分给其余类型，不会抽空；
 * - JSON 结构化提示词（库里 9.4%）会被拍平成可读规格清单，不把原始 JSON 灌进输入框。
 */
import { promptToReadableText, readablePromptDescription } from "./prompt-text.js";

export const PRESET_SOURCE_MODES = Object.freeze(["library-first", "auto", "admin-first", "library-only"]);
/** 默认抽调优先：三张卡从提示词库按类型百分比随机抽调，后台预设只在数量不足时补齐。 */
export const DEFAULT_PRESET_SOURCE_MODE = "library-first";

/** 后台预设少于这个数量就算「不完善」，auto 模式下改走提示词库抽调 */
export const DEFAULT_MIN_ADMIN_PRESETS = 3;
export const DEFAULT_CARD_COUNT = 3;
export const MAX_CARD_COUNT = 12;
/** 阈值描述的是「后台预设条数」，与一次发几张卡无关，因此上限要宽松（后台可能有几十条） */
export const MAX_ADMIN_PRESET_THRESHOLD = 200;
/** 浏览器实测完全不可用的封面域名；可在管理面板覆盖/清空。 */
export const DEFAULT_COVER_EXCLUDE_HOSTS = Object.freeze([
  "camo.githubusercontent.com",
  "linux.do",
]);
export const MAX_COVER_EXCLUDE_HOSTS = 50;

/**
 * 四类标签映射（disjoint：同一个标签只归一类，百分比才有意义）。
 * 标签名取自 server/data/prompt-library.json 的真实 80 个标签。
 */
export const DEFAULT_PRESET_MIX = Object.freeze([
  {
    key: "ecommerce",
    label: "电商",
    weight: 40,
    tags: ["产品与电商", "电商主图", "产品展示图", "产品设计", "产品营销", "需要参考图"],
  },
  {
    key: "commercial",
    label: "商业",
    weight: 30,
    tags: [
      "商业视觉", "品牌设计", "品牌与标志", "Logo设计",
      "海报", "海报设计", "海报与排版", "字体排版与海报设计",
      "社交媒体", "社交媒体帖子", "YouTube 缩略图",
    ],
  },
  {
    key: "editing",
    label: "编辑",
    weight: 20,
    tags: [
      "文字渲染", "信息图", "信息图设计", "图表与信息图",
      "信息图 / 教育视觉图", "信息图、教育与文档",
    ],
  },
  {
    key: "fun",
    label: "趣味",
    weight: 10,
    tags: ["有趣", "漫画 / 故事板", "游戏与娱乐", "想象", "3D/手办/潮玩", "动漫/插画"],
  },
]);

export class PresetSourceError extends Error {
  constructor(message, field = "") {
    super(message);
    this.name = "PresetSourceError";
    this.field = field;
    this.httpStatus = 400;
  }
}

function clampCount(value, fallback = DEFAULT_CARD_COUNT) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_CARD_COUNT, Math.max(1, n));
}

function normalizeCoverHost(value, index = 0) {
  const host = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.length > 253 || /[^a-z0-9.-]/i.test(host) || host.startsWith(".") || host.endsWith(".")) {
    throw new PresetSourceError(`coverExcludeHosts[${index}] 必须是合法域名`, `coverExcludeHosts[${index}]`);
  }
  const labels = host.split(".");
  if (labels.length < 2 || labels.some(label => !label || label.startsWith("-") || label.endsWith("-"))) {
    throw new PresetSourceError(`coverExcludeHosts[${index}] 必须是完整域名`, `coverExcludeHosts[${index}]`);
  }
  return host;
}

function coverHost(value) {
  try { return new URL(String(value || "")).hostname.toLowerCase().replace(/\.$/, ""); } catch { return ""; }
}

/** 校验并归一化后台可改的抽调配置；不合法一律抛错（fail-closed，不静默兜底）。 */
export function normalizePresetSourceConfig(raw = {}) {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const mode = String(input.mode || DEFAULT_PRESET_SOURCE_MODE).trim().toLowerCase();
  if (!PRESET_SOURCE_MODES.includes(mode)) {
    throw new PresetSourceError(`预设来源模式不支持：${mode}`, "mode");
  }
  const rawThreshold = input.minAdminPresets ?? DEFAULT_MIN_ADMIN_PRESETS;
  const minAdminPresets = Math.round(Number(rawThreshold));
  if (!Number.isFinite(minAdminPresets) || minAdminPresets < 0 || minAdminPresets > MAX_ADMIN_PRESET_THRESHOLD) {
    throw new PresetSourceError(`不完善阈值必须是 0–${MAX_ADMIN_PRESET_THRESHOLD} 的整数`, "minAdminPresets");
  }
  const count = clampCount(input.count ?? DEFAULT_CARD_COUNT);
  const rawCoverHosts = input.coverExcludeHosts === undefined ? DEFAULT_COVER_EXCLUDE_HOSTS : input.coverExcludeHosts;
  if (!Array.isArray(rawCoverHosts) || rawCoverHosts.length > MAX_COVER_EXCLUDE_HOSTS) {
    throw new PresetSourceError(`coverExcludeHosts 必须是最多 ${MAX_COVER_EXCLUDE_HOSTS} 项的数组`, "coverExcludeHosts");
  }
  const coverExcludeHosts = [...new Set(rawCoverHosts.map((host, index) => normalizeCoverHost(host, index)))];

  const mixInput = Array.isArray(input.mix) && input.mix.length ? input.mix : DEFAULT_PRESET_MIX;
  const seenKeys = new Set();
  const seenTags = new Map();
  const mix = mixInput.map((entry, index) => {
    const item = entry && typeof entry === "object" ? entry : {};
    const key = String(item.key || "").trim();
    if (!key || !/^[a-z0-9_-]+$/i.test(key)) {
      throw new PresetSourceError(`mix[${index}].key 必须是字母数字标识`, `mix[${index}].key`);
    }
    if (seenKeys.has(key)) throw new PresetSourceError(`mix[${index}].key 重复：${key}`, `mix[${index}].key`);
    seenKeys.add(key);
    const weight = Number(item.weight);
    if (!Number.isFinite(weight) || weight < 0 || weight > 100) {
      throw new PresetSourceError(`mix[${index}].weight 必须是 0–100 的数字`, `mix[${index}].weight`);
    }
    const tags = (Array.isArray(item.tags) ? item.tags : [])
      .map(tag => String(tag || "").trim())
      .filter(Boolean);
    if (!tags.length) throw new PresetSourceError(`mix[${index}].tags 不能为空`, `mix[${index}].tags`);
    for (const tag of tags) {
      if (seenTags.has(tag)) {
        throw new PresetSourceError(`标签「${tag}」同时出现在 ${seenTags.get(tag)} 与 ${key}，百分比将失去意义`, `mix[${index}].tags`);
      }
      seenTags.set(tag, key);
    }
    return {
      key,
      label: String(item.label || key).trim().slice(0, 20) || key,
      weight,
      tags,
    };
  });

  const totalWeight = mix.reduce((sum, item) => sum + item.weight, 0);
  if (!(totalWeight > 0)) throw new PresetSourceError("四类权重之和必须大于 0", "mix");

  return { mode, minAdminPresets, count, mix, coverExcludeHosts };
}

/** 按权重做确定性配额（最大余数法）；用于预期分布与测试断言。 */
export function allocateSlots(mix, count = DEFAULT_CARD_COUNT) {
  const n = clampCount(count, DEFAULT_CARD_COUNT);
  const total = mix.reduce((sum, item) => sum + item.weight, 0);
  if (!(total > 0)) return new Map(mix.map(item => [item.key, 0]));
  const exact = mix.map(item => ({ key: item.key, value: (item.weight / total) * n }));
  const result = new Map(exact.map(item => [item.key, Math.floor(item.value)]));
  let assigned = [...result.values()].reduce((sum, v) => sum + v, 0);
  const remainders = exact
    .map(item => ({ key: item.key, remainder: item.value - Math.floor(item.value) }))
    .sort((a, b) => b.remainder - a.remainder);
  let cursor = 0;
  while (assigned < n && remainders.length) {
    const target = remainders[cursor % remainders.length];
    result.set(target.key, (result.get(target.key) || 0) + 1);
    assigned += 1;
    cursor += 1;
    if (cursor > n * remainders.length) break;
  }
  return result;
}

/**
 * 按权重为每个槽位独立抽一个类型，再从该类型的候选里取一条不重复的提示词。
 * 多批次累积后的类型分布即等于权重比例。
 */
export function pickWeightedCards({ items = [], mix = DEFAULT_PRESET_MIX, count = DEFAULT_CARD_COUNT, random = Math.random, excludeIds = [], excludeHosts = [] } = {}) {
  const n = clampCount(count, DEFAULT_CARD_COUNT);
  const excluded = new Set(excludeIds.map(String));
  const excludedHosts = new Set(excludeHosts.map(host => String(host || "").trim().toLowerCase().replace(/\.$/, "")).filter(Boolean));

  // 先把条目按类型分桶（一条提示词可能命中多个标签，但标签是 disjoint 的，所以只会进一个桶）
  const buckets = new Map(mix.map(entry => [entry.key, []]));
  const fallbackBuckets = new Map(mix.map(entry => [entry.key, []]));
  const byTag = new Map();
  for (const entry of mix) for (const tag of entry.tags) byTag.set(tag, entry.key);
  for (const item of items) {
    if (!item || excluded.has(String(item.id))) continue;
    const tags = Array.isArray(item.tags) ? item.tags : [];
    const key = tags.map(tag => byTag.get(tag)).find(Boolean);
    if (!key) continue;
    fallbackBuckets.get(key).push(item);
    if (!excludedHosts.has(coverHost(item.coverUrl || item.image))) buckets.get(key).push(item);
  }
  // 保护规则：排除封面域名不能把一个类型整个排空；空桶时恢复该类型的全量池。
  for (const [key, list] of buckets) {
    if (!list.length && fallbackBuckets.get(key)?.length) buckets.set(key, fallbackBuckets.get(key));
  }

  // 每桶内部洗牌，然后按权重轮询取用（权重为 0 或空桶的类型自动让位）
  const pools = new Map();
  for (const [key, list] of buckets) pools.set(key, shuffle(list, random));

  const active = mix
    .map(entry => ({ ...entry, available: pools.get(entry.key)?.length || 0 }))
    .filter(entry => entry.available > 0 && entry.weight > 0);

  const picked = [];
  const takenIds = new Set();
  while (picked.length < n && active.length) {
    const totalWeight = active.reduce((sum, entry) => sum + entry.weight, 0);
    let roll = random() * totalWeight;
    let chosen = active[active.length - 1];
    for (const entry of active) {
      roll -= entry.weight;
      if (roll <= 0) { chosen = entry; break; }
    }
    const pool = pools.get(chosen.key);
    const item = pool.pop();
    if (!item) {
      // 该类型已抽空，移出候选后重抽当前槽位
      const index = active.findIndex(entry => entry.key === chosen.key);
      if (index >= 0) active.splice(index, 1);
      continue;
    }
    if (takenIds.has(String(item.id))) continue;
    takenIds.add(String(item.id));
    picked.push({
      id: String(item.id),
      type: chosen.key,
      typeLabel: chosen.label,
      label: String(item.title || "").trim() || chosen.label,
      description: readablePromptDescription(item),
      prompt: promptToReadableText(item.prompt),
      image: String(item.coverUrl || item.image || "").trim(),
      sourceId: String(item.sourceId || ""),
      sourceName: String(item.sourceName || ""),
      value: `lib:${item.id}`,
      from: "library",
    });
  }
  return picked;
}

function shuffle(list, random) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * 决定这一批用后台预设还是提示词库抽调。
 * library-first（默认）：始终抽调，后台预设只在数量不足时补齐
 * auto：后台预设达到阈值就用后台，否则抽调（「后台预设不完善时优先显示抽调内容」）
 * admin-first：同 auto，但语义上明确「后台优先」
 * library-only：只用库，不足也不补
 */
export function resolvePresetSource({ mode = DEFAULT_PRESET_SOURCE_MODE, adminCount = 0, minAdminPresets = DEFAULT_MIN_ADMIN_PRESETS } = {}) {
  const enough = Number(adminCount) >= Number(minAdminPresets);
  if (mode === "library-only") return "library";
  if (mode === "library-first") return "library";
  if (mode === "admin-first") return enough ? "admin" : "library";
  return enough ? "admin" : "library";
}

/** 把提示词库条目转成前端预设卡需要的形状（与后台预设字段保持一致）。 */
export function promptItemToPresetCard(item, typeMeta = {}) {
  return {
    id: String(item?.id || ""),
    value: `lib:${item?.id || ""}`,
    title: String(item?.title || "").trim(),
    label: String(item?.title || "").trim(),
    description: String(item?.description || "").trim().slice(0, 80),
    prompt: String(item?.prompt || "").trim(),
    imageUrl: String(item?.coverUrl || "").trim(),
    type: String(typeMeta.key || ""),
    typeLabel: String(typeMeta.label || ""),
    from: "library",
  };
}
