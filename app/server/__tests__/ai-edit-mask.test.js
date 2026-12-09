import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { normalizeEditMask, parseMaskPayload, withLocalEditPrompt } from "../utils/ai-edit-mask.js";

/** 造一张中心白色矩形、边缘做 4px 渐变的遮罩，用来观察二值化与软边保留的差别。 */
async function featheredMaskBase64(size = 64, feather = 4) {
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    `<defs><filter id="f"><feGaussianBlur stdDeviation="${feather}"/></filter></defs>`,
    `<rect width="${size}" height="${size}" fill="#000"/>`,
    `<rect x="${size / 4}" y="${size / 4}" width="${size / 2}" height="${size / 2}" fill="#fff" filter="url(#f)"/>`,
    "</svg>",
  ].join("");
  return (await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64");
}

async function greyscaleValues(base64) {
  const { data, info } = await sharp(Buffer.from(base64, "base64"))
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, info };
}

async function alphaValues(base64) {
  const { data, info } = await sharp(Buffer.from(base64, "base64"))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const alpha = new Uint8Array(info.width * info.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
  return alpha;
}

describe("ai-edit mask normalization", () => {
  it("parses string and object payloads and rejects empty ones", () => {
    expect(parseMaskPayload("data:image/png;base64,AAAA")).toMatchObject({ base64: "AAAA", mime: "image/png" });
    expect(parseMaskPayload({ data: "BBBB", type: "image/webp", name: "m.webp" })).toMatchObject({
      base64: "BBBB",
      mime: "image/webp",
      name: "m.webp",
    });
    expect(parseMaskPayload("")).toBeNull();
    expect(parseMaskPayload(null)).toBeNull();
    expect(parseMaskPayload({})).toBeNull();
  });

  it("binarizes by default and keeps the white=edit contract", async () => {
    const source = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 10, b: 10 } },
    }).png().toBuffer();
    const result = await normalizeEditMask({ base64: await featheredMaskBase64(), mime: "image/png" }, source.toString("base64"));
    expect(result.empty).toBe(false);
    expect(result.soft).toBe(false);
    const { data, info } = await greyscaleValues(result.mask.base64);
    const values = new Set();
    for (let i = 0; i < info.width * info.height; i++) values.add(data[i]);
    // 默认必须只有 0 / 255
    expect([...values].sort((a, b) => a - b)).toEqual([0, 255]);
    // OpenAI alpha 语义：可编辑区透明
    const alpha = await alphaValues(result.openAiMask.base64);
    expect([...new Set(alpha)].sort((a, b) => a - b)).toEqual([0, 255]);
  });

  it("preserves soft edges when asked, so feather survives the normalizer", async () => {
    const source = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 10, b: 10 } },
    }).png().toBuffer();
    const result = await normalizeEditMask(
      { base64: await featheredMaskBase64(), mime: "image/png" },
      source.toString("base64"),
      { preserveSoftEdges: true },
    );
    expect(result.empty).toBe(false);
    expect(result.soft).toBe(true);
    const { data, info } = await greyscaleValues(result.mask.base64);
    let mid = 0;
    for (let i = 0; i < info.width * info.height; i++) if (data[i] > 8 && data[i] < 247) mid++;
    expect(mid).toBeGreaterThan(0);

    // alpha 是 255 - 灰阶：白区（可编辑）alpha 逼近 0，黑区保持 255，过渡带处于中间
    const alpha = await alphaValues(result.openAiMask.base64);
    let midAlpha = 0;
    for (let i = 0; i < alpha.length; i++) if (alpha[i] > 8 && alpha[i] < 247) midAlpha++;
    expect(midAlpha).toBeGreaterThan(0);
  });

  it("keeps coverage and bounds semantics identical across both modes", async () => {
    const source = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 10, b: 10 } },
    }).png().toBuffer();
    const payload = { base64: await featheredMaskBase64(), mime: "image/png" };
    const hard = await normalizeEditMask(payload, source.toString("base64"));
    const soft = await normalizeEditMask(payload, source.toString("base64"), { preserveSoftEdges: true });
    expect(soft.coverage).toBe(hard.coverage);
    expect(soft.bounds).toEqual(hard.bounds);
    expect(soft.normalizedBounds).toEqual(hard.normalizedBounds);
  });

  it("treats an all-black mask as empty instead of a full-canvas edit", async () => {
    const black = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 0, g: 0, b: 0 } },
    }).png().toBuffer();
    const result = await normalizeEditMask({ base64: black.toString("base64") }, null, { preserveSoftEdges: true });
    expect(result.empty).toBe(true);
    expect(result.mask).toBeNull();
    expect(result.coverage).toBe(0);
  });

  it("resizes a mismatched mask onto the source dimensions", async () => {
    const source = await sharp({
      create: { width: 40, height: 20, channels: 3, background: { r: 0, g: 0, b: 0 } },
    }).png().toBuffer();
    const result = await normalizeEditMask({ base64: await featheredMaskBase64(64, 2) }, source.toString("base64"));
    expect(result.width).toBe(40);
    expect(result.height).toBe(20);
  });

  it("adds the local-edit instruction only once", () => {
    expect(withLocalEditPrompt("换成纯白背景", false)).toBe("换成纯白背景");
    const once = withLocalEditPrompt("换成纯白背景", true);
    expect(once).toContain("[局部编辑]");
    expect(withLocalEditPrompt(once, true)).toBe(once);
    expect(withLocalEditPrompt("", true)).toContain("[局部编辑]");
  });
});
