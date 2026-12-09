import crypto from "crypto";
import fs from "fs";
import { dirname, join } from "path";
import { publicAgentSkillExecution } from "./agent-skill-executor-registry.js";

const CATALOG_VERSION = 2;
const PUBLIC_DOMAIN = "frontend";
const MAX_PUBLIC_NAME = 40;
const MAX_PUBLIC_SUMMARY = 120;
const MAX_TRIGGER_KEYWORDS = 20;
const MAX_TRIGGER_KEYWORD_LENGTH = 40;
const MIN_SORT_ORDER = -9999;
const MAX_SORT_ORDER = 9999;

function httpError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function entryKey(domain, skillName) {
  return `${String(domain || "").trim().toLowerCase()}:${String(skillName || "").trim()}`;
}

function emptyCatalog() {
  return { version: CATALOG_VERSION, entries: {} };
}

function normalizeTriggerKeywords(value) {
  const source = Array.isArray(value) ? value : String(value || "").split(/[,，;；\n]/);
  return [...new Set(source
    .map((item) => String(item || "").trim().toLowerCase().slice(0, MAX_TRIGGER_KEYWORD_LENGTH))
    .filter(Boolean))]
    .slice(0, MAX_TRIGGER_KEYWORDS);
}

function normalizeStoredEntry(value = {}) {
  const sortOrder = Number(value.sortOrder);
  return {
    id: typeof value.id === "string" ? value.id.trim() : "",
    publicName: typeof value.publicName === "string" ? value.publicName.trim().slice(0, MAX_PUBLIC_NAME) : "",
    publicSummary: typeof value.publicSummary === "string" ? value.publicSummary.trim().slice(0, MAX_PUBLIC_SUMMARY) : "",
    enabledForUsers: value.enabledForUsers === true,
    autoTrigger: value.autoTrigger === true,
    requiredForImageGeneration: value.requiredForImageGeneration === true,
    triggerKeywords: normalizeTriggerKeywords(value.triggerKeywords),
    sortOrder: Number.isFinite(sortOrder) ? Math.min(MAX_SORT_ORDER, Math.max(MIN_SORT_ORDER, Math.trunc(sortOrder))) : 0,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : "",
  };
}

function publicItem(entry, skill = null) {
  return {
    id: entry.id,
    label: entry.publicName,
    summary: entry.publicSummary,
    ...(skill ? (publicAgentSkillExecution(skill.name) || {}) : {}),
  };
}

function automaticItem(entry, skill, reason) {
  return {
    skill,
    reason,
    badge: entry.enabledForUsers && entry.id && entry.publicName ? publicItem(entry, skill) : null,
  };
}

