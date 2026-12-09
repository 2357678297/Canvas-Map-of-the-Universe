import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UiThemeError, colorContrastRatio, normalizeDraft, renderUiThemeCss } from "../utils/ui-theme.js";
import { createUiThemeService } from "../services/ui-theme-service.js";

describe("ui theme contract", () => {
  it("normalizes hex and density", () => {
    const draft = normalizeDraft({
      tokens: { brand: "#c9a", action: "#2563eb" },
      density: { compact: { typeSize: 13, pad: "8px 12px" } },
    });
    expect(draft.tokens.brand).toBe("#CC99AA");
    expect(draft.light.action).toBe("#2563EB");
    expect(draft.dark.surface).toBe("#111827");
    expect(draft.dark.action).toBe("#3B6FE0");
    expect(draft.dark.typography.family).toContain("Barlow");
    expect(draft.light.typography.label).toBe(13);
    expect(draft.light.typography.small).toBe(12);
    expect(draft.density.compact.pad).toBe("8px 12px");
    expect(draft.density.roomy.typeSize).toBe(15);
  });

  it("rejects malformed CSS padding, composer settings, and contrast-unsafe drafts", () => {
    expect(() => normalizeDraft({ tokens: { action: "blue" } })).toThrow(UiThemeError);
    expect(() => normalizeDraft({ tokens: { typography: { family: "bad; color:red" } } })).toThrow(UiThemeError);
    expect(() => normalizeDraft({ density: { compact: { pad: "8" } } }, { strictContrast: true })).toThrow(UiThemeError);
    expect(() => normalizeDraft({ composer: { actionsSide: "center" } }, { strictContrast: true })).toThrow(UiThemeError);
    expect(() => normalizeDraft({ composer: { controlGap: 17 } }, { strictContrast: true })).toThrow(UiThemeError);
    expect(() => normalizeDraft({ composer: { attachShape: "pill" } }, { strictContrast: true })).toThrow(UiThemeError);
  });

  it("tolerantly normalizes legacy contrast and strictly rejects new low-contrast colors or tiny type", () => {
    const legacy = normalizeDraft({ dark: { text: "#000000", muted: "#637083", action: "#2563EB" }, typography: { small: 9 } });
    expect(legacy.dark.text).toBe("#F4F6FA");
    expect(legacy.dark.muted).toBe("#B6C0CF");
    expect(legacy.dark.action).toBe("#3B6FE0");
    expect(legacy.light.typography.small).toBe(12);
    expect(() => normalizeDraft({ dark: { text: "#000000" } }, { strictContrast: true })).toThrow(UiThemeError);
    expect(() => normalizeDraft({ light: { muted: "#FFFFFF" } }, { strictContrast: true })).toThrow(UiThemeError);
    expect(() => normalizeDraft({ light: { typography: { small: 9 } } }, { strictContrast: true })).toThrow(UiThemeError);
    expect(() => normalizeDraft({ density: { compact: { typeSize: 12 } } }, { strictContrast: true })).toThrow(UiThemeError);
  });

  it("default semantic text roles pass AA on every theme surface", () => {
    const pack = normalizeDraft();
    for (const theme of [pack.light, pack.dark]) {
      const surfaces = [theme.background, theme.surface, theme.surfaceRaised, theme.surfaceSunken];
      for (const foreground of [theme.text, theme.muted, theme.subtle, theme.typography.color, theme.link, theme.danger, theme.success, theme.warning, theme.info]) {
        for (const background of surfaces) expect(colorContrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
      }
      for (const background of surfaces) expect(colorContrastRatio(theme.action, background)).toBeGreaterThanOrEqual(3);
      expect(colorContrastRatio(theme.onAction, theme.action)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("renders complete semantic tokens and backwards-compatible aliases", () => {
    const css = renderUiThemeCss(normalizeDraft());
    expect(css).toContain('[data-theme="light"]');
    expect(css).toContain('[data-theme="dark"]');
    expect(css).toContain("--ui-background:#F2F4F7");
    expect(css).toContain("--ui-surface-raised:#FFFFFF");
    expect(css).toContain("--ui-on-action:#FFFFFF");
    expect(css).toContain("--ui-font-body:15px");
    expect(css).toContain("--ui-font-small:12px");
    expect(css).toContain("--ui-font-micro:11px");
    expect(css).toContain("--accent:var(--ui-action)");
    expect(css).toContain("--accent2:var(--ui-link)");
    expect(css).toContain("--tx:var(--ui-text)");
    expect(css).toContain("--admin-canvas:var(--ui-background)");
    expect(css).toContain("--composer-actions-side:right");
    expect(css).toContain("--composer-attach-radius:50%");
  });

});

describe("ui theme service", () => {
  let dataDir = "";
  let service = null;
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "walangx-ui-theme-"));
    service = createUiThemeService({ dataDir, now: () => 1700000000000 });
  });
  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it("draft light changes do not affect published until publish", () => {
    expect(() => service.saveDraft({ light: { action: "#E8EDF3" } })).toThrow(UiThemeError);
    service.saveDraft({ light: { action: "#111111" } });
    expect(service.getPublished().light.action).toBe("#2563EB");
    expect(service.getAdmin().draft.light.action).toBe("#111111");
    expect(service.getAdmin().draft.dark.surface).toBe("#111827");
    service.publish();
    expect(service.getPublished().light.action).toBe("#111111");
    expect(service.getPublished().version).toBe(2);
  });

  it("can edit dark pack independently", () => {
    service.saveDraft({ dark: { action: "#ABCDEF" } });
    expect(service.getAdmin().draft.light.action).toBe("#2563EB");
    expect(service.getAdmin().draft.dark.action).toBe("#ABCDEF");
    const css = service.draftCss();
    expect(css).toContain("--ui-draft-action:#ABCDEF");
  });

  it("persists composer controls through publish and rollback", () => {
    service.saveDraft({ composer: { actionsSide: "left", controlGap: 12, attachShape: "rounded" } });
    expect(service.getAdmin().draft.composer).toEqual({ actionsSide: "left", controlGap: 12, attachShape: "rounded" });
    expect(service.draftCss()).toContain("--composer-tools-order:1");
    expect(service.getPublished().composer.actionsSide).toBe("right");
    service.publish();
    expect(service.getPublished().composer).toEqual({ actionsSide: "left", controlGap: 12, attachShape: "rounded" });
    service.saveDraft({ composer: { actionsSide: "right" } });
    service.publish();
    service.rollback();
    expect(service.getPublished().composer).toEqual({ actionsSide: "left", controlGap: 12, attachShape: "rounded" });
  });

  it("rollback restores previous published tokens", () => {
    service.saveDraft({ tokens: { action: "#1E3A8A" } });
    service.publish();
    service.rollback();
    expect(service.getPublished().tokens.action).toBe("#2563EB");
    expect(service.getPublished().version).toBe(3);
  });

  it("increments revision and rejects stale admin writes", () => {
    expect(service.getAdmin().revision).toBe(1);
    service.saveDraft({ expectedRevision: 1, light: { action: "#1E3A8A" } });
    expect(service.getAdmin().revision).toBe(2);
    expect(() => service.saveDraft({ expectedRevision: 1, light: { action: "#2563EB" } })).toThrowError(/重新载入/);
    let conflict = null;
    try { service.publish({ expectedRevision: 1 }) } catch (error) { conflict = error }
    expect(conflict).toMatchObject({ httpStatus: 409, code: "UI_THEME_REVISION_CONFLICT" });
    service.publish({ expectedRevision: 2 });
    expect(service.getAdmin().revision).toBe(3);
  });

  it("keeps legacy writes without expectedRevision compatible", () => {
    service.saveDraft({ light: { action: "#1E3A8A" } });
    expect(service.getAdmin().revision).toBe(2);
    service.publish();
    expect(service.getPublished().light.action).toBe("#1E3A8A");
  });

  it("refuses rollback when history is empty", () => {
    expect(() => service.rollback()).toThrow(UiThemeError);
  });
});
