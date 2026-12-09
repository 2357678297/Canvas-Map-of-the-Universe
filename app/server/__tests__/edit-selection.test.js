import { describe, expect, it } from "vitest";
import {
  EDIT_SELECTION_CONTRACT,
  EditSelectionError,
  MAX_EDIT_SELECTION_ANNOTATIONS,
  MAX_EDIT_SELECTION_FEATHER,
  buildEditSelectionBBoxPrompt,
  buildEditSelectionContext,
  buildEditSelectionInstruction,
  buildEditSelectionMask,
  editSelectionBounds,
  editSelectionRequiresMask,
  editSelectionSupportsNativeBBox,
  isEditSelectionPayload,
  normalizeEditSelection,
} from "../utils/edit-selection.js";

const rect = (over = {}) => ({
  type: "rectangle",
  label: 1,
  instruction: "换成纯白影棚背景",
  x: 0.25,
  y: 0.25,
  width: 0.5,
  height: 0.25,
  ...over,
});

const payload = (over = {}) => ({
  contract: EDIT_SELECTION_CONTRACT,
  selectionMode: "local",
  assetId: "asset-1",
  annotations: [rect()],
  ...over,
});

/** 断言非法输入以稳定的 code 失败（fail-closed），而不是静默降级为全图编辑。 */
function expectCode(fn, code) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(EditSelectionError);
    expect(error.code).toBe(code);
    expect(error.httpStatus).toBe(400);
    return;
  }
  throw new Error(`expected EditSelectionError(${code}) but nothing was thrown`);
}

