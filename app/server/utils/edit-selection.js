/**
 * 结构化「局部编辑选区」契约 —— walangx-edit-selection-v1
 *
 * 结构参照 GenBox 的 precision_edit 批注契约（main.py）：
 *   - 契约名版本化（PRECISION_ANNOTATION_CONTRACT_V1/V2/V3），不认的版本直接失败；
 *   - 坐标全部是相对底图的 0–1 归一化比例，越界即失败；
 *   - 每条批注带 label（正整数、唯一）与 instruction（该区域要做什么）；
 *   - 数量 / 文字长度 / 笔刷点数都有硬上限，几何非法（零宽高、出界、箭头两端重合）fail-closed；
 *   - selection_mode 区分 annotation（批注只是说明）与 local（批注即编辑区域）。
 *
 * 针对我们的技术栈补两件事（GenBox 里对应 precision_selection_mode=local 与批注覆盖图）：
 *   1) 把归一化选区栅格化成 white=edit / black=keep 的遮罩，交给任意支持遮罩的编辑模型，
 *      因此局部编辑不绑定 seedream；
 *   2) 同时产出 seedream 原生的 <bbox>x1 y1 x2 y2</bbox> 提示词块，模型支持原生 bbox 时优先走它。
 *      <bbox> 令牌用 0–999 整数，与 server/utils/seedream-bbox.js 完全一致。
 *
 * 遮罩约定：白 = 可编辑，黑 = 保持（与 server/utils/ai-edit-mask.js 相同）。
 */
import sharp from "sharp";

export const EDIT_SELECTION_CONTRACT = "walangx-edit-selection-v1";
export const EDIT_SELECTION_CONTRACTS = Object.freeze(new Set([EDIT_SELECTION_CONTRACT]));

export const EDIT_SELECTION_ANNOTATION_TYPES = Object.freeze(
  new Set(["rectangle", "ellipse", "brush"]),
);
export const EDIT_SELECTION_MODES = Object.freeze(new Set(["annotation", "local"]));

export const MAX_EDIT_SELECTION_ANNOTATIONS = 20;
export const MAX_EDIT_SELECTION_BRUSH_POINTS = 1024;
export const MAX_EDIT_SELECTION_TEXT = 500;
export const MAX_EDIT_SELECTION_FEATHER = 64;
/** 选区占整图比例的下限：小于该值视为误触（GenBox 用 5px 绝对下限，我们用比例以适配任意分辨率）。 */
export const MIN_EDIT_SELECTION_RATIO = 0.005;

const COORDINATE_FIELDS = Object.freeze({
  rectangle: ["x", "y", "width", "height"],
  ellipse: ["x", "y", "width", "height"],
  brush: [],
});

/** fail-closed 错误：带稳定 code，路由层可直接回 400。 */
export class EditSelectionError extends Error {
  constructor(code, message, field = "") {
    super(message);
    this.name = "EditSelectionError";
    this.code = code;
    this.field = field;
    this.httpStatus = 400;
  }
}

function fail(code, message, field = "") {
  throw new EditSelectionError(code, message, field);
}

export function isEditSelectionPayload(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function normalizedCoordinate(raw, field, index) {
  const value = raw?.[field];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(
      "edit_selection_coordinate_invalid",
      `annotations[${index}].${field} 必须是数字`,
      `annotations[${index}].${field}`,
    );
  }
  if (value < 0 || value > 1) {
    fail(
      "edit_selection_coordinate_invalid",
      `annotations[${index}].${field} 必须落在 0–1 之间`,
      `annotations[${index}].${field}`,
    );
  }
  return value;
}

