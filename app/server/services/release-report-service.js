import fs from "fs";
import crypto from "crypto";
import { dirname, join } from "path";

const MAX_SUMMARY_LENGTH = 1600;
const MAX_DETAIL_LENGTH = 8000;
const SUMMARY_RETENTION_MS = 24 * 60 * 60 * 1000;
const PENDING_STATUSES = new Set(["draft", "deployed", "published", "withdrawn"]);

function ensureDir(path) {
  fs.mkdirSync(path, { recursive: true });
}

function loadJson(file, fallback) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data && typeof data === "object" ? data : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(file, value) {
  ensureDir(dirname(file));
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temp, file);
}

function cleanText(value, maxLength) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim()
    .slice(0, maxLength);
}

function beijingDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function publicRecord(record) {
  return {
    id: record.id,
    status: record.status,
    dateKey: record.dateKey,
    sourceAgent: record.sourceAgent,
    changeScope: record.changeScope,
    releaseId: record.releaseId || "",
    parentReleaseId: record.parentReleaseId || "",
    userSummary: record.userSummary || "",
    internalSummary: record.internalSummary || "",
    failureNote: record.failureNote || "",
    deployment: record.deployment || null,
    productAnnouncement: record.productAnnouncement || null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function publicDigest(digest) {
  return {
    id: digest.id,
    dateKey: digest.dateKey,
    userSummary: digest.userSummary || "",
    reportCount: Number(digest.reportCount) || 0,
    sourceReportIds: Array.isArray(digest.sourceReportIds) ? digest.sourceReportIds : [],
    updatedAt: digest.updatedAt,
  };
}

function sortRecords(records) {
  return [...records].sort((left, right) => Date.parse(right.updatedAt || right.createdAt || 0) - Date.parse(left.updatedAt || left.createdAt || 0));
}

export function createReleaseReportService({ dataDir, now = () => new Date() }) {
  const file = join(dataDir, "release-reports.json");

  function readState() {
    const data = loadJson(file, { records: [] });
    return {
      records: Array.isArray(data.records) ? data.records : [],
      dailyDigests: Array.isArray(data.dailyDigests) ? data.dailyDigests : [],
      deletedDigestReportIds: data.deletedDigestReportIds && typeof data.deletedDigestReportIds === "object" ? data.deletedDigestReportIds : {},
    };
  }

  function writeState(state) {
    saveJson(file, {
      version: 2,
      records: sortRecords(state.records).slice(0, 500),
      dailyDigests: [...state.dailyDigests].sort((left, right) => String(right.dateKey || "").localeCompare(String(left.dateKey || ""))),
      deletedDigestReportIds: Object.fromEntries(Object.entries(state.deletedDigestReportIds || {}).map(([dateKey, ids]) => [dateKey, [...new Set(Array.isArray(ids) ? ids : [])]])),
    });
  }

  function mergeSummary(existing, next) {
    const parts = String(existing || "").split(/\s*；\s*|\n+/).map(item => item.trim()).filter(Boolean);
    const value = String(next || "").replace(/\s+/g, " ").trim();
    if (value && !parts.includes(value)) parts.push(value);
    return parts.join("；").slice(0, MAX_SUMMARY_LENGTH);
  }

  function compactState(state, current = now()) {
    const verified = state.records.filter(record =>
      ["verified", "published", "withdrawn"].includes(record.status) && String(record.userSummary || "").trim(),
    );
    const deletedReportIds = new Map(Object.entries(state.deletedDigestReportIds || {}).map(([dateKey, ids]) => [dateKey, new Set(Array.isArray(ids) ? ids : [])]));
    const digestMap = new Map(state.dailyDigests.map(digest => [String(digest.dateKey || ""), {
      ...digest,
      sourceReportIds: Array.isArray(digest.sourceReportIds) ? [...digest.sourceReportIds] : [],
    }]));
    for (const record of verified) {
      const dateKey = record.dateKey || beijingDate(record.updatedAt || record.createdAt || current);
      if (deletedReportIds.get(dateKey)?.has(record.id)) continue;
      const digest = digestMap.get(dateKey) || {
        id: `release_digest_${dateKey}`,
        dateKey,
        userSummary: "",
        reportCount: 0,
        sourceReportIds: [],
        updatedAt: record.updatedAt || record.createdAt || current.toISOString(),
      };
      if (!digest.sourceReportIds.includes(record.id)) {
        digest.userSummary = mergeSummary(digest.userSummary, record.userSummary);
        digest.sourceReportIds.push(record.id);
        digest.reportCount = digest.sourceReportIds.length;
        digest.updatedAt = record.updatedAt || record.createdAt || current.toISOString();
      }
      digestMap.set(dateKey, digest);
    }
    const cutoff = current.getTime() - SUMMARY_RETENTION_MS;
    state.dailyDigests = [...digestMap.values()];
    state.records = state.records.filter(record => {
      const timestamp = Date.parse(record.updatedAt || record.createdAt || 0);
      return timestamp >= cutoff || PENDING_STATUSES.has(record.status);
    });
    return state;
  }

  function list() {
    const state = compactState(readState());
    writeState(state);
    const cutoff = now().getTime() - SUMMARY_RETENTION_MS;
    const records = sortRecords(state.records).filter(record => {
      const timestamp = Date.parse(record.updatedAt || record.createdAt || 0);
      return timestamp >= cutoff || ["draft", "deployed"].includes(record.status);
    });
    const groups = new Map();
    for (const record of records) {
      const key = record.dateKey || beijingDate(record.createdAt || now());
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(publicRecord(record));
    }
    return {
      records: records.map(publicRecord),
      days: [...groups.entries()].map(([dateKey, items]) => ({ dateKey, items })),
      digests: state.dailyDigests.filter(digest => String(digest.userSummary || "").trim()).map(publicDigest),
    };
  }

  function get(id) {
    return readState().records.find(record => record.id === String(id || "")) || null;
  }

  function createDraft(input = {}) {
    const current = now();
    const requestedId = cleanText(input.id, 120);
    if (requestedId && !/^release_report_[A-Za-z0-9-]+$/.test(requestedId)) throw new Error("发布摘要 ID 格式无效");
    const record = {
      id: requestedId || `release_report_${crypto.randomUUID()}`,
      status: "draft",
      dateKey: beijingDate(current),
      sourceAgent: cleanText(input.sourceAgent || "manual", 80) || "manual",
      changeScope: cleanText(input.changeScope, 400),
      releaseId: "",
      parentReleaseId: "",
      userSummary: cleanText(input.userSummary, MAX_SUMMARY_LENGTH),
      internalSummary: cleanText(input.internalSummary, MAX_DETAIL_LENGTH),
      failureNote: "",
      deployment: null,
      productAnnouncement: null,
      createdAt: current.toISOString(),
      updatedAt: current.toISOString(),
    };
    if (!record.userSummary || !record.internalSummary) throw new Error("用户向摘要和完整内部摘要均不能为空");
    const state = readState();
    if (state.records.some(item => item.id === record.id)) throw new Error("发布摘要 ID 已存在");
    state.records.push(record);
    writeState(compactState(state));
    return publicRecord(record);
  }

  function updateDraft(id, input = {}) {
    const state = readState();
    const index = state.records.findIndex(record => record.id === String(id || ""));
    if (index < 0) throw new Error("发布摘要不存在");
    const record = state.records[index];
    if (!["draft", "deployed", "verified"].includes(record.status)) throw new Error("当前状态不允许编辑摘要");
    if (input.sourceAgent !== undefined) record.sourceAgent = cleanText(input.sourceAgent, 80) || record.sourceAgent;
    if (input.changeScope !== undefined) record.changeScope = cleanText(input.changeScope, 400);
    if (input.userSummary !== undefined) record.userSummary = cleanText(input.userSummary, MAX_SUMMARY_LENGTH);
    if (input.internalSummary !== undefined) record.internalSummary = cleanText(input.internalSummary, MAX_DETAIL_LENGTH);
    if (!record.userSummary || !record.internalSummary) throw new Error("用户向摘要和完整内部摘要均不能为空");
    record.updatedAt = now().toISOString();
    state.records[index] = record;
    writeState(compactState(state));
    return publicRecord(record);
  }

  function holdForVerification(id, input = {}) {
    const state = readState();
    const index = state.records.findIndex(record => record.id === String(id || ""));
    if (index < 0) throw new Error("发布摘要不存在");
    const record = state.records[index];
    const releaseId = cleanText(input.releaseId, 120);
    if (!releaseId || record.releaseId !== releaseId || !["deployed", "verified"].includes(record.status)) {
      throw new Error("部署记录与待核验发布不匹配");
    }
    if (record.productAnnouncement) throw new Error("已有关联公告的记录不能回到待核验状态");
    record.status = "draft";
    record.deployment = null;
    record.failureNote = "";
    record.updatedAt = now().toISOString();
    state.records[index] = record;
    writeState(state);
    return publicRecord(record);
  }

  function markVerification(id, input = {}) {
    const state = readState();
    const index = state.records.findIndex(record => record.id === String(id || ""));
    if (index < 0) throw new Error("发布摘要不存在");
    const record = state.records[index];
    if (!["draft", "deployed"].includes(record.status) || record.productAnnouncement) {
      throw new Error("发布摘要不处于可核验状态");
    }
    const verifiedAt = now().toISOString();
    const checks = {
      health: input.health === true,
      entryVerified: input.entryVerified === true,
      themeVerified: input.themeVerified === true,
      preservationVerified: input.preservationVerified === true,
    };
    const passed = input.passed === true && Object.values(checks).every(Boolean);
    record.dateKey = beijingDate(verifiedAt);
    record.releaseId = cleanText(input.releaseId || record.releaseId, 120);
    record.parentReleaseId = cleanText(input.parentReleaseId || record.parentReleaseId, 120);
    record.deployment = {
      deployedAt: cleanText(input.deployedAt || record.deployment?.deployedAt || verifiedAt, 64),
      verifiedAt,
      ...checks,
      details: cleanText(input.details, MAX_DETAIL_LENGTH),
    };
    if (passed) {
      record.status = "verified";
      record.failureNote = "";
    } else {
      record.status = "failed";
      record.userSummary = "";
      record.failureNote = cleanText(input.failureNote || input.details || "部署或验证未通过，用户摘要已撤销。", MAX_DETAIL_LENGTH);
      record.productAnnouncement = null;
    }
    record.updatedAt = verifiedAt;
    state.records[index] = record;
    writeState(compactState(state, new Date(verifiedAt)));
    return publicRecord(record);
  }

  function publishProductAnnouncement(id, announcementUpdatedAt) {
    const state = readState();
    const index = state.records.findIndex(record => record.id === String(id || ""));
    if (index < 0) throw new Error("发布摘要不存在");
    const record = state.records[index];
    if (record.status !== "verified" || !record.userSummary) throw new Error("仅已验证且有用户摘要的记录可以发布公告");
    record.status = "published";
    record.productAnnouncement = { publishedAt: now().toISOString(), announcementUpdatedAt: String(announcementUpdatedAt || "") };
    record.updatedAt = now().toISOString();
    state.records[index] = record;
    writeState(compactState(state));
    return publicRecord(record);
  }

  function withdraw(id) {
    const state = readState();
    const index = state.records.findIndex(record => record.id === String(id || ""));
    if (index < 0) throw new Error("发布摘要不存在");
    const record = state.records[index];
    if (record.status !== "published") throw new Error("当前记录尚未发布产品公告");
    record.status = "withdrawn";
    record.productAnnouncement = { ...(record.productAnnouncement || {}), withdrawnAt: now().toISOString() };
    record.updatedAt = now().toISOString();
    state.records[index] = record;
    writeState(compactState(state));
    return publicRecord(record);
  }

  function updateFailureNote(id, failureNote) {
    const state = readState();
    const index = state.records.findIndex(record => record.id === String(id || ""));
    if (index < 0) throw new Error("发布摘要不存在");
    const record = state.records[index];
    if (record.status !== "failed") throw new Error("仅失败记录可以编辑失败说明");
    record.failureNote = cleanText(failureNote, MAX_DETAIL_LENGTH);
    record.updatedAt = now().toISOString();
    state.records[index] = record;
    writeState(compactState(state));
    return publicRecord(record);
  }

  function updateDailyDigest(dateKey, userSummary) {
    const key = String(dateKey || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new Error("摘要日期格式无效");
    const state = readState();
    const index = state.dailyDigests.findIndex(digest => digest.dateKey === key);
    if (index < 0) throw new Error("每日摘要不存在");
    const digest = state.dailyDigests[index];
    const value = cleanText(userSummary, MAX_SUMMARY_LENGTH);
    if (!value) throw new Error("每日摘要不能为空，如需删除请使用删除操作");
    digest.userSummary = value;
    digest.updatedAt = now().toISOString();
    state.dailyDigests[index] = digest;
    writeState(compactState(state));
    return publicDigest(digest);
  }

  function deleteDailyDigest(dateKey) {
    const key = String(dateKey || "").trim();
    const state = readState();
    const index = state.dailyDigests.findIndex(digest => digest.dateKey === key);
    if (index < 0) throw new Error("每日摘要不存在");
    const digest = state.dailyDigests[index];
    state.dailyDigests.splice(index, 1);
    state.deletedDigestReportIds = {
      ...(state.deletedDigestReportIds || {}),
      [key]: [...new Set([...(state.deletedDigestReportIds?.[key] || []), ...(digest.sourceReportIds || [])])],
    };
    writeState(state);
    return { dateKey: key };
  }

  return { file, list, get, createDraft, updateDraft, holdForVerification, markVerification, publishProductAnnouncement, withdraw, updateFailureNote, updateDailyDigest, deleteDailyDigest };
}
