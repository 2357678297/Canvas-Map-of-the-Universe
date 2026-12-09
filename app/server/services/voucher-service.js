import crypto from "crypto";
import fs from "fs";
import { dirname, join } from "path";
import {
  generateRedeemCodes,
  listRedeemCodes,
  listRedeemRecords,
  membershipFiles,
  sanitizeCode,
} from "./membership-service.js";

export const VOUCHER_ENTRYPOINTS = ["web", "rpa", "agent", "api"];
export const VOUCHER_SKU_TYPES = ["trial_pass", "membership", "points_pack", "times_card"];
export const VOUCHER_TEMPLATE_KINDS = ["points", "times", "mixed"];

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

function clampInt(value, min, max) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, number));
}

function safeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
}

function inferTemplateKind(template = {}) {
  const grant = template.grant || {};
  const hasPoints = Number(grant.credits || 0) > 0;
  const hasTimes = Number(grant.timesCard?.count || 0) > 0;
  const hasOther = grant.membershipTier === "member" || Object.keys(grant.quotaBonus || {}).length > 0;
  if (hasTimes && !hasPoints && !hasOther) return "times";
  if (hasPoints && !hasTimes && !hasOther) return "points";
  return "mixed";
}

function normalizeGrant(input = {}) {
  const tier = String(input.membershipTier || "").toLowerCase();
  const quotaBonus = input.quotaBonus && typeof input.quotaBonus === "object" && !Array.isArray(input.quotaBonus)
    ? Object.fromEntries(Object.entries(input.quotaBonus)
      .map(([key, value]) => [String(key), clampInt(value, 0, 999999)])
      .filter(([, value]) => value > 0))
    : {};
  return {
    credits: clampInt(input.credits, 0, 99999999),
    membershipTier: tier === "member" ? "member" : "",
    membershipDays: tier === "member" ? clampInt(input.membershipDays, 0, 36500) : 0,
    features: [],
    quotaBonus,
    timesCard: input.timesCard && typeof input.timesCard === "object"
      ? {
          skuCode: String(input.timesCard.skuCode || "times_card").trim().slice(0, 80),
          count: clampInt(input.timesCard.count, 0, 999999),
          validDays: clampInt(input.timesCard.validDays || 60, 1, 3650),
          modelIds: Array.isArray(input.timesCard.modelIds) ? input.timesCard.modelIds.map(String).filter(Boolean).slice(0, 50) : ["image2"],
          resolutionKeys: Array.isArray(input.timesCard.resolutionKeys) ? input.timesCard.resolutionKeys.map(String).filter(Boolean).slice(0, 10) : ["1K"],
          maxDurationSeconds: clampInt(input.timesCard.maxDurationSeconds || input.timesCard.durationSeconds, 0, 3600),
        }
      : null,
  };
}

function normalizeEntrypoints(input, fallback = ["web"]) {
  const values = Array.isArray(input) ? input : [];
  const normalized = [...new Set(values.map(value => String(value).toLowerCase()).filter(value => VOUCHER_ENTRYPOINTS.includes(value)))];
  return normalized.length ? normalized : [...fallback];
}

export function voucherFiles(dataDir) {
  return {
    templates: join(dataDir, "voucher-templates.json"),
    campaigns: join(dataDir, "voucher-campaigns.json"),
  };
}

function defaultTemplates() {
  const now = new Date().toISOString();
  return [
    {
      id: "voucher_template_credits",
      kind: "points",
      name: "积分补发",
      description: "售后补偿、活动奖励或人工补发积分",
      status: "active",
      version: 1,
      grant: normalizeGrant({ credits: 100 }),
      createdAt: now,
      updatedAt: now,
      createdBy: "system",
    },
    {
      id: "voucher_template_member_month",
      kind: "mixed",
      name: "会员月卡",
      description: "开通或顺延 30 天会员身份",
      status: "active",
      version: 1,
      grant: normalizeGrant({ membershipTier: "member", membershipDays: 30 }),
      createdAt: now,
      updatedAt: now,
      createdBy: "system",
    },
    {
      id: "voucher_template_quota",
      kind: "times",
      name: "标准出图次数卡",
      description: "仅限后台策略允许的 1K 标准出图",
      status: "active",
      version: 1,
      grant: normalizeGrant({ timesCard: { skuCode: "times_50_1k", count: 50, validDays: 60, modelIds: ["image2"], resolutionKeys: ["1K"] } }),
      createdAt: now,
      updatedAt: now,
      createdBy: "system",
    },
  ];
}