function safeInstruction(raw, index) {
  const value = raw?.instruction;
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") {
    fail(
      "edit_selection_instruction_invalid",
      `annotations[${index}].instruction 必须是字符串`,
      `annotations[${index}].instruction`,
    );
  }
  const text = value.trim();
  if (text.length > MAX_EDIT_SELECTION_TEXT) {
    fail(
      "edit_selection_instruction_exceeded",
      `annotations[${index}].instruction 超过 ${MAX_EDIT_SELECTION_TEXT} 字`,
      `annotations[${index}].instruction`,
    );
  }
  // 指令不允许夹带 URL / HTML / 文件路径，避免把选区请求变成外链或注入通道
  if (/https?:\/\//i.test(text) || /<[a-z!/]/i.test(text) || /[A-Za-z]:\\/.test(text)) {
    fail(
      "edit_selection_instruction_unsafe",
      `annotations[${index}].instruction 不能包含链接、HTML 或本地路径`,
      `annotations[${index}].instruction`,
    );
  }
  return text;
}

function normalizedPoints(raw, index) {
  const points = raw?.points;
  if (!Array.isArray(points) || points.length < 2) {
    fail(
      "edit_selection_geometry_invalid",
      `annotations[${index}].points 至少需要 2 个点`,
      `annotations[${index}].points`,
    );
  }
  if (points.length > MAX_EDIT_SELECTION_BRUSH_POINTS) {
    fail(
      "edit_selection_points_exceeded",
      `annotations[${index}].points 超过 ${MAX_EDIT_SELECTION_BRUSH_POINTS} 个点`,
      `annotations[${index}].points`,
    );
  }
  return points.map((point, pointIndex) => {
    if (!point || typeof point !== "object") {
      fail(
        "edit_selection_geometry_invalid",
        `annotations[${index}].points[${pointIndex}] 必须是 {x,y}`,
        `annotations[${index}].points`,
      );
    }
    return {
      x: normalizedCoordinate(point, "x", `${index}.points[${pointIndex}]`),
      y: normalizedCoordinate(point, "y", `${index}.points[${pointIndex}]`),
    };
  });
}

/**
 * 校验并归一化一处选区。任何不合法都抛 EditSelectionError（绝不静默降级为全图编辑）。
 */
