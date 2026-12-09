import crypto from "node:crypto";
import fs from "node:fs";
import { dirname, join } from "node:path";

const PROFILE_STATUSES = new Set(["pending", "active", "suspended", "rejected"]);
const WITHDRAWAL_STATUSES = new Set(["pending", "approved", "rejected", "paid"]);
const SKU_TYPES = new Set(["trial_pass", "membership", "points_pack", "times_card"]);

export const DEFAULT_AFFILIATE_CONFIG = Object.freeze({
  enabled: true,
  levels: 1,
  l2Enabled: false,
  selfPurchaseCommission: false,
  basis: "actual_paid",
  freezeDays: 7,
  minWithdrawalFen: 1000,
  rates: {
    trial_pass: 2000,
    membership: 2500,
    points_pack: 2000,
    times_card: 3000,
  },
});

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

function safeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
}

function clampInt(value, min, max) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(max, Math.max(min, parsed));
}

function isoNow() {
  return new Date().toISOString();
}

export function affiliateFiles(dataDir) {
  return {
    config: join(dataDir, "affiliate-config.json"),
    profiles: join(dataDir, "affiliate-profiles.json"),
    commissions: join(dataDir, "affiliate-commissions.json"),
    withdrawals: join(dataDir, "affiliate-withdrawals.json"),
    events: join(dataDir, "affiliate-events.json"),
  };
}

export function normalizeAffiliateConfig(input = {}) {
  const rates = input.rates && typeof input.rates === "object" ? input.rates : {};
  return {
    enabled: input.enabled !== false,
    levels: 1,
    l2Enabled: false,
    selfPurchaseCommission: false,
    basis: "actual_paid",
    freezeDays: clampInt(input.freezeDays ?? DEFAULT_AFFILIATE_CONFIG.freezeDays, 0, 180),
    minWithdrawalFen: clampInt(input.minWithdrawalFen ?? DEFAULT_AFFILIATE_CONFIG.minWithdrawalFen, 1, 100000000),
    rates: Object.fromEntries([...SKU_TYPES].map(key => [
      key,
      clampInt(rates[key] ?? DEFAULT_AFFILIATE_CONFIG.rates[key], 0, 10000),
    ])),
  };
}

export function getAffiliateConfig(dataDir) {
  return normalizeAffiliateConfig(readJson(affiliateFiles(dataDir).config, DEFAULT_AFFILIATE_CONFIG));
}

export function saveAffiliateConfig(dataDir, input = {}) {
  const config = normalizeAffiliateConfig(input);
  writeJson(affiliateFiles(dataDir).config, config);
  return config;
}

export function getAffiliateProfile(dataDir, userId) {
  return readJson(affiliateFiles(dataDir).profiles, []).find(row => row.userId === userId) || null;
}

export function upsertAffiliateProfile(dataDir, userId, input = {}, adminId = "") {
  const file = affiliateFiles(dataDir).profiles;
  const rows = readJson(file, []);
  const index = rows.findIndex(row => row.userId === userId);
  const existing = index >= 0 ? rows[index] : null;
  const status = PROFILE_STATUSES.has(String(input.status || "").toLowerCase())
    ? String(input.status).toLowerCase()
    : (existing?.status || "pending");
  const now = isoNow();
  const profile = {
    id: existing?.id || safeId("affiliate_profile"),
    userId,
    status,
    displayName: String(input.displayName ?? existing?.displayName ?? "").trim().slice(0, 80),
    channelNote: String(input.channelNote ?? existing?.channelNote ?? "").trim().slice(0, 240),
    appliedAt: existing?.appliedAt || input.appliedAt || now,
    approvedAt: status === "active" ? (existing?.approvedAt || now) : (existing?.approvedAt || null),
    approvedBy: status === "active" ? (adminId || existing?.approvedBy || "") : (existing?.approvedBy || ""),
    updatedAt: now,
  };
  if (index >= 0) rows[index] = profile;
  else rows.unshift(profile);
  writeJson(file, rows);
  return profile;
}

