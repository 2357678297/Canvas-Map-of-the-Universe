import { describe, it, expect } from "vitest";
import { buildRow } from "../utils/feishu-sheets.js";

describe("feishu-sheets buildRow", () => {
  it("maps fields to 14 columns A-N", () => {
    const row = buildRow({
      timestamp: "2026-01-01T00:00:00.000Z",
      prompt: "test prompt",
      model: "gpt-image-2",
      resolution: "2K",
      ratio: "3:4",
      refImages: [{ name: "a.png" }, { name: "b.jpg" }],
      imageUrl: "data:image/png;base64,abc",
    });
    expect(row.length).toBe(14);
    expect(row[0]).toBe("2026-01-01T00:00:00.000Z");
    expect(row[1]).toBe("test prompt");
    expect(row[2]).toBe("跨境模型");
    expect(row[3]).toBe("2K");
    expect(row[4]).toBe("3:4");
    expect(row[6]).toBe("a.png");
    expect(row[7]).toBe("b.jpg");
    expect(row[12]).toBe("data:image/png;base64,abc");
  });

  it("maps qianwen to 国产模型", () => {
    const row = buildRow({ model: "qianwen-image2-pro" });
    expect(row[2]).toBe("国产模型");
  });

  it("uses defaults for missing fields", () => {
    const row = buildRow({});
    expect(row.length).toBe(14);
    expect(row[3]).toBe("1K");
    expect(row[4]).toBe("1:1");
  });

  it("truncates long prompts to 500 chars", () => {
    const row = buildRow({ prompt: "x".repeat(1000) });
    expect(row[1].length).toBe(500);
  });

  it("handles unknown model name", () => {
    const row = buildRow({ model: "unknown-model" });
    expect(row[2]).toBe("unknown-model");
  });

  it("handles 6 reference images", () => {
    const refs = [{name:"1.png"},{name:"2.png"},{name:"3.png"},{name:"4.png"},{name:"5.png"},{name:"6.png"}];
    const row = buildRow({ refImages: refs });
    expect(row[6]).toBe("1.png");
    expect(row[11]).toBe("6.png");
  });

  it("extracts copyText from prompt ending with 文案：xxx", () => {
    const row = buildRow({ prompt: "这是提示词。文案：限时特惠全场五折" });
    expect(row[1]).toBe("这是提示词");
    expect(row[5]).toBe("限时特惠全场五折");
  });

  it("handles prompt without copyText", () => {
    const row = buildRow({ prompt: "纯提示词没有文案" });
    expect(row[1]).toBe("纯提示词没有文案");
    expect(row[5]).toBe("");
  });

  it("extracts copyText with comma prefix", () => {
    const row = buildRow({ prompt: "提示词内容，文案：新品首发" });
    expect(row[1]).toBe("提示词内容");
    expect(row[5]).toBe("新品首发");
  });
});