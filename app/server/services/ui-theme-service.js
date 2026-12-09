import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  UiThemeError,
  defaultUiThemeDocument,
  normalizeDraft,
  publicPublished,
  renderUiThemeCss,
} from "../utils/ui-theme.js";

function atomicWrite(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2), { encoding: "utf8" });
  renameSync(temp, file);
}

export function createUiThemeService({ dataDir, now = () => Date.now() } = {}) {
  const file = join(dataDir, "ui-theme.json");

  function readRaw() {
    try {
      if (!existsSync(file)) return defaultUiThemeDocument();
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      if (!parsed || typeof parsed !== "object") return defaultUiThemeDocument();
      return parsed;
    } catch (error) {
      console.warn("[ui-theme] 读取失败，使用默认合同:", error?.message || error);
      return defaultUiThemeDocument();
    }
  }

  function snapshotOf(pack, extras = {}) {
    return {
      light: pack.light,
      dark: pack.dark,
      tokens: pack.tokens,
      density: pack.density,
      composer: pack.composer,
      assets: extras.assets || { mascot: "", hero: "", empty: "" },
      ...extras,
    };
  }

  function normalizeDocument(raw) {
    const fallback = defaultUiThemeDocument();
    const draft = normalizeDraft(raw?.draft || fallback.draft);
    const publishedSrc = raw?.published || fallback.published;
    let publishedPack;
    try {
      publishedPack = normalizeDraft(publishedSrc);
    } catch {
      publishedPack = draft;
    }
    return {
      activeVersion: Math.max(1, Math.round(Number(publishedSrc.version) || 1)),
      revision: Math.max(1, Math.round(Number(raw?.revision) || 1)),
      draft,
      published: snapshotOf(publishedPack, {
        version: Math.max(1, Math.round(Number(publishedSrc.version) || 1)),
        assets: {
          mascot: String(publishedSrc.assets?.mascot || ""),
          hero: String(publishedSrc.assets?.hero || ""),
          empty: String(publishedSrc.assets?.empty || ""),
        },
      }),
      history: Array.isArray(raw?.history) ? raw.history.slice(0, 20) : [],
    };
  }

  function getDocument() {
    return normalizeDocument(readRaw());
  }

  function saveDocument(doc) {
    atomicWrite(file, doc);
    return doc;
  }

  function getPublished() {
    return publicPublished(getDocument());
  }

  function getAdmin() {
    const doc = getDocument();
    return {
      revision: doc.revision,
      draft: doc.draft,
      published: publicPublished(doc),
      history: doc.history,
    };
  }

  function assertRevision(doc, expectedRevision) {
    if (expectedRevision === undefined || expectedRevision === null) return;
    const expected = Number(expectedRevision);
    if (!Number.isSafeInteger(expected) || expected < 1) {
      throw new UiThemeError("主题 revision 格式无效，请重新载入", "expectedRevision", 400, "UI_THEME_REVISION_INVALID");
    }
    if (expected !== doc.revision) {
      throw new UiThemeError("主题草稿已被其他管理员更新，请重新载入后再操作", "expectedRevision", 409, "UI_THEME_REVISION_CONFLICT");
    }
  }

  function saveDraft(patch = {}) {
    const doc = getDocument();
    assertRevision(doc, patch.expectedRevision);
    const nextDraft = normalizeDraft({
      light: { ...doc.draft.light, ...(patch.light || patch.tokens || {}) },
      dark: { ...doc.draft.dark, ...(patch.dark || {}) },
      tokens: { ...doc.draft.tokens, ...(patch.tokens || patch.light || {}) },
      density: {
        compact: { ...doc.draft.density.compact, ...(patch.density?.compact || {}) },
        roomy: { ...doc.draft.density.roomy, ...(patch.density?.roomy || {}) },
      },
      composer: { ...doc.draft.composer, ...(patch.composer || {}) },
    }, { strictContrast: true });
    doc.draft = nextDraft;
    doc.revision += 1;
    return saveDocument(doc);
  }

  function publish(options = {}) {
    const doc = getDocument();
    assertRevision(doc, options.expectedRevision);
    const snapshot = {
      version: doc.published.version,
      publishedAt: new Date(now()).toISOString(),
      light: doc.published.light,
      dark: doc.published.dark,
      tokens: doc.published.tokens,
      density: doc.published.density,
      composer: doc.published.composer,
      assets: doc.published.assets,
    };
    doc.history = [snapshot, ...doc.history].slice(0, 20);
    doc.published = snapshotOf(doc.draft, {
      version: doc.published.version + 1,
      assets: doc.published.assets,
    });
    doc.activeVersion = doc.published.version;
    doc.revision += 1;
    return saveDocument(doc);
  }

  function rollback(options = {}) {
    const doc = getDocument();
    assertRevision(doc, options.expectedRevision);
    const prev = doc.history[0];
    if (!prev) throw new UiThemeError("没有可回滚的历史版本", "history");
    doc.history = doc.history.slice(1);
    const pack = normalizeDraft(prev);
    const rollbackVersion = doc.published.version + 1;
    doc.published = snapshotOf(pack, {
      version: rollbackVersion,
      assets: prev.assets || doc.published.assets,
    });
    doc.activeVersion = rollbackVersion;
    doc.draft = pack;
    doc.revision += 1;
    return saveDocument(doc);
  }

  function publishedCss() {
    return renderUiThemeCss(getDocument().published);
  }

  function draftCss() {
    const doc = getDocument();
    return renderUiThemeCss({ ...doc.published, ...doc.draft }, { draft: true });
  }

  return { file, getDocument, getPublished, getAdmin, saveDraft, publish, rollback, publishedCss, draftCss };
}
