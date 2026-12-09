import { describe, expect, it } from "vitest";
import {
  DEFAULT_COVER_EXCLUDE_HOSTS,
  DEFAULT_PRESET_MIX,
  PresetSourceError,
  allocateSlots,
  normalizePresetSourceConfig,
  pickWeightedCards,
  promptItemToPresetCard,
  resolvePresetSource,
} from "../utils/preset-card-mix.js";

const item = (id, tags, over = {}) => ({
  id,
  title: `标题 ${id}`,
  prompt: `prompt ${id}`,
  description: `描述 ${id}`,
  tags,
  coverUrl: `https://cdn.example/${id}.jpg`,
  sourceId: "src",
  sourceName: "来源",
  ...over,
});

/** 线性同余伪随机，保证测试可复现 */
function mulberry(seed) {
  let state = (Math.round(Number(seed) || 1) >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** 覆盖四类标签的候选池 */
const pool = [
  item("e1", ["产品与电商"]),
  item("e2", ["电商主图"]),
  item("e3", ["产品设计"]),
  item("e4", ["产品营销"]),
  item("c1", ["商业视觉"]),
  item("c2", ["品牌设计"]),
  item("c3", ["海报"]),
  item("d1", ["信息图"]),
  item("d2", ["文字渲染"]),
  item("f1", ["有趣"]),
  item("f2", ["漫画 / 故事板"]),
  item("none1", ["界面设计"]), // 不属于任何一类，不应被抽中
];

describe("preset source config", () => {
  it("applies the documented defaults (40/30/20/10, library-first, threshold 3)", () => {
    const config = normalizePresetSourceConfig({});
    expect(config.mode).toBe("library-first");
    expect(config.minAdminPresets).toBe(3);
    expect(config.count).toBe(3);
    expect(config.coverExcludeHosts).toEqual([...DEFAULT_COVER_EXCLUDE_HOSTS]);
    expect(config.mix.map(m => [m.key, m.weight])).toEqual([
      ["ecommerce", 40],
      ["commercial", 30],
      ["editing", 20],
      ["fun", 10],
    ]);
  });

  it("is fail-closed on bad modes, weights, keys, tags and thresholds", () => {
    const bad = [
      [{ mode: "whatever" }, "mode"],
      [{ minAdminPresets: -1 }, "minAdminPresets"],
      [{ minAdminPresets: 999 }, "minAdminPresets"],
      [{ mix: [{ key: "a", weight: -5, tags: ["x"] }] }, "mix[0].weight"],
      [{ mix: [{ key: "a", weight: 200, tags: ["x"] }] }, "mix[0].weight"],
      [{ mix: [{ key: "bad key", weight: 1, tags: ["x"] }] }, "mix[0].key"],
      [{ mix: [{ key: "a", weight: 1, tags: [] }] }, "mix[0].tags"],
      [{ mix: [{ key: "a", weight: 0, tags: ["x"] }, { key: "b", weight: 0, tags: ["y"] }] }, "mix"],
    ];
    for (const [input, field] of bad) {
      try {
        normalizePresetSourceConfig(input);
        throw new Error(`expected PresetSourceError for ${JSON.stringify(input)}`);
      } catch (error) {
        expect(error).toBeInstanceOf(PresetSourceError);
        expect(error.field).toBe(field);
        expect(error.httpStatus).toBe(400);
      }
    }
  });

  it("allows a threshold sized for a large admin preset list", () => {
    expect(normalizePresetSourceConfig({ minAdminPresets: 99 }).minAdminPresets).toBe(99);
    expect(normalizePresetSourceConfig({ minAdminPresets: 200 }).minAdminPresets).toBe(200);
    expect(() => normalizePresetSourceConfig({ minAdminPresets: 201 })).toThrow(PresetSourceError);
  });

  it("rejects duplicate keys and tags shared across buckets (percentages must stay meaningful)", () => {
    expect(() => normalizePresetSourceConfig({
      mix: [{ key: "a", weight: 1, tags: ["x"] }, { key: "a", weight: 1, tags: ["y"] }],
    })).toThrow(/重复/);
    expect(() => normalizePresetSourceConfig({
      mix: [{ key: "a", weight: 1, tags: ["x"] }, { key: "b", weight: 1, tags: ["x"] }],
    })).toThrow(/失去意义/);
  });

  it("ships a disjoint default mapping against the real tag taxonomy", () => {
    const tags = DEFAULT_PRESET_MIX.flatMap(m => m.tags);
    expect(new Set(tags).size).toBe(tags.length);
    // 标签名必须来自提示词库真实标签（抽查几个大标签）
    for (const tag of ["产品与电商", "商业视觉", "信息图", "有趣"]) {
      expect(tags).toContain(tag);
    }
  });
});

describe("slot allocation", () => {
  it("splits 10 cards exactly 4/3/2/1", () => {
    const slots = allocateSlots(DEFAULT_PRESET_MIX, 10);
    expect(slots.get("ecommerce")).toBe(4);
    expect(slots.get("commercial")).toBe(3);
    expect(slots.get("editing")).toBe(2);
    expect(slots.get("fun")).toBe(1);
  });

  it("always sums to the requested count for any count", () => {
    for (let count = 1; count <= 12; count++) {
      const slots = allocateSlots(DEFAULT_PRESET_MIX, count);
      expect([...slots.values()].reduce((a, b) => a + b, 0)).toBe(count);
    }
    // 3 张时按最大余数法落到 1/1/1/0
    expect([...allocateSlots(DEFAULT_PRESET_MIX, 3).values()]).toEqual([1, 1, 1, 0]);
  });
});

describe("weighted picking", () => {
  it("returns the requested count of distinct cards with mapped fields", () => {
    const cards = pickWeightedCards({ items: pool, count: 3, random: mulberry(42) });
    expect(cards).toHaveLength(3);
    expect(new Set(cards.map(c => c.id)).size).toBe(3);
    for (const card of cards) {
      expect(["ecommerce", "commercial", "editing", "fun"]).toContain(card.type);
      expect(card.label).toMatch(/^标题 /);
      expect(card.image).toMatch(/^https:\/\/cdn\.example\//);
      expect(card.value).toBe(`lib:${card.id}`);
    }
  });

  it("never picks items outside the four buckets", () => {
    for (let seed = 0; seed < 200; seed++) {
      const cards = pickWeightedCards({ items: pool, count: 3, random: mulberry(seed) });
      expect(cards.map(c => c.id)).not.toContain("none1");
    }
  });

  it("honours excludeIds so a batch never repeats a card", () => {
    const cards = pickWeightedCards({ items: pool, count: 3, random: mulberry(7), excludeIds: ["e1", "c1", "d1", "f1"] });
    for (const id of ["e1", "c1", "d1", "f1"]) expect(cards.map(c => c.id)).not.toContain(id);
  });

  it("converges to the configured percentages over many batches", () => {
    const random = mulberry(20240607);
    const tally = { ecommerce: 0, commercial: 0, editing: 0, fun: 0 };
    const batches = 4000;
    for (let i = 0; i < batches; i++) {
      for (const card of pickWeightedCards({ items: pool, count: 3, random })) tally[card.type] += 1;
    }
    const total = batches * 3;
    const observed = Object.fromEntries(Object.entries(tally).map(([k, v]) => [k, (v / total) * 100]));
    expect(observed.ecommerce).toBeGreaterThan(37);
    expect(observed.ecommerce).toBeLessThan(43);
    expect(observed.commercial).toBeGreaterThan(27);
    expect(observed.commercial).toBeLessThan(33);
    expect(observed.editing).toBeGreaterThan(17);
    expect(observed.editing).toBeLessThan(23);
    expect(observed.fun).toBeGreaterThan(7);
    expect(observed.fun).toBeLessThan(13);
  });

  it("redistributes weight when a bucket runs dry instead of returning too few cards", () => {
    const onlyEcommerce = [item("e1", ["产品与电商"]), item("e2", ["电商主图"]), item("e3", ["产品设计"])];
    const cards = pickWeightedCards({ items: onlyEcommerce, count: 3, random: mulberry(11) });
    expect(cards).toHaveLength(3);
    expect(cards.every(c => c.type === "ecommerce")).toBe(true);

    const shrunk = pickWeightedCards({ items: onlyEcommerce, count: 5, random: mulberry(12) });
    expect(shrunk).toHaveLength(3); // 只有 3 条可用，不会伪造
  });

  it("prefers items that have a cover, but still uses coverless ones if a bucket has nothing else", () => {
    const mixed = [
      item("e-cover", ["产品与电商"]),
      item("e-nocover", ["电商主图"], { coverUrl: "" }),
    ];
    for (let seed = 0; seed < 30; seed++) {
      const cards = pickWeightedCards({ items: mixed, count: 1, random: mulberry(seed) });
      expect(cards[0].id).toBe("e-cover");
    }
    const coverless = [item("only-a", ["产品与电商"], { coverUrl: "" }), item("only-b", ["电商主图"], { coverUrl: "" })];
    const drawn = pickWeightedCards({ items: coverless, count: 2, random: mulberry(3) });
    expect(drawn).toHaveLength(2);
    expect(drawn.every(c => c.type === "ecommerce")).toBe(true);
  });

  it("excludes configured cover hosts while preserving a bucket when exclusion would empty it", () => {
    const mixed = [
      item("good", ["有趣"], { coverUrl: "https://cdn.jsdelivr.net/good.jpg" }),
      item("bad", ["有趣"], { coverUrl: "https://linux.do/bad.jpg" }),
      item("e", ["产品与电商"], { coverUrl: "https://linux.do/e.jpg" }),
    ];
    const drawn = pickWeightedCards({
      items: mixed,
      mix: [
        { key: "ecommerce", label: "电商", weight: 100, tags: ["产品与电商"] },
        { key: "fun", label: "趣味", weight: 0, tags: ["有趣"] },
      ],
      count: 1,
      random: mulberry(3),
      excludeHosts: ["linux.do"],
    });
    expect(drawn.map(card => card.id)).toEqual(["e"]);
  });

  it("is reproducible for a given random sequence", () => {
    const a = pickWeightedCards({ items: pool, count: 3, random: mulberry(99) });
    const b = pickWeightedCards({ items: pool, count: 3, random: mulberry(99) });
    expect(a.map(c => c.id)).toEqual(b.map(c => c.id));
  });
});

describe("source resolution", () => {
  it("defaults to library-first so the drawn cards are what users actually see", () => {
    expect(resolvePresetSource({ adminCount: 9 })).toBe("library");
    expect(resolvePresetSource({ mode: "library-first", adminCount: 9 })).toBe("library");
  });

  it("auto: complete admin presets win, incomplete fall back to the library", () => {
    expect(resolvePresetSource({ mode: "auto", adminCount: 3, minAdminPresets: 3 })).toBe("admin");
    expect(resolvePresetSource({ mode: "auto", adminCount: 5, minAdminPresets: 3 })).toBe("admin");
    expect(resolvePresetSource({ mode: "auto", adminCount: 2, minAdminPresets: 3 })).toBe("library");
    expect(resolvePresetSource({ mode: "auto", adminCount: 0, minAdminPresets: 3 })).toBe("library");
  });

  it("respects the other modes", () => {
    expect(resolvePresetSource({ mode: "library-only", adminCount: 9 })).toBe("library");
    expect(resolvePresetSource({ mode: "library-first", adminCount: 9 })).toBe("library");
    expect(resolvePresetSource({ mode: "admin-first", adminCount: 9 })).toBe("admin");
    expect(resolvePresetSource({ mode: "admin-first", adminCount: 1, minAdminPresets: 3 })).toBe("library");
  });
});

describe("prompt item to preset card", () => {
  it("keeps the field shape the frontend already consumes", () => {
    const card = promptItemToPresetCard(pool[0], { key: "ecommerce", label: "电商" });
    expect(card).toMatchObject({
      value: "lib:e1",
      label: "标题 e1",
      title: "标题 e1",
      imageUrl: "https://cdn.example/e1.jpg",
      type: "ecommerce",
      typeLabel: "电商",
      from: "library",
    });
    expect(card.prompt).toContain("prompt e1");
  });
});
