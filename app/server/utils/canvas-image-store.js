/**
 * Canvas user media — OSS primary with a removable local read-through cache.
 * Supabase historical media is intentionally not read or written.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  deleteOssObjects,
  getOssObjectBuffer,
  getOssObjectResponse,
  getOssObjectUrl,
  getOssStorageRuntimeConfig,
  headOssObject,
  isOssStorageEnabled,
  putOssObject,
} from "../services/oss-storage-service.js";
import { ALLOWED_CANVAS_MEDIA_MIME_TYPES, normalizeMediaMime } from "../../shared/media-mime.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "data", "canvas-imgs");
const TTL_MS = 36 * 60 * 60 * 1000;
const MAX_BYTES = 48 * 1024 * 1024;
const MAX_VIDEO_BYTES = 24 * 1024 * 1024;
export const MAX_VIDEO_UPLOAD_DURATION_SECONDS = 15;
const MAX_VIDEO_UPLOAD_DURATION_TOLERANCE_SECONDS = 0.5;
const MAX_SOURCE_IMAGE_BYTES = 48 * 1024 * 1024;
const TARGET_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 24 * 1024 * 1024;
const MAX_MEDIA_BYTES = Math.max(MAX_SOURCE_IMAGE_BYTES, MAX_VIDEO_BYTES);
const MAX_BATCH = 10;
const VIDEO_PREVIEW_CONCURRENCY = 1;
const BUCKET = "user-canvas";
// New media must not fall back to a restricted Supabase Storage project.
const CLOUD_ENABLED = false;
const ALLOWED_MEDIA_MIME_TYPES = ALLOWED_CANVAS_MEDIA_MIME_TYPES;

fs.mkdirSync(DATA_DIR, { recursive: true });

let sharpModule = null;
let sharpLoadPromise = null;
const videoPreviewQueue = [];
const videoPreviewQueuedIds = new Set();
let videoPreviewRunning = 0;
const pendingDirectUploads = new Map();

async function loadSharp() {
  if (sharpModule) return sharpModule;
  if (!sharpLoadPromise) {
    sharpLoadPromise = import("sharp")
      .then((mod) => { sharpModule = mod.default || mod; return sharpModule; })
      .catch(() => null);
  }
  return sharpLoadPromise;
}

async function createImagePreview(buffer, mime, name) {
  if (!Buffer.isBuffer(buffer) || !String(mime || "").startsWith("image/")) {
    return { buffer: null, mime: "", name: "", optimized: false, originalSize: buffer?.length || 0 };
  }
  if (!["image/png", "image/jpeg", "image/webp"].includes(String(mime || "").toLowerCase())) {
    return { buffer: null, mime: "", name: "", optimized: false, originalSize: buffer.length };
  }
  const sharp = await loadSharp();
  if (typeof sharp !== "function") return { buffer: null, mime: "", name: "", optimized: false, originalSize: buffer.length };
  const originalSize = buffer.length;
  let best = null;
  for (const quality of [92, 88, 84, 80, 76, 72]) {
    const candidate = await sharp(buffer).webp({ quality, effort: 4, smartSubsample: true }).toBuffer();
    best = candidate;
    if (candidate.length <= TARGET_IMAGE_BYTES) break;
  }
  if (!best || best.length >= originalSize || best.length > MAX_PREVIEW_BYTES) {
    return { buffer: null, mime: "", name: "", optimized: false, originalSize };
  }
  const base = String(name || "image").replace(/\.[^.]+$/, "") || "image";
  return { buffer: best, mime: "image/webp", name: `${base}.webp`, optimized: true, originalSize };
}

function stripDataUrl(b64) {
  if (!b64 || typeof b64 !== "string") return "";
  const i = b64.indexOf("base64,");
  return i >= 0 ? b64.slice(i + 7) : b64;
}

function guessMime(name = "", fallback = "image/png") {
  const n = String(name).toLowerCase();
  if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
  if (n.endsWith(".webp")) return "image/webp";
  if (n.endsWith(".gif")) return "image/gif";
  if (n.endsWith(".bmp")) return "image/bmp";
  if (n.endsWith(".png")) return "image/png";
  if (n.endsWith(".mp4")) return "video/mp4";
  if (n.endsWith(".webm")) return "video/webm";
  if (n.endsWith(".ogg") || n.endsWith(".ogv")) return "video/ogg";
  return fallback;
}

function mediaExtension(mime = "", name = "") {
  const normalized = String(mime || "").toLowerCase();
  if (normalized === "image/jpeg") return "jpg";
  if (normalized === "image/png") return "png";
  if (normalized === "image/webp") return "webp";
  if (normalized === "image/gif") return "gif";
  if (normalized === "image/bmp") return "bmp";
  if (normalized === "video/mp4") return "mp4";
  if (normalized === "video/webm") return "webm";
  if (normalized === "video/ogg") return "ogg";
  const extension = String(name || "").toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1];
  return extension || (normalized.startsWith("video/") ? "mp4" : "bin");
}

function storagePaths(userId, id, mime, name) {
  const directory = `${userId}/${id}`;
  return {
    originalPath: `${directory}/original.${mediaExtension(mime, name)}`,
    previewPath: `${directory}/preview.webp`,
    videoPreviewPath: `${directory}/preview.mp4`,
  };
}

function ossStorageReady() {
  return isOssStorageEnabled();
}

function ossRecordUrl(objectPath, id, { variant = "original" } = {}) {
  const config = getOssStorageRuntimeConfig();
  if (config.publicBaseUrl) return getOssObjectUrl(objectPath, config);
  const suffix = variant === "preview" ? "/preview" : "";
  return `/api/canvas/images/${id}${suffix}`;
}

async function mirrorToOss({ objectPath, buffer, mime }) {
  if (!ossStorageReady()) return { ok: false, reason: "disabled" };
  try {
    const uploaded = await putOssObject(objectPath, buffer, mime || "application/octet-stream");
    // A private bucket deliberately has no browser-readable URL. Its object path
    // is exposed through ossRecordUrl() after the metadata record is created.
    return { ok: true, path: objectPath, publicUrl: uploaded.publicUrl || "", size: buffer.length };
  } catch (error) {
    console.warn("[canvas-imgs] oss upload:", error?.message || error);
    return { ok: false, reason: error?.message || "oss_upload_failed" };
  }
}

async function removeFromOss({ ossPath, ossPreviewPath = "", id = "" } = {}) {
  const paths = [ossPath, ossPreviewPath];
  if (ossPath && /\/original\.[^/]+$/i.test(ossPath)) {
    const directory = ossPath.slice(0, ossPath.lastIndexOf("/"));
    paths.push(`${directory}/preview.webp`, `${directory}/preview.mp4`);
  }
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length || !ossStorageReady()) return { ok: !unique.length, reason: unique.length ? "disabled" : "not_found" };
  try {
    await deleteOssObjects(unique);
    return { ok: true, id, paths: unique };
  } catch (error) {
    console.warn("[canvas-imgs] oss remove:", error?.message || error);
    return { ok: false, reason: error?.message || "oss_delete_failed", paths: unique };
  }
}

function mediaKind(mime = "") {
  return String(mime).toLowerCase().startsWith("video/") ? "video" : "image";
}

function normalizeDirectUploadInput({ name = "", mime = "", size = 0 } = {}) {
  const finalMime = normalizeMediaMime(mime);
  if (!ALLOWED_MEDIA_MIME_TYPES.includes(finalMime)) {
    throw new Error("不支持的媒体格式");
  }
  const kind = mediaKind(finalMime);
  const actualSize = Number(size);
  const maxBytes = kind === "video" ? MAX_VIDEO_BYTES : MAX_SOURCE_IMAGE_BYTES;
  if (!Number.isFinite(actualSize) || actualSize <= 0) throw new Error("媒体文件为空");
  if (actualSize > maxBytes) {
    throw new Error(`${kind === "video" ? "视频" : "图片"}过大，最大 ${Math.round(maxBytes / 1024 / 1024)}MB`);
  }
  const fallbackName = `canvas.${mediaExtension(finalMime)}`;
  const finalName = String(name || fallbackName)
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .slice(0, 240) || fallbackName;
  return { name: finalName, mime: finalMime, size: actualSize, kind, maxBytes };
}

function assetIdFromHash(sha256) {
  const hex = String(sha256 || "").padEnd(32, "0").slice(0, 32).split("");
  hex[12] = "4";
  hex[16] = "8";
  const value = hex.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20, 32)}`;
}

function isPrivateAddress(address) {
  if (!address) return true;
  if (net.isIPv4(address)) {
    const parts = address.split(".").map(Number);
    return parts[0] === 10
      || parts[0] === 127
      || (parts[0] === 169 && parts[1] === 254)
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168)
      || parts[0] === 0;
  }
  const value = String(address).toLowerCase();
  return value === "::1" || value === "::" || value.startsWith("fc") || value.startsWith("fd") || value.startsWith("fe80:");
}

async function assertSafeRemoteUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("unsupported media URL");
  if (["localhost", "localhost.localdomain"].includes(parsed.hostname.toLowerCase())) throw new Error("private media URL blocked");
  const addresses = await dns.lookup(parsed.hostname, { all: true });
  if (!addresses.length || addresses.some((item) => isPrivateAddress(item.address))) throw new Error("private media URL blocked");
  return parsed.toString();
}

async function fetchSafeRemoteMedia(rawUrl, options = {}) {
  const maxRedirects = typeof options === "number" ? options : Math.max(0, Number(options?.maxRedirects) || 3);
  const requestHeaders = typeof options === "object" && options?.headers && typeof options.headers === "object"
    ? options.headers
    : {};
  const credentialOrigin = new URL(rawUrl).origin;
  let current = rawUrl;
  for (let attempt = 0; attempt <= maxRedirects; attempt += 1) {
    const safeUrl = await assertSafeRemoteUrl(current);
    const headers = new URL(safeUrl).origin === credentialOrigin ? requestHeaders : {};
    const response = await fetch(safeUrl, { headers, signal: AbortSignal.timeout(60000), redirect: "manual" });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    if (!location || attempt === maxRedirects) throw new Error("media redirect rejected");
    current = new URL(location, safeUrl).toString();
  }
  throw new Error("media redirect rejected");
}

function metaPath(id) {
  return path.join(DATA_DIR, id + ".json");
}


function normalizeLayout(layout) {
  if (!layout || typeof layout !== "object") return null;
  const out = {};
  for (const k of ["cx", "cy", "cw", "ch"]) {
    const n = Number(layout[k]);
    if (Number.isFinite(n)) out[k] = n;
  }
  const duration = Number(layout._duration);
  if (Number.isFinite(duration) && duration > 0) out._duration = Math.min(duration, 3600);
  for (const key of ['_originalDuration', '_sourceStart', '_sourceEnd', '_analyzedDuration']) {
    const value = Number(layout[key]);
    if (Number.isFinite(value) && value >= 0) out[key] = Math.min(value, 86400);
  }
  if (typeof layout._manualSize === "boolean") out._manualSize = layout._manualSize;
  if (layout.r) out.r = String(layout.r);
  return Object.keys(out).length ? out : null;
}

function publicCanvasItem(data) {
  if (!data) return null;
  const localUrl = `/api/canvas/images/${data.id}`;
  const localPreviewUrl = data.ossPreviewPath ? `${localUrl}/preview` : localUrl;
  // OSS buckets are private by default. When no public base URL is configured,
  // never expose the bucket endpoint to the browser; the authenticated server
  // proxy signs and streams the object instead. This also repairs old records
  // that still contain a stale OSS URL from before the proxy fallback existed.
  const ossConfig = getOssStorageRuntimeConfig();
  const usePrivateOssProxy = Boolean(data.ossPath && ossConfig.enabled && !ossConfig.publicBaseUrl);
  const originalUrl = usePrivateOssProxy ? localUrl : [data.originalUrl, data.ossPublicUrl, data.supabaseOriginalUrl, data.supabasePublicUrl]
    .find((value) => /^https?:\/\//i.test(String(value || ""))) || "";
  const previewUrl = usePrivateOssProxy ? localPreviewUrl : [data.previewUrl, data.ossPreviewUrl, data.supabasePreviewUrl]
    .find((value) => /^https?:\/\//i.test(String(value || ""))) || originalUrl;
  return {
    id: data.id,
    url: previewUrl || originalUrl || localPreviewUrl,
    previewUrl: previewUrl || originalUrl || localPreviewUrl,
    originalUrl: originalUrl || localUrl,
    localUrl,
    publicUrl: originalUrl || "",
    name: data.name || "",
    mime: data.mime || "image/png",
    kind: data.kind || mediaKind(data.mime),
    size: data.size || 0,
    createdAt: data.createdAt || null,
    expiresAt: data.expiresAt || null,
    source: data.source || "upload",
    layout: data.layout || null,
    storage: data.storage || "local",
    ossPath: data.ossPath || "",
    ossPreviewPath: data.ossPreviewPath || "",
    ossPublicUrl: data.ossPublicUrl || "",
    ossPreviewUrl: data.ossPreviewUrl || "",
    supabasePath: data.supabasePath || "",
    previewPath: data.previewPath || "",
    previewStatus: data.previewStatus || "ready",
    previewError: data.previewError || "",
  };
}

/**
 * List non-expired canvas images for a user (user private space).
 */
