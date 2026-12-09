import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { encryptJSON, decryptJSON } from "../crypto/index.js";
import { env } from "../config/env.js";
import {
  getOssStorageRuntimeConfig,
  headOssObject,
  isOssStorageEnabled,
  putOssObject,
  getOssObjectBuffer,
} from "./oss-storage-service.js";

const SNAPSHOT_VERSION = 1;
const STATUS_FILE = "local-data-backup-status.json";
const CURRENT_FILE = "current.enc.json";
const BACKUP_DIR = "data-backups";
const CORE_FILES = [
  "collection-users.json",
  "credit-ledger.json",
  "credit-transactions.json",
  "legacy-supabase-user-data.enc.json",
  "supabase-user-recovery-report.json",
  "payment-orders.json",
  "membership-usage.json",
  "membership-benefits.json",
  "redeem-codes.json",
  "redeem-records.json",
  "voucher-campaigns.json",
  "voucher-templates.json",
  "affiliate-profiles.json",
  "subscription-products.json",
  "subscription-product-audit.json",
  "workflow-prices.json",
  "pricing.json",
];
const CORE_DIRECTORIES = ["canvas-projects"];

function mkdir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeAtomic(file, body) {
  mkdir(path.dirname(file));
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, body, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, file);
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function beijingDate(value) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(value);
}

function snapshotId(now) {
  return `local_${now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}_${crypto.randomBytes(4).toString("hex")}`;
}

function safeRelative(relativePath) {
  const normalized = String(relativePath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("备份文件路径不合法");
  }
  return normalized;
}

function listFiles(root, relative = "") {
  const current = path.join(root, relative);
  if (!fs.existsSync(current)) return [];
  const stat = fs.statSync(current);
  if (stat.isFile()) return [safeRelative(relative)];
  if (!stat.isDirectory()) return [];
  return fs.readdirSync(current, { withFileTypes: true }).flatMap(entry => {
    const child = path.posix.join(relative.replace(/\\/g, "/"), entry.name);
    if (entry.isDirectory()) return listFiles(root, child);
    return entry.isFile() ? [safeRelative(child)] : [];
  });
}

function publicSnapshot(snapshot) {
  if (!snapshot) return null;
  return {
    id: snapshot.id,
    createdAt: snapshot.createdAt,
    reason: snapshot.reason,
    fileCount: Number(snapshot.fileCount || 0),
    userCount: Number(snapshot.userCount || 0),
    bytes: Number(snapshot.bytes || 0),
    checksum: snapshot.checksum || "",
    localFile: snapshot.localFile || "",
    ossObjectPath: snapshot.ossObjectPath || "",
    ossVerifiedAt: snapshot.ossVerifiedAt || null,
    ossError: snapshot.ossError || "",
  };
}

/**
 * Local JSON is the runtime source of truth. This service makes encrypted,
 * integrity-checked snapshots locally and mirrors them to OSS when configured.
 */