describe("edit-selection contract", () => {
  it("normalizes a valid single rectangle", () => {
    const selection = normalizeEditSelection(payload());
    expect(selection.contract).toBe(EDIT_SELECTION_CONTRACT);
    expect(selection.selectionMode).toBe("local");
    expect(selection.assetId).toBe("asset-1");
    expect(selection.feather).toBe(0);
    expect(selection.annotations).toHaveLength(1);
    expect(selection.annotations[0]).toMatchObject({
      type: "rectangle",
      label: 1,
      imageIndex: 0,
      instruction: "换成纯白影棚背景",
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.25,
    });
    expect(selection.annotations[0].bounds).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.25 });
  });

  it("defaults label to positional order but rejects duplicates and non positive labels", () => {
    const auto = normalizeEditSelection(payload({
      annotations: [rect({ label: undefined }), rect({ label: undefined, x: 0, y: 0, width: 0.1, height: 0.1 })],
    }));
    expect(auto.annotations.map(item => item.label)).toEqual([1, 2]);
    expectCode(() => normalizeEditSelection(payload({
      annotations: [rect({ label: 3 }), rect({ label: 3, x: 0, y: 0, width: 0.1, height: 0.1 })],
    })), "edit_selection_label_duplicate");
    expectCode(() => normalizeEditSelection(payload({ annotations: [rect({ label: 0 })] })), "edit_selection_label_invalid");
    expectCode(() => normalizeEditSelection(payload({ annotations: [rect({ label: 1.5 })] })), "edit_selection_label_invalid");
  });

  it("is fail-closed on contract, mode, feather and annotation count", () => {
    expectCode(() => normalizeEditSelection(payload({ contract: "" })), "edit_selection_contract_unsupported");
    expectCode(() => normalizeEditSelection(payload({ contract: "genbox-annotation-v3" })), "edit_selection_contract_unsupported");
    expectCode(() => normalizeEditSelection(payload({ selectionMode: "everything" })), "edit_selection_mode_invalid");
    expectCode(() => normalizeEditSelection(payload({ feather: -1 })), "edit_selection_feather_invalid");
    expectCode(() => normalizeEditSelection(payload({ feather: MAX_EDIT_SELECTION_FEATHER + 1 })), "edit_selection_feather_invalid");
    expectCode(() => normalizeEditSelection(payload({ annotations: [] })), "edit_selection_annotations_required");
    expectCode(() => normalizeEditSelection(payload({ annotations: "nope" })), "edit_selection_annotations_required");
    expectCode(
      () => normalizeEditSelection(payload({
        annotations: Array.from({ length: MAX_EDIT_SELECTION_ANNOTATIONS + 1 }, (_, i) => rect({ label: i + 1 })),
      })),
      "edit_selection_annotations_exceeded",
    );
    expectCode(() => normalizeEditSelection(null), "edit_selection_invalid");
  });

  it("rejects unsupported annotation types and out-of-range coordinates", () => {
    expectCode(() => normalizeEditSelection(payload({ annotations: [rect({ type: "lasso" })] })), "edit_selection_annotation_type_unsupported");
    expectCode(() => normalizeEditSelection(payload({ annotations: [rect({ x: -0.1 })] })), "edit_selection_coordinate_invalid");
    expectCode(() => normalizeEditSelection(payload({ annotations: [rect({ y: 1.2 })] })), "edit_selection_coordinate_invalid");
    expectCode(() => normalizeEditSelection(payload({ annotations: [rect({ width: "0.5" })] })), "edit_selection_coordinate_invalid");
  });

  it("rejects illegal geometry instead of clamping it", () => {
    expectCode(() => normalizeEditSelection(payload({ annotations: [rect({ width: 0 })] })), "edit_selection_geometry_invalid");
    expectCode(() => normalizeEditSelection(payload({ annotations: [rect({ height: -0.2 })] })), "edit_selection_coordinate_invalid");
    // 0.8 + 0.5 越出画布
    expectCode(() => normalizeEditSelection(payload({ annotations: [rect({ x: 0.8, width: 0.5 })] })), "edit_selection_geometry_invalid");
    expectCode(() => normalizeEditSelection(payload({ annotations: [rect({ width: 0.001, height: 0.4 })] })), "edit_selection_geometry_too_small");
  });

  it("keeps instruction text bounded and refuses links, HTML and local paths", () => {
    expectCode(
      () => normalizeEditSelection(payload({ annotations: [rect({ instruction: "x".repeat(501) })] })),
      "edit_selection_instruction_exceeded",
    );
    expectCode(
      () => normalizeEditSelection(payload({ annotations: [rect({ instruction: "见 https://evil.example/x.png" })] })),
      "edit_selection_instruction_unsafe",
    );
    expectCode(
      () => normalizeEditSelection(payload({ annotations: [rect({ instruction: "<img src=x>" })] })),
      "edit_selection_instruction_unsafe",
    );
    expectCode(
      () => normalizeEditSelection(payload({ annotations: [rect({ instruction: "读 C:\\secret\\a.png" })] })),
      "edit_selection_instruction_unsafe",
    );
    const empty = normalizeEditSelection(payload({ annotations: [rect({ instruction: "   " })] }));
    expect(empty.annotations[0].instruction).toBe("");
  });

  it("validates brush point counts and derives bounds from points", () => {
    const selection = normalizeEditSelection(payload({
      annotations: [{
        type: "brush",
        label: 1,
        instruction: "补光",
        points: [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.3 }, { x: 0.2, y: 0.5 }],
      }],
    }));
    expect(selection.annotations[0].bounds.x).toBeCloseTo(0.1);
    expect(selection.annotations[0].bounds.width).toBeCloseTo(0.3);
    expect(selection.annotations[0].bounds.height).toBeCloseTo(0.4);
    expectCode(
      () => normalizeEditSelection(payload({ annotations: [{ type: "brush", label: 1, points: [{ x: 0.1, y: 0.1 }] }] })),
      "edit_selection_geometry_invalid",
    );
    expectCode(
      () => normalizeEditSelection(payload({
        annotations: [{ type: "brush", label: 1, points: Array.from({ length: 1025 }, () => ({ x: 0.5, y: 0.5 })) }],
      })),
      "edit_selection_points_exceeded",
    );
  });

  it("binds annotations to the available image count", () => {
    const ok = normalizeEditSelection(payload({ annotations: [rect({ imageIndex: 1 })] }), { imageCount: 2 });
    expect(ok.annotations[0].imageIndex).toBe(1);
    expectCode(
      () => normalizeEditSelection(payload({ annotations: [rect({ imageIndex: 1 })] }), { imageCount: 1 }),
      "edit_selection_image_index_invalid",
    );
  });

  it("only a single rectangle can be expressed as a native bbox", () => {
    const single = normalizeEditSelection(payload());
    expect(editSelectionSupportsNativeBBox(single)).toBe(true);
    expect(editSelectionRequiresMask(single)).toBe(false);

    const two = normalizeEditSelection(payload({
      annotations: [rect(), rect({ label: 2, x: 0, y: 0, width: 0.1, height: 0.1 })],
    }));
    expect(editSelectionSupportsNativeBBox(two)).toBe(false);
    expect(editSelectionRequiresMask(two)).toBe(true);

    const ellipse = normalizeEditSelection(payload({ annotations: [rect({ type: "ellipse" })] }));
    expect(editSelectionRequiresMask(ellipse)).toBe(true);

    const brush = normalizeEditSelection(payload({
      annotations: [{ type: "brush", label: 1, points: [{ x: 0.1, y: 0.1 }, { x: 0.6, y: 0.6 }] }],
    }));
    expect(editSelectionRequiresMask(brush)).toBe(true);
  });

  it("builds the seedream native bbox prompt with the 0-999 token scale", () => {
    const selection = normalizeEditSelection(payload());
    const bbox = buildEditSelectionBBoxPrompt(selection, "换成纯白影棚");
    expect(bbox.prompt).toContain("<bbox>250 250 749 500</bbox>");
    expect(bbox.prompt).toContain("编辑要求：换成纯白影棚");
    expect(bbox.prompt).toContain("未选区域和整体构图保持不变");
    expectCode(() => buildEditSelectionBBoxPrompt(selection, "   "), "edit_selection_prompt_required");
  });

  it("merges per-annotation instructions into one mask-path instruction", () => {
    const selection = normalizeEditSelection(payload({
      annotations: [rect({ instruction: "换成纯白" }), rect({ label: 2, x: 0, y: 0, width: 0.1, height: 0.1, instruction: "去掉水印" })],
    }));
    expect(buildEditSelectionInstruction(selection, "整体提亮")).toBe("整体提亮；换成纯白；去掉水印");
    expect(buildEditSelectionInstruction(selection)).toBe("换成纯白；去掉水印");
  });

  it("renders the selection context block for the chat agent", () => {
    const selection = normalizeEditSelection(payload());
    const context = buildEditSelectionContext(selection);
    expect(context).toContain("[局部编辑选区]");
    expect(context).toContain("区域1");
    expect(context).toContain("矩形");
    expect(context).toContain("左 25% 上 25% 宽 50% 高 25%");
    expect(context).toContain("换成纯白影棚背景");
    expect(buildEditSelectionContext(null)).toBe("");
  });

  it("computes the union bounds of several annotations", () => {
    const selection = normalizeEditSelection(payload({
      annotations: [
        rect({ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }),
        rect({ label: 2, x: 0.4, y: 0.5, width: 0.3, height: 0.2 }),
      ],
    }));
    const bounds = editSelectionBounds(selection);
    expect(bounds.x1).toBeCloseTo(0.1);
    expect(bounds.y1).toBeCloseTo(0.1);
    expect(bounds.x2).toBeCloseTo(0.7);
    expect(bounds.y2).toBeCloseTo(0.7);
    expect(editSelectionBounds(null)).toBeNull();
  });

  it("exposes the payload guard", () => {
    expect(isEditSelectionPayload({})).toBe(true);
    expect(isEditSelectionPayload([])).toBe(false);
    expect(isEditSelectionPayload(null)).toBe(false);
    expect(isEditSelectionPayload("x")).toBe(false);
  });
});

