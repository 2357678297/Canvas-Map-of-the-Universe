export const IMAGE_RESOLUTION_OPTIONS = Object.freeze(["1K", "2K", "4K"]);
export const LEGACY_IMAGE_RESOLUTION_OPTIONS = Object.freeze(["1K", "2K", "4K"]);

// 量级按总像素（百万像素 MP = 宽×高/1e6）判定：≈1MP → 1K，≈2MP → 2K，≥3MP（含 3K）→ 4K
export function imageResolutionTierFromMegapixels(megapixels) {
  const mp = Number(megapixels);
  if (!Number.isFinite(mp) || mp <= 0) return "";
  if (mp < 1.5) return "1K";
  if (mp < 3) return "2K";
  return "4K";
}

export function normalizeImageResolutionOption(value = "") {
  const raw = String(value || "").trim().toUpperCase();
  if (raw === "1K" || raw === "2K") return raw;
  if (raw === "3K" || raw === "4K") return "4K"; // 3K 以上纳入 4K 量级
  const match = raw.match(/^(\d+)\s*[X×*]\s*(\d+)$/);
  if (!match) return "";
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!width || !height) return "";
  return imageResolutionTierFromMegapixels((width * height) / 1e6);
}

export function supportedImageResolutions(model = {}, fallback = LEGACY_IMAGE_RESOLUTION_OPTIONS) {
  const capabilityValues = model?.capabilities?.outputs?.resolution?.enabled !== false
    ? model?.capabilities?.outputs?.resolution?.values
    : []
  const configured = Array.isArray(capabilityValues) && capabilityValues.length
    ? capabilityValues
    : (Array.isArray(model?.supportedResolutions) ? model.supportedResolutions : [])
  const normalized = configured.map(normalizeImageResolutionOption).filter(Boolean);
  const unique = [...new Set(normalized)];
  return unique.length ? IMAGE_RESOLUTION_OPTIONS.filter((key) => unique.includes(key)) : [...fallback];
}

export function normalizeImageResolutionForModel(value, model = {}) {
  const supported = supportedImageResolutions(model);
  const requested = normalizeImageResolutionOption(value);
  if (supported.includes(requested)) return requested;
  const preferred = normalizeImageResolutionOption(model?.defaultResolution);
  return supported.includes(preferred) ? preferred : supported[0];
}
