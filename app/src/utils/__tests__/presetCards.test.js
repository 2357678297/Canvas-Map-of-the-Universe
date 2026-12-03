import { describe, expect, it } from "vitest";
import {
  ASSISTANT_PRESET_CARD_COUNT,
  fallbackPresetWindow,
  nextPresetSeed,
  normalizePresetCards,
  presetSourceLabel,
  presetTypeLabels,
} from "../presetCards.js";

describe("preset card normalization", () => {
  it("fills label from title and image from imageUrl", () => {
    const cards = normalizePresetCards([
      { id: "a", title: "标题 A", imageUrl: "https://cdn/a.jpg", typeLabel: "电商" },
      { id: "b", label: "已有 label", image: "https://cdn/b.jpg", typeLabel: "商业" },
    ]);
    expect(cards[0]).toMatchObject({ label: "标题 A", image: "https://cdn/a.jpg" });
    expect(cards[1]).toMatchObject({ label: "已有 label", image: "https://cdn/b.jpg" });
  });

  it("keeps the original source fields and tolerates junk input", () => {
    const cards = normalizePresetCards([
      { id: "a", title: "T", prompt: "p", from: "library", type: "fun" },
      null,
      undefined,
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ id: "a", prompt: "p", from: "library", type: "fun" });
    expect(normalizePresetCards(null)).toEqual([]);
    expect(normalizePresetCards("nope")).toEqual([]);
  });

  it("never returns undefined for label/image", () => {
    const [card] = normalizePresetCards([{ id: "x" }]);
    expect(card.label).toBe("");
    expect(card.image).toBe("");
  });
});

describe("preset source labels", () => {
  it("maps known sources and falls back safely", () => {
    expect(presetSourceLabel("library")).toBe("提示词库抽调");
    expect(presetSourceLabel("admin")).toBe("后台预设");
    expect(presetSourceLabel("fallback")).toBe("内置兜底");
    expect(presetSourceLabel("")).toBe("内置兜底");
    expect(presetSourceLabel("something-new")).toBe("内置兜底");
  });
});

describe("preset type labels", () => {
  it("dedupes, keeps order and drops blanks", () => {
    expect(presetTypeLabels([
      { typeLabel: "电商" }, { typeLabel: "商业" }, { typeLabel: "电商" }, { typeLabel: "" }, {}, null,
    ])).toEqual(["电商", "商业"]);
    expect(presetTypeLabels(null)).toEqual([]);
  });
});

describe("fallback rotation window", () => {
  const list = ["a", "b", "c", "d", "e"];

  it("returns a stable window that rotates with the batch", () => {
    expect(fallbackPresetWindow(list, 0)).toEqual(["a", "b", "c"]);
    expect(fallbackPresetWindow(list, 1)).toEqual(["b", "c", "d"]);
    expect(fallbackPresetWindow(list, 4)).toEqual(["e", "a", "b"]);
    expect(fallbackPresetWindow(list, 5)).toEqual(["a", "b", "c"]);
  });

  it("handles negative or broken batch values without crashing", () => {
    expect(fallbackPresetWindow(list, -1)).toEqual(["e", "a", "b"]);
    expect(fallbackPresetWindow(list, "x")).toEqual(["a", "b", "c"]);
  });

  it("shrinks the window when the list is shorter than the card count", () => {
    expect(fallbackPresetWindow(["only"], 0)).toEqual(["only"]);
    expect(fallbackPresetWindow([], 0)).toEqual([]);
  });

  it("respects an explicit count", () => {
    expect(fallbackPresetWindow(list, 0, 5)).toHaveLength(5);
    expect(fallbackPresetWindow(list, 0, 99)).toHaveLength(5);
    expect(ASSISTANT_PRESET_CARD_COUNT).toBe(3);
  });
});

describe("seed progression", () => {
  it("advances and wraps so「换一批」always yields a new seed", () => {
    expect(nextPresetSeed(0)).toBe(1);
    expect(nextPresetSeed(41)).toBe(42);
    expect(nextPresetSeed(99999)).toBe(0);
    expect(nextPresetSeed("x")).toBe(1);
  });
});