export function applyForAffiliate(dataDir, userId, input = {}) {
  const existing = getAffiliateProfile(dataDir, userId);
  if (existing?.status === "active") return existing;
  return upsertAffiliateProfile(dataDir, userId, {
    ...input,
    status: existing?.status === "suspended" ? "suspended" : "pending",
  });
}

function materializeReleasedCommissions(dataDir) {
  const file = affiliateFiles(dataDir).commissions;
  const rows = readJson(file, []);
  const now = Date.now();
  let changed = false;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row.status === "frozen" && new Date(row.availableAt || 0).getTime() <= now) {
      rows[index] = { ...row, status: "available", releasedAt: isoNow() };
      changed = true;
    }
  }
  if (changed) writeJson(file, rows);
  return rows;
}

export function affiliateWalletSummary(dataDir, affiliateId) {
  const commissions = materializeReleasedCommissions(dataDir).filter(row => row.affiliateId === affiliateId);
  const withdrawals = readJson(affiliateFiles(dataDir).withdrawals, []).filter(row => row.affiliateId === affiliateId);
  const earnedFen = commissions.filter(row => row.status !== "reversed").reduce((sum, row) => sum + Number(row.amountFen || 0), 0);
  const frozenFen = commissions.filter(row => row.status === "frozen").reduce((sum, row) => sum + Number(row.amountFen || 0), 0);
  const releasedFen = commissions.filter(row => row.status === "available").reduce((sum, row) => sum + Number(row.amountFen || 0), 0);
  const reservedFen = withdrawals
    .filter(row => ["pending", "approved", "paid"].includes(row.status))
    .reduce((sum, row) => sum + Number(row.amountFen || 0), 0);
  const paidFen = withdrawals.filter(row => row.status === "paid").reduce((sum, row) => sum + Number(row.amountFen || 0), 0);
  const pendingFen = withdrawals.filter(row => ["pending", "approved"].includes(row.status)).reduce((sum, row) => sum + Number(row.amountFen || 0), 0);
  return {
    earnedFen,
    frozenFen,
    availableFen: Math.max(0, releasedFen - reservedFen),
    pendingWithdrawalFen: pendingFen,
    paidFen,
  };
}

function maskEmail(email) {
  const [name = "", domain = ""] = String(email || "").split("@");
  if (!domain) return "用户";
  return `${name.slice(0, 2)}***@${domain}`;
}

export function affiliateDashboard(dataDir, userId, users, { origin = "" } = {}) {
  const profile = getAffiliateProfile(dataDir, userId);
  const user = users.findById(userId, { decryptFields: ["email"] });
  if (!user) return null;
  const config = getAffiliateConfig(dataDir);
  const active = profile?.status === "active" && Array.isArray(user.roles) && user.roles.includes("affiliate");
  const code = String(user.inviteCode || "").toUpperCase();
  const normalizedOrigin = String(origin || "").replace(/\/$/, "");
  const commissions = active
    ? materializeReleasedCommissions(dataDir).filter(row => row.affiliateId === userId).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    : [];
  const referrals = active
    ? users.find(row => row.invitedBy === userId, { decryptFields: ["email"] })
    : [];
  const withdrawals = active
    ? readJson(affiliateFiles(dataDir).withdrawals, []).filter(row => row.affiliateId === userId).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    : [];
  return {
    eligible: active,
    profile: profile ? {
      status: profile.status,
      displayName: profile.displayName,
      channelNote: profile.channelNote,
      appliedAt: profile.appliedAt,
      approvedAt: profile.approvedAt,
    } : { status: "none" },
    link: active && code ? `${normalizedOrigin}/?ref=${encodeURIComponent(code)}` : "",
    code: active ? code : "",
    wallet: active ? affiliateWalletSummary(dataDir, userId) : null,
    rates: active ? config.rates : null,
    freezeDays: active ? config.freezeDays : null,
    minWithdrawalFen: active ? config.minWithdrawalFen : null,
    team: active ? {
      directCount: referrals.length,
      recent: referrals.slice(0, 20).map(row => ({
        id: row.id,
        name: String(row.name || "用户").slice(0, 40),
        email: maskEmail(row.email),
        joinedAt: row.createdAt || null,
      })),
    } : null,
    commissions: commissions.slice(0, 100).map(row => ({
      id: row.id,
      eventId: row.eventId,
      source: row.source,
      skuCode: row.skuCode,
      skuType: row.skuType,
      paidFen: row.paidFen,
      amountFen: row.amountFen,
      rateBp: row.rateBp,
      status: row.status,
      availableAt: row.availableAt,
      buyerLabel: row.buyerLabel,
      createdAt: row.createdAt,
    })),
    withdrawals: withdrawals.slice(0, 100).map(row => ({
      id: row.id,
      amountFen: row.amountFen,
      status: row.status,
      note: row.note || "",
      createdAt: row.createdAt,
      reviewedAt: row.reviewedAt || null,
      paidAt: row.paidAt || null,
    })),
  };
}