export function createAgentSkillPublicCatalog({ dataDir } = {}) {
  if (!dataDir) throw new Error("Agent Skill public catalog dataDir is required");
  const catalogFile = join(dataDir, "agent-skills", "public-catalog.json");

  function read() {
    try {
      const parsed = JSON.parse(fs.readFileSync(catalogFile, "utf8"));
      if (!parsed || typeof parsed !== "object") return emptyCatalog();
      return {
        version: CATALOG_VERSION,
        entries: parsed.entries && typeof parsed.entries === "object" ? parsed.entries : {},
      };
    } catch {
      return emptyCatalog();
    }
  }

  function write(catalog) {
    fs.mkdirSync(dirname(catalogFile), { recursive: true });
    const temporary = `${catalogFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ version: CATALOG_VERSION, entries: catalog.entries || {} }, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      fs.renameSync(temporary, catalogFile);
    } catch (error) {
      fs.rmSync(catalogFile, { force: true });
      fs.renameSync(temporary, catalogFile);
    }
  }

  function getAdminConfig(domain, skillName) {
    const entry = normalizeStoredEntry(read().entries[entryKey(domain, skillName)]);
    return {
      publicName: entry.publicName,
      publicSummary: entry.publicSummary,
      enabledForUsers: entry.enabledForUsers,
      autoTrigger: entry.autoTrigger,
      requiredForImageGeneration: entry.requiredForImageGeneration,
      triggerKeywords: entry.triggerKeywords.join("，"),
      sortOrder: entry.sortOrder,
    };
  }

  function save(domain, skillName, input = {}) {
    if (String(domain || "").trim().toLowerCase() !== PUBLIC_DOMAIN) {
      throw httpError("只有前端浪浪 Skill 可以开放给用户");
    }
    const publicName = String(input.publicName || "").trim();
    const publicSummary = String(input.publicSummary || "").trim();
    const enabledForUsers = input.enabledForUsers === true;
    const autoTrigger = input.autoTrigger === true;
    const requiredForImageGeneration = input.requiredForImageGeneration === true;
    const triggerKeywords = normalizeTriggerKeywords(input.triggerKeywords);
    const sortNumber = Number(input.sortOrder ?? 0);
    if (publicName.length > MAX_PUBLIC_NAME) throw httpError(`公开名称不能超过 ${MAX_PUBLIC_NAME} 个字符`);
    if (publicSummary.length > MAX_PUBLIC_SUMMARY) throw httpError(`公开说明不能超过 ${MAX_PUBLIC_SUMMARY} 个字符`);
    if (enabledForUsers && !publicName) throw httpError("开放给用户前请填写公开名称");
    if (!Number.isFinite(sortNumber) || sortNumber < MIN_SORT_ORDER || sortNumber > MAX_SORT_ORDER) {
      throw httpError(`排序必须在 ${MIN_SORT_ORDER} 到 ${MAX_SORT_ORDER} 之间`);
    }

    const catalog = read();
    const key = entryKey(domain, skillName);
    const previous = normalizeStoredEntry(catalog.entries[key]);
    const next = {
      id: previous.id || `skill_${crypto.randomBytes(12).toString("base64url")}`,
      publicName,
      publicSummary,
      enabledForUsers,
      autoTrigger,
      requiredForImageGeneration,
      triggerKeywords,
      sortOrder: Math.trunc(sortNumber),
      updatedAt: new Date().toISOString(),
    };
    catalog.entries[key] = next;
    write(catalog);
    return getAdminConfig(domain, skillName);
  }

  function ensure(domain, skillName, defaults = {}) {
    const catalog = read();
    const key = entryKey(domain, skillName);
    if (catalog.entries[key]) return getAdminConfig(domain, skillName);
    return save(domain, skillName, defaults);
  }

  function disable(domain, skillName) {
    const catalog = read();
    const key = entryKey(domain, skillName);
    if (!catalog.entries[key]) return false;
    catalog.entries[key] = {
      ...normalizeStoredEntry(catalog.entries[key]),
      enabledForUsers: false,
      autoTrigger: false,
      requiredForImageGeneration: false,
      updatedAt: new Date().toISOString(),
    };
    write(catalog);
    return true;
  }

  function listForUsers(skills = []) {
    const entries = read().entries;
    const availableNames = new Set(skills.map(skill => String(skill?.name || "")));
    return Object.entries(entries)
      .filter(([key, value]) => {
        if (!key.startsWith(`${PUBLIC_DOMAIN}:`)) return false;
        const internalName = key.slice(PUBLIC_DOMAIN.length + 1);
        const entry = normalizeStoredEntry(value);
        return availableNames.has(internalName) && entry.enabledForUsers && entry.id && entry.publicName;
      })
      .map(([key, value]) => ({
        entry: normalizeStoredEntry(value),
        skill: skills.find(item => item?.name === key.slice(PUBLIC_DOMAIN.length + 1)),
      }))
      .sort((left, right) => left.entry.sortOrder - right.entry.sortOrder || left.entry.publicName.localeCompare(right.entry.publicName, "zh-CN"))
      .map(item => publicItem(item.entry, item.skill));
  }

  function resolveForUser(skillId, skills = []) {
    const requestedId = String(skillId || "").trim();
    if (!requestedId) return null;
    const entries = read().entries;
    for (const [key, value] of Object.entries(entries)) {
      if (!key.startsWith(`${PUBLIC_DOMAIN}:`)) continue;
      const entry = normalizeStoredEntry(value);
      if (entry.id !== requestedId) continue;
      const internalName = key.slice(PUBLIC_DOMAIN.length + 1);
      const skill = skills.find(item => item?.name === internalName);
      if (!entry.enabledForUsers || !entry.publicName || !skill) break;
      return { skill, badge: publicItem(entry, skill) };
    }
    throw httpError("所选能力已停用或不存在", 400);
  }

  function resolveAutomatic(skills = [], context = {}) {
    const entries = read().entries;
    const query = String(context.text || "").trim().toLowerCase();
    const imageGeneration = context.workflow === "image_generation";
    const available = new Map(skills.map((skill) => [String(skill?.name || ""), skill]));
    const matched = [];
    for (const [key, value] of Object.entries(entries)) {
      if (!key.startsWith(`${PUBLIC_DOMAIN}:`)) continue;
      const internalName = key.slice(PUBLIC_DOMAIN.length + 1);
      const skill = available.get(internalName);
      if (!skill) continue;
      const entry = normalizeStoredEntry(value);
      if (imageGeneration && entry.requiredForImageGeneration) {
        matched.push(automaticItem(entry, skill, "image_generation_required"));
        continue;
      }
      if (!entry.autoTrigger || !query || !entry.triggerKeywords.some((keyword) => query.includes(keyword))) continue;
      matched.push(automaticItem(entry, skill, "keyword"));
    }
    return matched.sort((left, right) => {
      const leftConfig = normalizeStoredEntry(entries[entryKey(PUBLIC_DOMAIN, left.skill.name)]);
      const rightConfig = normalizeStoredEntry(entries[entryKey(PUBLIC_DOMAIN, right.skill.name)]);
      return leftConfig.sortOrder - rightConfig.sortOrder || left.skill.name.localeCompare(right.skill.name);
    });
  }

  function badgeForSkill(skill) {
    if (!skill?.name) return null;
    const entry = normalizeStoredEntry(read().entries[entryKey(PUBLIC_DOMAIN, skill.name)]);
    if (!entry.enabledForUsers || !entry.id || !entry.publicName) return null;
    return publicItem(entry, skill);
  }

  return { getAdminConfig, save, ensure, disable, listForUsers, resolveForUser, resolveAutomatic, badgeForSkill };
}
