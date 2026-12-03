/**
 * AI local-edit mask helpers.
 * Mask convention: white = edit region, black = keep.
 */
import sharp from "sharp";

function stripDataUrl(value = "") {
  const text = String(value || "");
  const idx = text.indexOf("base64,");
  return idx >= 0 ? text.slice(idx + 7) : text;
}

export function parseMaskPayload(mask) {
  if (!mask) return null;
  if (typeof mask === "string") {
    const base64 = stripDataUrl(mask).trim();
    if (!base64) return null;
    return { base64, mime: "image/png", name: "mask.png" };
  }
  if (typeof mask === "object") {
    const base64 = stripDataUrl(mask.base64 || mask.data || "").trim();
    if (!base64) return null;
    return {
      base64,
      mime: String(mask.mime || mask.type || "image/png"),
      name: String(mask.name || "mask.png"),
    };
  }
  return null;
}

/**
 * Resize + binarize mask to source image size.
 * Empty / all-black masks return empty:true (caller should treat as full edit).
 *
 * options.preserveSoftEdges：保留选区边缘的灰阶（不二值化）。
 * OpenAI 图片编辑的 mask 是 alpha 语义，本来就支持抗锯齿软边；结构化选区带 feather 时
 * 必须走这条路，否则 >128 的二值化会把柔化全部吃掉。
 */
export async function normalizeEditMask(maskPayload, sourceBase64, options = {}) {
  const preserveSoftEdges = options.preserveSoftEdges === true;
  const parsed = parseMaskPayload(maskPayload);
  if (!parsed?.base64) return { mask: null, coverage: 0, empty: true, soft: false };

  const sourceClean = stripDataUrl(sourceBase64 || "");
  let targetW = 0;
  let targetH = 0;
  if (sourceClean) {
    try {
      const meta = await sharp(Buffer.from(sourceClean, "base64")).metadata();
      targetW = Number(meta.width) || 0;
      targetH = Number(meta.height) || 0;
    } catch {
      /* ignore — keep mask native size */
    }
  }

  let pipeline = sharp(Buffer.from(parsed.base64, "base64")).ensureAlpha();
  if (targetW > 0 && targetH > 0) {
    pipeline = pipeline.resize(targetW, targetH, { fit: "fill", kernel: sharp.kernel.nearest });
  }

  const { data, info } = await pipeline.greyscale().raw().toBuffer({ resolveWithObject: true });
  const total = info.width * info.height;
  if (!total) return { mask: null, coverage: 0, empty: true, soft: false };

  const rgba = Buffer.alloc(total * 4);
  const openAiRgba = Buffer.alloc(total * 4, 255);
  let white = 0;
  let minX = info.width;
  let minY = info.height;
  let maxX = -1;
  let maxY = -1;
  for (let i = 0; i < total; i++) {
    const raw = data[i];
    // 边界统计始终用硬阈值，保证 coverage / bounds 语义不随柔化变化
    const solid = raw > 128;
    const value = preserveSoftEdges ? raw : (solid ? 255 : 0);
    if (solid) {
      white += 1;
      const x = i % info.width;
      const y = Math.floor(i / info.width);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    const o = i * 4;
    rgba[o] = value;
    rgba[o + 1] = value;
    rgba[o + 2] = value;
    rgba[o + 3] = 255;
    // OpenAI Images edit masks use transparent pixels as the editable area.
    openAiRgba[o + 3] = preserveSoftEdges ? (255 - value) : (solid ? 0 : 255);
  }

  const coverage = white / total;
  // Ignore tiny accidental dots (< 0.05%)
  if (white === 0 || coverage < 0.0005) {
    return { mask: null, coverage, empty: true, width: info.width, height: info.height, soft: preserveSoftEdges };
  }

  const png = await sharp(rgba, {
    raw: { width: info.width, height: info.height, channels: 4 },
  }).png().toBuffer();
  const openAiPng = await sharp(openAiRgba, {
    raw: { width: info.width, height: info.height, channels: 4 },
  }).png().toBuffer();
  const bounds = {
    x1: minX,
    y1: minY,
    x2: maxX + 1,
    y2: maxY + 1,
  };

  return {
    mask: {
      base64: png.toString("base64"),
      mime: "image/png",
      name: "mask.png",
    },
    openAiMask: {
      base64: openAiPng.toString("base64"),
      mime: "image/png",
      name: "mask.png",
    },
    coverage,
    empty: false,
    soft: preserveSoftEdges,
    width: info.width,
    height: info.height,
    bounds,
    normalizedBounds: {
      x1: bounds.x1 / info.width,
      y1: bounds.y1 / info.height,
      x2: bounds.x2 / info.width,
      y2: bounds.y2 / info.height,
    },
  };
}

export function withLocalEditPrompt(prompt = "", hasMask = false) {
  const base = String(prompt || "").trim() || "请根据编辑指令修改图片";
  if (!hasMask) return base;
  if (/局部编辑|遮罩|mask|only edit|painted region/i.test(base)) return base;
  return `${base}\n\n[局部编辑] 仅修改遮罩指定区域，未遮罩区域保持原样，不要改动其它部分。`;
}

/** 兼容不支持原生 mask 的模型：按灰阶遮罩合成，选区外保留底图。 */
export async function compositeLocalEdit(sourceBase64, editedBase64, maskBase64, { width, height } = {}) {
  const source = Buffer.from(stripDataUrl(sourceBase64), "base64");
  const meta = await sharp(source).metadata();
  const targetWidth = Number(width) || meta.width, targetHeight = Number(height) || meta.height;
  const { data: base, info } = await sharp(source).resize(targetWidth, targetHeight, { fit: "fill" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const edited = await sharp(Buffer.from(stripDataUrl(editedBase64), "base64")).resize(info.width, info.height, { fit: "fill" }).ensureAlpha().raw().toBuffer();
  const mask = await sharp(Buffer.from(stripDataUrl(maskBase64), "base64")).resize(info.width, info.height, { fit: "fill" }).removeAlpha().greyscale().raw().toBuffer();
  const output = Buffer.alloc(base.length);
  for (let pixel = 0; pixel < info.width * info.height; pixel++) {
    const weight = mask[pixel] / 255;
    for (let channel = 0; channel < 4; channel++) {
      const index = pixel * 4 + channel;
      output[index] = Math.round(base[index] * (1 - weight) + edited[index] * weight);
    }
  }
  return { base64: (await sharp(output, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer()).toString("base64"), mime: "image/png", width: info.width, height: info.height };
}