export function listUserCanvasImages(userId, { limit = 50 } = {}) {
  if (!userId) return [];
  const max = Math.min(100, Math.max(1, Number(limit) || 50));
  let files = [];
  try {
    files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const now = Date.now();
  const items = [];
  for (const f of files) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), "utf8"));
      if (String(data.userId) !== String(userId)) continue;
      if (Number(data.expiresAt) && Number(data.expiresAt) < now) continue;
      items.push(publicCanvasItem(data));
    } catch {}
  }
  items.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  return items.slice(0, max);
}

/**
 * Update layout for owner card.
 */
export function updateCanvasImageLayout(id, userId, layout) {
  if (!id || !userId) return { ok: false, reason: "bad_args" };
  const fp = metaPath(id);
  if (!fs.existsSync(fp)) return { ok: false, reason: "not_found" };
  let data;
  try {
    data = JSON.parse(fs.readFileSync(fp, "utf8"));
  } catch {
    return { ok: false, reason: "corrupt" };
  }
  if (String(data.userId) !== String(userId)) return { ok: false, reason: "forbidden" };
  if (Number(data.expiresAt) && Number(data.expiresAt) < Date.now()) return { ok: false, reason: "expired" };
  data.layout = normalizeLayout(layout) || data.layout || null;
  data.updatedAt = Date.now();
  fs.writeFileSync(fp, JSON.stringify(data));
  return { ok: true, item: publicCanvasItem(data) };
}


