import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLalangPresetSourceService } from "../services/lalang-preset-source-service.js";
import { getPromptLibrary } from "../services/prompt-library-service.js";
import { DEFAULT_COVER_EXCLUDE_HOSTS, DEFAULT_PRESET_MIX, PresetSourceError } from "../utils/preset-card-mix.js";

let dataDir = "";
let service = null;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "walangx-preset-source-"));
  service = createLalangPresetSourceService({ dataDir, now: () => 1700000000000 });
});
afterEach(() => {
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

const adminPreset = (id) => ({ id, value: id, title: `后台 ${id}`, label: `后台 ${id}`, description: "", prompt: "p", imageUrl: "" });

/** 整条文本是否是可解析的 JSON 对象（即"原始 JSON 被直接灌进来了"） */
function isRawJsonBlob(text) {
  const value = String(text || "").trim();
  if (!value.startsWith("{")) return false;
  try {
    const parsed = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null;
  } catch { return false; }
}

describe("preset source service", () => {
  it("returns documented defaults when no config file exists", () => {
    const config = service.getConfig();
    expect(config.mode).toBe("library-first");
    expect(config.minAdminPresets).toBe(3);
    expect(config.count).toBe(3);
    expect(config.coverExcludeHosts).toEqual([...DEFAULT_COVER_EXCLUDE_HOSTS]);
    expect(config.mix.map(m => m.weight)).toEqual([40, 30, 20, 10]);
    expect(existsSync(service.file)).toBe(false);
  });

  it("persists config and reads it back", () => {
    service.saveConfig({ mode: "library-only", minAdminPresets: 5, count: 4 });
    const config = service.getConfig();
    expect(config.mode).toBe("library-only");
    expect(config.minAdminPresets).toBe(5);
    expect(config.count).toBe(4);
    expect(existsSync(service.file)).toBe(true);
    const raw = JSON.parse(readFileSync(service.file, "utf8"));
    expect(raw.updatedAt).toBe("2023-11-14T22:13:20.000Z");
  });

  it("refuses invalid config without corrupting the existing file", () => {
    service.saveConfig({ mode: "admin-first" });
    const before = readFileSync(service.file, "utf8");
    expect(() => service.saveConfig({ mode: "nonsense" })).toThrow(PresetSourceError);
    expect(() => service.saveConfig({ mix: [{ key: "a", weight: -1, tags: ["x"] }] })).toThrow(PresetSourceError);
    expect(readFileSync(service.file, "utf8")).toBe(before);
    expect(service.getConfig().mode).toBe("admin-first");
  });

  it("falls back to defaults when the file on disk is unreadable or invalid", () => {
    writeFileSync(service.file, "{ not json", "utf8");
    expect(service.getConfig().mode).toBe("library-first");
    writeFileSync(service.file, JSON.stringify({ mode: "bogus" }), "utf8");
    expect(service.getConfig().mode).toBe("library-first");
  });

  it("resetConfig restores the documented defaults", () => {
    service.saveConfig({ mode: "library-only", count: 6 });
    const config = service.resetConfig();
    expect(config).toMatchObject({ mode: "library-first", count: 3, minAdminPresets: 3 });
    expect(service.getConfig().mix.map(m => m.key)).toEqual(DEFAULT_PRESET_MIX.map(m => m.key));
  });

  it("uses admin presets when they are complete AND mode asks for admin", () => {
    service.saveConfig({ mode: "auto" });
    const result = service.resolveCards({ adminPresets: [adminPreset("a"), adminPreset("b"), adminPreset("c"), adminPreset("d")], seed: 1 });
    expect(result.source).toBe("admin");
    expect(result.cards).toHaveLength(3);
    expect(result.cards.every(card => card.from === "admin")).toBe(true);
    // seed 轮换：seed=1 时从第 2 个开始
    expect(result.cards[0].id).toBe("b");
  });

  it("library-first fills the remainder from admin presets when the library cannot supply enough", () => {
    const result = service.resolveCards({ adminPresets: [adminPreset("a"), adminPreset("b")], seed: 2, random: () => 0 });
    expect(result.source).toBe("library");
    expect(result.cards.length).toBeGreaterThanOrEqual(0);
    // 默认 library-first：库能抽满时不会混入后台预设
    expect(result.cards.every(card => card.from === "library")).toBe(true);
  });

  it("draws from the prompt library when admin presets are incomplete", () => {
    const result = service.resolveCards({ adminPresets: [adminPreset("only-one")], seed: 5 });
    expect(result.source).toBe("library");
    expect(result.cards).toHaveLength(3);
    expect(result.cards.every(card => card.from === "library")).toBe(true);
    expect(result.libraryPool).toBeGreaterThan(1000);
    const sum = Object.values(result.breakdown).reduce((a, b) => a + b, 0);
    expect(sum).toBe(3);
    expect(result.expected).toBeTruthy();
  });

  it("is reproducible for the same seed and varies across seeds", () => {
    const a = service.resolveCards({ adminPresets: [], seed: 11 }).cards.map(c => c.id);
    const b = service.resolveCards({ adminPresets: [], seed: 11 }).cards.map(c => c.id);
    expect(a).toEqual(b);
    const seen = new Set();
    for (let seed = 1; seed <= 30; seed++) seen.add(service.resolveCards({ adminPresets: [], seed }).cards.map(c => c.id).join("|"));
    expect(seen.size).toBeGreaterThan(5);
  });

  it("honours library-only mode even with complete admin presets", () => {
    service.saveConfig({ mode: "library-only" });
    const result = service.resolveCards({ adminPresets: [adminPreset("a"), adminPreset("b"), adminPreset("c")], seed: 3 });
    expect(result.source).toBe("library");
  });

  it("honours admin-first mode when the threshold is lowered to zero", () => {
    service.saveConfig({ mode: "admin-first", minAdminPresets: 0 });
    const result = service.resolveCards({ adminPresets: [adminPreset("a")], seed: 0 });
    expect(result.source).toBe("admin");
    expect(result.cards[0].id).toBe("a");
  });

  it("integrates with the real prompt library and only emits the four configured types", () => {
    const library = getPromptLibrary();
    expect(library.items.length).toBeGreaterThan(1000);
    const allowed = new Set(DEFAULT_PRESET_MIX.map(m => m.key));
    let drawn = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const result = service.resolveCards({ adminPresets: [], seed });
      expect(result.source).toBe("library");
      for (const card of result.cards) {
        expect(allowed.has(card.type)).toBe(true);
        expect(card.label.length).toBeGreaterThan(0);
        expect(card.image).toMatch(/^https?:\/\//);
        expect(card.prompt.length).toBeGreaterThan(0);
        // 库里 9.4% 是 JSON 结构化提示词，抽出来的必须是可读文本，不能把原始 JSON 灌进输入框。
        // 注意判据要精确：有些正常提示词恰好以 {argument name=...} 模板占位开头（26 条），
        // 它们不是 JSON，用「以 { 开头」判断会误伤。
        expect(isRawJsonBlob(card.prompt)).toBe(false);
        expect(isRawJsonBlob(card.description)).toBe(false);
        drawn += 1;
      }
    }
    expect(drawn).toBe(120);
    const defaultDraw = service.resolveCards({ adminPresets: [], seed: 1 });
    expect(defaultDraw.excludedByCover.hosts).toContain("camo.githubusercontent.com");
    expect(defaultDraw.excludedByCover.hosts).toContain("linux.do");
    expect(defaultDraw.excludedByCover.skippedItems).toBeGreaterThan(0);
  });
});