export function normalizeEditSelection(raw, options = {}) {
  if (!isEditSelectionPayload(raw)) {
    fail("edit_selection_invalid", "局部编辑选区必须是对象", "editSelection");
  }
  const contract = String(raw.contract || "").trim();
  if (!EDIT_SELECTION_CONTRACTS.has(contract)) {
    fail(
      "edit_selection_contract_unsupported",
      `不支持的选区契约：${contract || "(空)"}`,
      "contract",
    );
  }

  const selectionMode = String(raw.selectionMode || raw.precision_selection_mode || "local")
    .trim()
    .toLowerCase();
  if (!EDIT_SELECTION_MODES.has(selectionMode)) {
    fail("edit_selection_mode_invalid", "selectionMode 只能是 annotation 或 local", "selectionMode");
  }

  const featherRaw = raw.feather ?? 0;
  if (typeof featherRaw !== "number" || !Number.isFinite(featherRaw) || featherRaw < 0) {
    fail("edit_selection_feather_invalid", "feather 必须是不小于 0 的数字", "feather");
  }
  if (featherRaw > MAX_EDIT_SELECTION_FEATHER) {
    fail(
      "edit_selection_feather_invalid",
      `feather 不能超过 ${MAX_EDIT_SELECTION_FEATHER}`,
      "feather",
    );
  }

  const list = raw.annotations;
  if (!Array.isArray(list) || !list.length) {
    fail("edit_selection_annotations_required", "局部编辑至少需要一个选区", "annotations");
  }
  if (list.length > MAX_EDIT_SELECTION_ANNOTATIONS) {
    fail(
      "edit_selection_annotations_exceeded",
      `选区数量不能超过 ${MAX_EDIT_SELECTION_ANNOTATIONS}`,
      "annotations",
    );
  }

  const maxImageIndex = Number.isInteger(options.imageCount) && options.imageCount > 0
    ? options.imageCount - 1
    : 0;
  const seenLabels = new Set();
  const annotations = list.map((item, index) => {
    if (!item || typeof item !== "object") {
      fail("edit_selection_annotation_invalid", `annotations[${index}] 必须是对象`, `annotations[${index}]`);
    }
    const type = String(item.type || "").trim().toLowerCase();
    if (!EDIT_SELECTION_ANNOTATION_TYPES.has(type)) {
      fail(
        "edit_selection_annotation_type_unsupported",
        `annotations[${index}].type 不受支持：${type || "(空)"}`,
        `annotations[${index}].type`,
      );
    }

    const labelRaw = item.label;
    if (labelRaw !== undefined && (typeof labelRaw !== "number" || !Number.isInteger(labelRaw) || labelRaw <= 0)) {
      fail(
        "edit_selection_label_invalid",
        `annotations[${index}].label 必须是正整数`,
        `annotations[${index}].label`,
      );
    }
    const label = typeof labelRaw === "number" ? labelRaw : index + 1;
    if (seenLabels.has(label)) {
      fail("edit_selection_label_duplicate", `annotations[${index}].label 重复`, `annotations[${index}].label`);
    }
    seenLabels.add(label);

    let imageIndex = Number(item.imageIndex ?? 0);
    if (!Number.isInteger(imageIndex) || imageIndex < 0 || imageIndex > maxImageIndex) {
      fail(
        "edit_selection_image_index_invalid",
        `annotations[${index}].imageIndex 超出可用图片范围`,
        `annotations[${index}].imageIndex`,
      );
    }
    imageIndex = Math.max(0, imageIndex);

    const normalized = { type, label, imageIndex, instruction: safeInstruction(item, index) };

    if (type === "brush") {
      normalized.points = normalizedPoints(item, index);
      const xs = normalized.points.map(point => point.x);
      const ys = normalized.points.map(point => point.y);
      normalized.bounds = {
        x: Math.min(...xs),
        y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      };
    } else {
      for (const field of COORDINATE_FIELDS[type]) {
        normalized[field] = normalizedCoordinate(item, field, index);
      }
      if (normalized.width <= 0 || normalized.height <= 0) {
        fail(
          "edit_selection_geometry_invalid",
          `annotations[${index}].${type} 的宽高必须大于 0`,
          `annotations[${index}]`,
        );
      }
      if (normalized.x + normalized.width > 1.0000001 || normalized.y + normalized.height > 1.0000001) {
        fail(
          "edit_selection_geometry_invalid",
          `annotations[${index}].${type} 超出画布范围`,
          `annotations[${index}]`,
        );
      }
      normalized.bounds = {
        x: normalized.x,
        y: normalized.y,
        width: normalized.width,
        height: normalized.height,
      };
    }

    if (
      normalized.bounds.width < MIN_EDIT_SELECTION_RATIO
      || normalized.bounds.height < MIN_EDIT_SELECTION_RATIO
    ) {
      fail(
        "edit_selection_geometry_too_small",
        `annotations[${index}] 选区过小，请重新框选`,
        `annotations[${index}]`,
      );
    }
    return normalized;
  });

  const assetId = String(raw.assetId || "").trim().slice(0, 160);
  return {
    contract,
    selectionMode,
    feather: Math.round(featherRaw),
    assetId,
    annotations,
  };
}

/** 选区并集（归一化）。 */
export function editSelectionBounds(selection) {
  const list = selection?.annotations || [];
  if (!list.length) return null;
  const x1 = Math.min(...list.map(item => item.bounds.x));
  const y1 = Math.min(...list.map(item => item.bounds.y));
  const x2 = Math.max(...list.map(item => item.bounds.x + item.bounds.width));
  const y2 = Math.max(...list.map(item => item.bounds.y + item.bounds.height));
  return { x1, y1, x2, y2, width: x2 - x1, height: y2 - y1 };
}