function legacyCampaignKey(code) {
  const stable = JSON.stringify({
    createdAt: code.createdAt || "",
    note: code.note || "",
    grant: code.grant || {},
    expiresAt: code.expiresAt || null,
    boundUserId: code.boundUserId || "",
    maxRedemptions: code.maxRedemptions || 1,
  });
  return crypto.createHash("sha256").update(stable).digest("hex").slice(0, 16);
}

export function ensureVoucherState(dataDir) {
  const files = voucherFiles(dataDir);
  if (!fs.existsSync(files.templates)) writeJson(files.templates, defaultTemplates());
  if (!fs.existsSync(files.campaigns)) writeJson(files.campaigns, []);

  listRedeemCodes(dataDir);
  listRedeemRecords(dataDir);
  const membership = membershipFiles(dataDir);
  const codes = readJson(membership.redeemCodes, []);
  const records = readJson(membership.redeemRecords, []);
  const campaigns = readJson(files.campaigns, []);
  const campaignIds = new Set(campaigns.map(item => item.id));
  const legacyGroups = new Map();

  for (const code of codes) {
    if (code.campaignId) continue;
    const key = legacyCampaignKey(code);
    if (!legacyGroups.has(key)) legacyGroups.set(key, []);
    legacyGroups.get(key).push(code);
  }

  let codesChanged = false;
  let campaignsChanged = false;
  for (const [key, group] of legacyGroups) {
    const first = group[0];
    const campaignId = `voucher_campaign_legacy_${key}`;
    if (!campaignIds.has(campaignId)) {
      const dateLabel = first.createdAt ? String(first.createdAt).slice(0, 10) : "未标记日期";
      campaigns.unshift({
        id: campaignId,
        name: first.note ? `历史批次：${String(first.note).slice(0, 32)}` : `历史卡密 ${dateLabel}`,
        description: "由旧卡密记录自动迁移",
        status: group.some(item => item.status === "active") ? "active" : "disabled",
        templateId: "",
        templateVersion: 0,
        grantSnapshot: normalizeGrant(first.grant || {}),
        allowedEntrypoints: ["web"],
        prefix: String(first.codePreview || "WX").split("...")[0] || "WX",
        maxRedemptions: clampInt(first.maxRedemptions || 1, 1, 999999),
        boundUserId: first.boundUserId || "",
        expiresAt: first.expiresAt || null,
        note: first.note || "",
        legacy: true,
        createdAt: first.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: first.createdBy || "migration",
      });
      campaignIds.add(campaignId);
      campaignsChanged = true;
    }
    for (const code of group) {
      code.campaignId = campaignId;
      code.allowedEntrypoints = ["web"];
      codesChanged = true;
    }
  }

  if (codesChanged) writeJson(membership.redeemCodes, codes);
  if (campaignsChanged) writeJson(files.campaigns, campaigns);

  const codeCampaigns = new Map(codes.map(code => [code.id, code.campaignId || ""]));
  let recordsChanged = false;
  for (const record of records) {
    const campaignId = record.campaignId || codeCampaigns.get(record.codeId) || "";
    if (!record.campaignId && campaignId) {
      record.campaignId = campaignId;
      recordsChanged = true;
    }
    if (!record.entrypoint) {
      record.entrypoint = "web";
      recordsChanged = true;
    }
  }
  if (recordsChanged) writeJson(membership.redeemRecords, records);

  return { templates: readJson(files.templates, []), campaigns: readJson(files.campaigns, []) };
}

export function listVoucherTemplates(dataDir, { includeArchived = true } = {}) {
  const { templates } = ensureVoucherState(dataDir);
  return templates.filter(item => includeArchived || item.status !== "archived");
}

