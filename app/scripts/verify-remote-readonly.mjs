import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { capturePreservation, comparePreservation, VOLATILE_PRESERVATION_PATHS } from './production-preservation.mjs';

const root = process.argv[2] || "/www/wwwroot/walangx.cn";
const dataDir = path.join(root, "server", "data");

function readJson(name, fallback) {
  const file = path.join(dataDir, name);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    return { __missing: true, file, error: error.message, fallback };
  }
}

function run(cmd, args, options = {}) {
  try {
    return {
      ok: true,
      output: execFileSync(cmd, args, {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        ...options,
      }).trim(),
    };
  } catch (error) {
    return {
      ok: false,
      status: error.status ?? null,
      output: String(error.stdout || "").trim(),
      error: String(error.stderr || error.message || "").trim(),
    };
  }
}

const usage = readJson("membership-usage.json", {});
const ledger = readJson("credit-ledger.json", []);
const jobs = readJson("jobs.json", []);
const codes = readJson("redeem-codes.json", []);
const records = readJson("redeem-records.json", []);

const ledgerRows = Array.isArray(ledger) ? ledger : [];
const jobsRows = Array.isArray(jobs) ? jobs : [];
const redeemCodes = Array.isArray(codes) ? codes : [];
const redeemRecords = Array.isArray(records) ? records : [];

const ledgerDedupe = new Map();
for (const row of ledgerRows) {
  const key = row.dedupeKey || `${row.jobId || "manual"}:${row.chargeType || "main"}`;
  ledgerDedupe.set(key, (ledgerDedupe.get(key) || 0) + 1);
}

const duplicateLedger = [...ledgerDedupe.entries()]
  .filter(([, count]) => count > 1)
  .map(([key, count]) => ({ key, count }));

const jobDedupe = new Map();
for (const job of jobsRows) {
  if (!job.idempotencyKey) continue;
  const key = [job.userId || "", job.workflowId || "", job.idempotencyKey].join(":");
  const bucket = jobDedupe.get(key) || [];
  bucket.push(job.jobId);
  jobDedupe.set(key, bucket);
}

const duplicateJobs = [...jobDedupe.entries()]
  .filter(([, jobIds]) => jobIds.length > 1)
  .map(([key, jobIds]) => ({ key, count: jobIds.length, jobIds }));

const freeLedgerDedupe = new Map();
for (const row of ledgerRows) {
  if (row.type !== "free" && row.meta?.freeRound !== true) continue;
  const key = [
    row.userId || "",
    row.idempotencyKey || "",
    row.meta?.workflowId || "",
    row.meta?.date || "",
  ].join(":");
  const bucket = freeLedgerDedupe.get(key) || [];
  bucket.push(row.id);
  freeLedgerDedupe.set(key, bucket);
}

const duplicateFreeLedger = [...freeLedgerDedupe.entries()]
  .filter(([key, ids]) => key.replace(/:/g, "") && ids.length > 1)
  .map(([key, ids]) => ({ key, count: ids.length, ids }));

const ledgerByJob = new Map();
for (const row of ledgerRows) {
  if (!row.jobId || !row.chargeType) continue;
  const key = `${row.jobId}:${row.chargeType}`;
  const bucket = ledgerByJob.get(key) || [];
  bucket.push(row.id);
  ledgerByJob.set(key, bucket);
}

const duplicateJobCharges = [...ledgerByJob.entries()]
  .filter(([, ids]) => ids.length > 1)
  .map(([key, ids]) => ({ key, count: ids.length, ids }));

const runningJobs = jobsRows.filter(job => ["queued", "running", "validating", "model_call"].includes(job.status));
const recoverableJobs = jobsRows.filter(job => job.status === "failed_recoverable");
const outputFileMissing = [];

