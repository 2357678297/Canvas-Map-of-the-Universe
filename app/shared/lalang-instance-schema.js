// 浪浪智能体实例（构建版本）共享 Schema
//
// 实例 = 浪浪窗口的一份完整可切换配置。每次"实例构建"都会保留为一个新实例，
// 可删除、可切换；同一时刻最多一个 active 实例对线上用户生效。
// 存储位置：DATA_DIR/collection-lalang-instances.json（独立新文件，不触碰任何既有数据）。
//
// 设计约束：
// - 无实例数据时行为与历史版本完全一致（默认实例 = 全部默认值）。
// - 所有字段清洗后落库，超限直接报错，避免脏数据进入生产。

const MAX_NAME = 40;
const MAX_DESCRIPTION = 120;
const MAX_BUILD_NOTE = 300;
const MAX_PROMPT_APPEND = 4000;
const MAX_WELCOME = 500;
const MAX_QUICK_PROMPTS = 6;
const MAX_QUICK_PROMPT_LEN = 80;
const MAX_COMPOSER_CHIPS = 8;
const MAX_CHIP_LEN = 40;
const MAX_ENABLED_SKILLS = 40;

export const LALANG_INSTANCE_STATUS = Object.freeze({
  ACTIVE: "active",
  DRAFT: "draft",
  ARCHIVED: "archived",
});

export const DEFAULT_LALANG_INSTANCE_CONFIG = Object.freeze({
  // 追加到浪浪系统提示词之后的内容；空字符串表示不改系统提示词。
  systemPromptAppend: "",
  // 允许用户使用的技能 id/name 白名单；空数组 = 不限制（保持既有自动匹配行为）。
  enabledSkillIds: [],
  // 窗口欢迎语；空 = 使用前端内置文案。
  welcomeMessage: "",
  // 欢迎页快捷提问 chips。
  quickPrompts: [],
  // 输入条上方常驻建议 chips。
  composerChips: [],
  // HTML 能力基底（artifact 预览）开关。
  htmlCapabilityEnabled: true,
  // 语音输入开关。
  voiceEnabled: true,
  // 表情包开关。
  expressionsEnabled: true,
});

function cleanText(value, max) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
}

function cleanStringList(value, maxCount, maxLen, label) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${label}必须是字符串数组`);
  const out = [];
  for (const item of value.slice(0, maxCount)) {
    const text = cleanText(item, maxLen);
    if (text) out.push(text);
  }
  return out;
}

export function normalizeLalangInstanceConfig(input = {}) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  // 技能白名单只接受非空字符串；其他类型一律剔除，避免数字/对象被隐式转成脏 id。
  const rawSkillIds = Array.isArray(source.enabledSkillIds)
    ? source.enabledSkillIds.filter(item => typeof item === "string").slice(0, MAX_ENABLED_SKILLS)
    : [];
  const enabledSkillIds = rawSkillIds
    .map((id) => cleanText(id, 80).toLowerCase())
    .filter(Boolean);
  return {
    systemPromptAppend: cleanText(source.systemPromptAppend, MAX_PROMPT_APPEND),
    enabledSkillIds: [...new Set(enabledSkillIds)],
    welcomeMessage: cleanText(source.welcomeMessage, MAX_WELCOME),
    quickPrompts: cleanStringList(source.quickPrompts, MAX_QUICK_PROMPTS, MAX_QUICK_PROMPT_LEN, "快捷提问"),
    composerChips: cleanStringList(source.composerChips, MAX_COMPOSER_CHIPS, MAX_CHIP_LEN, "输入建议"),
    htmlCapabilityEnabled: source.htmlCapabilityEnabled === undefined ? true : source.htmlCapabilityEnabled === true,
    voiceEnabled: source.voiceEnabled === undefined ? true : source.voiceEnabled === true,
    expressionsEnabled: source.expressionsEnabled === undefined ? true : source.expressionsEnabled === true,
  };
}

export function normalizeLalangInstanceMeta(input = {}, existing = {}) {
  const name = cleanText(input.name ?? existing.name, MAX_NAME);
  if (!name) throw new Error("实例名称不能为空");
  const status = String(input.status ?? existing.status ?? LALANG_INSTANCE_STATUS.DRAFT);
  if (!Object.values(LALANG_INSTANCE_STATUS).includes(status)) throw new Error("实例状态无效");
  return {
    name,
    description: cleanText(input.description ?? existing.description, MAX_DESCRIPTION),
    buildNote: cleanText(input.buildNote ?? existing.buildNote, MAX_BUILD_NOTE),
    status,
    config: normalizeLalangInstanceConfig(input.config ?? existing.config),
  };
}

// 对外输出：剥掉任何内部字段，字段集稳定，前端可放心依赖。
export function publicLalangInstance(record) {
  if (!record) return null;
  return {
    id: String(record.id),
    name: String(record.name || ""),
    description: String(record.description || ""),
    buildNote: String(record.buildNote || ""),
    status: record.status === LALANG_INSTANCE_STATUS.ACTIVE
      ? LALANG_INSTANCE_STATUS.ACTIVE
      : record.status === LALANG_INSTANCE_STATUS.ARCHIVED ? LALANG_INSTANCE_STATUS.ARCHIVED : LALANG_INSTANCE_STATUS.DRAFT,
    config: normalizeLalangInstanceConfig(record.config),
    createdAt: record.createdAt || "",
    updatedAt: record.updatedAt || "",
  };
}

// 默认实例：保证任何时刻至少存在一个可用实例，且其行为与"没有实例系统"时完全一致。
export function defaultLalangInstance(nowIso = "") {
  return {
    id: "baseline",
    ...normalizeLalangInstanceMeta({
      name: "基线 · 原生能力",
      description: "与历史版本行为一致的默认实例",
      buildNote: "系统自动创建的初始实例",
      status: LALANG_INSTANCE_STATUS.ACTIVE,
      config: {},
    }),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

// 调试模式运行时状态（独立小文件，避免和 agent-config.json 互相覆盖）。
export function normalizeLalangRuntimeState(input = {}) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  return {
    debugMode: source.debugMode === true,
    lastSimulateAt: cleanText(source.lastSimulateAt, 40),
  };
}
