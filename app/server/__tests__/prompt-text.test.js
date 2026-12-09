import { describe, expect, it } from "vitest";
import { READABLE_PROMPT_MAX_LENGTH, promptToReadableText, readablePromptDescription } from "../utils/prompt-text.js";

describe("promptToReadableText", () => {
  it("flattens a JSON spec into readable key: value lines", () => {
    const raw = JSON.stringify({
      type: "e-commerce livestream UI mockup",
      subject: { description: "young Asian woman holding a racket" },
      layout: { top_header: { host_info: { name: "小鹿运动优选", stats: "12.8万本场点赞" } } },
    });
    const text = promptToReadableText(raw);
    expect(text).toContain("type: e-commerce livestream UI mockup");
    expect(text).toContain("description: young Asian woman holding a racket");
    // 键取最后一段，不带 layout.top_header.host_info 这类噪声前缀
    expect(text).toContain("name: 小鹿运动优选");
    expect(text).not.toContain("layout");
    expect(text).not.toMatch(/^\s*[{[]/);
  });

  it("joins primitive arrays with a separator and recurses object arrays", () => {
    const raw = JSON.stringify({
      bullet_points: { count: 3, items: ["透气速干", "弹力舒适", "运动百搭"] },
      cards: [{ title: "A" }, { title: "B" }],
    });
    const text = promptToReadableText(raw);
    expect(text).toContain("items: 透气速干、弹力舒适、运动百搭");
    expect(text).toContain("title: A");
    expect(text).toContain("title: B");
    expect(text).toContain("count: 3");
  });

  it("strips argument template wrappers down to the default value", () => {
    expect(promptToReadableText(JSON.stringify({ price: '{argument name="price" default="￥129"}' })))
      .toBe("price: ￥129");
    expect(promptToReadableText(JSON.stringify({ t: "{argument name='t' default='活力开场'}" })))
      .toBe("t: 活力开场");
    // 没有 default 的模板壳剥完为空 → 拍平结果为空 → 安全回退到原文，不产出空提示词
    expect(promptToReadableText(JSON.stringify({ t: '{argument name="only"}' })))
      .toBe('{"t":"{argument name=\\"only\\"}"}');
  });

  it("keeps numbers and booleans", () => {
    const text = promptToReadableText(JSON.stringify({ count: 2, transparent: true, ratio: 3.5 }));
    expect(text).toContain("count: 2");
    expect(text).toContain("transparent: true");
    expect(text).toContain("ratio: 3.5");
  });

  it("flattens JSON embedded after a bracket prefix, keeping the prefix", () => {
    const raw = '[中文]\n{ "相机参数": { "镜头": "24mm" }, "特征": ["苍白", "大眼"] }';
    const text = promptToReadableText(raw);
    expect(text.startsWith("[中文]")).toBe(true);
    expect(text).toContain("镜头: 24mm");
    expect(text).toContain("特征: 苍白、大眼");
    expect(text).not.toContain('"相机参数"');
  });

  it("keeps text before and after embedded JSON", () => {
    const raw = '[中文] {"a":"甲"} [English] {"b":"乙"}';
    const text = promptToReadableText(raw);
    expect(text).toContain("[中文]");
    expect(text).toContain("a: 甲");
    expect(text).toContain("[English]");
    expect(text).toContain("b: 乙");
  });

  it("unwraps argument templates in plain text and leaves other bracket prompts untouched", () => {
    // 纯文本里的模板壳 → 默认值（26 条提示词以这种占位开头）
    expect(promptToReadableText('{argument name="voice" default="chatgpt voice"} if it were a character'))
      .toBe("chatgpt voice if it were a character");
    // 方括号前缀是正常提示词的一部分，必须原样保留
    const bracketed = "[BRAND NAME]. You are a world-class editorial designer. STEP 1: - do this";
    expect(promptToReadableText(bracketed)).toBe(bracketed);
    expect(promptToReadableText("[中文] 生成一张海报")).toBe("[中文] 生成一张海报");
  });

  it("returns plain prompts untouched — conversion must never damage normal text", () => {
    const plain = "A photorealistic portrait of a woman in a white polo shirt, studio lighting.";
    expect(promptToReadableText(plain)).toBe(plain);
    expect(promptToReadableText("  spaced text  ")).toBe("spaced text");
  });

  it("returns the raw text when it only looks like JSON but does not parse", () => {
    const broken = '{ "type": "x", oops }';
    expect(promptToReadableText(broken)).toBe(broken);
  });

  it("handles empty, null and scalar JSON safely", () => {
    expect(promptToReadableText("")).toBe("");
    expect(promptToReadableText(null)).toBe("");
    expect(promptToReadableText(undefined)).toBe("");
    // 只有以 { 或 [ 开头才当作结构化提示词；普通带引号的文本原样保留，避免误改
    expect(promptToReadableText('"just a string"')).toBe('"just a string"');
    expect(promptToReadableText("{}")).toBe("{}");
  });

  it("caps very long specs", () => {
    const raw = JSON.stringify(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`k${i}`, "v".repeat(20)])));
    const text = promptToReadableText(raw);
    expect(text.length).toBeLessThanOrEqual(READABLE_PROMPT_MAX_LENGTH + 1);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("readablePromptDescription", () => {
  it("prefers a non-JSON description", () => {
    expect(readablePromptDescription({ description: "帮我生成 4 张主图", prompt: "{}" })).toBe("帮我生成 4 张主图");
  });

  it("falls back to the readable prompt when the description itself is JSON", () => {
    const item = {
      description: '{"type":"poster","subject":{"description":"a cat"}}',
      prompt: '{"type":"poster","subject":{"description":"a cat"}}',
    };
    const text = readablePromptDescription(item);
    expect(text).toContain("type: poster");
    expect(text).not.toMatch(/^\s*[{[]/);
  });

  it("collapses newlines into one line and caps the length", () => {
    const item = { prompt: JSON.stringify({ a: "x".repeat(200), b: "y".repeat(200) }) };
    const text = readablePromptDescription(item);
    expect(text).not.toContain("\n");
    expect(text.length).toBeLessThanOrEqual(81);
    expect(text.endsWith("…")).toBe(true);
  });
});
