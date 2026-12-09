import { Router } from "express";
import crypto from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import multer from "multer";
import sharp from "sharp";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { createLalangInputPresetService } from "../services/lalang-input-preset-service.js";
import { createLalangPresetSourceService } from "../services/lalang-preset-source-service.js";
import {
  getOssObjectBuffer,
  getOssStorageRuntimeConfig,
  isOssStorageEnabled,
  putOssObject,
} from "../services/oss-storage-service.js";

/** 对外只暴露配置本身，不泄露文件路径等内部信息 */
function publicConfig(config) {
  return {
    mode: config.mode,
    minAdminPresets: config.minAdminPresets,
    count: config.count,
    coverExcludeHosts: [...(config.coverExcludeHosts || [])],
    mix: config.mix.map(item => ({ key: item.key, label: item.label, weight: item.weight, tags: [...item.tags] })),
  };
}

const mediaUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024, files: 1 } });
const PRESET_MEDIA_MARKER = "/lalang-presets/";

function detectPresetImage(buffer) {
  const head = Buffer.isBuffer(buffer) ? buffer.subarray(0, 16).toString("hex").toLowerCase() : "";
  if (head.startsWith("89504e470d0a1a0a")) return { mime: "image/png", ext: "png" };
  if (head.startsWith("ffd8")) return { mime: "image/jpeg", ext: "jpg" };
  if (head.startsWith("52494646") && head.slice(16, 24) === "57454250") return { mime: "image/webp", ext: "webp" };
  return null;
}

function mediaToken(objectPath) {
  return Buffer.from(objectPath, "utf8").toString("base64url");
}

function mediaPath(token) {
  try {
    const value = Buffer.from(String(token || ""), "base64url").toString("utf8");
    return value.includes(PRESET_MEDIA_MARKER) && !value.includes("..") ? value : "";
  } catch { return ""; }
}

export function createLalangInputPresetRoutes({
  service = createLalangInputPresetService(),
  presetSource = createLalangPresetSourceService({ dataDir: process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data") }),
} = {}) {
  const router = Router();

  router.get("/input-presets", requireAuth, (req, res) => {
    try {
      res.json({ ok: true, presets: service.listEnabled(req.query.platform) });
    } catch (error) {
      res.status(400).json({ error: error.message || "浪浪预设读取失败" });
    }
  });

  /**
   * 预设卡：后台预设完善时用后台的，不完善时按配置从提示词库按类型百分比抽调。
   * seed 变化即「换一批」。
   */
  router.get("/preset-cards", requireAuth, (req, res) => {
    try {
      const result = presetSource.resolveCards({
        adminPresets: service.listEnabled(req.query.platform),
        platform: req.query.platform,
        seed: Number(req.query.seed) || 0,
        count: req.query.count,
      });
      res.json({
        ok: true,
        source: result.source,
        cards: result.cards,
        breakdown: result.breakdown,
        expected: result.expected || null,
        adminCount: result.adminCount,
        libraryPool: result.libraryPool,
        excludedByCover: result.excludedByCover || null,
        config: publicConfig(result.config),
      });
    } catch (error) {
      res.status(error.httpStatus || 400).json({ error: error.message || "预设卡生成失败", field: error.field || "" });
    }
  });

  router.get("/admin/preset-source", requireAuth, requireRole("admin"), (_req, res) => {
    try {
      res.json({ ok: true, config: publicConfig(presetSource.getConfig()) });
    } catch (error) {
      res.status(400).json({ error: error.message || "抽调配置读取失败" });
    }
  });

  router.put("/admin/preset-source", requireAuth, requireRole("admin"), (req, res) => {
    try {
      const config = presetSource.saveConfig(req.body || {});
      res.json({ ok: true, config: publicConfig(config) });
    } catch (error) {
      res.status(error.httpStatus || 400).json({ error: error.message || "抽调配置保存失败", field: error.field || "" });
    }
  });

  router.post("/admin/preset-source/reset", requireAuth, requireRole("admin"), (_req, res) => {
    try {
      res.json({ ok: true, config: publicConfig(presetSource.resetConfig()) });
    } catch (error) {
      res.status(400).json({ error: error.message || "抽调配置重置失败" });
    }
  });

  router.get("/preset-media/:token", async (req, res) => {
    const objectPath = mediaPath(req.params.token);
    if (!objectPath) return res.status(404).end();
    try {
      const buffer = await getOssObjectBuffer(objectPath, { timeoutMs: 20000 });
      const detected = detectPresetImage(buffer);
      if (!detected) return res.status(415).end();
      res.setHeader("Content-Type", detected.mime);
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.setHeader("Content-Length", String(buffer.length));
      return res.end(buffer);
    } catch { return res.status(404).end(); }
  });

  router.get("/admin/input-presets", requireAuth, requireRole("admin"), (_req, res) => {
    res.json({ ok: true, presets: service.listAdmin() });
  });

  router.post("/admin/input-presets/media", requireAuth, requireRole("admin"), mediaUpload.single("image"), async (req, res) => {
    try {
      if (!req.file?.buffer?.length) return res.status(400).json({ error: "请选择图片" });
      const detected = detectPresetImage(req.file.buffer);
      if (!detected) return res.status(400).json({ error: "仅支持 JPG、PNG、WebP 图片" });
      const metadata = await sharp(req.file.buffer, { failOn: "error" }).metadata();
      if (!metadata.width || !metadata.height || metadata.width > 8000 || metadata.height > 8000) return res.status(400).json({ error: "图片尺寸无效或超过 8000px" });
      if (!isOssStorageEnabled()) return res.status(503).json({ error: "OSS 尚未配置完整" });
      const config = getOssStorageRuntimeConfig();
      const objectPath = `${config.prefix || "walangx"}/lalang-presets/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${detected.ext}`;
      await putOssObject(objectPath, req.file.buffer, detected.mime);
      res.status(201).json({ ok: true, url: `/api/lalang/preset-media/${mediaToken(objectPath)}`, width: metadata.width, height: metadata.height, mime: detected.mime });
    } catch (error) {
      const message = error?.message || "预设图片上传失败";
      res.status(/格式|图片|尺寸|OSS 尚未/i.test(message) ? 400 : 502).json({ error: message });
    }
  });

  router.post("/admin/input-presets", requireAuth, requireRole("admin"), (req, res) => {
    try {
      res.status(201).json({ ok: true, preset: service.create(req.body || {}) });
    } catch (error) {
      res.status(400).json({ error: error.message || "浪浪预设创建失败" });
    }
  });

  router.put("/admin/input-presets/:id", requireAuth, requireRole("admin"), (req, res) => {
    try {
      res.json({ ok: true, preset: service.update(req.params.id, req.body || {}) });
    } catch (error) {
      res.status(error.message === "预设不存在" ? 404 : 400).json({ error: error.message || "浪浪预设保存失败" });
    }
  });

  router.delete("/admin/input-presets/:id", requireAuth, requireRole("admin"), (req, res) => {
    try {
      res.json({ ok: true, deleted: service.remove(req.params.id) });
    } catch (error) {
      res.status(error.message === "预设不存在" ? 404 : 400).json({ error: error.message || "浪浪预设删除失败" });
    }
  });

  return router;
}

export default createLalangInputPresetRoutes();
