import fs from "fs";
import crypto from "crypto";
import { dirname, join } from "path";
import { grantTimesCardLot } from "./billing-wallet-service.js";

export const TIERS = ["free", "member"];

// 已退休的权益键：不再出现在默认配置、配额 API 与管理 UI 中。
// 若历史配置或用户 quotaBonus 中仍存在非零余额，兼容读取仍会保留展示，避免静默丢失权益。
export const RETIRED_WORKFLOW_KEYS = Object.freeze(["wanx_image", "wan27_image"]);
const RETIRED_WORKFLOW_SET = new Set(RETIRED_WORKFLOW_KEYS);

function isActiveWorkflow(workflowId, tierBenefits, bonus = {}) {
  if (!RETIRED_WORKFLOW_SET.has(workflowId)) return true;
  const monthly = Number(tierBenefits?.monthlyFree?.[workflowId] || 0);
  const daily = Number(tierBenefits?.dailyFree?.[workflowId] || 0);
  const bonusValue = Number(bonus?.[workflowId] || 0);
  return monthly > 0 || daily > 0 || bonusValue > 0;
}

const DEFAULT_CHECKIN = {
  firstReward: 100,
  base: [5, 8, 11, 14, 17, 20],
  day7: 30,
  day7Bonus: 50,
  resetAfter: 7,
};

export const DEFAULT_MEMBERSHIP_BENEFITS = {
  version: 2,
  planUploadMb: { member_trial: 6, member_basic: 6, member_pro: 12, member_ultra: 24 },
  checkinByTier: { free: { ...DEFAULT_CHECKIN }, member: { ...DEFAULT_CHECKIN } },
  channelDailyFree: { free: {}, member: {} },
  features: {
    batch: "批量生成",
    psdExport: "PSD 导出",
    premiumModels: "高级模型",
    internalTest: "内部测试",
  },
  workflows: {
    chat: "AI 聊天",
    image_to_prompt: "图生提示词",
    image_generate: "普通生图",
    sam3_segment: "SAM3 分割",
    qwen_layer: "Qwen 图层分解",
  },
  tiers: {
    free: {
      label: "普通用户",
      discountRate: 100,
      dailyFree: { chat: 3, image_to_prompt: 1, image_generate: 0, sam3_segment: 0 },
      monthlyFree: { qwen_layer: 0 },
      features: { batch: true, psdExport: true, premiumModels: true, internalTest: true },
      maxConcurrentJobs: 1,
      maxUploadMb: 3,
    },
    member: {
      label: "会员",
      discountRate: 100,
      dailyFree: { chat: 3, image_to_prompt: 1, image_generate: 0, sam3_segment: 0 },
      monthlyFree: { qwen_layer: 0 },
      features: { batch: true, psdExport: true, premiumModels: true, internalTest: true },
      maxConcurrentJobs: 1,
      maxUploadMb: 3,
    },
  },
};

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(dirname(file), { recursive: true });
  const tempFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tempFile, file);
}

const REDEEM_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const REDEEM_CODE_RANDOM_LENGTH = 28;

function canonicalRedeemCode(value = "") {
  return String(value || "")
    .normalize("NFKC")
    .trim()
    .toUpperCase()
    .replace(/[‐‑‒–—―]/g, "-")
    .replace(/\s+/g, "");
}

function redeemCodeHash(value = "") {
  return crypto.createHash("sha256").update(canonicalRedeemCode(value), "utf8").digest("hex");
}

function redeemCodePreview(value = "") {
  const code = canonicalRedeemCode(value);
  if (!code) return "";
  if (code.length <= 8) return code.slice(0, 2) + "..." + code.slice(-2);
  if (code.length <= 14) return code.slice(0, 4) + "..." + code.slice(-3);
  return code.slice(0, 7) + "..." + code.slice(-6);
}

