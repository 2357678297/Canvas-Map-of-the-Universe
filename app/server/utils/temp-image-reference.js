export const TEMP_LAYOUT_IMAGE_MAX_EDGE = 2048;
export const TEMP_LAYOUT_IMAGE_MAX_BASE64_CHARS = 16 * 1024 * 1024;

function stripDataUrl(value = "") {
  const text = String(value || "").trim();
  const marker = text.indexOf("base64,");
  return marker >= 0 ? text.slice(marker + 7) : text;
}

export function pngDimensionsFromBase64(value = "") {
  const encoded = stripDataUrl(value);
  if (!encoded) return null;
  try {
    const header = Buffer.from(encoded.slice(0, 64), "base64");
    const signature = "89504e470d0a1a0a";
    if (header.length < 24 || header.subarray(0, 8).toString("hex") !== signature) return null;
    const width = header.readUInt32BE(16);
    const height = header.readUInt32BE(20);
    if (!width || !height) return null;
    return { width, height };
  } catch {
    return null;
  }
}

export function validateTemporaryImageReference(image = {}) {
  if (String(image?.type || "").toLowerCase() !== "layout") return { ok: true };
  const base64 = String(image?.base64 || "");
  if (!base64) {
    return { ok: false, status: 400, code: "TEMP_LAYOUT_IMAGE_INVALID", error: "融合布局图为空，请重新提交" };
  }
  if (base64.length > TEMP_LAYOUT_IMAGE_MAX_BASE64_CHARS) {
    return { ok: false, status: 413, code: "TEMP_LAYOUT_IMAGE_TOO_LARGE", error: "融合布局图过大，请缩小画板后重试" };
  }
  const dimensions = pngDimensionsFromBase64(base64);
  if (!dimensions) {
    return { ok: false, status: 400, code: "TEMP_LAYOUT_IMAGE_INVALID", error: "融合布局图格式无效，请重新提交" };
  }
  if (Math.max(dimensions.width, dimensions.height) > TEMP_LAYOUT_IMAGE_MAX_EDGE) {
    return {
      ok: false,
      status: 413,
      code: "TEMP_LAYOUT_IMAGE_TOO_LARGE",
      error: "融合布局图分辨率过高，请缩小画板后重试",
      dimensions,
    };
  }
  return { ok: true, dimensions };
}