export function saveVoucherTemplate(dataDir, payload, adminId) {
  ensureVoucherState(dataDir);
  const file = voucherFiles(dataDir).templates;
  const templates = readJson(file, []);
  const requestedId = String(payload.id || "").trim();
  const index = requestedId ? templates.findIndex(item => item.id === requestedId) : -1;
  const previous = index >= 0 ? templates[index] : null;
  const name = String(payload.name || previous?.name || "").trim().slice(0, 80);
  if (!name) throw new Error("模板名称不能为空");
  const now = new Date().toISOString();
  const template = {
    id: previous?.id || safeId("voucher_template"),
    kind: VOUCHER_TEMPLATE_KINDS.includes(String(payload.kind))
      ? String(payload.kind)
      : (previous?.kind || inferTemplateKind({ grant: payload.grant || previous?.grant || {} })),
    name,
    description: String(payload.description ?? previous?.description ?? "").trim().slice(0, 240),
    status: ["active", "archived"].includes(String(payload.status)) ? String(payload.status) : (previous?.status || "active"),
    version: previous ? Number(previous.version || 1) + 1 : 1,
    grant: normalizeGrant(payload.grant || previous?.grant || {}),
    createdAt: previous?.createdAt || now,
    updatedAt: now,
    createdBy: previous?.createdBy || adminId || "",
    updatedBy: adminId || "",
  };
  if (index >= 0) templates[index] = template;
  else templates.unshift(template);
  writeJson(file, templates);
  return template;
}

export function listVoucherCampaigns(dataDir, { includeDeleted = false } = {}) {
  const { campaigns } = ensureVoucherState(dataDir);
  const codes = listRedeemCodes(dataDir);
  const records = listRedeemRecords(dataDir);
  return campaigns.filter(campaign => includeDeleted || !campaign.deletedAt).map(campaign => {
    const campaignCodes = codes.filter(code => code.campaignId === campaign.id);
    const campaignRecords = records.filter(record => record.campaignId === campaign.id);
    return {
      ...campaign,
      stats: {
        issued: campaignCodes.length,
        redeemed: campaignCodes.reduce((sum, code) => sum + Number(code.redeemedCount || 0), 0),
        active: campaignCodes.filter(code => code.status === "active").length,
        disabled: campaignCodes.filter(code => code.status === "disabled").length,
        users: new Set(campaignRecords.map(record => record.userId).filter(Boolean)).size,
      },
    };
  });
}

export function createVoucherCampaign(dataDir, payload, adminId) {
  const state = ensureVoucherState(dataDir);
  const template = state.templates.find(item => item.id === payload.templateId && item.status === "active") || null;
  const name = String(payload.name || "").trim().slice(0, 100);
  if (!name) throw new Error("批次名称不能为空");
  const now = new Date().toISOString();
  const skuType = VOUCHER_SKU_TYPES.includes(String(payload.skuType || "").toLowerCase())
    ? String(payload.skuType).toLowerCase()
    : "";
  const campaign = {
    id: safeId("voucher_campaign"),
    name,
    description: String(payload.description || "").trim().slice(0, 240),
    status: "active",
    templateId: template?.id || "",
    templateVersion: Number(template?.version || 0),
    grantSnapshot: normalizeGrant(payload.grant || template?.grant || {}),
    allowedEntrypoints: normalizeEntrypoints(payload.allowedEntrypoints),
    prefix: String(payload.prefix || "WX").replace(/[^A-Za-z0-9]/g, "").slice(0, 12).toUpperCase() || "WX",
    maxRedemptions: clampInt(payload.maxRedemptions || 1, 1, 999999),
    boundUserId: String(payload.boundUserId || "").trim(),
    expiresAt: payload.expiresAt || null,
    note: String(payload.note || "").trim().slice(0, 240),
    skuCode: String(payload.skuCode || "").trim().slice(0, 100),
    skuType,
    salePriceFen: clampInt(payload.salePriceFen, 0, 1000000000),
    commissionable: payload.commissionable === true,
    legacy: false,
    createdAt: now,
    updatedAt: now,
    createdBy: adminId || "",
  };
  const campaigns = readJson(voucherFiles(dataDir).campaigns, []);
  campaigns.unshift(campaign);
  writeJson(voucherFiles(dataDir).campaigns, campaigns);
  const codes = generateVoucherCampaignCodes(dataDir, campaign.id, payload.count || 1, adminId);
  return { campaign: { ...campaign, stats: { issued: codes.length, redeemed: 0, active: codes.length, disabled: 0, users: 0 } }, codes };
}