function secureRedeemCode(prefix) {
  const bytes = crypto.randomBytes(REDEEM_CODE_RANDOM_LENGTH);
  let body = "";
  for (const byte of bytes) body += REDEEM_CODE_ALPHABET[byte & 31];
  return `${prefix}-${body.match(/.{1,4}/g).join("-")}`;
}

function secureHashEqual(left, right) {
  if (!/^[a-f0-9]{64}$/i.test(String(left || "")) || !/^[a-f0-9]{64}$/i.test(String(right || ""))) return false;
  return crypto.timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

export function membershipFiles(dataDir) {
  return {
    benefits: join(dataDir, "membership-benefits.json"),
    usage: join(dataDir, "membership-usage.json"),
    creditLedger: join(dataDir, "credit-ledger.json"),
    redeemCodes: join(dataDir, "redeem-codes.json"),
    redeemRecords: join(dataDir, "redeem-records.json"),
  };
}

export function recordLedgerOnce(dataDir, { userId, jobId, chargeType = "main", type = "debit", amount = 0, reason = "", idempotencyKey = "", meta = {} }) {
  const file = membershipFiles(dataDir).creditLedger;
  const rows = readJson(file, []);
  const dedupeKey = [jobId || "manual", chargeType].join(":");
  const existing = rows.find(r => r.dedupeKey === dedupeKey);
  if (existing) return { entry: existing, reused: true };
  const entry = {
    id: "ledger_" + Date.now().toString(36) + "_" + crypto.randomBytes(4).toString("hex"),
    userId,
    jobId: jobId || "",
    chargeType,
    type,
    amount,
    reason,
    idempotencyKey,
    dedupeKey,
    meta,
    createdAt: new Date().toISOString(),
  };
  rows.unshift(entry);
  writeJson(file, rows.slice(0, 10000));
  return { entry, reused: false };
}

export function loadBenefits(dataDir) {
  const files = membershipFiles(dataDir);
  const current = readJson(files.benefits, null);
  if (!current) {
    writeJson(files.benefits, DEFAULT_MEMBERSHIP_BENEFITS);
    return structuredClone(DEFAULT_MEMBERSHIP_BENEFITS);
  }
  const merged = mergeBenefits(current);
  const cleaned = stripRetiredWorkflows(merged);
  const hasRetiredVideoFeature = current.features?.videoRecommend !== undefined
    || TIERS.some(tier => current.tiers?.[tier]?.features?.videoRecommend !== undefined);
  if (hasRetiredVideoFeature || cleaned.stripped) writeJson(files.benefits, cleaned.value);
  return cleaned.value;
}

export function saveBenefits(dataDir, benefits) {
  const merged = stripRetiredWorkflows(mergeBenefits(benefits || {})).value;
  writeJson(membershipFiles(dataDir).benefits, merged);
  return merged;
}

// 从合并后的权益配置中移除已退休且无任何非零配置的权益键（配置清理，不动历史账单/用户记录）。
function stripRetiredWorkflows(benefits) {
  let stripped = false;
  for (const key of RETIRED_WORKFLOW_KEYS) {
    const hasValue = TIERS.some(tier => {
      const tierBenefits = benefits.tiers?.[tier];
      return Number(tierBenefits?.dailyFree?.[key] || 0) > 0 || Number(tierBenefits?.monthlyFree?.[key] || 0) > 0;
    });
    if (hasValue) continue;
    if (benefits.workflows && Object.prototype.hasOwnProperty.call(benefits.workflows, key)) {
      delete benefits.workflows[key];
      stripped = true;
    }
    for (const tier of TIERS) {
      const tierBenefits = benefits.tiers?.[tier];
      if (tierBenefits?.dailyFree) delete tierBenefits.dailyFree[key];
      if (tierBenefits?.monthlyFree) delete tierBenefits.monthlyFree[key];
    }
  }
  return { value: benefits, stripped };
}

function mergeBenefits(input) {
  const merged = structuredClone(DEFAULT_MEMBERSHIP_BENEFITS);
  merged.version = Number(input.version || merged.version);
  merged.planUploadMb = Object.fromEntries(Object.entries({
    ...merged.planUploadMb,
    ...(input.planUploadMb && typeof input.planUploadMb === "object" && !Array.isArray(input.planUploadMb) ? input.planUploadMb : {}),
  }).map(([planId, limit]) => [planId, clampInt(limit, 1, 4096)]));
  const legacyCheckin = input.checkin && typeof input.checkin === "object" ? input.checkin : {};
  const nestedCheckin = input.checkinByTier && typeof input.checkinByTier === "object" ? input.checkinByTier : {};
  for (const tier of TIERS) {
    const src = nestedCheckin[tier] && typeof nestedCheckin[tier] === "object" ? nestedCheckin[tier] : legacyCheckin;
    merged.checkinByTier[tier] = normalizeCheckin(src, merged.checkinByTier[tier]);
  }
  const channelInput = input.channelDailyFree && typeof input.channelDailyFree === "object" ? input.channelDailyFree : {};
  const hasNestedChannelQuotas = TIERS.some(tier => channelInput[tier] && typeof channelInput[tier] === "object");
  for (const tier of TIERS) {
    const src = hasNestedChannelQuotas ? channelInput[tier] : channelInput;
    merged.channelDailyFree[tier] = normalizeQuotaMap(src);
  }
  merged.features = { ...merged.features, ...(input.features || {}) };
  delete merged.features.videoRecommend;
  merged.workflows = { ...merged.workflows, ...(input.workflows || {}) };
  for (const tier of TIERS) {
    const src = input.tiers?.[tier] || (tier === "member" ? input.tiers?.free : null) || {};
    merged.tiers[tier] = {
      ...merged.tiers[tier],
      ...src,
      dailyFree: { ...merged.tiers[tier].dailyFree, ...(src.dailyFree || {}) },
      monthlyFree: { ...merged.tiers[tier].monthlyFree, ...(src.monthlyFree || {}) },
      features: { ...merged.tiers[tier].features, ...(src.features || {}) },
      discountRate: 100,
      maxConcurrentJobs: clampInt(src.maxConcurrentJobs ?? merged.tiers[tier].maxConcurrentJobs, 1, 99),
      maxUploadMb: clampInt(src.maxUploadMb ?? merged.tiers[tier].maxUploadMb, 1, 4096),
    };
    delete merged.tiers[tier].features.videoRecommend;
  }
  merged.tiers.member.features = { ...merged.tiers.free.features };
  merged.tiers.member.maxConcurrentJobs = merged.tiers.free.maxConcurrentJobs;
  merged.tiers.member.maxUploadMb = merged.tiers.free.maxUploadMb;
  return merged;
}

function normalizeCheckin(input, fallback) {
  const src = input && typeof input === "object" ? input : {};
  const base = Array.isArray(src.base)
    ? src.base.map(value => clampInt(value, 0, 999999)).slice(0, 30)
    : fallback.base;
  return {
    ...fallback,
    ...src,
    firstReward: clampInt(src.firstReward ?? fallback.firstReward, 0, 999999),
    base: base.length ? base : [...fallback.base],
    day7: clampInt(src.day7 ?? fallback.day7, 0, 999999),
    day7Bonus: clampInt(src.day7Bonus ?? fallback.day7Bonus, 0, 999999),
    resetAfter: clampInt(src.resetAfter ?? fallback.resetAfter, 1, 30),
  };
}

function normalizeQuotaMap(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input)
      .filter(([, value]) => typeof value !== "object")
      .map(([id, value]) => [id, clampInt(value, 0, 999999)]),
  );
}