describe("edit-selection mask rendering", () => {
  it("rasterizes a rectangle into a white-on-black mask at source resolution", async () => {
    const selection = normalizeEditSelection(payload());
    const result = await buildEditSelectionMask(selection, { width: 200, height: 100 });
    expect(result.width).toBe(200);
    expect(result.height).toBe(100);
    expect(result.empty).toBe(false);
    expect(result.feathered).toBe(false);
    // 矩形覆盖 0.5 * 0.25 = 12.5%
    expect(result.coverage).toBeGreaterThan(0.10);
    expect(result.coverage).toBeLessThan(0.15);
    expect(result.bounds).toEqual({ x1: 50, y1: 25, x2: 150, y2: 50 });
    expect(result.mask.base64.length).toBeGreaterThan(0);
    expect(result.mask.mime).toBe("image/png");
  });

  it("keeps feather as a soft mask instead of silently dropping it", async () => {
    const soft = normalizeEditSelection(payload({ feather: 16 }));
    const result = await buildEditSelectionMask(soft, { width: 160, height: 160 });
    expect(result.feathered).toBe(true);
    const sharp = (await import("sharp")).default;
    const { data, info } = await sharp(Buffer.from(result.mask.base64, "base64"))
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const values = new Set();
    for (let i = 0; i < info.width * info.height; i++) values.add(data[i]);
    // 柔化后必然存在 0 与 255 之外的中间灰阶
    expect([...values].some(value => value > 8 && value < 247)).toBe(true);
  });

  it("renders ellipse and brush selections too", async () => {
    const ellipse = normalizeEditSelection(payload({ annotations: [rect({ type: "ellipse" })] }));
    const ellipseResult = await buildEditSelectionMask(ellipse, { width: 120, height: 120 });
    // 椭圆面积 = π/4 ≈ 78.5% 的同尺寸矩形
    expect(ellipseResult.coverage).toBeGreaterThan(0.08);
    expect(ellipseResult.coverage).toBeLessThan(0.125);

    const brush = normalizeEditSelection(payload({
      annotations: [{ type: "brush", label: 1, points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.8 }] }],
    }));
    const brushResult = await buildEditSelectionMask(brush, { width: 120, height: 120 });
    expect(brushResult.coverage).toBeGreaterThan(0);
  });

  it("refuses to render without a usable source size", async () => {
    const selection = normalizeEditSelection(payload());
    await expect(buildEditSelectionMask(selection, { width: 0, height: 100 })).rejects.toMatchObject({
      code: "edit_selection_source_size_invalid",
    });
    await expect(buildEditSelectionMask(selection, {})).rejects.toMatchObject({
      code: "edit_selection_source_size_invalid",
    });
  });
});