/** seedream 原生提示词令牌使用 0–999 整数（与 seedream-bbox.js 的 clampCoordinate 一致）。 */
export function editSelectionBBoxToken(bounds) {
  const token = value => Math.max(0, Math.min(999, Math.round(Number(value) * 999)));
  return `<bbox>${token(bounds.x1)} ${token(bounds.y1)} ${token(bounds.x2)} ${token(bounds.y2)}</bbox>`;
}

/**
 * 模型支持原生 bbox 时使用的提示词：把归一化选区翻成 <bbox> 令牌。
 * 与 server/utils/seedream-bbox.js 的 buildSeedreamBBoxPrompt 输出语义一致。
 */
export function buildEditSelectionBBoxPrompt(selection, prompt = "") {
  const bounds = editSelectionBounds(selection);
  if (!bounds) fail("edit_selection_annotations_required", "局部编辑至少需要一个选区", "annotations");
  const instruction = String(prompt || "").trim();
  if (!instruction) fail("edit_selection_prompt_required", "请输入区域编辑要求", "prompt");
  return {
    prompt: [
      `请仅编辑${editSelectionBBoxToken(bounds)}区域。`,
      `编辑要求：${instruction}`,
      "未选区域和整体构图保持不变。",
    ].join("\n"),
    bounds,
  };
}

/** 逐条批注指令合并成一句（与整体指令去重），供遮罩类模型使用。 */
export function buildEditSelectionInstruction(selection, prompt = "") {
  const base = String(prompt || "").trim();
  const perShape = (selection?.annotations || [])
    .map(item => item.instruction)
    .filter(Boolean);
  const seen = new Set();
  const parts = [];
  for (const part of [base, ...perShape]) {
    const text = String(part || "").trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    parts.push(text);
  }
  const merged = parts.join("；");
  if (!merged) fail("edit_selection_prompt_required", "请输入区域编辑要求", "prompt");
  return merged;
}

/** 给对话 agent 看的选区上下文块（归一化比例，人类可读）。 */
export function buildEditSelectionContext(selection) {
  if (!selection?.annotations?.length) return "";
  const pct = value => `${Math.round(value * 1000) / 10}%`;
  const lines = selection.annotations.map(item => {
    const box = item.bounds;
    const region = `左 ${pct(box.x)} 上 ${pct(box.y)} 宽 ${pct(box.width)} 高 ${pct(box.height)}`;
    const shape = item.type === "rectangle" ? "矩形" : item.type === "ellipse" ? "椭圆" : "涂抹";
    return `- 区域${item.label}（${shape}，图${item.imageIndex + 1}，${region}）${item.instruction ? `：${item.instruction}` : ""}`;
  });
  return [
    "",
    "",
    "[局部编辑选区]",
    `用户已在底图上框定 ${selection.annotations.length} 个待编辑区域，坐标是相对图片的归一化比例：`,
    ...lines,
    "请只改动上述区域，未选区域必须保持原样；解析度、尺寸模式按严格模式处理。",
  ].join("\n");
}

