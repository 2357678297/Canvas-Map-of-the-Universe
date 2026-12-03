import { Router } from "express";

function storagePayload(service) {
  const status = typeof service.getStorageStatus === "function"
    ? service.getStorageStatus()
    : { mode: "local", warning: "" };
  return {
    storage: status.mode,
    storageWarning: status.warning || "",
    storageCode: status.code || "",
  };
}

function handleError(res, error) {
  if (error?.code === "REVISION_CONFLICT") {
    return res.status(409).json({
      error: error.message,
      code: error.code,
      currentRevision: error.currentRevision,
    });
  }
  if (["PROJECT_DOCUMENT_TOO_LARGE", "PROJECT_CONVERSATIONS_TOO_LARGE"].includes(error?.code)) {
    return res.status(413).json({ error: error.message, code: error.code });
  }
  if (error?.code === "PROJECT_SYNC_ASSET_UNAVAILABLE") {
    return res.status(409).json({ error: error.message, code: error.code });
  }
  if (error?.code === "PROJECT_CONVERSATIONS_INVALID") {
    return res.status(400).json({ error: error.message, code: error.code });
  }
  if (error?.code === "PRESERVED_PROJECT_REQUIRED") {
    return res.status(400).json({ error: error.message, code: error.code });
  }
  console.error("[canvas-projects]", error?.message || error);
  return res.status(500).json({ error: error?.message || "项目操作失败" });
}

export function createCanvasProjectRoutes({ service, deleteAsset = null }) {
  const router = Router();

  router.get("/", async (req, res) => {
    try {
      const projects = await service.list(req.user.id, { includeArchived: req.query.archived === "1" });
      res.json({ ok: true, projects, ...storagePayload(service) });
    } catch (error) { handleError(res, error); }
  });

  router.post("/", async (req, res) => {
    try {
      const project = await service.create(req.user.id, {
        name: req.body?.name,
        document: req.body?.document,
        recoveryKey: req.body?.recoveryKey,
        recoveryOf: req.body?.recoveryOf,
      });
      res.status(201).json({ ok: true, project, ...storagePayload(service) });
    } catch (error) { handleError(res, error); }
  });

  router.post("/batch-delete", async (req, res) => {
    try {
      const result = await service.removeMany(req.user.id, req.body?.projectIds, {
        preserveProjectId: req.body?.preserveProjectId,
      });
      if (deleteAsset) {
        await Promise.allSettled((result.orphanedAssetIds || []).map((id) => deleteAsset(id, req.user.id)));
      }
      res.json({ ok: true, ...result, deletedCount: result.projects.length, ...storagePayload(service) });
    } catch (error) { handleError(res, error); }
  });

  router.get("/:id", async (req, res) => {
    try {
      const project = await service.get(req.user.id, req.params.id);
      if (!project) return res.status(404).json({ error: "项目不存在" });
      res.json({ ok: true, project, ...storagePayload(service) });
    } catch (error) { handleError(res, error); }
  });

  router.put("/:id/document", async (req, res) => {
    try {
      const result = await service.save(req.user.id, req.params.id, {
        name: req.body?.name,
        revision: req.body?.revision,
        updatedAt: req.body?.updatedAt,
        document: req.body?.document,
      });
      if (!result) return res.status(404).json({ error: "项目不存在" });
      if (deleteAsset) {
        await Promise.allSettled((result.orphanedAssetIds || []).map((id) => deleteAsset(id, req.user.id)));
      }
      res.json({ ok: true, project: result.project, ...storagePayload(service) });
    } catch (error) { handleError(res, error); }
  });

  router.patch("/:id", async (req, res) => {
    try {
      let project;
      if (Object.prototype.hasOwnProperty.call(req.body || {}, "archived")) {
        project = await service.archive(req.user.id, req.params.id, Boolean(req.body.archived));
      } else {
        project = await service.rename(req.user.id, req.params.id, req.body?.name);
      }
      if (!project) return res.status(404).json({ error: "项目不存在" });
      res.json({ ok: true, project, ...storagePayload(service) });
    } catch (error) { handleError(res, error); }
  });

  router.post("/:id/duplicate", async (req, res) => {
    try {
      const project = await service.duplicate(req.user.id, req.params.id, req.body?.name);
      if (!project) return res.status(404).json({ error: "项目不存在" });
      res.status(201).json({ ok: true, project, ...storagePayload(service) });
    } catch (error) { handleError(res, error); }
  });

  router.delete("/:id", async (req, res) => {
    try {
      const result = await service.remove(req.user.id, req.params.id);
      if (!result) return res.status(404).json({ error: "项目不存在" });
      if (deleteAsset) {
        await Promise.allSettled((result.orphanedAssetIds || []).map((id) => deleteAsset(id, req.user.id)));
      }
      res.json({ ok: true, ...result, ...storagePayload(service) });
    } catch (error) { handleError(res, error); }
  });

  return router;
}