export function cleanupExpiredCanvasImages() {
  let removed = 0;
  const now = Date.now();
  let files = [];
  try {
    files = fs.readdirSync(DATA_DIR);
  } catch {
    return { removed: 0 };
  }
  for (const f of files) {
    if (!f.endsWith(".json")) continue;
    const fp = path.join(DATA_DIR, f);
    try {
      const raw = JSON.parse(fs.readFileSync(fp, "utf8"));
      if (raw.persistent === true) continue;
      const exp = Number(raw.expiresAt) || 0;
      if (!exp || exp < now) {
        // force local+cloud delete
        const id = raw.id || f.replace(/\.json$/, "");
        // sync path: fire and forget async delete would leave orphans; do local unlink + cloud best-effort sync via spawn-like then
        try { fs.unlinkSync(fp); } catch {}
        removed += 1;
        // cloud cleanup without await in sync function
        if (raw.ossPath) removeFromOss({
          id,
          ossPath: raw.ossPath,
          ossPreviewPath: raw.ossPreviewPath || raw.previewPath,
        }).catch(() => {});
      }
    } catch {
      try {
        const st = fs.statSync(fp);
        if (now - st.mtimeMs > TTL_MS) {
          fs.unlinkSync(fp);
          removed += 1;
        }
      } catch {}
    }
  }
  return { removed };
}

function runFfmpeg(args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const executable = process.env.FFMPEG_PATH
      || (process.platform === "linux" && fs.existsSync("/usr/bin/ffmpeg") ? "/usr/bin/ffmpeg" : "ffmpeg");
    const child = spawn(executable, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stderr?.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-1200); });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`视频兼容编码器不可用：${error?.message || error}`));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`视频兼容编码失败${stderr ? `：${stderr.trim().slice(-300)}` : ""}`));
    });
  });
}

function runFfprobe(args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const configuredFfmpeg = String(process.env.FFMPEG_PATH || "").trim();
    const siblingProbe = configuredFfmpeg
      ? path.join(path.dirname(configuredFfmpeg), process.platform === "win32" ? "ffprobe.exe" : "ffprobe")
      : "";
    const executable = process.env.FFPROBE_PATH
      || (siblingProbe && fs.existsSync(siblingProbe) ? siblingProbe : "")
      || (process.platform === "linux" && fs.existsSync("/usr/bin/ffprobe") ? "/usr/bin/ffprobe" : "ffprobe");
    const child = spawn(executable, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout?.on("data", (chunk) => { stdout = `${stdout}${chunk}`.slice(-1000); });
    child.stderr?.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-1200); });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`视频时长检测器不可用：${error?.message || error}`));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error("视频时长检测超时，请重试"));
      else if (code === 0) resolve(stdout.trim());
      else reject(new Error(`视频时长检测失败${stderr ? `：${stderr.trim().slice(-300)}` : ""}`));
    });
  });
}

