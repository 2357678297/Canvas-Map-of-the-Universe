/**
 * UI 主控合同：light/dark token、密度校验、全站 CSS 桥接。
 * 前台 brand + action；admin 色不进用户包；支付绿不进包。
 */
export class UiThemeError extends Error {
  constructor(message, field = "", httpStatus = 400, code = "UI_THEME_ERROR") {
    super(message);
    this.name = "UiThemeError";
    this.field = field;
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

const HEX = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

export const DEFAULT_LIGHT_TOKENS = Object.freeze({
  brand: "#C9A227",
  action: "#2563EB",
  link: "#1D4ED8",
  background: "#F2F4F7",
  surface: "#FFFFFF",
  surfaceRaised: "#FFFFFF",
  surfaceSunken: "#E8EDF3",
  text: "#172033",
  muted: "#536173",
  subtle: "#5C687A",
  border: "#D7DDE6",
  borderStrong: "#7C8999",
  focus: "#1D4ED8",
  danger: "#B42318",
  success: "#067647",
  warning: "#854D0E",
  info: "#1D4ED8",
  radiusSm: 8,
  radiusMd: 12,
  radiusLg: 20,
  typography: Object.freeze({
    family: "Barlow, system-ui, sans-serif",
    color: "#172033",
    size: 15,
    label: 13,
    title: 20,
    small: 12,
    note: 12,
    notice: 13,
    micro: 11,
    lineBody: 1.55,
    lineCompact: 1.4,
  }),
});

export const DEFAULT_DARK_TOKENS = Object.freeze({
  brand: "#C9A227",
  action: "#3B6FE0",
  link: "#8AB4FF",
  background: "#0B1220",
  surface: "#111827",
  surfaceRaised: "#1C2738",
  surfaceSunken: "#080F1B",
  text: "#F4F6FA",
  muted: "#B6C0CF",
  subtle: "#A6B2C3",
  border: "#354258",
  borderStrong: "#718096",
  focus: "#8AB4FF",
  danger: "#FDA29B",
  success: "#6CE9A6",
  warning: "#FEC84B",
  info: "#8AB4FF",
  radiusSm: 8,
  radiusMd: 12,
  radiusLg: 20,
  typography: Object.freeze({
    family: "Barlow, system-ui, sans-serif",
    color: "#F4F6FA",
    size: 15,
    label: 13,
    title: 20,
    small: 12,
    note: 12,
    notice: 13,
    micro: 11,
    lineBody: 1.55,
    lineCompact: 1.4,
  }),
});

/** @deprecated 兼容旧测试与单包调用，等同 DEFAULT_LIGHT_TOKENS */
export const DEFAULT_UI_TOKENS = DEFAULT_LIGHT_TOKENS;

export const DEFAULT_UI_DENSITY = Object.freeze({
  compact: Object.freeze({ typeSize: 14, leading: 1.65, pad: "10px 12px", media: 48, actionThumb: 76 }),
  roomy: Object.freeze({ typeSize: 15, leading: 1.7, pad: "12px 16px", media: 96, actionThumb: 132 }),
});

export const DEFAULT_UI_COMPOSER = Object.freeze({ actionsSide: "right", controlGap: 4, attachShape: "circle" });

export function defaultUiThemeDocument() {
  const light = { ...DEFAULT_LIGHT_TOKENS };
  const dark = { ...DEFAULT_DARK_TOKENS };
  const density = {
    compact: { ...DEFAULT_UI_DENSITY.compact },
    roomy: { ...DEFAULT_UI_DENSITY.roomy },
  };
  return {
    activeVersion: 1,
    revision: 1,
    draft: { light: { ...light }, dark: { ...dark }, tokens: { ...light }, density: structuredClone(density), composer: { ...DEFAULT_UI_COMPOSER } },
    published: {
      version: 1,
      light: { ...light },
      dark: { ...dark },
      tokens: { ...light },
      density: structuredClone(density),
      composer: { ...DEFAULT_UI_COMPOSER },
      assets: { mascot: "", hero: "", empty: "" },
    },
    history: [],
  };
}

function hex(value, field) {
  const raw = String(value || "").trim();
  if (!HEX.test(raw)) throw new UiThemeError(`${field} 必须是 #RGB 或 #RRGGBB`, field);
  return raw.length === 4
    ? `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toUpperCase()
    : raw.toUpperCase();
}

function linearChannel(value) {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function luminance(color) {
  const normalized = hex(color, "contrast.color").slice(1);
  const red = linearChannel(Number.parseInt(normalized.slice(0, 2), 16));
  const green = linearChannel(Number.parseInt(normalized.slice(2, 4), 16));
  const blue = linearChannel(Number.parseInt(normalized.slice(4, 6), 16));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function colorContrastRatio(foreground, background) {
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function readableColor(value, backgrounds, fallback, field, strict, minimum = 4.5) {
  const color = hex(value, field);
  if (backgrounds.every(background => colorContrastRatio(color, background) >= minimum)) return color;
  if (strict) throw new UiThemeError(`${field} 与主题表面需达到 ${minimum}:1 对比度`, field);
  const safeFallback = hex(fallback, field);
  if (backgrounds.every(background => colorContrastRatio(safeFallback, background) >= minimum)) return safeFallback;
  throw new UiThemeError(`${field} 的安全回退色对比度不足`, field);
}

function foregroundFor(fill) {
  return colorContrastRatio("#FFFFFF", fill) >= colorContrastRatio("#111827", fill)
    ? "#FFFFFF"
    : "#111827";
}

function num(value, field, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new UiThemeError(`${field} 必须是 ${min}–${max} 的数字`, field);
  }
  return n;
}

function boundedThemeNumber(value, fallback, field, min, max, strict) {
  try { return num(value, field, min, max) }
  catch (error) {
    if (strict) throw error
    const safeFallback = Number(fallback);
    return num(Number.isFinite(safeFallback) ? Math.max(min, Math.min(max, safeFallback)) : min, field, min, max);
  }
}

function pad(value, field) {
  const raw = String(value || "").trim();
  if (!/^\d+(\.\d+)?px(\s+\d+(\.\d+)?px){0,3}$/.test(raw)) {
    throw new UiThemeError(`${field} 必须是 CSS padding（如 8px 12px）`, field);
  }
  return raw;
}

export function normalizeTokens(raw = {}, fallback = DEFAULT_LIGHT_TOKENS, { strictContrast = false } = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const base = fallback || DEFAULT_LIGHT_TOKENS;
  const typographySrc = src.typography && typeof src.typography === "object" ? src.typography : {};
  const typographyBase = base.typography || DEFAULT_LIGHT_TOKENS.typography;
  const family = String(typographySrc.family ?? typographyBase.family).trim();
  if (!family || family.length > 120 || !/^[\w\s,"'-]+$/.test(family)) {
    throw new UiThemeError("typography.family 格式无效", "typography.family");
  }

  const background = hex(src.background ?? base.background, "tokens.background");
  const surface = hex(src.surface ?? base.surface, "tokens.surface");
  const surfaceRaised = hex(src.surfaceRaised ?? src.surface ?? base.surfaceRaised ?? base.surface, "tokens.surfaceRaised");
  const surfaceSunken = hex(src.surfaceSunken ?? base.surfaceSunken ?? background, "tokens.surfaceSunken");
  const surfaces = [background, surface, surfaceRaised, surfaceSunken];
  const text = readableColor(src.text ?? base.text, surfaces, base.text, "tokens.text", strictContrast);
  const muted = readableColor(src.muted ?? base.muted, surfaces, base.muted, "tokens.muted", strictContrast);
  const subtle = readableColor(src.subtle ?? base.subtle ?? base.muted, surfaces, base.subtle ?? base.muted, "tokens.subtle", strictContrast);
  const typographyColor = readableColor(typographySrc.color ?? text, surfaces, text, "typography.color", strictContrast);
  const readableState = (key, defaultColor = base.action) => readableColor(src[key] ?? defaultColor, surfaces, defaultColor, `tokens.${key}`, strictContrast);
  const action = readableColor(src.action ?? base.action, surfaces, base.action, "tokens.action", strictContrast, 3);
  if (colorContrastRatio(foregroundFor(action), action) < 4.5) throw new UiThemeError("tokens.action 与按钮文字需达到 4.5:1 对比度", "tokens.action");
  const link = readableState("link", base.link ?? action);
  const danger = readableState("danger", base.danger);
  const success = readableState("success", base.success);
  const warning = readableState("warning", base.warning ?? base.action);
  const info = readableState("info", base.info ?? base.link ?? action);
  const focus = readableColor(src.focus ?? base.focus ?? action, surfaces, base.focus ?? action, "tokens.focus", strictContrast, 3);
  const borderStrong = readableColor(src.borderStrong ?? base.borderStrong, surfaces, base.borderStrong, "tokens.borderStrong", strictContrast, 3);
  const border = hex(src.border ?? base.border ?? base.muted, "tokens.border");

  return {
    brand: hex(src.brand ?? base.brand, "tokens.brand"),
    action,
    onAction: foregroundFor(action),
    link,
    background,
    surface,
    surfaceRaised,
    surfaceSunken,
    text,
    muted,
    subtle,
    border,
    borderStrong,
    focus,
    danger,
    onDanger: foregroundFor(danger),
    success,
    onSuccess: foregroundFor(success),
    warning,
    onWarning: foregroundFor(warning),
    info,
    onInfo: foregroundFor(info),
    radiusSm: num(src.radiusSm ?? base.radiusSm, "tokens.radiusSm", 0, 24),
    radiusMd: num(src.radiusMd ?? base.radiusMd, "tokens.radiusMd", 0, 32),
    radiusLg: num(src.radiusLg ?? base.radiusLg, "tokens.radiusLg", 0, 48),
    typography: {
      family,
      color: typographyColor,
      size: boundedThemeNumber(typographySrc.size ?? typographyBase.size, DEFAULT_LIGHT_TOKENS.typography.size, "typography.size", 14, 32, strictContrast),
      label: boundedThemeNumber(typographySrc.label ?? typographyBase.label, DEFAULT_LIGHT_TOKENS.typography.label, "typography.label", 12, 24, strictContrast),
      title: boundedThemeNumber(typographySrc.title ?? typographyBase.title, DEFAULT_LIGHT_TOKENS.typography.title, "typography.title", 16, 48, strictContrast),
      small: boundedThemeNumber(typographySrc.small ?? typographyBase.small, DEFAULT_LIGHT_TOKENS.typography.small, "typography.small", 11, 20, strictContrast),
      note: boundedThemeNumber(typographySrc.note ?? typographyBase.note, DEFAULT_LIGHT_TOKENS.typography.note, "typography.note", 11, 24, strictContrast),
      notice: boundedThemeNumber(typographySrc.notice ?? typographyBase.notice, DEFAULT_LIGHT_TOKENS.typography.notice, "typography.notice", 12, 28, strictContrast),
      micro: boundedThemeNumber(typographySrc.micro ?? typographyBase.micro ?? 11, 11, "typography.micro", 10, 16, strictContrast),
      lineBody: boundedThemeNumber(typographySrc.lineBody ?? typographyBase.lineBody ?? 1.55, 1.55, "typography.lineBody", 1.35, 2.2, strictContrast),
      lineCompact: boundedThemeNumber(typographySrc.lineCompact ?? typographyBase.lineCompact ?? 1.4, 1.4, "typography.lineCompact", 1.2, 1.8, strictContrast),
    },
  };
}

export function normalizeDensityBand(raw = {}, fallback, { strict = false } = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const base = fallback || DEFAULT_UI_DENSITY.compact;
  const normalizedPad = pad(src.pad ?? base.pad, "density.pad");
  const minTypeSize = Math.max(13, Number(base.typeSize) || 13);
  return {
    typeSize: boundedThemeNumber(src.typeSize ?? base.typeSize, base.typeSize, "density.typeSize", minTypeSize, 18, strict),
    leading: boundedThemeNumber(src.leading ?? base.leading, base.leading, "density.leading", 1.2, 2.4, strict),
    pad: normalizedPad,
    media: boundedThemeNumber(src.media ?? base.media, base.media, "density.media", 32, 160, strict),
    actionThumb: boundedThemeNumber(src.actionThumb ?? base.actionThumb, base.actionThumb, "density.actionThumb", 48, 200, strict),
  };
}

export function normalizeDensity(raw = {}, { strict = false } = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    compact: normalizeDensityBand(src.compact, DEFAULT_UI_DENSITY.compact, { strict }),
    roomy: normalizeDensityBand(src.roomy, DEFAULT_UI_DENSITY.roomy, { strict }),
  };
}

export function normalizeComposer(raw = {}, { strict = false } = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const actionsSide = src.actionsSide ?? DEFAULT_UI_COMPOSER.actionsSide;
  const attachShape = src.attachShape ?? DEFAULT_UI_COMPOSER.attachShape;
  if (!['left', 'right'].includes(actionsSide)) throw new UiThemeError("composer.actionsSide 必须是 left 或 right", "composer.actionsSide");
  if (!['circle', 'rounded'].includes(attachShape)) throw new UiThemeError("composer.attachShape 必须是 circle 或 rounded", "composer.attachShape");
  return {
    actionsSide,
    attachShape,
    controlGap: boundedThemeNumber(src.controlGap ?? DEFAULT_UI_COMPOSER.controlGap, DEFAULT_UI_COMPOSER.controlGap, "composer.controlGap", 0, 16, strict),
  };
}

function packFromLegacy(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const lightSrc = src.light || src.tokens || {};
  const darkSrc = src.dark || {};
  return { lightSrc, darkSrc, densitySrc: src.density, composerSrc: src.composer };
}

export function normalizeDraft(raw = {}, { strictContrast = false } = {}) {
  const { lightSrc, darkSrc, densitySrc, composerSrc } = packFromLegacy(raw);
  const light = normalizeTokens(lightSrc, DEFAULT_LIGHT_TOKENS, { strictContrast });
  const dark = normalizeTokens(darkSrc, DEFAULT_DARK_TOKENS, { strictContrast });
  return {
    light,
    dark,
    tokens: light,
    density: normalizeDensity(densitySrc, { strict: strictContrast }),
    composer: normalizeComposer(composerSrc, { strict: strictContrast }),
  };
}

export function publicPublished(doc) {
  const published = doc?.published || defaultUiThemeDocument().published;
  const pack = normalizeDraft(published);
  return {
    version: Number(published.version) || 1,
    light: pack.light,
    dark: pack.dark,
    tokens: pack.light,
    density: pack.density,
    composer: pack.composer,
    assets: {
      mascot: String(published.assets?.mascot || ""),
      hero: String(published.assets?.hero || ""),
      empty: String(published.assets?.empty || ""),
    },
  };
}

function tokenBlock(t, prefix) {
  const type = t.typography || DEFAULT_LIGHT_TOKENS.typography;
  return `${prefix}-brand:${t.brand};${prefix}-action:${t.action};${prefix}-on-action:${t.onAction};${prefix}-link:${t.link};${prefix}-background:${t.background};${prefix}-surface:${t.surface};${prefix}-surface-raised:${t.surfaceRaised};${prefix}-surface-sunken:${t.surfaceSunken};${prefix}-text:${t.text};${prefix}-muted:${t.muted};${prefix}-subtle:${t.subtle};${prefix}-border:${t.border};${prefix}-border-strong:${t.borderStrong};${prefix}-focus:${t.focus};${prefix}-danger:${t.danger};${prefix}-on-danger:${t.onDanger};${prefix}-success:${t.success};${prefix}-on-success:${t.onSuccess};${prefix}-warning:${t.warning};${prefix}-on-warning:${t.onWarning};${prefix}-info:${t.info};${prefix}-on-info:${t.onInfo};${prefix}-radius-sm:${t.radiusSm}px;${prefix}-radius-md:${t.radiusMd}px;${prefix}-radius-lg:${t.radiusLg}px;${prefix}-font-family:${type.family};${prefix}-font-color:${type.color};${prefix}-font-size:${type.size}px;${prefix}-font-body:${type.size}px;${prefix}-font-label:${type.label}px;${prefix}-font-title:${type.title}px;${prefix}-font-small:${type.small}px;${prefix}-font-note:${type.note}px;${prefix}-font-notice:${type.notice}px;${prefix}-font-micro:${type.micro}px;${prefix}-line-body:${type.lineBody};${prefix}-line-compact:${type.lineCompact};`;
}

function densityBlock(c, r, compactPrefix, roomyPrefix) {
  return `${compactPrefix}-type:${c.typeSize}px;${compactPrefix}-leading:${c.leading};${compactPrefix}-pad:${c.pad};${compactPrefix}-media:${c.media}px;${compactPrefix}-thumb:${c.actionThumb}px;${roomyPrefix}-type:${r.typeSize}px;${roomyPrefix}-leading:${r.leading};${roomyPrefix}-pad:${r.pad};${roomyPrefix}-media:${r.media}px;${roomyPrefix}-thumb:${r.actionThumb}px;`;
}

function bridgeBlock(prefix, t) {
  return `--accent:var(${prefix}-action);--accent2:var(${prefix}-link);--accent-glow:color-mix(in srgb, var(${prefix}-action) 24%, transparent);--bg:var(${prefix}-background);--shell:var(${prefix}-background);--surface:var(${prefix}-surface);--surface-elevated:var(${prefix}-surface-raised);--text:var(${prefix}-text);--text-dim:var(${prefix}-muted);--text-muted:var(${prefix}-subtle);--text-secondary:var(${prefix}-muted);--text-description:var(${prefix}-subtle);--text-faint:var(${prefix}-subtle);--border:var(${prefix}-border);--border-light:color-mix(in srgb, var(${prefix}-border) 65%, transparent);--tx:var(${prefix}-text);--td:var(${prefix}-muted);--se:var(${prefix}-border);--be:var(${prefix}-border);--ac:var(${prefix}-link);--btc:var(${prefix}-on-action);--canvas-ui-background:var(${prefix}-background);--canvas-ui-surface:var(${prefix}-surface);--canvas-ui-surface-raised:var(${prefix}-surface-raised);--canvas-ui-text:var(${prefix}-text);--canvas-ui-muted:var(${prefix}-muted);--canvas-ui-border:var(${prefix}-border);--canvas-ui-accent:var(${prefix}-action);--canvas-ui-danger:var(${prefix}-danger);--canvas-ui-success:var(${prefix}-success);--canvas-ui-warning:var(${prefix}-warning);--canvas-ui-info:var(${prefix}-info);--admin-blue:var(${prefix}-action);--admin-blue-hover:color-mix(in srgb, var(${prefix}-action) 82%, ${t.background});--admin-blue-soft:color-mix(in srgb, var(${prefix}-action) 10%, ${t.surface});--admin-ink:var(${prefix}-text);--admin-muted:var(${prefix}-muted);--admin-faint:var(${prefix}-subtle);--admin-line:var(${prefix}-border);--admin-line-soft:color-mix(in srgb, var(${prefix}-border) 64%, ${t.surface});--admin-surface:var(${prefix}-surface);--admin-canvas:var(${prefix}-background);--admin-orange:var(${prefix}-warning);--admin-danger:var(${prefix}-danger);--admin-success:var(${prefix}-success);`;
}

export function renderUiThemeCss(published, { draft = false } = {}) {
  const pack = publicPublished({ published });
  const light = pack.light || pack.tokens;
  const dark = pack.dark || DEFAULT_DARK_TOKENS;
  const c = pack.density.compact;
  const r = pack.density.roomy;
  const composer = pack.composer || DEFAULT_UI_COMPOSER;
  const prefix = draft ? "--ui-draft" : "--ui";
  const compactPrefix = draft ? "--card-draft-compact" : "--card-compact";
  const roomyPrefix = draft ? "--card-draft-roomy" : "--card-roomy";
  const dens = densityBlock(c, r, compactPrefix, roomyPrefix);
  const toolsOrder = composer.actionsSide === "left" ? 1 : 2;
  const submitOrder = composer.actionsSide === "left" ? 2 : 3;
  const footerOrder = composer.actionsSide === "left" ? 3 : 1;
  const toolsMargin = composer.actionsSide === "left" ? "0" : "0 0 0 auto";
  const footerMargin = composer.actionsSide === "left" ? "0 0 0 auto" : "0";
  const composerCss = `--composer-actions-side:${composer.actionsSide};--composer-tools-order:${toolsOrder};--composer-submit-order:${submitOrder};--composer-footer-order:${footerOrder};--composer-tools-margin:${toolsMargin};--composer-footer-margin:${footerMargin};--composer-control-gap:${composer.controlGap}px;--composer-attach-radius:${composer.attachShape === "circle" ? "50%" : "8px"};`;
  const lightVars = tokenBlock(light, prefix) + dens + composerCss + bridgeBlock(prefix, light);
  const darkVars = tokenBlock(dark, prefix) + dens + composerCss + bridgeBlock(prefix, dark);
  return `:root,[data-theme="dark"]{${darkVars}}[data-theme="light"]{${lightVars}}`;
}