export function createLocalDataBackupService({
  dataDir,
  masterKey = env.MASTER_ENCRYPTION_KEY,
  now = () => new Date(),
  oss = { isEnabled: isOssStorageEnabled, config: getOssStorageRuntimeConfig, put: putOssObject, head: headOssObject, get: getOssObjectBuffer },
  onRestore = () => {},
} = {}) {
  if (!dataDir) throw new Error("本地数据目录不能为空");
  if (!masterKey || String(masterKey).length < 32) throw new Error("本地数据备份缺少主加密密钥");

  const root = path.resolve(dataDir);
  const backupRoot = path.join(root, BACKUP_DIR);
  const statusPath = path.join(root, STATUS_FILE);
  let timer = null;
  let periodicTimer = null;
  let running = null;

  function readStatus() {
    const value = readJson(statusPath, { version: SNAPSHOT_VERSION, history: [], current: null, lastError: "", lastAttemptAt: null });
    return {
      version: SNAPSHOT_VERSION,
      history: Array.isArray(value.history) ? value.history : [],
      current: value.current || null,
      lastArchiveDate: String(value.lastArchiveDate || ""),
      lastError: String(value.lastError || ""),
      lastAttemptAt: value.lastAttemptAt || null,
      lastSuccessAt: value.lastSuccessAt || null,
    };
  }

  function writeStatus(value) {
    writeAtomic(statusPath, JSON.stringify(value, null, 2));
  }

  function isCoreChange(fileName) {
    const value = String(fileName || "").replace(/\\/g, "/");
    return CORE_FILES.includes(value) || CORE_DIRECTORIES.some(dir => value === dir || value.startsWith(`${dir}/`));
  }

  function capturePayload(createdAt, reason) {
    const fileNames = [...CORE_FILES.filter(file => fs.existsSync(path.join(root, file)))];
    for (const directory of CORE_DIRECTORIES) fileNames.push(...listFiles(root, directory));
    const files = fileNames.sort().map(relativePath => {
      const buffer = fs.readFileSync(path.join(root, relativePath));
      return { path: safeRelative(relativePath), bytes: buffer.length, sha256: sha256(buffer), data: buffer.toString("base64") };
    });
    const users = files.find(file => file.path === "collection-users.json");
    let userCount = 0;
    try { userCount = Array.isArray(JSON.parse(Buffer.from(users?.data || "", "base64").toString("utf8"))) ? JSON.parse(Buffer.from(users.data, "base64").toString("utf8")).length : 0; } catch {}
    return { version: SNAPSHOT_VERSION, type: "walangx-local-data", createdAt, reason, files, userCount };
  }

  function serializePayload(payload) {
    const plain = JSON.stringify(payload);
    return JSON.stringify({
      version: SNAPSHOT_VERSION,
      type: "walangx-local-data-encrypted",
      createdAt: payload.createdAt,
      checksum: sha256(plain),
      payload: encryptJSON(payload, masterKey),
    });
  }

  function decodeSnapshot(raw) {
    const envelope = typeof raw === "string" ? JSON.parse(raw) : JSON.parse(Buffer.from(raw).toString("utf8"));
    if (envelope?.version !== SNAPSHOT_VERSION || envelope?.type !== "walangx-local-data-encrypted" || !envelope.payload) {
      throw new Error("备份格式不受支持");
    }
    const payload = decryptJSON(envelope.payload, masterKey);
    const plain = JSON.stringify(payload);
    if (sha256(plain) !== envelope.checksum) throw new Error("备份完整性校验失败");
    if (payload?.type !== "walangx-local-data" || !Array.isArray(payload.files)) throw new Error("备份内容不完整");
    for (const file of payload.files) {
      const buffer = Buffer.from(String(file?.data || ""), "base64");
      if (!isCoreChange(file?.path) || sha256(buffer) !== file?.sha256 || buffer.length !== Number(file?.bytes)) {
        throw new Error("备份文件校验失败");
      }
    }
    return { envelope, payload };
  }

  function ossObjectPath(id, current = false) {
    const prefix = String(oss.config?.()?.prefix || "walangx").replace(/^\/+|\/+$/g, "") || "walangx";
    return current ? `${prefix}/backups/local-data/${CURRENT_FILE}` : `${prefix}/backups/local-data/snapshots/${id}.enc.json`;
  }

  function pruneLocalHistory(status) {
    // Local snapshots are user recovery data. Keep all records; pruning requires
    // an explicit administrator cleanup after verified external retention.
    status.history = [...status.history].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async function mirrorToOss(record, body, archive) {
    if (!oss.isEnabled()) return { ...record, ossError: "OSS 未配置，已保留服务器本地加密快照" };
    const currentPath = ossObjectPath(record.id, true);
    await oss.put(currentPath, body, "application/json");
    const currentHead = await oss.head(currentPath);
    if (!currentHead.ok || Number(currentHead.size) !== body.length) throw new Error("OSS 当前快照校验失败");
    let archivePath = "";
    if (archive) {
      archivePath = ossObjectPath(record.id, false);
      await oss.put(archivePath, body, "application/json");
      const archiveHead = await oss.head(archivePath);
      if (!archiveHead.ok || Number(archiveHead.size) !== body.length) throw new Error("OSS 历史快照校验失败");
    }
    return { ...record, ossObjectPath: archivePath || currentPath, ossVerifiedAt: now().toISOString(), ossError: "" };
  }

  async function createSnapshot({ reason = "manual", forceArchive = false } = {}) {
    if (running) return running;
    running = (async () => {
      const created = now();
      const status = readStatus();
      status.lastAttemptAt = created.toISOString();
      const payload = capturePayload(created.toISOString(), reason);
      const encoded = Buffer.from(serializePayload(payload), "utf8");
      const id = snapshotId(created);
      const record = {
        id, createdAt: payload.createdAt, reason, fileCount: payload.files.length, userCount: payload.userCount,
        bytes: encoded.length, checksum: sha256(encoded), localFile: `${id}.enc.json`, ossObjectPath: "", ossVerifiedAt: null, ossError: "",
      };
      mkdir(backupRoot);
      writeAtomic(path.join(backupRoot, CURRENT_FILE), encoded.toString("utf8"));
      const archive = forceArchive || beijingDate(created) !== String(status.lastArchiveDate || "");
      if (archive) {
        writeAtomic(path.join(backupRoot, record.localFile), encoded.toString("utf8"));
        status.lastArchiveDate = beijingDate(created);
        status.history.unshift(record);
      }
      try {
        const mirrored = await mirrorToOss(record, encoded, archive);
        status.current = mirrored;
        if (archive) status.history = status.history.map(item => item.id === id ? mirrored : item);
        status.lastError = "";
        status.lastSuccessAt = now().toISOString();
      } catch (error) {
        const failed = { ...record, ossError: error?.message || "OSS 备份失败" };
        status.current = failed;
        if (archive) status.history = status.history.map(item => item.id === id ? failed : item);
        status.lastError = failed.ossError;
      }
      pruneLocalHistory(status);
      writeStatus(status);
      return publicSnapshot(status.current);
    })().finally(() => { running = null; });
    return running;
  }

  function findSnapshot(id) {
    const status = readStatus();
    if (!id || id === "current") return { record: status.current, file: path.join(backupRoot, CURRENT_FILE) };
    const record = status.history.find(item => item.id === String(id));
    if (!record) throw new Error("找不到指定的本地数据备份");
    return { record, file: path.join(backupRoot, `${record.id}.enc.json`) };
  }

  async function loadSnapshot(id, source = "auto") {
    const target = findSnapshot(id);
    if (source !== "oss" && fs.existsSync(target.file)) return { ...decodeSnapshot(fs.readFileSync(target.file)), source: "local", record: target.record };
    if (source !== "local" && target.record?.ossObjectPath && oss.isEnabled()) {
      return { ...decodeSnapshot(await oss.get(target.record.ossObjectPath)), source: "oss", record: target.record };
    }
    throw new Error("备份文件当前不可读取");
  }

  async function previewSnapshot(id, source = "auto") {
    const loaded = await loadSnapshot(id, source);
    return {
      id: loaded.record?.id || "current", source: loaded.source, createdAt: loaded.payload.createdAt, reason: loaded.payload.reason,
      fileCount: loaded.payload.files.length, userCount: Number(loaded.payload.userCount || 0),
      files: loaded.payload.files.map(file => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 })),
      integrity: "passed",
    };
  }

  async function restoreSnapshot(id, { source = "auto", confirmation = "" } = {}) {
    if (confirmation !== "RESTORE_LOCAL_DATA") throw new Error("恢复操作需要明确二次确认");
    const loaded = await loadSnapshot(id, source);
    await createSnapshot({ reason: "pre-restore", forceArchive: true });
    for (const file of loaded.payload.files) {
      const target = path.resolve(root, file.path);
      if (!target.startsWith(`${root}${path.sep}`)) throw new Error("恢复目标不合法");
      const buffer = Buffer.from(file.data, "base64");
      const temp = `${target}.${process.pid}.${Date.now()}.restore.tmp`;
      mkdir(path.dirname(target));
      fs.writeFileSync(temp, buffer, { mode: 0o600 });
      fs.renameSync(temp, target);
    }
    onRestore();
    schedule("restore-complete", 5000);
    return { restoredAt: now().toISOString(), source: loaded.source, userCount: Number(loaded.payload.userCount || 0), fileCount: loaded.payload.files.length };
  }

  function schedule(reason = "data-change", delay = 2500) {
    clearTimeout(timer);
    timer = setTimeout(() => { void createSnapshot({ reason }).catch(() => {}); }, delay);
  }

  function start() {
    if (periodicTimer) return;
    mkdir(backupRoot);
    schedule("startup", 3000);
    // Polling avoids Windows recursive fs.watch worker crashes. Snapshots are
    // small JSON payloads and a five-minute recovery point is adequate while
    // every manual backup remains immediately available.
    periodicTimer = setInterval(() => { void createSnapshot({ reason: "periodic" }).catch(() => {}); }, 5 * 60 * 1000);
    periodicTimer.unref?.();
  }

  function stop() {
    clearTimeout(timer);
    timer = null;
    clearInterval(periodicTimer);
    periodicTimer = null;
  }

  function status() {
    const current = readStatus();
    return {
      localReady: fs.existsSync(path.join(backupRoot, CURRENT_FILE)),
      ossEnabled: Boolean(oss.isEnabled()),
      ossConfigured: Boolean(oss.config?.()?.enabled),
      lastError: current.lastError,
      lastAttemptAt: current.lastAttemptAt,
      lastSuccessAt: current.lastSuccessAt,
      current: publicSnapshot(current.current),
      snapshots: current.history.map(publicSnapshot),
      retention: { localDailySnapshots: null, localHistory: "all", remoteDeletion: "disabled" },
      protectedData: [...CORE_FILES, ...CORE_DIRECTORIES.map(item => `${item}/**`)],
    };
  }

  return { start, stop, status, createSnapshot, previewSnapshot, restoreSnapshot, schedule };
}