export async function probeVideoDuration(buffer, mime, name) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("视频文件为空");
  const extension = mediaExtension(mime, name);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-video-duration-"));
  const input = path.join(root, `source.${extension}`);
  const remuxed = path.join(root, "timeline.mkv");
  const probeDuration = async (target) => {
    const output = await runFfprobe([
      "-v", "error",
      "-show_entries", "format=duration:stream=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      target,
    ]);
    const values = output
      .split(/\r?\n/)
      .map((value) => Number.parseFloat(value))
      .filter((value) => Number.isFinite(value) && value > 0);
    return values.length ? Math.max(...values) : 0;
  };
  try {
    fs.writeFileSync(input, buffer);
    let duration = await probeDuration(input);
    if (!duration) {
      // Browser MediaRecorder WebM files may omit the container duration.
      // A stream-copy remux rebuilds the timeline without trusting client metadata.
      await runFfmpeg([
        "-y", "-fflags", "+genpts", "-i", input,
        "-map", "0:v:0", "-map", "0:a?", "-c", "copy", remuxed,
      ]);
      duration = await probeDuration(remuxed);
    }
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("无法读取视频真实时长");
    return duration;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function createCompatibleVideoPreview(buffer, mime, name) {
  const extension = mediaExtension(mime, name);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-video-preview-"));
  const input = path.join(root, `source.${extension}`);
  const output = path.join(root, "preview.mp4");
  try {
    fs.writeFileSync(input, buffer);
    await runFfmpeg([
      "-y", "-i", input, "-map", "0:v:0", "-map", "0:a?",
      "-c:v", "libx264", "-profile:v", "baseline", "-level", "3.1", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", output,
    ]);
    const preview = fs.readFileSync(output);
    if (!preview.length || preview.length > MAX_VIDEO_BYTES) throw new Error("兼容预览文件无效或过大");
    return preview;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export async function createCanvasVideoDescriptionStoryboard(id, { userId = null } = {}) {
  const record = getCanvasImage(id);
  if (!record) throw new Error("视频素材不存在或已过期");
  if (!userId || String(record.userId) !== String(userId)) throw new Error("无权读取该视频素材");
  if (mediaKind(record.mime) !== "video") throw new Error("当前素材不是视频");

  let buffer = null;
  if (record.ossPath && ossStorageReady()) buffer = await getOssObjectBuffer(record.ossPath, { timeoutMs: 180000 });
  else if (record.base64) buffer = Buffer.from(record.base64, "base64");
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("视频原文件不可用");
  if (buffer.length > MAX_VIDEO_BYTES) throw new Error("视频原文件超过 AI 描述处理上限");

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-video-description-"));
  const input = path.join(root, `source.${mediaExtension(record.mime, record.name)}`);
  const output = path.join(root, "storyboard.jpg");
  const duration = Math.min(60, Math.max(1, Number(record.layout?._duration) || 6));
  const sampleRate = Math.max(0.1, Math.min(6, 6 / duration));
  try {
    fs.writeFileSync(input, buffer);
    try {
      await runFfmpeg([
        "-y", "-i", input, "-t", String(duration),
        "-vf", `fps=${sampleRate.toFixed(4)},scale=640:-2:force_original_aspect_ratio=decrease,tile=3x2:padding=8:margin=8:color=black`,
        "-frames:v", "1", "-q:v", "4", output,
      ], 120000);
    } catch {
      await runFfmpeg([
        "-y", "-ss", String(Math.max(0, Math.min(duration - 0.1, duration / 2))), "-i", input,
        "-vf", "thumbnail,scale=960:-2:force_original_aspect_ratio=decrease",
        "-frames:v", "1", "-q:v", "4", output,
      ], 60000);
    }
    const storyboard = fs.readFileSync(output);
    if (!storyboard.length || storyboard.length > 5 * 1024 * 1024) throw new Error("视频故事板生成结果无效");
    return {
      dataUrl: `data:image/jpeg;base64,${storyboard.toString("base64")}`,
      frameCount: 6,
      layout: "3x2",
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function updateVideoPreviewRecord(id, patch) {
  const target = metaPath(id);
  try {
    const record = JSON.parse(fs.readFileSync(target, "utf8"));
    fs.writeFileSync(target, JSON.stringify({ ...record, ...patch, updatedAt: Date.now() }));
  } catch (error) {
    console.warn("[canvas-imgs] video preview record update:", error?.message || error);
  }
}

async function processVideoPreview(job) {
  const { id, sourcePath, previewPath, name, mime } = job;
  try {
    const sourceBuffer = await getOssObjectBuffer(sourcePath);
    const preview = await createCompatibleVideoPreview(sourceBuffer, mime, name);
    const uploaded = await putOssObject(previewPath, preview, "video/mp4");
    const previewUrl = uploaded.publicUrl || ossRecordUrl(previewPath, id, { variant: "preview" });
    if (!previewUrl) throw new Error("兼容预览已生成但未取得访问地址");
    updateVideoPreviewRecord(id, {
      previewPath,
      previewUrl,
      ossPreviewPath: previewPath,
      ossPreviewUrl: previewUrl,
      previewSize: preview.length,
      previewOptimized: true,
      previewStatus: "ready",
      previewError: "",
    });
  } catch (error) {
    updateVideoPreviewRecord(id, { previewStatus: "failed", previewError: String(error?.message || error || "视频兼容预览失败").slice(0, 300) });
    console.warn("[canvas-imgs] video preview:", error?.message || error);
  }
}

function pumpVideoPreviewQueue() {
  while (videoPreviewRunning < VIDEO_PREVIEW_CONCURRENCY && videoPreviewQueue.length) {
    const job = videoPreviewQueue.shift();
    videoPreviewRunning += 1;
    processVideoPreview(job).finally(() => {
      videoPreviewQueuedIds.delete(job.id);
      videoPreviewRunning -= 1;
      pumpVideoPreviewQueue();
    });
  }
}

function enqueueVideoPreview(job) {
  // OSS is the active production media store even when the legacy Supabase
  // cloud flag is disabled; do not block compatible video previews in that mode.
  if ((!CLOUD_ENABLED && !ossStorageReady()) || !job?.id || videoPreviewQueuedIds.has(job.id)) return;
  videoPreviewQueuedIds.add(job.id);
  updateVideoPreviewRecord(job.id, { previewStatus: "processing", previewError: "" });
  videoPreviewQueue.push(job);
  pumpVideoPreviewQueue();
}

/**
 * Create short-lived, user-scoped upload URLs. Binary bytes never pass through Node.
 */
export async function initializeCanvasDirectUpload({ userId, name, mime, size } = {}) {
  if (!userId) throw new Error("userId required");
  const input = normalizeDirectUploadInput({ name, mime, size });
  const id = crypto.randomUUID();
  const paths = storagePaths(String(userId), id, input.mime, input.name);
  if (ossStorageReady()) {
    pendingDirectUploads.set(`${userId}:${id}`, { ...input, userId: String(userId), paths, createdAt: Date.now() });
    return {
      provider: "aliyun-oss",
      uploadMode: "server-proxy",
      id,
      name: input.name,
      mime: input.mime,
      kind: input.kind,
      size: input.size,
      original: {
        path: paths.originalPath,
        signedUrl: `/api/canvas/images/direct-upload/blob/${encodeURIComponent(id)}/original`,
        mime: input.mime,
      },
      preview: input.kind === "image" ? {
        path: paths.previewPath,
        signedUrl: `/api/canvas/images/direct-upload/blob/${encodeURIComponent(id)}/preview`,
        mime: "image/webp",
      } : null,
    };
  }
  // Supabase 已弃用：OSS 未配置时直接失败，不再走云端签名上传
  if (!CLOUD_ENABLED) throw new Error("OSS 存储尚未配置");
}

async function readUploadStream(stream, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) throw new Error(`上传文件过大，最大 ${Math.round(maxBytes / 1024 / 1024)}MB`);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, total);
}

export async function uploadCanvasDirectObject({ userId, id, slot = "original", stream } = {}) {
  if (!userId || !stream) throw new Error("上传参数不完整");
  const key = `${userId}:${id}`;
  const pending = pendingDirectUploads.get(key);
  if (!pending || Date.now() - Number(pending.createdAt || 0) > 30 * 60 * 1000) throw new Error("上传任务已过期，请重新选择文件");
  if (!ossStorageReady()) throw new Error("OSS 尚未启用");
  const isPreview = slot === "preview";
  const objectPath = isPreview ? pending.paths.previewPath : pending.paths.originalPath;
  const maxBytes = isPreview ? MAX_PREVIEW_BYTES : pending.maxBytes;
  const buffer = await readUploadStream(stream, maxBytes);
  if (!buffer.length) throw new Error("媒体文件为空");
  const expectedMime = isPreview ? "image/webp" : pending.mime;
  if (!isPreview && buffer.length !== pending.size) throw new Error("上传大小与初始化任务不一致");
  if (!isPreview && pending.kind === "video") {
    const duration = await probeVideoDuration(buffer, pending.mime, pending.name);
    if (duration > MAX_VIDEO_UPLOAD_DURATION_SECONDS + MAX_VIDEO_UPLOAD_DURATION_TOLERANCE_SECONDS) {
      throw new Error(`视频最长 ${MAX_VIDEO_UPLOAD_DURATION_SECONDS} 秒，请先选取片段后上传`);
    }
    pending.videoDurationSeconds = duration;
  }
  await mirrorToOss({ objectPath, buffer, mime: expectedMime });
  const head = await headOssObject(objectPath);
  if (!head.ok || !head.size) throw new Error("OSS 上传后校验失败");
  return { ok: true, path: objectPath, size: head.size, mime: head.mime || expectedMime };
}

/**
 * Verify uploaded objects and register durable metadata after direct upload.
 */
export async function completeCanvasDirectUpload({ userId, id, name, mime, size, previewUploaded = false, layout = null } = {}) {
  if (!userId) throw new Error("userId required");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id || ""))) {
    throw new Error("无效的上传任务");
  }
  const input = normalizeDirectUploadInput({ name, mime, size });
  const paths = storagePaths(String(userId), String(id), input.mime, input.name);
  if (ossStorageReady()) {
    const pending = pendingDirectUploads.get(`${userId}:${id}`);
    const originalInfo = await headOssObject(paths.originalPath);
    if (!originalInfo.ok || !originalInfo.size) throw new Error("OSS 原文件尚未上传完成");
    if (originalInfo.size !== input.size || originalInfo.size > input.maxBytes) throw new Error("OSS 原文件大小校验失败");
    const actualMime = String(originalInfo.mime || "").split(";")[0].trim().toLowerCase();
    if (actualMime && actualMime !== input.mime && actualMime !== "application/octet-stream") throw new Error("OSS 原文件类型校验失败");
    let previewSize = originalInfo.size;
    let previewPath = "";
    if (input.kind === "image" && previewUploaded) {
      const previewInfo = await headOssObject(paths.previewPath);
      if (!previewInfo.ok || !previewInfo.size || previewInfo.size > MAX_PREVIEW_BYTES) throw new Error("OSS 预览图大小校验失败");
      const previewMime = String(previewInfo.mime || "").split(";")[0].trim().toLowerCase();
      if (previewMime && previewMime !== "image/webp" && previewMime !== "application/octet-stream") throw new Error("OSS 预览图格式必须为 WebP");
      previewSize = previewInfo.size;
      previewPath = paths.previewPath;
    }
    const originalUrl = ossRecordUrl(paths.originalPath, id);
    const previewUrl = previewPath ? ossRecordUrl(previewPath, id, { variant: "preview" }) : originalUrl;
    if (!originalUrl || !previewUrl) throw new Error("OSS 上传完成但未取得访问地址");
    const now = new Date();
    const verifiedLayout = normalizeLayout({
      ...(layout && typeof layout === "object" ? layout : {}),
      ...(input.kind === "video" && Number(pending?.videoDurationSeconds) > 0
        ? { _duration: pending.videoDurationSeconds }
        : {}),
    });
    const record = {
      id: String(id), userId: String(userId), name: input.name, mime: input.mime, kind: input.kind,
      size: originalInfo.size, createdAt: now.getTime(), expiresAt: null, persistent: true,
      storage: "oss", source: "upload", layout: verifiedLayout,
      ossPath: paths.originalPath, ossPreviewPath: previewPath, ossPublicUrl: originalUrl, ossPreviewUrl: previewUrl,
      originalUrl, previewUrl, originalSize: originalInfo.size, previewSize,
      optimized: false, previewOptimized: Boolean(previewPath), previewStatus: input.kind === "video" ? "processing" : "ready", previewError: "",
    };
    fs.writeFileSync(metaPath(id), JSON.stringify(record));
    pendingDirectUploads.delete(`${userId}:${id}`);
    if (input.kind === "video") enqueueVideoPreview({ id: String(id), sourcePath: paths.originalPath, previewPath: paths.videoPreviewPath, name: input.name, mime: input.mime, storage: "oss" });
    return { ...publicCanvasItem(record), persistent: true, originalSize: originalInfo.size, previewSize, optimized: false, previewOptimized: Boolean(previewPath), previewStatus: record.previewStatus, previewError: "" };
  }
  // Supabase 已弃用：OSS 未配置时直接失败，不再走云端回退
  if (!CLOUD_ENABLED) throw new Error("OSS 存储尚未配置");
}

export async function cancelCanvasDirectUpload({ userId, id, name, mime } = {}) {
  if (!userId) throw new Error("userId required");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id || ""))) {
    throw new Error("无效的上传任务");
  }
  const finalMime = normalizeMediaMime(mime);
  if (!ALLOWED_MEDIA_MIME_TYPES.includes(finalMime)) throw new Error("不支持的媒体格式");
  const paths = storagePaths(String(userId), String(id), finalMime, name);
  if (ossStorageReady()) {
    pendingDirectUploads.delete(`${userId}:${id}`);
    const targets = mediaKind(finalMime) === "image"
      ? [paths.originalPath, paths.previewPath]
      : [paths.originalPath, paths.videoPreviewPath];
    const removed = await removeFromOss({ ossPath: targets[0], ossPreviewPath: targets[1], id });
    if (!removed.ok && removed.reason !== "not_found") throw new Error(`未完成文件清理失败：${removed.reason || "OSS 删除失败"}`);
    return { ok: true, removed: targets };
  }
  if (!CLOUD_ENABLED) return { ok: true, removed: [] };
  const targets = mediaKind(finalMime) === "image"
    ? [paths.originalPath, paths.previewPath]
    : [paths.originalPath, paths.videoPreviewPath];
  return { ok: true, removed: targets };
}

