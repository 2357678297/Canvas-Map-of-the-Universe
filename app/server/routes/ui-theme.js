import { Router } from "express";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { createUiThemeService } from "../services/ui-theme-service.js";
import { publicPublished } from "../utils/ui-theme.js";

export function createUiThemeRoutes({
  service = createUiThemeService({ dataDir: process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data") }),
} = {}) {
  const router = Router();

  router.get("/ui-theme", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, theme: service.getPublished() });
  });

  router.get("/ui-theme.css", (_req, res) => {
    res.setHeader("Content-Type", "text/css; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(service.publishedCss());
  });

  router.get("/admin/ui-theme.css", requireAuth, requireRole("admin"), (_req, res) => {
    res.setHeader("Content-Type", "text/css; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(service.draftCss());
  });

  router.get("/admin/ui-theme", requireAuth, requireRole("admin"), (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, ...service.getAdmin() });
  });

  router.put("/admin/ui-theme/draft", requireAuth, requireRole("admin"), (req, res) => {
    try {
      const doc = service.saveDraft(req.body || {});
      res.json({ ok: true, revision: doc.revision, draft: doc.draft, published: publicPublished(doc) });
    } catch (error) {
      res.status(error.httpStatus || 400).json({ ok: false, code: error.code || "UI_THEME_ERROR", error: error.message || "草稿保存失败", field: error.field || "", revision: service.getDocument().revision });
    }
  });

  router.post("/admin/ui-theme/publish", requireAuth, requireRole("admin"), (req, res) => {
    try {
      const doc = service.publish(req.body || {});
      res.json({ ok: true, revision: doc.revision, published: publicPublished(doc), draft: doc.draft });
    } catch (error) {
      res.status(error.httpStatus || 400).json({ ok: false, code: error.code || "UI_THEME_ERROR", error: error.message || "发布失败", field: error.field || "", revision: service.getDocument().revision });
    }
  });

  router.post("/admin/ui-theme/rollback", requireAuth, requireRole("admin"), (req, res) => {
    try {
      const doc = service.rollback(req.body || {});
      res.json({ ok: true, revision: doc.revision, published: publicPublished(doc), draft: doc.draft });
    } catch (error) {
      res.status(error.httpStatus || 400).json({ ok: false, code: error.code || "UI_THEME_ERROR", error: error.message || "回滚失败", field: error.field || "", revision: service.getDocument().revision });
    }
  });

  return router;
}

export default createUiThemeRoutes();