export function generateVoucherCampaignCodes(dataDir, campaignId, count, adminId) {
  const campaign = listVoucherCampaigns(dataDir).find(item => item.id === campaignId);
  if (!campaign) throw new Error("批次不存在");
  if (campaign.status !== "active") throw new Error("只有启用中的批次可以追加卡密");
  return generateRedeemCodes(dataDir, {
    count,
    prefix: campaign.prefix,
    maxRedemptions: campaign.maxRedemptions,
    boundUserId: campaign.boundUserId,
    expiresAt: campaign.expiresAt,
    note: campaign.note || campaign.name,
    grant: campaign.grantSnapshot,
    campaignId: campaign.id,
    templateId: campaign.templateId,
    templateVersion: campaign.templateVersion,
    allowedEntrypoints: campaign.allowedEntrypoints,
    skuCode: campaign.skuCode,
    skuType: campaign.skuType,
    salePriceFen: campaign.salePriceFen,
    commissionable: campaign.commissionable,
  }, adminId).map(code => sanitizeCode(code, { revealCode: true }));
}

export function setVoucherCampaignStatus(dataDir, campaignId, status, adminId) {
  ensureVoucherState(dataDir);
  const normalizedStatus = String(status || "").toLowerCase();
  if (!["active", "paused", "disabled"].includes(normalizedStatus)) throw new Error("无效的批次状态");
  const file = voucherFiles(dataDir).campaigns;
  const campaigns = readJson(file, []);
  const index = campaigns.findIndex(item => item.id === campaignId);
  if (index < 0) return null;
  if (campaigns[index].deletedAt) throw new Error("已删除批次不能修改状态");
  campaigns[index] = {
    ...campaigns[index],
    status: normalizedStatus,
    updatedAt: new Date().toISOString(),
    updatedBy: adminId || "",
  };
  writeJson(file, campaigns);
  return listVoucherCampaigns(dataDir).find(item => item.id === campaignId) || campaigns[index];
}

export function deleteVoucherCampaign(dataDir, campaignId, adminId) {
  ensureVoucherState(dataDir);
  const files = voucherFiles(dataDir);
  const campaigns = readJson(files.campaigns, []);
  const index = campaigns.findIndex(item => item.id === campaignId && !item.deletedAt);
  if (index < 0) return null;

  const now = new Date().toISOString();
  campaigns[index] = {
    ...campaigns[index],
    status: "disabled",
    deletedAt: now,
    deletedBy: adminId || "",
    updatedAt: now,
    updatedBy: adminId || "",
  };
  writeJson(files.campaigns, campaigns);

  const membership = membershipFiles(dataDir);
  const codes = readJson(membership.redeemCodes, []);
  let disabledCodes = 0;
  const nextCodes = codes.map(code => {
    if (code.campaignId !== campaignId || code.status === "disabled") return code;
    disabledCodes += 1;
    return { ...code, status: "disabled", disabledAt: now, disabledBy: adminId || "" };
  });
  if (disabledCodes > 0) writeJson(membership.redeemCodes, nextCodes);

  const preservedRedemptions = listRedeemRecords(dataDir)
    .filter(record => record.campaignId === campaignId).length;
  return {
    campaignId,
    deletedAt: now,
    disabledCodes,
    preservedRedemptions,
  };
}

export function listVoucherCampaignCodes(dataDir, campaignId) {
  ensureVoucherState(dataDir);
  return listRedeemCodes(dataDir)
    .filter(code => code.campaignId === campaignId)
    .map(code => sanitizeCode(code));
}

export function listVoucherRedemptions(dataDir) {
  ensureVoucherState(dataDir);
  return listRedeemRecords(dataDir);
}