/**
 * 非 OSS 时不再镜像任何云端（Supabase 已弃用）；媒体由 saveCanvasImage 本地 base64 存储承担。
 */
async function mirrorToRemote() {
  return { ok: false, reason: "local_only" };
}

/**
 * Save one image or browser-native video bound to user.
 */
export async function saveCanvasImage({ userId, base64, name, mime, layout = null, source = "upload", persistent = true, ownerScopedId = false } = {}) {
  if (!userId) throw new Error("userId required");
  const clean = stripDataUrl(base64);
  if (!clean) throw new Error("empty image");
  let originalBuffer;
  try {
    originalBuffer = Buffer.from(clean, "base64");
  } catch {
    throw new Error("invalid base64");
  }
  const requestedMime = normalizeMediaMime(mime);
  const finalMime = /^(image|video)\//.test(requestedMime) ? requestedMime : guessMime(name);
  const kind = mediaKind(finalMime);
  if (!originalBuffer.length) throw new Error(`empty ${kind}`);
  if (kind === "video" && !["video/mp4", "video/webm", "video/ogg"].includes(finalMime)) {
    throw new Error("unsupported video format (use MP4, WebM or OGG)");
  }
  if (kind === "image" && originalBuffer.length > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error(`图片源文件过大，最大 ${Math.round(MAX_SOURCE_IMAGE_BYTES / 1024 / 1024)}MB`);
  }
  const finalName = name || `canvas-${assetIdFromHash(crypto.createHash("sha256").update(originalBuffer).digest("hex").slice(0, 8))}.${mediaExtension(finalMime, name)}`;
  const maxBytes = kind === "video" ? MAX_VIDEO_BYTES : MAX_BYTES;
  if (originalBuffer.length > maxBytes) {
    throw new Error(`${kind === "video" ? "视频" : "图片"}过大，最大 ${Math.round(maxBytes / 1024 / 1024)}MB`);
  }
  const sha256 = crypto.createHash("sha256").update(originalBuffer).digest("hex");
  const identifier = ownerScopedId
    ? crypto.createHash("sha256").update("desktop-sync\0").update(String(userId)).update("\0").update(sha256).digest("hex")
    : sha256;
  const id = assetIdFromHash(identifier);
  if (ownerScopedId) {
    const existing = getCanvasImage(id);
    if (existing && String(existing.userId) === String(userId) && existing.persistent) {
      return publicCanvasItem(existing);
    }
  }
  // Supabase 云端去重已弃用（数据整体走 OSS/本地）
  const duplicate = null;
  if (duplicate) return duplicate;
  const paths = storagePaths(String(userId), id, finalMime, finalName);
  const createdAt = Date.now();
  const expiresAt = persistent ? null : createdAt + TTL_MS;

  const cloudExpiresAt = expiresAt || Date.UTC(9999, 11, 31, 23, 59, 59);
  const useOss = ossStorageReady();
  const mirrored = useOss
    ? await mirrorToOss({ objectPath: paths.originalPath, buffer: originalBuffer, mime: finalMime })
    : await mirrorToRemote();
  const cloudRequired = useOss || CLOUD_ENABLED;
  if (cloudRequired && (!mirrored.ok || (!useOss && !mirrored.publicUrl))) {
    throw new Error(`${useOss ? "OSS" : "云端"} 媒体保存失败：${mirrored.reason || "未取得访问地址"}`);
  }

  const originalUrl = String(useOss ? ossRecordUrl(paths.originalPath, id) : mirrored.publicUrl || "");
  let preview = { buffer: null, optimized: false, originalSize: originalBuffer.length };
  if (kind === "image") {
    try {
      preview = await createImagePreview(originalBuffer, finalMime, finalName);
    } catch (error) {
      console.warn("[canvas-imgs] preview encoding skipped; using original", error?.message || error);
    }
  }
  let previewMirror = null;
  if (preview.buffer && mirrored.ok) {
    previewMirror = useOss
      ? await mirrorToOss({ objectPath: paths.previewPath, buffer: preview.buffer, mime: "image/webp" })
      : await mirrorToRemote();
    if (!previewMirror.ok || (!useOss && !previewMirror.publicUrl)) {
      console.warn("[canvas-imgs] preview mirror failed; using original", previewMirror.reason || "missing_url");
      previewMirror = null;
    }
  }
  const previewUrl = String(useOss && previewMirror
    ? ossRecordUrl(paths.previewPath, id, { variant: "preview" })
    : previewMirror?.publicUrl || originalUrl);
  const record = {
    id,
    userId: String(userId),
    name: finalName,
    mime: finalMime,
    kind,
    size: originalBuffer.length,
    ...(useOss ? {} : { base64: originalBuffer.toString("base64") }),
    createdAt,
    expiresAt,
    persistent: Boolean(persistent),
    storage: mirrored.ok ? "oss" : "local-dev",
    source: source || "upload",
    layout: normalizeLayout(layout),
    supabasePath: "",
    previewPath: previewMirror?.path || "",
    ...(useOss ? {
      ossPath: mirrored.ok ? mirrored.path : "",
      ossPreviewPath: previewMirror?.path || "",
      ossPublicUrl: originalUrl,
      ossPreviewUrl: previewUrl,
    } : {}),
    originalUrl,
    previewUrl,
    originalSize: originalBuffer.length,
    previewSize: previewMirror ? preview.buffer.length : originalBuffer.length,
    optimized: false,
    previewOptimized: Boolean(previewMirror),
    previewStatus: kind === "video" ? "processing" : "ready",
    previewError: "",
  };

  fs.writeFileSync(metaPath(id), JSON.stringify(record));
  if (kind === "video" && mirrored.ok) {
    enqueueVideoPreview({
      id, sourcePath: paths.originalPath, previewPath: paths.videoPreviewPath,
      name: finalName, mime: finalMime, storage: "oss",
    });
  }

  return {
    ...publicCanvasItem(record),
    persistent: record.persistent,
    originalSize: record.originalSize,
    previewSize: record.previewSize,
    optimized: record.optimized,
    previewOptimized: record.previewOptimized,
    previewStatus: record.previewStatus,
    previewError: record.previewError,
  };
}