function clampInt(value, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function todayKey(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function monthKey(date = new Date()) {
  return todayKey(date).slice(0, 7);
}

function workflowQuotaPeriod(effective, workflowId) {
  const monthlyTotal = Number(effective.monthlyFree?.[workflowId] || 0);
  if (monthlyTotal > 0) return { period: "monthly", periodKey: monthKey(), total: monthlyTotal };
  return { period: "daily", periodKey: todayKey(), total: Number(effective.dailyFree?.[workflowId] || 0) };
}

export function resolveTier(user) {
  const membership = user?.membership;
  if (membership && typeof membership === "object") {
    const status = String(membership.status || "active").toLowerCase();
    const expiresAt = membership.expiresAt ? new Date(membership.expiresAt).getTime() : null;
    if (["disabled", "inactive", "expired", "cancelled"].includes(status)) return "free";
    if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) return "free";
    if (["member", "silver", "gold", "diamond"].includes(String(membership.tier || "").toLowerCase())) return "member";
    return "free";
  }
  const roles = Array.isArray(user?.roles) ? user.roles.map(role => String(role).toLowerCase()) : [];
  return roles.some(role => ["member", "silver", "gold", "diamond"].includes(role)) ? "member" : "free";
}

export function effectiveMembership(user, benefits) {
  const tier = resolveTier(user);
  const tierBenefits = benefits.tiers[tier] || benefits.tiers.free;
  const activeMembership = tier === "member" && user?.membership && typeof user.membership === "object"
    ? user.membership
    : null;
  const planUploadMb = activeMembership?.planId
    ? Number(benefits.planUploadMb?.[activeMembership.planId])
    : NaN;
  const bonus = user?.quotaBonus || {};
  const dailyFree = {};
  const monthlyFree = {};
  const workflowKeys = new Set(Object.keys(benefits.workflows || {}));
  for (const key of Object.keys(bonus)) {
    if (RETIRED_WORKFLOW_SET.has(key)) workflowKeys.add(key);
  }
  for (const workflow of workflowKeys) {
    if (!isActiveWorkflow(workflow, tierBenefits, bonus)) continue;
    const monthlyBase = tierBenefits.monthlyFree?.[workflow] || 0;
    const bonusValue = bonus[workflow] || 0;
    dailyFree[workflow] = clampInt((tierBenefits.dailyFree?.[workflow] || 0) + (monthlyBase ? 0 : bonusValue), 0, 999999);
    monthlyFree[workflow] = clampInt(monthlyBase + (monthlyBase ? bonusValue : 0), 0, 999999);
  }
  const configuredChannels = benefits.channelDailyFree?.[tier] || {};
  const channelIds = new Set(Object.keys(configuredChannels));
  for (const key of Object.keys(bonus)) {
    if (key.startsWith("channel:") && key.length > 8) channelIds.add(key.slice(8));
  }
  for (const channelId of channelIds) {
    const workflowId = `channel:${channelId}`;
    dailyFree[workflowId] = clampInt(Number(configuredChannels[channelId] || 0) + Number(bonus[workflowId] || 0), 0, 999999);
    monthlyFree[workflowId] = 0;
  }
  return {
    tier,
    label: activeMembership?.label || tierBenefits.label || (tier === "member" ? "会员" : "普通用户"),
    planId: activeMembership?.planId || null,
    expiresAt: tier === "member" ? user?.membership?.expiresAt || null : null,
    status: tier === "member" ? user?.membership?.status || "active" : "active",
    discountRate: 100,
    features: Object.fromEntries(Object.keys(benefits.features || {}).map(key => [key, true])),
    legacyFeatures: Array.isArray(user?.features) ? user.features : [],
    dailyFree,
    monthlyFree,
    maxConcurrentJobs: activeMembership?.maxConcurrentJobs
      ? clampInt(activeMembership.maxConcurrentJobs, 1, 99)
      : tierBenefits.maxConcurrentJobs,
    maxUploadMb: Number.isFinite(planUploadMb) && planUploadMb > 0
      ? clampInt(planUploadMb, 1, 4096)
      : tierBenefits.maxUploadMb,
  };
}

export function getQuotaSnapshot(dataDir, user, workflowId) {
  const benefits = loadBenefits(dataDir);
  const effective = effectiveMembership(user, benefits);
  const usage = readJson(membershipFiles(dataDir).usage, {});
  const quota = workflowQuotaPeriod(effective, workflowId);
  const used = Number(usage?.[user.id]?.[quota.periodKey]?.[workflowId] || 0);
  return { workflowId, period: quota.period, date: quota.periodKey, periodKey: quota.periodKey, used, total: quota.total, remaining: Math.max(0, quota.total - used), membership: effective };
}

export function getModelQuotaSnapshot(dataDir, user, modelId, resolutionKey) {
  const model = String(modelId || "").trim();
  const resolution = String(resolutionKey || "").trim().toUpperCase();
  const genericWorkflowId = `channel:${model}`;
  if (["1K", "2K", "4K"].includes(resolution)) {
    const specific = getQuotaSnapshot(dataDir, user, `${genericWorkflowId}:${resolution}`);
    if (specific.total > 0) return { ...specific, source: "resolution" };
  }
  return { ...getQuotaSnapshot(dataDir, user, genericWorkflowId), source: "legacy" };
}

export function consumeFreeQuota(dataDir, user, workflowId, idempotencyKey = "", requestedCount = 1) {
  const files = membershipFiles(dataDir);
  const benefits = loadBenefits(dataDir);
  const effective = effectiveMembership(user, benefits);
  const quota = workflowQuotaPeriod(effective, workflowId);
  const total = quota.total;
  const date = quota.periodKey;
  const usage = readJson(files.usage, {});
  usage[user.id] ||= {};
  usage[user.id][date] ||= {};
  usage._dedupe ||= {};
  const dedupeKey = [user.id, date, workflowId, idempotencyKey].join(":");
  const used = Number(usage[user.id][date][workflowId] || 0);
  const count = clampInt(requestedCount, 1, 999999);
  if (idempotencyKey && usage._dedupe[dedupeKey]) {
    const consumedCount = Number(usage._dedupe[dedupeKey]?.count || 1);
    return { consumed: false, consumedCount, reused: true, used, total, remaining: Math.max(0, total - used), workflowId, date, period: quota.period, periodKey: date, membership: effective };
  }
  if (used >= total) return { consumed: false, reused: false, used, total, remaining: 0, workflowId, date, period: quota.period, periodKey: date, membership: effective };
  const consumedCount = Math.min(count, Math.max(0, total - used));
  usage[user.id][date][workflowId] = used + consumedCount;
  if (idempotencyKey) usage._dedupe[dedupeKey] = { createdAt: new Date().toISOString(), count: consumedCount };
  writeJson(files.usage, usage);
  return { consumed: consumedCount > 0, consumedCount, reused: false, used: used + consumedCount, total, remaining: Math.max(0, total - used - consumedCount), workflowId, date, period: quota.period, periodKey: date, membership: effective };
}

export function releaseFreeQuota(dataDir, userId, workflowId, idempotencyKey, date = todayKey()) {
  const key = String(idempotencyKey || "").trim();
  if (!key) return { released: false, reason: "missing_idempotency_key" };

  const files = membershipFiles(dataDir);
  const usage = readJson(files.usage, {});
  const dedupeKey = [userId, date, workflowId, key].join(":");
  if (!usage._dedupe?.[dedupeKey]) return { released: false, reason: "not_reserved" };

  const used = Number(usage?.[userId]?.[date]?.[workflowId] || 0);
  const count = Number(usage._dedupe[dedupeKey]?.count || 1);
  if (used > 0) usage[userId][date][workflowId] = Math.max(0, used - count);
  delete usage._dedupe[dedupeKey];
  writeJson(files.usage, usage);
  return { released: true, count, used: Math.max(0, used - count), workflowId, date };
}

export function listRedeemCodes(dataDir) {
  const file = membershipFiles(dataDir).redeemCodes;
  const rows = readJson(file, []);
  let changed = false;
  const migrated = rows.map(item => {
    const rawCode = canonicalRedeemCode(item.code || "");
    if (!rawCode && item.codeHash) return item;
    if (!rawCode) return item;
    changed = true;
    const next = {
      ...item,
      codeHash: item.codeHash || redeemCodeHash(rawCode),
      codePreview: item.codePreview || redeemCodePreview(rawCode),
      codeFormat: item.codeFormat || "legacy-hash",
    };
    delete next.code;
    return next;
  });
  if (changed) writeJson(file, migrated);
  return migrated;
}

export function listRedeemRecords(dataDir) {
  const file = membershipFiles(dataDir).redeemRecords;
  const rows = readJson(file, []);
  let changed = false;
  const migrated = rows.map(item => {
    if (!item.code) return item;
    changed = true;
    const next = { ...item, codePreview: item.codePreview || redeemCodePreview(item.code) };
    delete next.code;
    return next;
  });
  if (changed) writeJson(file, migrated);
  return migrated;
}

export function redeemCodeMatchesQuery(item, query) {
  const text = String(query || "").trim();
  if (!text) return true;
  const normalized = text.toUpperCase();
  if (String(item.note || "").toUpperCase().includes(normalized)) return true;
  if (String(item.codePreview || "").toUpperCase().includes(normalized)) return true;
  if (String(item.id || "").toUpperCase().includes(normalized)) return true;
  return secureHashEqual(item.codeHash, redeemCodeHash(text));
}

export function generateRedeemCodes(dataDir, payload, adminId) {
  const files = membershipFiles(dataDir);
  const codes = listRedeemCodes(dataDir);
  const count = clampInt(payload.count || 1, 1, 500);
  const prefix = String(payload.prefix || "WX").replace(/[^A-Za-z0-9]/g, "").slice(0, 12).toUpperCase() || "WX";
  const grant = normalizeGrant(payload.grant || payload);
  const now = new Date().toISOString();
  const created = [];
  const knownHashes = new Set(codes.map(item => item.codeHash).filter(Boolean));
  for (let i = 0; i < count; i += 1) {
    let code = "";
    let codeHash = "";
    do {
      code = secureRedeemCode(prefix);
      codeHash = redeemCodeHash(code);
    } while (knownHashes.has(codeHash));
    knownHashes.add(codeHash);
    const item = {
      id: "redeem_" + Date.now().toString(36) + "_" + crypto.randomBytes(4).toString("hex"),
      codeHash,
      codePreview: redeemCodePreview(code),
      codeFormat: "v2-140bit",
      status: "active",
      grant,
      campaignId: String(payload.campaignId || ""),
      templateId: String(payload.templateId || ""),
      templateVersion: clampInt(payload.templateVersion || 0, 0, 999999),
      allowedEntrypoints: Array.isArray(payload.allowedEntrypoints)
        ? [...new Set(payload.allowedEntrypoints.map(value => String(value).toLowerCase()).filter(Boolean))]
        : [],
      maxRedemptions: clampInt(payload.maxRedemptions || 1, 1, 999999),
      redeemedCount: 0,
      boundUserId: payload.boundUserId || "",
      expiresAt: payload.expiresAt || null,
      note: payload.note || "",
      skuCode: String(payload.skuCode || "").trim().slice(0, 100),
      skuType: String(payload.skuType || "").trim().slice(0, 40),
      salePriceFen: clampInt(payload.salePriceFen || 0, 0, 1000000000),
      commissionable: payload.commissionable === true,
      createdBy: adminId || "",
      createdAt: now,
    };
    codes.unshift(item);
    created.push({ ...item, code });
  }
  writeJson(files.redeemCodes, codes);
  return created;
}

function normalizeGrant(input) {
  const requestedTier = String(input.membershipTier || "").toLowerCase();
  return {
    credits: clampInt(input.credits || 0, 0, 99999999),
    membershipTier: ["member", "silver", "gold", "diamond"].includes(requestedTier) ? "member" : "",
    membershipDays: clampInt(input.membershipDays || 0, 0, 36500),
    features: [],
    quotaBonus: typeof input.quotaBonus === "object" && input.quotaBonus ? input.quotaBonus : {},
    timesCard: input.timesCard && typeof input.timesCard === "object"
      ? {
          skuCode: String(input.timesCard.skuCode || "times_card").trim().slice(0, 80),
          count: clampInt(input.timesCard.count || 0, 0, 999999),
          validDays: clampInt(input.timesCard.validDays || 60, 1, 3650),
          modelIds: Array.isArray(input.timesCard.modelIds) ? input.timesCard.modelIds.map(String).filter(Boolean).slice(0, 50) : ["image2"],
          resolutionKeys: Array.isArray(input.timesCard.resolutionKeys) ? input.timesCard.resolutionKeys.map(String).filter(Boolean).slice(0, 10) : ["1K"],
          maxDurationSeconds: clampInt(input.timesCard.maxDurationSeconds || input.timesCard.durationSeconds, 0, 3600),
        }
      : null,
  };
}

export function disableRedeemCode(dataDir, id, adminId) {
  const files = membershipFiles(dataDir);
  const codes = listRedeemCodes(dataDir);
  const requestedHash = redeemCodeHash(id);
  const idx = codes.findIndex(c => c.id === id || secureHashEqual(c.codeHash, requestedHash));
  if (idx < 0) return null;
  codes[idx] = { ...codes[idx], status: "disabled", disabledBy: adminId || "", disabledAt: new Date().toISOString() };
  writeJson(files.redeemCodes, codes);
  return codes[idx];
}

export function redeemCode(dataDir, rawCode, user, adminUsers, context = {}) {
  const files = membershipFiles(dataDir);
  const codeText = canonicalRedeemCode(rawCode);
  if (!codeText) return { ok: false, status: 400, error: "请输入卡密" };
  const codes = listRedeemCodes(dataDir);
  const records = listRedeemRecords(dataDir);
  const requestedHash = redeemCodeHash(codeText);
  const idx = codes.findIndex(c => secureHashEqual(c.codeHash, requestedHash));
  if (idx < 0) return { ok: false, status: 404, error: "卡密不存在" };
  const item = codes[idx];
  const entrypoint = String(context.entrypoint || "web").trim().toLowerCase() || "web";
  const campaigns = readJson(join(dataDir, "voucher-campaigns.json"), []);
  const campaign = item.campaignId ? campaigns.find(row => row.id === item.campaignId) : null;
  if (campaign?.status === "paused") return { ok: false, status: 400, error: "该卡密批次已暂停" };
  if (campaign?.status === "disabled") return { ok: false, status: 400, error: "该卡密批次已停用" };
  const allowedEntrypoints = Array.isArray(item.allowedEntrypoints) && item.allowedEntrypoints.length
    ? item.allowedEntrypoints
    : (Array.isArray(campaign?.allowedEntrypoints) && campaign.allowedEntrypoints.length ? campaign.allowedEntrypoints : ["web"]);
  if (!allowedEntrypoints.includes(entrypoint)) return { ok: false, status: 403, error: "该卡密不支持当前兑换入口" };
  const existing = records.find(r => r.codeId === item.id && r.userId === user.id);
  if (existing) return { ok: true, reused: true, grantApplied: false, record: existing, code: sanitizeCode(item), user: adminUsers.findById(user.id) };
  if (item.status !== "active") return { ok: false, status: 400, error: "卡密已停用" };
  if (item.expiresAt && new Date(item.expiresAt).getTime() <= Date.now()) return { ok: false, status: 400, error: "卡密已过期" };
  if (item.boundUserId && item.boundUserId !== user.id) return { ok: false, status: 403, error: "卡密不属于当前用户" };
  if ((item.redeemedCount || 0) >= (item.maxRedemptions || 1)) return { ok: false, status: 400, error: "卡密已被兑换完" };

  const current = adminUsers.findById(user.id, { decryptFields: ["email"] });
  if (!current) return { ok: false, status: 404, error: "用户不存在" };
  const grant = normalizeGrant(item.grant || {});
  const appliedGrantIds = Array.isArray(current.redeemGrantIds) ? current.redeemGrantIds : [];
  const alreadyGranted = appliedGrantIds.includes(item.id);
  const updates = {};
  if (!alreadyGranted && grant.credits > 0) updates.credits = (current.credits || 0) + grant.credits;
  if (!alreadyGranted && grant.quotaBonus && Object.keys(grant.quotaBonus).length) {
    const bonus = { ...(current.quotaBonus || {}) };
    for (const [workflow, value] of Object.entries(grant.quotaBonus)) {
      bonus[workflow] = clampInt((bonus[workflow] || 0) + value, 0, 999999);
    }
    updates.quotaBonus = bonus;
  }
  if (!alreadyGranted && grant.membershipTier === "member") {
    const currentExpiry = current.membership?.expiresAt ? new Date(current.membership.expiresAt).getTime() : 0;
    const startAt = Math.max(Date.now(), Number.isFinite(currentExpiry) ? currentExpiry : 0);
    const expiresAt = grant.membershipDays > 0
      ? new Date(startAt + grant.membershipDays * 86400000).toISOString()
      : null;
    const roles = new Set((Array.isArray(current.roles) ? current.roles : ["user"])
      .filter(role => !["member", "silver", "gold", "diamond"].includes(String(role).toLowerCase())));
    roles.add("member");
    updates.roles = [...roles];
    updates.membership = { tier: "member", status: "active", expiresAt, updatedAt: new Date().toISOString() };
  }
  if (!alreadyGranted && grant.timesCard?.count > 0) {
    grantTimesCardLot(dataDir, user.id, {
      ...grant.timesCard,
      sourceId: item.id,
      purchasedAt: new Date().toISOString(),
    });
  }
  if (!alreadyGranted) {
    updates.redeemGrantIds = [...appliedGrantIds, item.id].slice(-1000);
    adminUsers.update(user.id, updates);
  }
  codes[idx] = { ...item, redeemedCount: (item.redeemedCount || 0) + 1, lastRedeemedAt: new Date().toISOString() };
  const record = {
    id: "redeem_record_" + Date.now().toString(36) + "_" + crypto.randomBytes(4).toString("hex"),
    codeId: item.id,
    codePreview: item.codePreview,
    userId: user.id,
    campaignId: item.campaignId || "",
    entrypoint,
    clientId: String(context.clientId || "").slice(0, 120),
    requestId: String(context.requestId || "").slice(0, 120),
    grant,
    skuCode: String(item.skuCode || campaign?.skuCode || ""),
    skuType: String(item.skuType || campaign?.skuType || ""),
    salePriceFen: clampInt(item.salePriceFen || campaign?.salePriceFen || 0, 0, 1000000000),
    commissionable: item.commissionable === true || campaign?.commissionable === true,
    createdAt: new Date().toISOString(),
  };
  records.unshift(record);
  writeJson(files.redeemCodes, codes);
  writeJson(files.redeemRecords, records.slice(0, 10000));
  return { ok: true, reused: false, grantApplied: !alreadyGranted, record, code: sanitizeCode(codes[idx]), user: adminUsers.findById(user.id, { decryptFields: ["email"] }) };
}

export function sanitizeCode(item, { revealCode = false } = {}) {
  const { codeHash, code, ...safe } = item || {};
  return {
    ...safe,
    codePreview: safe.codePreview || redeemCodePreview(code),
    ...(revealCode && code ? { code } : {}),
  };
}