export function ingestAffiliateCommerceEvent(dataDir, input, users) {
  const files = affiliateFiles(dataDir);
  const eventId = String(input.eventId || "").trim().slice(0, 160);
  if (!eventId) throw new Error("eventId 不能为空");
  const events = readJson(files.events, []);
  const existing = events.find(row => row.eventId === eventId);
  if (existing) {
    const commission = readJson(files.commissions, []).find(row => row.eventId === eventId) || null;
    return { reused: true, event: existing, commission };
  }

  const config = getAffiliateConfig(dataDir);
  const buyerId = String(input.buyerId || "");
  const buyer = users.findById(buyerId, { decryptFields: ["email"] });
  if (!buyer) throw new Error("成交用户不存在");
  const affiliateId = String(input.affiliateId || buyer.invitedBy || "");
  const profile = affiliateId ? getAffiliateProfile(dataDir, affiliateId) : null;
  const affiliateUser = affiliateId ? users.findById(affiliateId) : null;
  const skuType = SKU_TYPES.has(String(input.skuType || "")) ? String(input.skuType) : "";
  const paidFen = clampInt(input.paidFen, 0, 1000000000);
  const commissionable = input.commissionable !== false && Boolean(skuType) && paidFen > 0;
  let skipReason = "";
  if (!config.enabled) skipReason = "affiliate_disabled";
  else if (!affiliateId) skipReason = "no_attribution";
  else if (affiliateId === buyerId) skipReason = "self_purchase";
  else if (profile?.status !== "active" || !affiliateUser?.roles?.includes("affiliate")) skipReason = "affiliate_inactive";
  else if (!commissionable) skipReason = "not_commissionable";

  const now = isoNow();
  const event = {
    id: safeId("affiliate_event"),
    eventId,
    buyerId,
    affiliateId,
    source: String(input.source || "unknown").slice(0, 40),
    skuCode: String(input.skuCode || "").slice(0, 100),
    skuType,
    paidFen,
    status: skipReason ? "skipped" : "accepted",
    skipReason,
    createdAt: now,
  };
  events.unshift(event);
  writeJson(files.events, events.slice(0, 20000));
  if (skipReason) return { reused: false, event, commission: null };

  const rateBp = clampInt(input.rateBp ?? config.rates[skuType], 0, 10000);
  const amountFen = Math.floor((paidFen * rateBp) / 10000);
  if (amountFen <= 0) return { reused: false, event, commission: null };
  const availableAt = new Date(Date.now() + config.freezeDays * 86400000).toISOString();
  const commission = {
    id: safeId("affiliate_commission"),
    eventId,
    affiliateId,
    buyerId,
    buyerLabel: maskEmail(buyer.email),
    source: event.source,
    skuCode: event.skuCode,
    skuType,
    paidFen,
    rateBp,
    amountFen,
    status: config.freezeDays > 0 ? "frozen" : "available",
    availableAt,
    createdAt: now,
  };
  const commissions = readJson(files.commissions, []);
  commissions.unshift(commission);
  writeJson(files.commissions, commissions.slice(0, 20000));
  return { reused: false, event, commission };
}

