const literal = (value) => ({ type: "literal", value });
const variable = (name) => ({ type: "variable", name });
const multiply = (left, right) => ({ op: "multiply", args: [left, right] });
const matches = (name, values) => ({ op: "in", args: [variable(name), literal(values)] });

function selectRate(variableName, rows, fallback) {
  return rows.reduceRight((next, row) => ({
    op: "if",
    condition: matches(variableName, row.values),
    then: literal(row.rate),
    else: next,
  }), literal(fallback));
}

function imageRule(rateExpression) {
  return {
    category: "image",
    mode: "formula",
    expression: multiply(variable("count"), rateExpression),
  };
}

const IMAGE_RESOLUTION_CAPABILITY = Object.freeze({
  type: "enum",
  values: ["1K", "2K", "3K", "4K"],
});

const IMAGE_COUNT_CAPABILITY = Object.freeze({
  type: "integer",
  min: 1,
  max: 4,
});

function imageParameterCapabilities(qualityValues = []) {
  return {
    resolution: { ...IMAGE_RESOLUTION_CAPABILITY },
    count: { ...IMAGE_COUNT_CAPABILITY },
    ...(qualityValues.length ? {
      quality: { type: "enum", values: [...qualityValues] },
    } : {}),
  };
}

function imageResolutionRates(baseRate) {
  return {
    "1K": baseRate,
    "2K": baseRate * 1.5,
    "3K": baseRate * 1.75,
    "4K": baseRate * 2,
  };
}

function imageResolutionRule(baseRate) {
  const rates = imageResolutionRates(baseRate);
  return imageRule(selectRate("resolution", [
    { values: ["4K"], rate: rates["4K"] },
    { values: ["3K"], rate: rates["3K"] },
    { values: ["2K"], rate: rates["2K"] },
  ], rates["1K"]));
}

function imageQualityResolutionRule(baseRates) {
  const rates = Object.fromEntries(Object.entries(baseRates).map(([quality, baseRate]) => [quality, imageResolutionRates(baseRate)]));
  const resolutionRate = (quality) => selectRate("resolution", [
    { values: ["4K"], rate: rates[quality]["4K"] },
    { values: ["3K"], rate: rates[quality]["3K"] },
    { values: ["2K"], rate: rates[quality]["2K"] },
  ], rates[quality]["1K"]);
  return imageRule({
    op: "if",
    condition: matches("quality", ["high", "HIGH"]),
    then: resolutionRate("high"),
    else: {
      op: "if",
      condition: matches("quality", ["medium", "MEDIUM", "med", "MED"]),
      then: resolutionRate("medium"),
      else: resolutionRate("low"),
    },
  });
}

function videoRule(rates) {
  const fallbackKey = Object.keys(rates)[0];
  const rows = Object.entries(rates).slice(1).map(([resolution, rate]) => ({
    values: [resolution, resolution.toLowerCase(), resolution.toUpperCase()],
    rate,
  }));
  return {
    category: "video",
    mode: "formula",
    expression: multiply(
      variable("count"),
      multiply(variable("duration"), selectRate("resolution", rows, rates[fallbackKey])),
    ),
  };
}

export const UPSTREAM_MODEL_PRICING_VERSION = 2;

const CATALOG = Object.freeze([
  {
    id: "gpt-image2-b",
    aliases: ["gpt-image2-b"],
    supportedQualities: ["low", "medium", "high"],
    defaultQuality: "low",
    parameterCapabilities: imageParameterCapabilities(["low", "medium", "high"]),
    rule: imageQualityResolutionRule({
      low: 22,
      medium: 25,
      high: 41,
    }),
  },
  { id: "gpt-image2", aliases: ["gpt-image2", "gpt-image-2"], parameterCapabilities: imageParameterCapabilities(), rule: imageResolutionRule(21) },
  { id: "nano-banana2", aliases: ["nano-banana2", "nano-banana-2", "leonardo/nano-banana-2"], parameterCapabilities: imageParameterCapabilities(), rule: imageResolutionRule(28) },
  { id: "nano-banana-pro", aliases: ["nano-banana-pro", "leonardo/nano-banana-pro"], parameterCapabilities: imageParameterCapabilities(), rule: imageResolutionRule(34) },
  { id: "nano-banana", aliases: ["nano-banana", "leonardo/nano-banana"], parameterCapabilities: imageParameterCapabilities(), rule: imageResolutionRule(24) },
  { id: "seedream-4.5", aliases: ["seedream-4.5", "leonardo/seedream-4.5"], parameterCapabilities: imageParameterCapabilities(), rule: imageResolutionRule(23) },
  { id: "seedream-5.0-lite", aliases: ["seedream-5.0-lite", "doubao-seedream-5-0-260128"], parameterCapabilities: imageParameterCapabilities(), rule: imageResolutionRule(20) },
  { id: "seedream-5.0-pro", aliases: ["seedream-5.0-pro", "leonardo/seedream-5.0-pro", "doubao-seedream-5-0-pro-260628"], parameterCapabilities: imageParameterCapabilities(), rule: imageResolutionRule(25) },
  { id: "flux-3-video", aliases: ["flux-3-video", "leonardo/flux-3-video"], rule: videoRule({ "720p": 35, "1080p": 45 }) },
  { id: "minimax-h3", aliases: ["minimax-h3", "leonardo/minimax-h3"], rule: videoRule({ "768p": 28, "2K": 30, "4K": 34 }) },
  { id: "happy-horse-1.1", aliases: ["happy-horse-1.1", "leonardo/happy-horse-1.1"], rule: videoRule({ "720p": 30, "1080p": 33 }) },
  { id: "kling-video-3.0", aliases: ["kling-video-3.0", "kling-o3", "leonardo/kling-video-3.0", "leonardo/kling-o3"], rule: videoRule({ "720p": 26, "1080p": 28, "2160p": 49 }) },
]);

function normalizedCandidate(value) {
  return String(value || "").trim().toLowerCase();
}

function importedIdMatches(candidate, alias) {
  const normalizedAlias = alias.replace(/^leonardo\//, "").replace(/\//g, "-");
  return candidate.endsWith(`-${normalizedAlias}`)
    || new RegExp(`-${normalizedAlias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-[a-f0-9]{12}$`).test(candidate);
}

export function upstreamModelPricingEntry(...candidates) {
  const values = candidates.flat().map(normalizedCandidate).filter(Boolean);
  for (const entry of CATALOG) {
    for (const alias of entry.aliases) {
      const normalizedAlias = normalizedCandidate(alias);
      if (values.some(value => value === normalizedAlias || importedIdMatches(value, normalizedAlias))) {
        return {
          id: entry.id,
          version: UPSTREAM_MODEL_PRICING_VERSION,
          supportedQualities: entry.supportedQualities ? [...entry.supportedQualities] : undefined,
          parameterCapabilities: entry.parameterCapabilities ? structuredClone(entry.parameterCapabilities) : undefined,
          defaultQuality: entry.defaultQuality,
          rule: structuredClone(entry.rule),
        };
      }
    }
  }
  return null;
}

export function upstreamModelPricingCatalog() {
  return CATALOG.map(entry => ({
    id: entry.id,
    aliases: [...entry.aliases],
    version: UPSTREAM_MODEL_PRICING_VERSION,
    supportedQualities: entry.supportedQualities ? [...entry.supportedQualities] : undefined,
    parameterCapabilities: entry.parameterCapabilities ? structuredClone(entry.parameterCapabilities) : undefined,
    defaultQuality: entry.defaultQuality,
    rule: structuredClone(entry.rule),
  }));
}