for (const job of jobsRows) {
  for (const output of job.outputs || []) {
    const url = typeof output === "string" ? output : output?.url || "";
    if (!url || /^https?:\/\//i.test(url) || url.startsWith("data:")) continue;
    const localPath = url.startsWith("/data/")
      ? path.join(dataDir, url.replace(/^\/data\/?/, ""))
      : (url.startsWith("/") ? path.join(root, url.replace(/^\/+/, "")) : path.join(root, url));
    if (!fs.existsSync(localPath)) outputFileMissing.push({ jobId: job.jobId, url });
  }
}

const baselinePath = process.argv[3] || process.env.WALANGX_PRESERVATION_BASELINE || "";
let preservation = { pass: false, errors: ["preservation baseline is required"] };
if (baselinePath) {
  try {
    const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
    const after = capturePreservation(root, { absentPaths: baseline.absentPaths || [] });
    preservation = comparePreservation(baseline, after, {
      allowedPaths: [...VOLATILE_PRESERVATION_PATHS, ...(process.env.WALANGX_ALLOWED_PRESERVATION_PATHS || '').split(',').map(value => value.trim()).filter(Boolean)],
      allowedReportId: process.env.WALANGX_ALLOWED_REPORT_ID || undefined,
    });
  } catch (error) {
    preservation = { pass: false, errors: [`preservation evidence failed: ${error.message}`] };
  }
}

function httpProbe(base, pathname) {
  const result = run("curl", [
    "-L",
    "-ksS",
    "--connect-timeout", "2",
    "--max-time", "5",
    "-w", "\n__DSH_STATUS__%{http_code}\n__DSH_CONTENT_TYPE__%{content_type}",
    `${base}${pathname}`,
  ]);
  if (!result.ok) return { pass: false, status: null, contentType: "", bodyPreview: "", error: result.error || result.output };
  const statusMarker = result.output.lastIndexOf("\n__DSH_STATUS__");
  const body = statusMarker >= 0 ? result.output.slice(0, statusMarker) : result.output;
  const metadata = statusMarker >= 0 ? result.output.slice(statusMarker) : "";
  const status = metadata.match(/__DSH_STATUS__(\d{3})/)?.[1] || null;
  const contentType = metadata.match(/__DSH_CONTENT_TYPE__([^\n]*)/)?.[1] || "";
  return {
    pass: status === "200",
    status,
    contentType,
    bodyBytes: Buffer.byteLength(body),
    body,
    bodyPreview: body.slice(0, 240),
  };
}

function validateThemeJson(probe) {
  if (!probe.pass) return { pass: false, error: `theme JSON status ${probe.status || "unknown"}` };
  try {
    const parsed = JSON.parse(probe.body);
    return { pass: parsed?.ok === true && parsed?.theme && typeof parsed.theme === "object", error: "" };
  } catch {
    return { pass: false, error: "theme JSON response is not valid JSON" };
  }
}

function validateThemeCss(probe) {
  return {
    pass: probe.pass
      && /^text\/css(?:;|$)/i.test(probe.contentType)
      && /:root,\[data-theme="dark"\]/.test(probe.body)
      && /\[data-theme="light"\]/.test(probe.body),
    error: probe.pass ? "theme CSS response is missing expected selectors" : `theme CSS status ${probe.status || "unknown"}`,
  };
}

const httpBase = process.env.WALANGX_HTTP_BASE || `http://127.0.0.1:${process.env.WALANGX_HTTP_PORT || "3001"}`;
const runtime = {
  base: httpBase,
  probes: {},
  assets: [],
};
for (const pathname of ["/", "/admin", "/subscription", "/health", "/api/ui-theme", "/api/ui-theme.css"]) {
  runtime.probes[pathname] = httpProbe(httpBase, pathname);
}
runtime.themeJson = validateThemeJson(runtime.probes["/api/ui-theme"]);
runtime.themeCss = validateThemeCss(runtime.probes["/api/ui-theme.css"]);

const entryHtmlPath = path.join(root, "dist", "index.html");
try {
  const entryHtml = fs.readFileSync(entryHtmlPath, "utf8");
  const assetPaths = [...entryHtml.matchAll(/(?:src|href)=["']([^"']*assets\/[^"]+)["']/g)]
    .map(match => match[1].split("?")[0])
    .filter(asset => asset.startsWith("/assets/") || asset.startsWith("assets/"))
    .map(asset => asset.startsWith("/") ? asset : `/${asset}`)
    .filter((asset, index, all) => all.indexOf(asset) === index);
  runtime.assets = assetPaths.map(asset => ({ path: asset, ...httpProbe(httpBase, asset) }));
} catch (error) {
  runtime.assets = [{ pass: false, path: "dist/index.html", error: `entry HTML read failed: ${error.message}` }];
}
runtime.pass = Object.values(runtime.probes).every(probe => probe.pass)
  && runtime.themeJson.pass
  && runtime.themeCss.pass
  && runtime.assets.every(asset => asset.pass);
for (const probe of Object.values(runtime.probes)) delete probe.body;
for (const asset of runtime.assets) delete asset.body;

const nodeCheck = run("node", ["--check", path.join(root, "server", "server.js")]);
const pm2Status = run("pm2", ["status", "--no-color"]);
const pm2Jlist = run("pm2", ["jlist"]);
let pm2Process = { pass: false, error: "walangx-server process not found" };
if (pm2Jlist.ok) {
  try {
    const processRows = JSON.parse(pm2Jlist.output);
    const process = processRows.find(row => row?.name === "walangx-server");
    pm2Process = {
      pass: process?.pm2_env?.status === "online",
      name: process?.name || null,
      pmId: process?.pm_id ?? null,
      status: process?.pm2_env?.status || null,
      pid: process?.pid ?? null,
      cwd: process?.pm2_env?.cwd || null,
      script: process?.pm2_env?.pm_exec_path || null,
    };
  } catch (error) {
    pm2Process = { pass: false, error: `pm2 jlist parse failed: ${error.message}` };
  }
}

const report = {
  root,
  checks: { nodeCheck, pm2Status, pm2Jlist, pm2Process, preservation, runtime },
  data: {
    membershipUsageLoaded: !usage.__missing,
    ledgerCount: ledgerRows.length,
    jobCount: jobsRows.length,
    redeemCodeCount: redeemCodes.length,
    redeemRecordCount: redeemRecords.length,
    runningJobs: runningJobs.map(job => ({ jobId: job.jobId, status: job.status, workflowId: job.workflowId, modelId: job.modelId })),
    recoverableJobCount: recoverableJobs.length,
    duplicateLedger,
    duplicateJobs,
    duplicateFreeLedger,
    duplicateJobCharges,
    outputFileMissing,
  },
  pass: nodeCheck.ok
    && pm2Status.ok
    && pm2Jlist.ok
    && pm2Process.pass
    && preservation.pass
    && runtime.pass
    && duplicateLedger.length === 0
    && duplicateJobs.length === 0
    && duplicateFreeLedger.length === 0
    && duplicateJobCharges.length === 0
    && outputFileMissing.length === 0,
};

console.log(JSON.stringify(report, null, 2));
if (!report.pass) process.exitCode = 1;