/**
 * 画布参考图专用公网出口 token（capability token）。
 * tk = HMAC-SHA256(CANVAS_REF_EXPORT_SECRET, id) 前 16 位 hex。
 * 未配置密钥时返回空串（路由按“纯 id 公网”模式放行，便于开箱可用）。
 */
export function canvasRefToken(id) {
  const secret = process.env.CANVAS_REF_EXPORT_SECRET || "";
  if (!secret) return "";
  return crypto.createHmac("sha256", secret).update(String(id || "")).digest("hex").slice(0, 16);
}

export function canvasRefTokenValid(id, token) {
  const secret = process.env.CANVAS_REF_EXPORT_SECRET || "";
  if (!secret) return true; // 未配置密钥 → 不做 token 校验（退化纯 id 公网）
  if (!token || !id) return false;
  const expected = canvasRefToken(id);
  return expected.length > 0 && token.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(token, "utf8"), Buffer.from(expected, "utf8"));
}

/**
 * Ensure a canvas image has a public http(s) URL for upstream curl/image_urls.
 * 公网出口：统一返回专用代理 /api/public/canvas-ref/:id（配置 CANVAS_REF_EXPORT_SECRET 时带 capability token）。
 */
export async function ensurePublicImageUrl(input, { userId, forceRefresh = false, ossExpiresInSeconds = 900 } = {}) {
  const origin = String(
    process.env.RPA_PUBLIC_IMAGE_ORIGIN
    || process.env.PUBLIC_BASE_URL
    || process.env.APP_URL
    || "https://walangx.cn"
  ).replace(/\/+$/, "");

  let raw = "";
  let base64 = "";
  let mime = "image/png";
  let name = "ref.jpg";
  let existingId = "";

  if (typeof input === "string") {
    raw = input.trim();
  } else if (input && typeof input === "object") {
    raw = String(input.originalUrl || input._originalUrl || input.publicUrl || input._publicUrl || input.url || "").trim();
    base64 = String(input.base64 || input.data || "");
    const m = String(input.mime || input.mimeType || "").toLowerCase();
    if (/^image\//.test(m)) mime = m;
    name = String(input.name || name);
    existingId = String(input.id || input._imageId || "");
  }

  // Already absolute non-canvas URL (e.g. supabase/cdn)
  if (/^https?:\/\//i.test(raw) && !/\/api\/canvas\/images\//i.test(raw) && !(forceRefresh && existingId)) {
    return { url: raw, source: "external", id: existingId || "" };
  }

  const canvasMatch = raw.match(/\/api\/canvas\/images\/([A-Za-z0-9_-]+)/i)
    || (existingId ? [null, existingId] : null);

  if (canvasMatch?.[1]) {
    const id = canvasMatch[1];
    const data = getCanvasImage(id);
    // 归属校验：显式传入真实 userId 时拒绝引用其他用户的画布媒体（防枚举/越权使用他人资产）。
    if (data?.userId && userId && String(userId) !== "ref-system" && String(data.userId) !== String(userId)) {
      return { url: "", source: "forbidden", id };
    }
    // 公网出口设计（参考图）：专用代理 /api/public/canvas-ref/:id ——
    // 服务器侧读 OSS/本地字节流式输出，外部 AI 只需可达本站公网域名，无签名过期、无需 OSS 公网桶。
    // 配置 CANVAS_REF_EXPORT_SECRET 时附加 capability token（防枚举）；未配置则纯 id 公网。
    const token = canvasRefToken(id);
    return {
      url: `${origin}/api/public/canvas-ref/${id}${token ? `?tk=${token}` : ""}`,
      source: "public-ref",
      id,
      localUrl: origin + "/api/canvas/images/" + id,
    };
  }

  if (raw.startsWith("data:")) {
    base64 = raw;
    mime = (raw.match(/^data:([^;]+)/) || [])[1] || mime;
  } else if (raw && !/^https?:\/\//i.test(raw) && !raw.startsWith("/")) {
    base64 = raw;
  }

  if (!base64) return { url: "", source: "empty", id: "" };

  const saved = await saveCanvasImage({
    userId: String(userId || "ref-system"),
    base64,
    name,
    mime,
    source: "ref-upload",
  });
  if (saved.originalUrl || saved.publicUrl) {
    return { url: saved.originalUrl || saved.publicUrl, source: "saved", id: saved.id, localUrl: origin + saved.localUrl };
  }
  return { url: origin + saved.url, source: "local-new", id: saved.id, localUrl: origin + saved.url };
}

export async function saveCanvasImagesBatch({ userId, images }) {
  if (!Array.isArray(images) || !images.length) throw new Error("No images");
  if (images.length > MAX_BATCH) throw new Error(`Too many images, max ${MAX_BATCH}`);
  cleanupExpiredCanvasImages();
  const items = [];
  for (const img of images) {
    const item = await saveCanvasImage({
      userId,
      base64: img.base64 || img.data || "",
      name: img.name || "image.png",
      mime: img.mime || img.type || "",
    });
    items.push(item);
  }
  return items;
}

export function getCanvasImage(id) {
  if (!id || /[^a-zA-Z0-9_-]/.test(id)) return null;
  const fp = metaPath(id);
  if (!fs.existsSync(fp)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(fp, "utf8"));
    if (Number(data.expiresAt) && Number(data.expiresAt) < Date.now()) {
      try { fs.unlinkSync(fp); } catch {}
      return null;
    }
    return data;
  } catch {
    return null;
  }
}