export function reverseAffiliateCommerceEvent(dataDir, eventId, adminId = "", reason = "") {
  const file = affiliateFiles(dataDir).commissions;
  const rows = readJson(file, []);
  const index = rows.findIndex(row => row.eventId === eventId);
  if (index < 0) return null;
  if (rows[index].status === "reversed") return rows[index];
  rows[index] = {
    ...rows[index],
    status: "reversed",
    reversedAt: isoNow(),
    reversedBy: adminId,
    reverseReason: String(reason || "").slice(0, 240),
  };
  writeJson(file, rows);
  return rows[index];
}

export function createAffiliateWithdrawal(dataDir, affiliateId, input = {}) {
  const profile = getAffiliateProfile(dataDir, affiliateId);
  if (profile?.status !== "active") throw new Error("代理身份不可用");
  const config = getAffiliateConfig(dataDir);
  const amountFen = clampInt(input.amountFen, 0, 1000000000);
  if (amountFen < config.minWithdrawalFen) throw new Error(`最低提现金额为 ${(config.minWithdrawalFen / 100).toFixed(2)} 元`);
  const wallet = affiliateWalletSummary(dataDir, affiliateId);
  if (amountFen > wallet.availableFen) throw new Error("可提现余额不足");
  const row = {
    id: safeId("affiliate_withdrawal"),
    affiliateId,
    amountFen,
    status: "pending",
    note: String(input.note || "").trim().slice(0, 240),
    createdAt: isoNow(),
  };
  const file = affiliateFiles(dataDir).withdrawals;
  const rows = readJson(file, []);
  rows.unshift(row);
  writeJson(file, rows);
  return row;
}

export function listAffiliateAdminData(dataDir, users) {
  const profiles = readJson(affiliateFiles(dataDir).profiles, []);
  const withdrawals = readJson(affiliateFiles(dataDir).withdrawals, []);
  const commissions = materializeReleasedCommissions(dataDir);
  return {
    config: getAffiliateConfig(dataDir),
    profiles: profiles.map(profile => {
      const user = users.findById(profile.userId, { decryptFields: ["email"] }) || {};
      return {
        ...profile,
        user: { id: profile.userId, name: user.name || "", email: user.email || "", inviteCode: user.inviteCode || "", roles: user.roles || [] },
        wallet: affiliateWalletSummary(dataDir, profile.userId),
      };
    }),
    withdrawals: withdrawals.map(row => {
      const user = users.findById(row.affiliateId, { decryptFields: ["email"] }) || {};
      return { ...row, affiliate: { id: row.affiliateId, name: user.name || "", email: user.email || "" } };
    }),
    commissions: commissions.slice(0, 500),
  };
}

export function reviewAffiliateWithdrawal(dataDir, withdrawalId, status, adminId, note = "") {
  const normalizedStatus = String(status || "").toLowerCase();
  if (!WITHDRAWAL_STATUSES.has(normalizedStatus) || normalizedStatus === "pending") throw new Error("无效的提现状态");
  const file = affiliateFiles(dataDir).withdrawals;
  const rows = readJson(file, []);
  const index = rows.findIndex(row => row.id === withdrawalId);
  if (index < 0) return null;
  const current = rows[index];
  const allowed = current.status === "pending"
    ? ["approved", "rejected"]
    : current.status === "approved" ? ["paid", "rejected"] : [];
  if (!allowed.includes(normalizedStatus)) throw new Error("当前状态不能执行该操作");
  const now = isoNow();
  rows[index] = {
    ...current,
    status: normalizedStatus,
    reviewNote: String(note || "").slice(0, 240),
    reviewedAt: now,
    reviewedBy: adminId,
    ...(normalizedStatus === "paid" ? { paidAt: now } : {}),
  };
  writeJson(file, rows);
  return rows[index];
}
