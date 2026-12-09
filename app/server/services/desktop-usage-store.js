import { createHash } from "node:crypto";
import fs from "node:fs";
import { isIP } from "node:net";
import path from "node:path";

export const DESKTOP_USAGE_RETENTION_MS = 168 * 60 * 60 * 1000;

const BATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PRUNE_INTERVAL_MS = 60_000;

function usageError(code, status, message) {
  return Object.assign(new Error(message), { code, status });
}

export function validateDesktopUsageReport(input) {
  const fields = ["batchId", "count", "kind"];
  if (!input || typeof input !== "object" || Array.isArray(input)
    || Object.keys(input).length !== fields.length || !fields.every((key) => Object.hasOwn(input, key))) {
    throw usageError("USAGE_REPORT_INVALID", 400, "仅接受批次号、类型和数量");
  }

  const { batchId, count, kind } = input;
  const validCount = kind === "install" ? count === 1
    : kind === "tasks" && Number.isInteger(count) && count >= 1 && count <= 1000;
  if (!validCount || typeof batchId !== "string" || !BATCH_ID.test(batchId)) {
    throw usageError("USAGE_REPORT_INVALID", 400, "统计批次格式无效");
  }
  return { batchId: batchId.toLowerCase(), count, kind };
}

function isWithin(parent, child) {
  const difference = path.relative(parent, child);
  return difference === "" || (!difference.startsWith(".." + path.sep) && difference !== ".." && !path.isAbsolute(difference));
}

function initializeDatabase(database) {
  database.exec(`
    PRAGMA busy_timeout = 2500;
    PRAGMA journal_mode = DELETE;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS counters (
      kind TEXT PRIMARY KEY CHECK (kind IN ('install', 'tasks')),
      total INTEGER NOT NULL CHECK (total >= 0)
    );
    INSERT OR IGNORE INTO counters (kind, total) VALUES ('install', 0), ('tasks', 0);
    CREATE TABLE IF NOT EXISTS recent_reports (
      batch_hash TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('install', 'tasks')),
      count INTEGER NOT NULL CHECK (count > 0),
      ip TEXT NOT NULL,
      received_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS recent_reports_received_at ON recent_reports(received_at);
  `);
  return {
    match: database.prepare("SELECT kind, count FROM recent_reports WHERE batch_hash = ?"),
    insert: database.prepare("INSERT INTO recent_reports (batch_hash, kind, count, ip, received_at) VALUES (?, ?, ?, ?, ?)"),
    increment: database.prepare("UPDATE counters SET total = total + ? WHERE kind = ?"),
    totalsQuery: database.prepare("SELECT kind, total FROM counters"),
    deleteExpired: database.prepare("DELETE FROM recent_reports WHERE received_at <= ?"),
    oldestQuery: database.prepare("SELECT MIN(received_at) AS oldest FROM recent_reports"),
  };
}

// Load SQLite only when explicitly enabled so the website can start on an
// existing Node runtime while the deployment provisions the statistics store.
export async function openDesktopUsageStore({
  directory,
  excludedRoots = [],
  now = Date.now,
  startPruner = true,
  onPruneError = () => {},
} = {}) {
  if (!directory || !path.isAbsolute(directory)) {
    throw usageError("USAGE_DIRECTORY_REQUIRED", 503, "统计服务需要独立存储目录");
  }
  const roots = excludedRoots.map((root) => {
    try { return fs.realpathSync(root); } catch { return path.resolve(root); }
  });
  const assertIsolated = (target) => {
    if (roots.some((root) => isWithin(root, target) || isWithin(target, root))) {
      throw usageError("USAGE_DIRECTORY_NOT_ISOLATED", 503, "统计目录与应用数据或备份范围重叠");
    }
  };
  const target = path.resolve(directory);
  assertIsolated(target);
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  const isolatedDirectory = fs.realpathSync(target);
  assertIsolated(isolatedDirectory);
  const databasePath = path.join(isolatedDirectory, "desktop-usage.sqlite");
  if (fs.existsSync(databasePath) && fs.lstatSync(databasePath).isSymbolicLink()) {
    throw usageError("USAGE_DIRECTORY_NOT_ISOLATED", 503, "统计数据库不能是符号链接");
  }
  const fd = fs.openSync(databasePath, "a", 0o600);
  fs.closeSync(fd);

  const { DatabaseSync } = await import("node:sqlite");
  const database = new DatabaseSync(databasePath);
  let statements;
  try {
    statements = initializeDatabase(database);
    prune();
  } catch (error) {
    database.close();
    throw error;
  }
  const { match, insert, increment, totalsQuery, oldestQuery } = statements;
  function prune(time = now()) {
    return Number(statements.deleteExpired.run(time - DESKTOP_USAGE_RETENTION_MS).changes);
  }

  let retentionHealthy = true;
  let pruneTimer;
  function setPruneTimer(delay) {
    clearTimeout(pruneTimer);
    pruneTimer = setTimeout(runPrune, delay);
    pruneTimer.unref();
  }
  function schedulePrune() {
    if (!startPruner) return;
    const oldest = oldestQuery.get().oldest;
    const remaining = oldest === null ? PRUNE_INTERVAL_MS : oldest + DESKTOP_USAGE_RETENTION_MS - now();
    setPruneTimer(Math.max(1, Math.min(remaining, PRUNE_INTERVAL_MS)));
  }
  function retryPrune() {
    retentionHealthy = false;
    setPruneTimer(PRUNE_INTERVAL_MS);
    onPruneError();
  }
  function runPrune() {
    try {
      prune();
      schedulePrune();
      retentionHealthy = true;
    } catch { retryPrune(); }
  }
  try { schedulePrune(); } catch { retryPrune(); }

  return {
    report(payload, ipAddress) {
      if (!retentionHealthy) throw usageError("USAGE_UNAVAILABLE", 503, "统计服务暂不可用");
      const report = validateDesktopUsageReport(payload);
      const ip = typeof ipAddress === "string" && isIP(ipAddress) ? ipAddress : "";
      if (!ip) throw usageError("USAGE_ADDRESS_UNAVAILABLE", 503, "无法核验请求的网络来源");
      const hash = createHash("sha256").update(report.batchId).digest("hex");
      const receivedAt = now();
      database.exec("BEGIN IMMEDIATE");
      try {
        prune(receivedAt);
        const previous = match.get(hash);
        if (previous && (previous.kind !== report.kind || previous.count !== report.count)) {
          throw usageError("USAGE_BATCH_CONFLICT", 409, "统计批次已提交其他数量");
        }
        if (!previous) {
          insert.run(hash, report.kind, report.count, ip, receivedAt);
          increment.run(report.count, report.kind);
        }
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
      try { schedulePrune(); } catch { retryPrune(); }
    },
    totals() {
      const counts = Object.fromEntries(totalsQuery.all().map(({ kind, total }) => [kind, total]));
      return { installs: counts.install, tasks: counts.tasks };
    },
    prune,
    close() {
      clearTimeout(pruneTimer);
      database.close();
    },
  };
}