/**
 * Turn a result URL/dataURL into base64 payload for storage.
 */
export async function materializeImageToBase64(input, options = {}) {
  const url = typeof input === "string"
    ? input
    : (input?.originalUrl || input?._originalUrl || input?.publicUrl || input?._publicUrl || input?.url || "");
  if (!url || typeof url !== "string") return null;

  if (url.startsWith("data:")) {
    const mime = (url.match(/^data:([^;]+)/) || [])[1] || "image/png";
    return {
      base64: stripDataUrl(url),
      mime,
      name: `result.${mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : mime.includes("webp") ? "webp" : "png"}`,
    };
  }

  if (url.startsWith("/api/canvas/images/")) {
    // 画布图片 URL 常带 /preview 后缀，直接取末段会取到 "preview"
    const id = extractCanvasImageId(url) || url.split("/").pop();
    const existing = getCanvasImage(id);
    if (existing?.base64) {
      return {
        base64: existing.base64,
        mime: existing.mime || "image/png",
        name: existing.name || "result.png",
        id: existing.id,
        url: `/api/canvas/images/${existing.id}`,
      };
    }
    if (existing?.ossPath && ossStorageReady()) {
      const buffer = await getOssObjectBuffer(existing.ossPath);
      return {
        base64: buffer.toString("base64"),
        mime: existing.mime || "image/png",
        name: existing.name || "result.png",
        id: existing.id,
        url: `/api/canvas/images/${existing.id}`,
      };
    }
    return null;
  }

  if (!/^https?:\/\//i.test(url)) return null;

  const remoteUrl = String(options?.remoteUrl || url).trim();
  const resp = await fetchSafeRemoteMedia(remoteUrl, { headers: options?.headers || {} });
  if (!resp.ok) throw new Error(`fetch result image failed: ${resp.status}`);
  const buf = Buffer.from(await resp.arrayBuffer());
  if (!buf.length) throw new Error("empty result image");
  const responseMime = resp.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() || "";
  if (responseMime && !/^(image|video)\//.test(responseMime) && responseMime !== "application/octet-stream") {
    throw new Error(`remote media type rejected: ${responseMime}`);
  }
  const mime = /^(image|video)\//.test(responseMime) ? responseMime : guessMime(remoteUrl, "image/png");
  const video = String(mime).startsWith("video/");
  const maxBytes = video ? MAX_VIDEO_BYTES : MAX_SOURCE_IMAGE_BYTES;
  if (buf.length > maxBytes) throw new Error(`${video ? "视频" : "图片"}过大，最大 ${Math.round(maxBytes / 1024 / 1024)}MB`);
  return {
    base64: buf.toString("base64"),
    mime,
    name: `result.${video ? (mime.includes("webm") ? "webm" : mime.includes("ogg") ? "ogg" : "mp4") : mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : mime.includes("webp") ? "webp" : "png"}`,
  };
}

/**
 * Persist generation/edit results into durable user-bound canvas storage.
 */
export async function persistResultImagesForUser(userId, images = [], options = {}) {
  const list = Array.isArray(images) ? images : [];
  if (!userId) {
    return list.map((item) => (typeof item === "string" ? { url: item } : { ...item }));
  }

  const out = [];
  for (const item of list) {
    const rawUrl = typeof item === "string" ? item : (item?.url || "");
    const base = typeof item === "object" && item ? { ...item } : { url: rawUrl };
    if (!rawUrl) {
      out.push(base);
      continue;
    }
    try {
      if (String(rawUrl).startsWith("/api/canvas/images/")) {
        const existingId = extractCanvasImageId(rawUrl);
        const existing = publicCanvasItem(getCanvasImage(existingId));
        out.push({ ...base, ...(existing || { url: rawUrl }), stored: true });
        continue;
      }
      const remoteRequest = typeof options?.remoteRequestForUrl === "function"
        ? options.remoteRequestForUrl(rawUrl, item)
        : null;
      const mat = await materializeImageToBase64(rawUrl, {
        remoteUrl: remoteRequest?.url || rawUrl,
        headers: remoteRequest?.headers || {},
      });
      if (!mat) {
        if (options?.requireStored === true || CLOUD_ENABLED) {
          throw new Error("生成结果无法写入站内存储：无法读取返回媒体");
        }
        out.push(base);
        continue;
      }
      if (mat.id && mat.url) {
        const existing = publicCanvasItem(getCanvasImage(mat.id));
        out.push({ ...base, ...(existing || { url: mat.url, id: mat.id }), stored: true });
        continue;
      }
      const saved = await saveCanvasImage({
        userId: String(userId),
        base64: mat.base64,
        name: mat.name || "gen-result.png",
        mime: mat.mime || "image/png",
        source: "generate",
      });
      out.push({
        ...base,
        url: saved.url,
        previewUrl: saved.previewUrl,
        originalUrl: saved.originalUrl,
        publicUrl: saved.publicUrl,
        id: saved.id,
        supabasePath: saved.supabasePath,
        previewPath: saved.previewPath,
        previewStatus: saved.previewStatus,
        previewError: saved.previewError,
        expiresAt: saved.expiresAt,
        stored: true,
        sourceUrl: /^https?:\/\//i.test(rawUrl) ? rawUrl : undefined,
      });
    } catch (e) {
      console.warn("[canvas-imgs] persist result failed:", e?.message || e);
      if (options?.requireStored === true || CLOUD_ENABLED) throw e;
      out.push(base);
    }
  }
  return out;
}

/**
 * Delete one canvas image (local + oss). Owner-only when userId provided.
 * @returns {{ ok: boolean, reason?: string, id?: string }}
 */
export async function deleteCanvasImage(id, { userId = null, force = false } = {}) {
  if (!id || /[^a-zA-Z0-9_-]/.test(String(id))) return { ok: false, reason: "invalid_id" };
  const fp = metaPath(id);
  if (!fs.existsSync(fp)) {
    return { ok: false, reason: "not_found" };
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(fp, "utf8"));
  } catch {
    try { fs.unlinkSync(fp); } catch {}
    return { ok: false, reason: "corrupt" };
  }
  if (!force && userId && String(data.userId) !== String(userId)) {
    return { ok: false, reason: "forbidden" };
  }
  if (data.ossPath) {
    const removed = await removeFromOss({ id: data.id || id, ossPath: data.ossPath, ossPreviewPath: data.ossPreviewPath || data.previewPath });
    if (!removed.ok) return { ok: false, reason: removed.reason || "oss_delete_failed" };
  }
  try { fs.unlinkSync(fp); } catch (e) {
    return { ok: false, reason: e?.message || "unlink_failed" };
  }
  return { ok: true, id: data.id || id };
}

