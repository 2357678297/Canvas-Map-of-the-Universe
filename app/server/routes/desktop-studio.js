import express, { Router } from "express";
import rateLimit from "express-rate-limit";
import { isAllowedCanvasMediaMime, normalizeMediaMime } from "../../shared/media-mime.js";
import { openDesktopUsageStore } from "../services/desktop-usage-store.js";

const ASSET_ID = /^[A-Za-z0-9_-]{1,120}$/;
const MAX_IMAGE_BYTES = 48 * 1024 * 1024;
const MAX_VIDEO_BYTES = 24 * 1024 * 1024;
const MAX_MEDIA_NAME = 240;

function assetPayload(body) {
  const { base64, mime, name } = body || {};
  const type = normalizeMediaMime(mime);
  if (typeof base64 !== "string" || !isAllowedCanvasMediaMime(type)
    || (name !== undefined && typeof name !== "string")) return null;

  const encoded = base64.includes(",") ? base64.slice(base64.indexOf(",") + 1) : base64;
  const maximumBytes = type.startsWith("video/") ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (encoded.length > 4 * Math.ceil(maximumBytes / 3)) {
    throw Object.assign(new Error(`云同步文件最大 ${maximumBytes / 1024 / 1024} MB`), { status: 413, code: "DESKTOP_ASSET_TOO_LARGE" });
  }
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  const bytes = Math.floor(encoded.length * 3 / 4) - padding;
  if (bytes > maximumBytes) {
    throw Object.assign(new Error(`云同步文件最大 ${maximumBytes / 1024 / 1024} MB`), { status: 413, code: "DESKTOP_ASSET_TOO_LARGE" });
  }
  if (bytes < 1 || encoded.length % 4 === 1
    || (padding && encoded.length % 4 !== 0) || /[^A-Za-z0-9+/=]/.test(encoded)
    || encoded.indexOf("=") !== (padding ? encoded.length - padding : -1)) return null;

  return {
    base64: encoded,
    mime: type,
    name: String(name || "").split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, MAX_MEDIA_NAME) || "canvas-asset",
  };
}

function handleRequest(action) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      await action(req, res);
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500;
      res.status(status).json({
        ok: false,
        code: error.code || "DESKTOP_STUDIO_FAILURE",
        error: status < 500 ? error.message : "桌面服务当前不可用",
      });
    }
  };
}

export function createDesktopStudioRoutes({
  authenticate,
  requireAdmin,
  getUsageStore,
  getAsset,
  saveAsset,
  streamAsset,
}) {
  const router = Router();
  const limitUsage = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { ok: false, code: "USAGE_RATE_LIMIT", error: "上报请求过于频繁，请稍后重试" },
  });
  router.post("/usage", limitUsage, express.json({ limit: "1kb", inflate: false }), handleRequest(async (req, res) => {
    const store = await getUsageStore();
    store.report(req.body, req.ip);
    res.json({ ok: true });
  }));
  router.get("/usage/totals", authenticate, requireAdmin, handleRequest(async (_req, res) => {
    const store = await getUsageStore();
    res.json({ ok: true, ...store.totals() });
  }));

  // Upload requires an existing account before the larger JSON body is read.
  router.post("/assets", authenticate, express.json({ limit: "68mb", inflate: false }), handleRequest(async (req, res) => {
    const payload = assetPayload(req.body);
    if (!payload) {
      return res.status(400).json({ ok: false, error: "素材数据或格式无效" });
    }
    const item = await saveAsset({
      ...payload,
      userId: req.user.id,
      persistent: true,
      source: "desktop-sync",
    });
    res.json({ ok: true, item });
  }));
  router.get("/assets/:id", authenticate, handleRequest(async (req, res) => {
    const id = req.params.id;
    const asset = ASSET_ID.test(id) && await getAsset(id);
    if (!asset?.persistent || String(asset.userId) !== String(req.user.id) || !isAllowedCanvasMediaMime(asset.mime)) {
      return res.status(404).json({ ok: false, error: "素材不存在或已失效" });
    }
    return streamAsset(req, res, asset);
  }));

  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (!["entity.too.large", "entity.parse.failed", "encoding.unsupported"].includes(error.type)) return next(error);
    res.setHeader("Cache-Control", "no-store");
    return res.status(error.status).json({ ok: false, code: "DESKTOP_REQUEST_INVALID", error: "请求大小或格式无效" });
  });
  return router;
}

export function desktopUsageStoreFromEnvironment({ directory, excludedRoots, onPruneError }) {
  let openPromise;
  return () => {
    if (!directory) return Promise.reject(Object.assign(new Error("统计服务尚未启用"), { code: "USAGE_UNAVAILABLE", status: 503 }));
    // Capture only configuration; open on demand and permit recovery after
    // transient setup errors without logging any request data.
    openPromise ||= openDesktopUsageStore({ directory, excludedRoots, onPruneError })
      .catch((error) => {
        openPromise = null;
        throw Object.assign(error, { code: "USAGE_UNAVAILABLE", status: 503 });
      });
    return openPromise;
  };
}
