const BBOX_TAG_PATTERN = /<\/?(?:bbox|point)\b[^>]*>/gi;

function clampCoordinate(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(999, Math.round(number)));
}

export function sanitizeSeedreamEditPrompt(prompt = "") {
  return String(prompt || "")
    .replace(BBOX_TAG_PATTERN, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeSeedreamSelection(selection) {
  if (!selection || typeof selection !== "object") {
    throw new TypeError("请先框选需要替换的区域");
  }

  const xA = clampCoordinate(selection.x1);
  const yA = clampCoordinate(selection.y1);
  const xB = clampCoordinate(selection.x2);
  const yB = clampCoordinate(selection.y2);
  if ([xA, yA, xB, yB].some((value) => value === null)) {
    throw new TypeError("框选坐标无效");
  }

  const normalized = {
    imageIndex: Math.max(0, Math.round(Number(selection.imageIndex) || 0)),
    x1: Math.min(xA, xB),
    y1: Math.min(yA, yB),
    x2: Math.max(xA, xB),
    y2: Math.max(yA, yB),
  };
  if (normalized.x2 - normalized.x1 < 5 || normalized.y2 - normalized.y1 < 5) {
    throw new RangeError("框选区域过小，请重新框选");
  }
  return normalized;
}

export function normalizeSeedreamAnnotations(annotations, imageCount) {
  const count = Math.max(1, Math.min(10, Math.round(Number(imageCount) || 1)));
  if (!Array.isArray(annotations) || !annotations.length) {
    throw new TypeError("请先完成图片区域标注");
  }
  if (annotations.length > count) {
    throw new RangeError("标注数量不能超过参考图片数量");
  }
  const normalized = annotations.map((annotation) => normalizeSeedreamSelection(annotation));
  const seen = new Set();
  for (const annotation of normalized) {
    if (annotation.imageIndex >= count) throw new RangeError("标注引用了不存在的图片");
    if (seen.has(annotation.imageIndex)) throw new RangeError("每张图片一期仅支持一个框选区域");
    seen.add(annotation.imageIndex);
  }
  return normalized.sort((a, b) => a.imageIndex - b.imageIndex);
}

function bboxToken(annotation) {
  return `图 ${annotation.imageIndex + 1} <bbox>${annotation.x1} ${annotation.y1} ${annotation.x2} ${annotation.y2}</bbox>`;
}

export function buildSeedreamAnnotationPrompt(prompt, annotations, imageCount, operation = "replace") {
  const instruction = sanitizeSeedreamEditPrompt(prompt);
  const items = normalizeSeedreamAnnotations(annotations, imageCount);
  const requestedOperation = String(operation || "").toLowerCase();

  if (requestedOperation === "transfer" || items.length > 1) {
    if (items.length !== 2 || imageCount < 2) {
      throw new TypeError("跨图编辑需要图1和图2各完成一个框选");
    }
    const source = items[0];
    const target = items[1];
    return {
      prompt: [
        `将${bboxToken(source)}区域内的主体放到${bboxToken(target)}位置。`,
        instruction ? `补充要求：${instruction}` : "",
        "图 2 未标注区域、原有文字和整体构图保持不变。",
      ].filter(Boolean).join("\n"),
      annotations: items,
      operation: "transfer",
    };
  }

  if (!instruction) throw new TypeError("请输入区域替换要求");
  const box = items[0];
  return {
    prompt: [
      `请仅编辑${bboxToken(box)}区域。`,
      `编辑要求：${instruction}`,
      "未选区域和整体构图保持不变。",
    ].join("\n"),
    annotations: items,
    operation: "replace",
  };
}

export function buildSeedreamBBoxPrompt(prompt, selection) {
  const result = buildSeedreamAnnotationPrompt(prompt, [{ ...selection, imageIndex: 0 }], 1, "replace");
  return { ...result, selection: result.annotations[0] };
}