/**
 * Queue a compatible H.264/AAC preview for a legacy video asset.
 *
 * Older canvas records predate video previews and therefore have neither a
 * preview path nor a processing state.  Keep this owner-scoped: a canvas
 * document may refer to an asset id, but it must never let another user start
 * work for that asset.
 */
export function ensureCanvasVideoPreview(id, { userId = null } = {}) {
  if (!id || /[^a-zA-Z0-9_-]/.test(String(id))) return { ok: false, reason: "bad_id" };
  const record = getCanvasImage(id);
  if (!record) return { ok: false, reason: "not_found" };
  if (!userId || String(record.userId) !== String(userId)) return { ok: false, reason: "forbidden" };
  if (mediaKind(record.mime) !== "video") return { ok: false, reason: "not_video", item: publicCanvasItem(record) };

  if (record.previewPath && record.previewStatus === "ready") {
    return { ok: true, queued: false, item: publicCanvasItem(record) };
  }

  if (!CLOUD_ENABLED && !ossStorageReady()) {
    updateVideoPreviewRecord(id, { previewStatus: "failed", previewError: "兼容预览服务未配置" });
    return { ok: false, reason: "cloud_unavailable", item: publicCanvasItem(getCanvasImage(id)) };
  }

  const paths = storagePaths(String(record.userId), String(record.id), record.mime, record.name);
  const sourcePath = String(record.supabasePath || paths.originalPath || "");
  if (!sourcePath) {
    updateVideoPreviewRecord(id, { previewStatus: "failed", previewError: "找不到原视频存储路径" });
    return { ok: false, reason: "missing_source", item: publicCanvasItem(getCanvasImage(id)) };
  }

  enqueueVideoPreview({
    id: String(record.id),
    sourcePath,
    previewPath: String(record.previewPath || paths.videoPreviewPath),
    name: record.name || "video.mp4",
    mime: record.mime || "video/mp4",
    storage: "oss",
  });
  return { ok: true, queued: true, item: publicCanvasItem(getCanvasImage(id)) };
}

export function extractCanvasImageId(urlOrId) {
  if (!urlOrId) return "";
  const s = String(urlOrId);
  if (/^[a-zA-Z0-9_-]{8,}$/.test(s) && !s.includes("/")) return s;
  const m = s.match(/\/api\/canvas\/images\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : "";
}

export async function deleteCanvasImagesBatch(ids, opts = {}) {
  const list = Array.isArray(ids) ? ids : [];
  const results = [];
  for (const id of list) {
    results.push(await deleteCanvasImage(id, opts));
  }
  return results;
}



/**
 * Delete all local canvas images for a user.
 */
export async function purgeUserCanvasImages(userId) {
  if (!userId) return { ok: false, reason: "no_user", deleted: 0 };
  let files = [];
  try {
    files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith(".json"));
  } catch {
    return { ok: true, deleted: 0 };
  }
  let deleted = 0;
  const ids = [];
  for (const f of files) {
    const fp = path.join(DATA_DIR, f);
    try {
      const data = JSON.parse(fs.readFileSync(fp, "utf8"));
      if (String(data.userId) !== String(userId)) continue;
      const r = await deleteCanvasImage(data.id || f.replace(/\.json$/, ""), { userId, force: false });
      if (r.ok) {
        deleted += 1;
        ids.push(r.id);
      }
    } catch {}
  }
  return { ok: true, deleted, ids };
}

/**
 * Ops: remove everything expired and optionally wipe all local canvas images.
 */
export async function wipeAllCanvasImages({ includeCloud = true } = {}) {
  let deleted = 0;
  let files = [];
  try {
    files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith(".json"));
  } catch {
    files = [];
  }
  for (const f of files) {
    const id = f.replace(/\.json$/, "");
    const r = await deleteCanvasImage(id, { force: true });
    if (r.ok) deleted += 1;
  }
  return { ok: true, deleted };
}

export const canvasImageLimits = {
  TTL_MS,
  MAX_BYTES,
  MAX_VIDEO_BYTES,
  MAX_MEDIA_BYTES,
  MAX_SOURCE_IMAGE_BYTES,
  TARGET_IMAGE_BYTES,
  MAX_PREVIEW_BYTES,
  MAX_BATCH,
  BUCKET,
};

export { getOssObjectBuffer, getOssObjectResponse };
