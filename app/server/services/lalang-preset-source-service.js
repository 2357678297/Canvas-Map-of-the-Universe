/**
 * 浪浪预设来源服务：读/写抽调配置，并按配置产出「三张预设卡」。
 *
 * 配置落在 server/data/lalang-preset-source.json（唯一真源，后台可改）：
 *   {
 *     mode: 'auto' | 'admin-first' | 'library-first' | 'library-only',
 *     minAdminPresets: 3,          // 后台预设少于这个数即视为不完善
 *     count: 3,                    // 一次给几张卡
 *     mix: [{ key, label, weight, tags }, ...]
 *   }
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_CARD_COUNT,
  DEFAULT_PRESET_MIX,
  DEFAULT_PRESET_SOURCE_MODE,
  DEFAULT_MIN_ADMIN_PRESETS,
  allocateSlots,
  normalizePresetSourceConfig,
  pickWeightedCards,
  resolvePresetSource,
} from "../utils/preset-card-mix.js";
import { getPromptLibrary } from "./prompt-library-service.js";

function atomicWrite(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2), { encoding: "utf8" });
  renameSync(temp, file);
}

export function createLalangPresetSourceService({ dataDir, now = () => Date.now() } = {}) {
  const file = join(dataDir, "lalang-preset-source.json");

  function readRaw() {
    try {
      if (!existsSync(file)) return {};
      return JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      console.warn("[lalang-preset-source] 配置读取失败，使用默认值:", error?.message || error);
      return {};
    }
  }

  /** 当前生效配置（永远是归一化后的完整对象） */
  function getConfig() {
    try {
      return normalizePresetSourceConfig(readRaw());
    } catch (error) {
      console.warn("[lalang-preset-source] 配置不合法，回落默认值:", error?.message || error);
      return normalizePresetSourceConfig({});
    }
  }

  function saveConfig(patch = {}) {
    const current = getConfig();
    const merged = { ...current, ...(patch && typeof patch === "object" ? patch : {}) };
    const normalized = normalizePresetSourceConfig(merged); // 不合法直接抛错，不写坏文件
    atomicWrite(file, { ...normalized, updatedAt: new Date(now()).toISOString() });
    return normalized;
  }

  function resetConfig() {
    const normalized = normalizePresetSourceConfig({});
    atomicWrite(file, { ...normalized, updatedAt: new Date(now()).toISOString() });
    return normalized;
  }

  /**
   * 依据配置产出预设卡。
   * adminPresets：后台已启用的预设（service.listEnabled 的结果）
   * 返回 { source, cards, breakdown }，source 为 'admin' | 'library'
   */
  function resolveCards({ adminPresets = [], platform = "", seed = 0, random, count } = {}) {
    const config = getConfig();
    // 允许按请求覆写张数（前端显式传 count；越界由 normalize 统一夹取）
    const effective = count === undefined || count === null || count === ""
      ? config
      : normalizePresetSourceConfig({ ...config, count });
    const enabled = (Array.isArray(adminPresets) ? adminPresets : []).filter(Boolean);
    const source = resolvePresetSource({ mode: effective.mode, adminCount: enabled.length, minAdminPresets: effective.minAdminPresets });
    const roll = typeof random === "function" ? random : seededRandom(seed || now());

    if (source === "admin") {
      const cards = rotate(enabled, seed).slice(0, effective.count).map(item => ({ ...item, from: "admin" }));
      return {
        source,
        cards,
        breakdown: countByType(cards),
        config: effective,
        adminCount: enabled.length,
        libraryPool: 0,
        excludedByCover: { hosts: [], skippedItems: 0 },
      };
    }

    const library = getPromptLibrary();
    let cards = pickWeightedCards({
      items: library.items,
      mix: effective.mix,
      count: effective.count,
      random: roll,
      excludeHosts: effective.coverExcludeHosts,
    });

    // library-first：抽调不够数时用后台预设补齐（library-only 不补，严格只用库）
    if (cards.length < effective.count && effective.mode === "library-first" && enabled.length) {
      const taken = new Set(cards.map(card => String(card.id)));
      const fillers = rotate(enabled, seed)
        .filter(item => !taken.has(String(item.id)))
        .slice(0, effective.count - cards.length)
        .map(item => ({ ...item, from: "admin" }));
      cards = [...cards, ...fillers];
    }

    return {
      source,
      cards,
      breakdown: countByType(cards),
      expected: Object.fromEntries(allocateSlots(effective.mix, effective.count)),
      config: effective,
      adminCount: enabled.length,
      libraryPool: library.items.length,
      excludedByCover: {
        hosts: effective.coverExcludeHosts,
        skippedItems: library.items.filter(item => effective.coverExcludeHosts.includes(coverHost(item.coverUrl || item.image))).length,
      },
    };
  }

  return { file, getConfig, saveConfig, resetConfig, resolveCards };
}

function coverHost(value) {
  try { return new URL(String(value || "")).hostname.toLowerCase().replace(/\.$/, ""); } catch { return ""; }
}

function rotate(list, seed) {
  if (!list.length) return [];
  const start = ((Math.round(Number(seed) || 0) % list.length) + list.length) % list.length;
  return [...list.slice(start), ...list.slice(0, start)];
}

function countByType(cards) {
  const out = {};
  for (const card of cards || []) {
    const key = String(card?.type || "admin");
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

/** 可复现的伪随机（同一 seed 同一批），避免测试与「换一批」出现不可控抖动。 */
function seededRandom(seed) {
  let state = (Math.round(Number(seed) || 1) >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export const presetSourceDefaults = Object.freeze({
  mode: DEFAULT_PRESET_SOURCE_MODE,
  minAdminPresets: DEFAULT_MIN_ADMIN_PRESETS,
  count: DEFAULT_CARD_COUNT,
  mix: DEFAULT_PRESET_MIX,
});