function selectionShapesToSvg(selection, width, height, strokeWidth) {
  const shapes = selection.annotations.map(item => {
    if (item.type === "rectangle") {
      return `<rect x="${item.x * width}" y="${item.y * height}" width="${item.width * width}" height="${item.height * height}" fill="#ffffff"/>`;
    }
    if (item.type === "ellipse") {
      const cx = (item.x + item.width / 2) * width;
      const cy = (item.y + item.height / 2) * height;
      return `<ellipse cx="${cx}" cy="${cy}" rx="${(item.width * width) / 2}" ry="${(item.height * height) / 2}" fill="#ffffff"/>`;
    }
    const points = item.points.map(point => `${point.x * width},${point.y * height}`).join(" ");
    return `<polyline points="${points}" fill="none" stroke="#ffffff" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join("");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#000000"/>`,
    shapes,
    "</svg>",
  ].join("");
}

/**
 * 把归一化选区栅格化成遮罩 PNG（white=edit）。与 ai-edit-mask.js 的 normalizeEditMask 返回同形状，
 * 但坐标来自结构化契约，不依赖客户端上传的遮罩像素，因此更可信。
 * feather > 0 时做高斯柔化（软边遮罩）；下游若需要二值遮罩，其 >128 阈值仍能正确取到区域。
 */
export async function buildEditSelectionMask(selection, options = {}) {
  const width = Math.round(Number(options.width));
  const height = Math.round(Number(options.height));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    fail("edit_selection_source_size_invalid", "底图尺寸无效，无法生成选区遮罩", "width");
  }
  const bounds = editSelectionBounds(selection);
  if (!bounds) fail("edit_selection_annotations_required", "局部编辑至少需要一个选区", "annotations");

  // 笔刷线宽按短边 3% 给，保证涂抹在不同分辨率下观感一致
  const strokeWidth = Math.max(2, Math.round(Math.min(width, height) * 0.03));
  const svg = Buffer.from(selectionShapesToSvg(selection, width, height, strokeWidth));
  let pipeline = sharp(svg).greyscale();
  if (selection.feather > 0) pipeline = pipeline.blur(Math.max(0.3, selection.feather / 2));
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });

  const total = info.width * info.height;
  const rgba = Buffer.alloc(total * 4);
  let covered = 0;
  for (let i = 0; i < total; i++) {
    const value = data[i];
    if (value > 128) covered += 1;
    const offset = i * 4;
    rgba[offset] = value;
    rgba[offset + 1] = value;
    rgba[offset + 2] = value;
    rgba[offset + 3] = 255;
  }
  const coverage = total ? covered / total : 0;
  if (!total || coverage < 0.0005) {
    fail("edit_selection_geometry_too_small", "选区过小，遮罩为空", "annotations");
  }
  const png = await sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();

  return {
    mask: { base64: png.toString("base64"), mime: "image/png", name: "selection-mask.png" },
    coverage,
    empty: false,
    width: info.width,
    height: info.height,
    feathered: selection.feather > 0,
    bounds: {
      x1: Math.round(bounds.x1 * info.width),
      y1: Math.round(bounds.y1 * info.height),
      x2: Math.round(bounds.x2 * info.width),
      y2: Math.round(bounds.y2 * info.height),
    },
    normalizedBounds: bounds,
  };
}

/**
 * 服务端直接从底图字节推导遮罩：尺寸以底图为准，因此客户端无法通过伪造尺寸放大/缩小编辑区域。
 */
export async function buildEditSelectionMaskForSource(selection, sourceBase64) {
  const clean = String(sourceBase64 || "").replace(/^data:[^;]+;base64,/, "");
  if (!clean) fail("edit_selection_source_missing", "缺少底图，无法生成选区遮罩", "image");
  let meta = null;
  try {
    meta = await sharp(Buffer.from(clean, "base64")).metadata();
  } catch {
    fail("edit_selection_source_invalid", "底图无法解析，无法生成选区遮罩", "image");
  }
  const width = Number(meta?.width) || 0;
  const height = Number(meta?.height) || 0;
  if (!width || !height) fail("edit_selection_source_size_invalid", "底图尺寸无效，无法生成选区遮罩", "width");
  return buildEditSelectionMask(selection, { width, height });
}

/**
 * 该选区能否压成一个原生 <bbox> 令牌。
 * 只有「单个矩形」能精确表达；椭圆与涂抹是 bbox 无法描述的几何，多个区域也无法合并成一个框，
 * 这几种情况都必须走遮罩路径。
 */
export function editSelectionSupportsNativeBBox(selection) {
  const list = selection?.annotations || [];
  return list.length === 1 && list[0].type === "rectangle";
}

/** 与 editSelectionSupportsNativeBBox 互补，用于决定是否必须生成遮罩。 */
export function editSelectionRequiresMask(selection) {
  const list = selection?.annotations || [];
  if (!list.length) return false;
  return !editSelectionSupportsNativeBBox(selection);
}
