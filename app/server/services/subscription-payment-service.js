import crypto from "node:crypto";
import fs from "node:fs";
import { join, resolve } from "node:path";
import { grantCreditLot, grantTimesCardLot } from "./billing-wallet-service.js";

const PAY_METHODS = new Set(["alipay", "wechat"]);
const paymentCreatesInFlight = new Map();
const paymentRefreshesInFlight = new Map();
const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAL_OFFER_WINDOW_MS = 3 * DAY_MS;
const TRIAL_OFFER_PAUSE_MS = DAY_MS;
const TRIAL_PURCHASE_COOLDOWN_MS = 15 * DAY_MS;
export const TRIAL_OFFER_CYCLE_START = Date.UTC(2026, 6, 29, 0, 0, 0);

import { buildCustomApiWeeklyGrant, getCustomApiSettings } from './user-custom-api-service.js';

export const DEFAULT_SUBSCRIPTION_PRODUCTS = Object.freeze([
  {
    id: "member_trial",
    type: "membership",
    name: "体验票",
    nameEn: "Trial Pass",
    priceFen: 590,
    tag: "每 15 天可购",
    description: "3 天完整体验，低成本跑通出图流程",
    highlight: false,
    trial: true,
    grant: { membershipDays: 3, promoCredits: 550, maxConcurrentJobs: 3 },
    financial: { unitCostFen: 293, costUnit: "1K 全部使用 API 成本", formula: "净进账 = 售价 x (1 - 20% 佣金)；成本 = 550 / 15 x ¥0.08" },
  },
  {
    id: "member_basic",
    type: "membership",
    name: "入门",
    nameEn: "Starter",
    priceFen: 3990,
    tag: "单店",
    description: "适合单店日常主图与详情页",
    highlight: false,
    grant: { membershipDays: 31, monthlyCredits: 4000, maxConcurrentJobs: 3 },
    financial: { unitCostFen: 2133, costUnit: "1K 全部使用 API 成本", formula: "净进账 = 售价 x (1 - 25% 佣金)；成本 = 4000 / 15 x ¥0.08" },
  },
  {
    id: "member_pro",
    type: "membership",
    name: "进阶",
    nameEn: "Growth",
    priceFen: 7990,
    tag: "推荐",
    description: "多店持续出图，额度与并发更均衡",
    highlight: true,
    grant: { membershipDays: 31, monthlyCredits: 8100, maxConcurrentJobs: 6 },
    financial: { unitCostFen: 4320, costUnit: "1K 全部使用 API 成本", formula: "净进账 = 售价 x (1 - 25% 佣金)；成本 = 8100 / 15 x ¥0.08" },
  },
  {
    id: "member_ultra",
    type: "membership",
    name: "专业",
    nameEn: "Studio",
    priceFen: 19990,
    tag: "批量",
    description: "面向美工接单与多店批量生产",
    highlight: false,
    grant: { membershipDays: 31, monthlyCredits: 20000, maxConcurrentJobs: 12 },
    financial: { unitCostFen: 10667, costUnit: "1K 全部使用 API 成本", formula: "净进账 = 售价 x (1 - 25% 佣金)；成本 = 20000 / 15 x ¥0.08" },
  },
  {
    id: "points_19",
    type: "points",
    name: "急救包",
    nameEn: "Rescue",
    priceFen: 1990,
    description: "月度额度临时补充",
    grant: { permanentCredits: 1980 },
    financial: { unitCostFen: 1056, costUnit: "1K 全部使用 API 成本", formula: "净进账 = 售价 x (1 - 20% 佣金)；成本 = 1980 / 15 x ¥0.08" },
  },
  {
    id: "points_49",
    type: "points",
    name: "常用包",
    nameEn: "Standard",
    priceFen: 4990,
    tag: "常用",
    description: "单店稳定补量",
    highlight: true,
    grant: { permanentCredits: 5200, memberPermanentCredits: 5720 },
    financial: { unitCostFen: 2773, costUnit: "普通用户 1K 全部使用 API 成本", formula: "净进账 = 售价 x (1 - 20% 佣金)；成本 = 5200 / 15 x ¥0.08；会员到账 5720" },
  },
  {
    id: "points_99",
    type: "points",
    name: "囤货包",
    nameEn: "Stock",
    priceFen: 9990,
    description: "多店集中生产补量",
    grant: { permanentCredits: 10800 },
    financial: { unitCostFen: 5760, costUnit: "1K 全部使用 API 成本", formula: "净进账 = 售价 x (1 - 20% 佣金)；成本 = 10800 / 15 x ¥0.08" },
  },
  {
    id: "points_299",
    type: "points",
    name: "大客包",
    nameEn: "Enterprise",
    priceFen: 29990,
    description: "重度批量任务储备",
    grant: { permanentCredits: 32500 },
    financial: { unitCostFen: 17333, costUnit: "1K 全部使用 API 成本", formula: "净进账 = 售价 x (1 - 20% 佣金)；成本 = 32500 / 15 x ¥0.08" },
  },
  {
    id: "times_50_1k",
    type: "times",
    name: "尝鲜 1K 次卡",
    nameEn: "Try 1K",
    priceFen: 990,
    tag: "50 次",
    description: "仅适用于 Image2 1K 标准出图",
    highlight: true,
    grant: { times: 50, validDays: 60, modelIds: ["image2"], resolutionKeys: ["1K"] },
    financial: { unitCostFen: 400, costUnit: "50 次 API 成本", formula: "净进账 = 售价 x (1 - 30% 佣金)；成本 = 50 x ¥0.08" },
  },
  {
    id: "times_200_1k",
    type: "times",
    name: "常用 1K 次卡",
    nameEn: "Daily 1K",
    priceFen: 3990,
    tag: "200 次",
    description: "仅适用于 Image2 1K 标准出图",
    grant: { times: 200, validDays: 60, modelIds: ["image2"], resolutionKeys: ["1K"] },
    financial: { unitCostFen: 1600, costUnit: "200 次 API 成本", formula: "净进账 = 售价 x (1 - 30% 佣金)；成本 = 200 x ¥0.08" },
  },
  {
    id: "times_450_1k",
    type: "times",
    name: "囤货 1K 次卡",
    nameEn: "Bulk 1K",
    priceFen: 8990,
    tag: "450 次",
    description: "仅适用于 Image2 1K 标准出图",
    grant: { times: 450, validDays: 60, modelIds: ["image2"], resolutionKeys: ["1K"] },
    financial: { unitCostFen: 3600, costUnit: "450 次 API 成本", formula: "净进账 = 售价 x (1 - 30% 佣金)；成本 = 450 x ¥0.08" },
  },
]);

export const SUBSCRIPTION_PRODUCTS = DEFAULT_SUBSCRIPTION_PRODUCTS;

function paymentError(message, status = 400, code = "PAYMENT_ERROR") {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function subscriptionProductsFile(dataDir) {
  return join(dataDir, "subscription-products.json");
}

function subscriptionAuditFile(dataDir) {
  return join(dataDir, "subscription-product-audit.json");
}

function clampInteger(value, min, max, fallback = min) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function normalizeProductType(value) {
  return ["membership", "points", "times", "custom_api"].includes(String(value)) ? String(value) : "points";
}

function normalizeProductGrant(input = {}, type) {
  const source = input && typeof input === "object" ? input : {};
  const grant = {};
  if (type === 'custom_api') grant.customApiDays = clampInteger(source.customApiDays, 1, 366, 7);
  if (type === "membership") {
    grant.membershipDays = clampInteger(source.membershipDays, 0, 366, 31);
    grant.monthlyCredits = clampInteger(source.monthlyCredits, 0, 10000000, 0);
    grant.promoCredits = clampInteger(source.promoCredits, 0, 10000000, 0);
    grant.maxConcurrentJobs = clampInteger(source.maxConcurrentJobs, 1, 100, 1);
  }
  if (type === "points") {
    grant.permanentCredits = clampInteger(source.permanentCredits, 0, 100000000, 0);
    if (source.memberPermanentCredits !== undefined) grant.memberPermanentCredits = clampInteger(source.memberPermanentCredits, grant.permanentCredits, 100000000, grant.permanentCredits);
  }
  if (type === "times") {
    grant.times = clampInteger(source.times, 1, 10000000, 1);
    grant.validDays = clampInteger(source.validDays, 1, 3650, 60);
    grant.modelIds = Array.isArray(source.modelIds) ? [...new Set(source.modelIds.map(String).filter(Boolean))].slice(0, 30) : ["image2"];
    grant.resolutionKeys = Array.isArray(source.resolutionKeys) ? [...new Set(source.resolutionKeys.map(String).filter(Boolean))].slice(0, 10) : ["1K"];
    grant.maxDurationSeconds = clampInteger(source.maxDurationSeconds || source.durationSeconds, 0, 3600, 0);
  }
  return grant;
}

function normalizeProductFinancial(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  return {
    unitCostFen: clampInteger(source.unitCostFen, 0, 100000000, 0),
    formula: String(source.formula || "").trim().slice(0, 500),
    costUnit: String(source.costUnit || "整单预估成本").trim().slice(0, 80),
  };
}

function normalizeSubscriptionProduct(input = {}, existing = {}) {
  const id = String(input.id || existing.id || "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{2,79}$/.test(id)) throw paymentError("套餐 SKU 仅支持小写字母、数字和下划线", 400, "INVALID_SUBSCRIPTION_SKU");
  const type = normalizeProductType(input.type || existing.type);
  const trial = id === "member_trial";
  if (trial && type !== "membership") throw paymentError("体验票必须属于会员套餐", 400, "INVALID_TRIAL_PRODUCT");
  return {
    id,
    type,
    name: String(input.name || existing.name || id).trim().slice(0, 40),
    nameEn: String(input.nameEn ?? existing.nameEn ?? id).trim().slice(0, 48),
    priceFen: clampInteger(input.priceFen, 1, 100000000, Number(existing.priceFen || 1)),
    tag: String(input.tag ?? existing.tag ?? "").trim().slice(0, 30),
    description: String(input.description ?? existing.description ?? "").trim().slice(0, 180),
    highlight: input.highlight === undefined ? existing.highlight === true : input.highlight === true,
    trial,
    enabled: input.enabled === undefined ? existing.enabled !== false : input.enabled !== false,
    grant: normalizeProductGrant(input.grant ?? existing.grant, type),
    financial: normalizeProductFinancial(input.financial?.hidden ? existing.financial : (input.financial ?? existing.financial)),
  };
}

function includeCustomApiProduct(dataDir, rows) {
  const settings = getCustomApiSettings(dataDir);
  const existing = rows.filter(product => product.id !== 'custom_api_weekly');
  if (settings.enabled) existing.push(normalizeSubscriptionProduct({ id: 'custom_api_weekly', type: 'custom_api', name: '自定义 API 周卡', nameEn: 'Custom API Weekly', priceFen: settings.weeklyPriceFen, enabled: settings.weeklyEnabled, description: '独立自定义 API 使用权，上游调用由自己的 Key 计费', grant: { customApiDays: settings.weeklyDays } }));
  return existing.map(product => ({ ...product, customApiIncluded: settings.enabled && settings.includedPlanIds.includes(product.id) }));
}

export function listSubscriptionProducts(dataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(subscriptionProductsFile(dataDir), "utf8"));
    const rows = Array.isArray(parsed?.products) ? parsed.products : [];
    if (!rows.length) throw new Error("empty subscription catalog");
    const defaults = new Map(DEFAULT_SUBSCRIPTION_PRODUCTS.map(product => [product.id, product]));
    return includeCustomApiProduct(dataDir, rows.map(product => normalizeSubscriptionProduct(product, defaults.get(product.id) || {})));
  } catch {
    return includeCustomApiProduct(dataDir, DEFAULT_SUBSCRIPTION_PRODUCTS.map(product => normalizeSubscriptionProduct(product, product)));
  }
}

export function getAdminSubscriptionProducts(dataDir, { revealFinancials = false } = {}) {
  return listSubscriptionProducts(dataDir).map(product => ({
    ...product,
    financial: revealFinancials
      ? product.financial
      : { hidden: true, unitCostFen: "***", formula: "***", costUnit: "***" },
  }));
}

export function saveSubscriptionProducts(dataDir, products, adminId = "") {
  if (!Array.isArray(products) || !products.length || products.length > 40) {
    throw paymentError("套餐列表不能为空，且最多 40 项", 400, "INVALID_SUBSCRIPTION_CATALOG");
  }
  const existing = new Map(listSubscriptionProducts(dataDir).map(product => [product.id, product]));
  const ids = new Set();
  const normalized = products.map(product => {
    const item = normalizeSubscriptionProduct(product, existing.get(String(product?.id || "")) || {});
    if (ids.has(item.id)) throw paymentError("套餐 SKU 不可重复", 400, "DUPLICATE_SUBSCRIPTION_SKU");
    ids.add(item.id);
    return item;
  });
  if (!normalized.some(product => product.id === "member_trial")) throw paymentError("体验票不可删除", 400, "TRIAL_PRODUCT_REQUIRED");
  fs.mkdirSync(dataDir, { recursive: true });
  const now = new Date().toISOString();
  fs.writeFileSync(subscriptionProductsFile(dataDir), JSON.stringify({ version: 1, updatedAt: now, products: normalized }, null, 2), "utf8");
  let audit = [];
  try { audit = JSON.parse(fs.readFileSync(subscriptionAuditFile(dataDir), "utf8")); } catch {}
  audit.unshift({ id: `subscription_catalog_${Date.now().toString(36)}`, adminId: String(adminId || ""), productCount: normalized.length, changedAt: now });
  fs.writeFileSync(subscriptionAuditFile(dataDir), JSON.stringify(audit.slice(0, 500), null, 2), "utf8");
  return normalized;
}

function orderFile(dataDir) {
  return join(dataDir, "payment-orders.json");
}

function readOrders(dataDir) {
  try {
    const rows = JSON.parse(fs.readFileSync(orderFile(dataDir), "utf8"));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function writeOrders(dataDir, rows) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = orderFile(dataDir);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(rows, null, 2), "utf8");
  fs.renameSync(temp, file);
}

function publicOrder(order) {
  if (!order) return null;
  return {
    id: order.id,
    number: order.number,
    skuId: order.skuId,
    productName: order.productName,
    method: order.method,
    listPriceFen: order.listPriceFen,
    schedPriceFen: order.schedPriceFen,
    status: order.status,
    expiresAt: order.expiresAt,
    qrImageUrl: order.qrImageUrl || "",
    qrData: order.qrData || "",
    qrMode: order.qrMode || (order.qrImageUrl || order.qrData ? "dynamic" : "static"),
    paidAt: order.paidAt || null,
    createdAt: order.createdAt,
    grant: Object.fromEntries(
      ["permanentCredits", "monthlyCredits", "promoCredits", "membershipDays", "maxConcurrentJobs", "times", "validDays", "maxDurationSeconds", "customApiDays", "customApiIncludedDays"]
        .filter(key => Number.isSafeInteger(order.grant?.[key]) && order.grant[key] >= 0 && order.grant[key] <= 100000000)
        .map(key => [key, order.grant[key]])
    ),
  };
}

function activeMembership(user) {
  const membership = user?.membership;
  if (!membership || String(membership.status || "active").toLowerCase() !== "active") return false;
  if (!membership.expiresAt) return true;
  return new Date(membership.expiresAt).getTime() > Date.now();
}

function resolveProductGrant(product, user) {
  const grant = clone(product.grant || {});
  if (product.customApiIncluded) grant.customApiIncludedDays = Number(grant.membershipDays || 31);
  if (grant.memberPermanentCredits && activeMembership(user)) {
    grant.permanentCredits = grant.memberPermanentCredits;
  }
  delete grant.memberPermanentCredits;
  return grant;
}

function timestampOf(value) {
  const timestamp = new Date(value || 0).getTime();
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
}

export function getTrialPurchaseAvailability(orders, userId, now = Date.now()) {
  const safeNow = Number(now) || Date.now();
  const latestPaidOrder = orders
    .filter(order => String(order.userId) === String(userId) && order.skuId === "member_trial" && order.status === "paid")
    .sort((left, right) => timestampOf(right.paidAt || right.createdAt) - timestampOf(left.paidAt || left.createdAt))[0];

  if (latestPaidOrder) {
    const availableAt = timestampOf(latestPaidOrder.paidAt || latestPaidOrder.createdAt) + TRIAL_PURCHASE_COOLDOWN_MS;
    if (safeNow < availableAt) {
      return {
        state: "cooldown",
        disabled: true,
        disabledReason: "体验票购买冷却中",
        countdownExpiresAt: new Date(availableAt).toISOString(),
        availableAt: new Date(availableAt).toISOString(),
      };
    }
    return { state: "available", disabled: false, disabledReason: "", countdownExpiresAt: "", availableAt: "" };
  }

  const cycleMs = TRIAL_OFFER_WINDOW_MS + TRIAL_OFFER_PAUSE_MS;
  const offset = ((safeNow - TRIAL_OFFER_CYCLE_START) % cycleMs + cycleMs) % cycleMs;
  const cycleStart = safeNow - offset;
  if (offset < TRIAL_OFFER_WINDOW_MS) {
    const endsAt = cycleStart + TRIAL_OFFER_WINDOW_MS;
    return {
      state: "available",
      disabled: false,
      disabledReason: "",
      countdownExpiresAt: new Date(endsAt).toISOString(),
      offerEndsAt: new Date(endsAt).toISOString(),
    };
  }

  const availableAt = cycleStart + cycleMs;
  return {
    state: "paused",
    disabled: true,
    disabledReason: "本轮体验窗口已结束",
    countdownExpiresAt: new Date(availableAt).toISOString(),
    availableAt: new Date(availableAt).toISOString(),
  };
}

export function getSubscriptionCatalog(dataDir, user, { now = Date.now() } = {}) {
  const orders = readOrders(dataDir);
  const trialAvailability = getTrialPurchaseAvailability(orders, user.id, now);
  return listSubscriptionProducts(dataDir).map(product => ({
    id: product.id,
    type: product.type,
    name: product.name,
    priceFen: product.priceFen,
    tag: product.tag || "",
    description: product.description,
    highlight: product.highlight === true,
    trial: product.trial === true,
    disabled: product.enabled === false || (product.id === "member_trial" && trialAvailability.disabled),
    disabledReason: product.enabled === false ? "套餐已下架" : (product.id === "member_trial" ? trialAvailability.disabledReason : ""),
    trialAvailability: product.id === "member_trial" ? trialAvailability : undefined,
    grant: resolveProductGrant(product, user),
  }));
}

export function listUserPaymentOrders(dataDir, userId, limit = 20) {
  return readOrders(dataDir)
    .filter(order => String(order.userId) === String(userId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, Math.max(1, Math.min(100, Number(limit) || 20)))
    .map(publicOrder);
}

/** 管理员资源视窗使用的脱敏订单列表。 */
export function listAllPaymentOrders(dataDir, limit = 100000) {
  return readOrders(dataDir)
    .sort((a, b) => timestampOf(b.createdAt) - timestampOf(a.createdAt))
    .slice(0, Math.max(1, Number(limit) || 100000))
    .map(publicOrder);
}

function normalizeQrData(value) {
  return typeof value === "string" ? value.trim().slice(0, 500000) : "";
}

function normalizeQrImageUrl(value, baseUrl) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  try {
    const url = new URL(raw, baseUrl);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : "";
  } catch {
    return "";
  }
}

function isRenderableQrData(value) {
  return /^data:image\//i.test(String(value || ""));
}

function payServerOrderData(payload) {
  const data = payload && Object.hasOwn(payload, "data") ? payload.data : payload;
  return data && typeof data === "object" && !Array.isArray(data) ? data : null;
}

function isPayServerUid(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._:-]{0,255}$/i.test(value);
}

function isPositiveFen(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function invalidPayServerOrder() {
  return paymentError("支付服务返回的订单信息不完整或与当前订单不一致，请稍后重试", 502, "INVALID_PAYSERVER_ORDER");
}

function assertPayServerOrderIdentity(data, { uid, number, priceFen, appId, requireFull = false }) {
  const remoteUid = requireFull ? data?.uid : data?.uid ?? data?.order_id;
  if (!isPayServerUid(remoteUid) || (uid && remoteUid !== uid)) throw invalidPayServerOrder();
  if ((requireFull && appId) || Object.hasOwn(data, "app_id")) {
    if (typeof data.app_id !== "string" || (appId && data.app_id !== appId)) throw invalidPayServerOrder();
  }
  const preOrder = data.pre_order;
  if (requireFull || Object.hasOwn(data, "pre_order")) {
    if (!preOrder || typeof preOrder !== "object" || Array.isArray(preOrder)) throw invalidPayServerOrder();
    if (requireFull || Object.hasOwn(preOrder, "number")) {
      if (typeof preOrder.number !== "string" || preOrder.number !== number) throw invalidPayServerOrder();
    }
    if (Object.hasOwn(preOrder, "price")) {
      if (!isPositiveFen(preOrder.price)) throw invalidPayServerOrder();
      if (preOrder.price !== priceFen) {
        if (requireFull) throw paymentError("支付金额与订单不一致", 409, "PAYMENT_AMOUNT_MISMATCH");
        throw invalidPayServerOrder();
      }
    }
  }
}

function normalizePayServerOrder(payload, baseUrl) {
  const data = payServerOrderData(payload);
  if (!data) return null;
  const qrData = normalizeQrData(data.qr_data || data.qrData || data.qr || "");
  const qrImageUrl = normalizeQrImageUrl(data.qr_image_url || data.qrImageUrl || data.qr_url || "", baseUrl);
  return {
    data,
    uid: data.uid ?? data.order_id,
    schedPriceFen: data.sched_price ?? data.schedPrice ?? data.price,
    method: data.sched_pay_type ?? data.pay_type,
    status: data.status ?? 1,
    expiresIn: data.expires_in ?? 600,
    qrData,
    qrImageUrl,
    qrReady: Boolean(qrImageUrl || isRenderableQrData(qrData)),
  };
}

async function requestPayServer(url, options = {}, fetchImpl = fetch) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : {}; } catch { payload = { error: text }; }
    if (!response.ok || payload?.code > 0 || payload?.status === "error") {
      const remoteMessage = payload?.error || payload?.message || `PayServer HTTP ${response.status}`;
      if (/no aviable agent|no available agent/i.test(remoteMessage)) {
        throw paymentError("收款设备离线或繁忙，请稍后重试", 503, "PAY_AGENT_OFFLINE");
      }
      if (/sched price busy/i.test(remoteMessage)) {
        throw paymentError("当前支付金额通道繁忙，请稍后重试", 409, "PAY_PRICE_BUSY");
      }
      throw paymentError(remoteMessage, 502, "PAYSERVER_REQUEST_FAILED");
    }
    return payload;
  } catch (error) {
    if (error?.name === "AbortError") throw paymentError("支付服务响应超时，请稍后重试", 504, "PAYSERVER_TIMEOUT");
    if (error?.status) throw error;
    throw paymentError("暂时无法连接支付服务", 503, "PAYSERVER_UNAVAILABLE");
  } finally {
    clearTimeout(timeout);
  }
}

function paymentRequestBinding({ dataDir, user, skuId, method, refreshSourceOrderId = "", idempotencyKey = "" }) {
  return {
    key: String(idempotencyKey || "").trim().slice(0, 160),
    scope: JSON.stringify([resolve(dataDir), String(user?.id || "")]),
    skuId: String(skuId || ""),
    method: String(method || "").toLowerCase(),
    refreshSourceOrderId: String(refreshSourceOrderId || ""),
  };
}

function assertPaymentRequestBinding(existing, binding) {
  if (String(existing.skuId || "") !== binding.skuId || String(existing.method || "").toLowerCase() !== binding.method
    || String(existing.refreshSourceOrderId || "") !== binding.refreshSourceOrderId) {
    throw paymentError("支付请求已用于其他套餐、渠道或原订单，请重新选择后再试", 409, "PAYMENT_IDEMPOTENCY_CONFLICT");
  }
}

function existingPaymentRequest(dataDir, userId, binding) {
  if (!binding.key) return null;
  const existing = readOrders(dataDir).find(order => String(order.userId) === String(userId) && order.idempotencyKey === binding.key);
  if (existing) assertPaymentRequestBinding(existing, binding);
  return existing;
}

async function sharePaymentRequest(inFlight, binding, work) {
  if (!binding.key) return work();
  const key = JSON.stringify([binding.scope, binding.key]);
  const active = inFlight.get(key);
  if (active) { assertPaymentRequestBinding(active.binding, binding); return active.promise; }
  const entry = { binding, promise: null };
  entry.promise = Promise.resolve().then(work).finally(() => {
    if (inFlight.get(key) === entry) inFlight.delete(key);
  });
  inFlight.set(key, entry);
  return entry.promise;
}

export async function createSubscriptionPaymentOrder(options = {}) {
  const binding = paymentRequestBinding(options);
  const existing = existingPaymentRequest(options.dataDir, options.user?.id, binding);
  if (existing) return publicOrder(existing);
  return sharePaymentRequest(paymentCreatesInFlight, binding, () => createSubscriptionPaymentOrderOnce({ ...options, idempotencyKey: binding.key }));
}

async function createSubscriptionPaymentOrderOnce({
  dataDir,
  user,
  skuId,
  method,
  idempotencyKey = "",
  refreshSourceOrderId = "",
  payserverBaseUrl,
  payserverAppId,
  requireDynamicQr = false,
  publicAppUrl,
  fetchImpl = fetch,
  now = Date.now(),
}) {
  const payMethod = String(method || "").toLowerCase();
  if (!PAY_METHODS.has(payMethod)) throw paymentError("请选择支付宝或微信支付", 400, "INVALID_PAY_METHOD");
  const product = listSubscriptionProducts(dataDir).find(item => item.id === String(skuId || ""));
  if (!product) throw paymentError("套餐不存在或已下架", 404, "SKU_NOT_FOUND");
  if (!payserverBaseUrl || !payserverAppId) throw paymentError("支付服务尚未配置", 503, "PAYSERVER_NOT_CONFIGURED");

  const catalogItem = getSubscriptionCatalog(dataDir, user, { now }).find(item => item.id === product.id);
  if (catalogItem?.disabled) throw paymentError(catalogItem.disabledReason || "当前套餐不可购买", 409, "SKU_DISABLED");

  const dedupe = String(idempotencyKey || "").trim().slice(0, 160);
  if (dedupe) {
    const existing = existingPaymentRequest(dataDir, user.id, paymentRequestBinding({ dataDir, user, skuId, method, refreshSourceOrderId, idempotencyKey: dedupe }));
    if (existing) return publicOrder(existing);
  }

  const createdAt = new Date(Number(now) || Date.now());
  const localId = `pay_${createdAt.getTime().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
  const number = `WX-${createdAt.getTime().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const baseUrl = String(payserverBaseUrl).replace(/\/+$/, "");
  const redirectBase = String(publicAppUrl || "https://walangx.cn").replace(/\/+$/, "");
  const remotePayload = await requestPayServer(`${baseUrl}/api/v1/order?appid=${encodeURIComponent(payserverAppId)}&method=${encodeURIComponent(payMethod)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      number,
      name: product.name,
      price: product.priceFen,
      redirect_url: `${redirectBase}/payment/${encodeURIComponent(localId)}`,
      external: JSON.stringify({ user_id: user.id, sku_id: product.id, local_order_id: localId }),
    }),
  }, fetchImpl);
  const remote = normalizePayServerOrder(remotePayload, baseUrl);
  if (!remote || !isPositiveFen(remote.schedPriceFen)
    || (remote.method !== undefined && (!PAY_METHODS.has(remote.method) || remote.method !== payMethod))
    || ![1, 2].includes(remote.status)
    || !Number.isSafeInteger(remote.expiresIn) || remote.expiresIn <= 0
    || !Number.isFinite(new Date(createdAt.getTime() + remote.expiresIn * 1000).getTime())) throw invalidPayServerOrder();
  assertPayServerOrderIdentity(remote.data, { number, priceFen: product.priceFen, appId: String(payserverAppId) });
  if (requireDynamicQr && !remote.qrReady) {
    try {
      await requestPayServer(`${baseUrl}/api/v1/order/${encodeURIComponent(remote.uid)}/cancel`, { method: "POST" }, fetchImpl);
    } catch {
      // The order is intentionally not exposed when PayServer has no usable QR.
    }
    throw paymentError("支付服务暂未返回动态二维码，请稍后重试", 503, "PAYSERVER_QR_UNAVAILABLE");
  }

  const order = {
    id: localId,
    number,
    userId: user.id,
    skuId: product.id,
    skuType: product.type,
    productName: product.name,
    grant: resolveProductGrant(product, user),
    method: remote.method || payMethod,
    listPriceFen: product.priceFen,
    schedPriceFen: remote.schedPriceFen,
    payOrderUid: remote.uid,
    payAppId: String(payserverAppId),
    qrImageUrl: remote.qrImageUrl,
    qrData: remote.qrData,
    qrMode: remote.qrReady ? "dynamic" : "static",
    // A paid status alone is not a receipt; refresh verifies the full provider order.
    status: "pending",
    expiresAt: new Date(createdAt.getTime() + remote.expiresIn * 1000).toISOString(),
    idempotencyKey: dedupe,
    ...(refreshSourceOrderId ? { refreshSourceOrderId: String(refreshSourceOrderId) } : {}),
    createdAt: createdAt.toISOString(),
    updatedAt: createdAt.toISOString(),
  };
  // The provider call yielded: another request may have committed meanwhile.
  const currentOrders = readOrders(dataDir);
  currentOrders.unshift(order);
  writeOrders(dataDir, currentOrders.slice(0, 20000));
  return publicOrder(order);
}

function updateOrder(dataDir, id, updater) {
  const orders = readOrders(dataDir);
  const index = orders.findIndex(order => order.id === id);
  if (index < 0) return null;
  orders[index] = updater({ ...orders[index] });
  writeOrders(dataDir, orders);
  return orders[index];
}

export function findPaymentOrder(dataDir, id) {
  return readOrders(dataDir).find(order => order.id === id || order.number === id || order.payOrderUid === id) || null;
}

export function applyPaymentBenefits(dataDir, order, userStore) {
  const current = userStore.findById(order.userId, { decryptFields: ["email"] });
  if (!current) throw paymentError("订单用户不存在", 404, "PAYMENT_USER_NOT_FOUND");
  const applied = Array.isArray(current.paymentGrantIds) ? current.paymentGrantIds : [];
  if (applied.includes(order.id)) return { reused: true, user: current, grant: order.grant || {} };

  const grant = order.grant || {};
  const updates = {};
  if (Number(grant.customApiDays || 0) > 0) updates.customApiGrants = buildCustomApiWeeklyGrant(current, order.id, Number(grant.customApiDays));
  let membershipExpiry = null;
  if (Number(grant.membershipDays || 0) > 0) {
    const oldExpiry = current.membership?.expiresAt ? new Date(current.membership.expiresAt).getTime() : 0;
    const startsAt = Math.max(Date.now(), Number.isFinite(oldExpiry) ? oldExpiry : 0);
    membershipExpiry = new Date(startsAt + Number(grant.membershipDays) * 86400000).toISOString();
    const roles = new Set(Array.isArray(current.roles) ? current.roles : ["user"]);
    roles.add("member");
    updates.roles = [...roles];
    updates.membership = {
      tier: "member",
      label: order.productName,
      planId: order.skuId,
      status: "active",
      expiresAt: membershipExpiry,
      maxConcurrentJobs: Math.max(1, Number(grant.maxConcurrentJobs || 1)),
      updatedAt: new Date().toISOString(),
    };
  }
  if (Number(grant.monthlyCredits || 0) > 0) {
    grantCreditLot(dataDir, order.userId, {
      type: "monthly",
      skuCode: order.skuId,
      sourceId: order.id,
      credits: Number(grant.monthlyCredits),
      expiresAt: membershipExpiry || undefined,
      validDays: Number(grant.membershipDays || 31),
    });
  }
  if (Number(grant.promoCredits || 0) > 0) {
    grantCreditLot(dataDir, order.userId, {
      type: "promo",
      skuCode: order.skuId,
      sourceId: order.id,
      credits: Number(grant.promoCredits),
      expiresAt: membershipExpiry || undefined,
      validDays: Number(grant.membershipDays || 3),
    });
  }
  if (Number(grant.times || 0) > 0) {
    grantTimesCardLot(dataDir, order.userId, {
      skuCode: order.skuId,
      sourceId: order.id,
      count: Number(grant.times),
      validDays: Number(grant.validDays || 60),
      modelIds: grant.modelIds || ["image2"],
      resolutionKeys: grant.resolutionKeys || ["1K"],
      maxDurationSeconds: Number(grant.maxDurationSeconds || 0),
    });
  }
  if (Number(grant.permanentCredits || 0) > 0) {
    updates.credits = Number(current.credits || 0) + Number(grant.permanentCredits);
  }
  updates.paymentGrantIds = [...applied, order.id].slice(-2000);
  updates.purchaseSkuIds = [...new Set([...(Array.isArray(current.purchaseSkuIds) ? current.purchaseSkuIds : []), order.skuId])].slice(-500);
  const user = userStore.update(order.userId, updates);
  return { reused: false, user, grant };
}

export function markPaymentOrderPaid(dataDir, orderId, payload, userStore) {
  const order = findPaymentOrder(dataDir, orderId);
  if (!order) throw paymentError("支付订单不存在", 404, "PAYMENT_ORDER_NOT_FOUND");
  if (order.status === "paid" && order.benefitAppliedAt) {
    return { order: publicOrder(order), reused: true, fulfillment: { reused: true, grant: order.grant || {} } };
  }
  const amount = Number(payload?.amount ?? order.schedPriceFen);
  const method = String(payload?.payType || payload?.pay_type || order.method).toLowerCase();
  if (amount !== Number(order.schedPriceFen)) throw paymentError("支付金额与订单不一致", 409, "PAYMENT_AMOUNT_MISMATCH");
  if (method && method !== order.method) throw paymentError("支付渠道与订单不一致", 409, "PAYMENT_METHOD_MISMATCH");

  const fulfillment = applyPaymentBenefits(dataDir, order, userStore);
  const paidAt = payload?.paidAt || payload?.paid_at || payload?.timestamp || new Date().toISOString();
  const updated = updateOrder(dataDir, order.id, current => ({
    ...current,
    status: "paid",
    paidAt,
    payRecordUid: String(payload?.recordId || payload?.record_id || current.payRecordUid || ""),
    benefitAppliedAt: current.benefitAppliedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }));
  return { order: publicOrder(updated), reused: fulfillment.reused, fulfillment };
}

function parseRemoteStatus(payload) {
  if (Number.isFinite(Number(payload?.data))) return Number(payload.data);
  if (Number.isFinite(Number(payload?.data?.status))) return Number(payload.data.status);
  if (Number.isFinite(Number(payload?.status))) return Number(payload.status);
  return 0;
}

function verifiedPayServerOrderData(payload, order) {
  const data = payServerOrderData(payload);
  if (!data || !isPositiveFen(data.sched_price)) throw invalidPayServerOrder();
  assertPayServerOrderIdentity(data, {
    uid: order.payOrderUid,
    number: order.number,
    priceFen: order.listPriceFen,
    appId: order.payAppId,
    requireFull: true,
  });
  if (data.sched_price !== order.schedPriceFen) throw paymentError("支付金额与订单不一致", 409, "PAYMENT_AMOUNT_MISMATCH");
  if (typeof data.sched_pay_type !== "string" || !PAY_METHODS.has(data.sched_pay_type)) throw invalidPayServerOrder();
  if (data.sched_pay_type !== order.method) throw paymentError("支付渠道与订单不一致", 409, "PAYMENT_METHOD_MISMATCH");
  return data;
}

function verifiedPayServerReceipt(payload, order) {
  const data = verifiedPayServerOrderData(payload, order);
  if (data.status !== 2) throw invalidPayServerOrder();
  const record = data.pay_record;
  const recordId = isPayServerUid(record?.uid) ? record.uid : undefined;
  const paidAt = typeof record?.timestamp === "string" && timestampOf(record.timestamp) > 0 ? record.timestamp : undefined;
  return { amount: data.sched_price, payType: data.sched_pay_type, recordId, paidAt };
}

export async function refreshPaymentOrder({ dataDir, orderId, userId, userStore, payserverBaseUrl, fetchImpl = fetch }) {
  const order = findPaymentOrder(dataDir, orderId);
  if (!order || String(order.userId) !== String(userId)) throw paymentError("支付订单不存在", 404, "PAYMENT_ORDER_NOT_FOUND");
  if (order.status === "paid" && order.benefitAppliedAt) return publicOrder(order);
  if (!payserverBaseUrl) throw paymentError("支付服务尚未配置", 503, "PAYSERVER_NOT_CONFIGURED");
  const remoteOrderUrl = `${String(payserverBaseUrl).replace(/\/+$/, "")}/api/v1/order/${encodeURIComponent(order.payOrderUid)}`;
  const payload = await requestPayServer(`${remoteOrderUrl}/status`, {}, fetchImpl);
  const latest = findPaymentOrder(dataDir, order.id);
  // A slower status response must not downgrade a payment verified by another request.
  if (latest?.status === "paid" && latest.benefitAppliedAt) return publicOrder(latest);
  const status = parseRemoteStatus(payload);
  if (status === 2) {
    const receiptPayload = await requestPayServer(remoteOrderUrl, {}, fetchImpl);
    const receipt = verifiedPayServerReceipt(receiptPayload, order);
    return markPaymentOrderPaid(dataDir, order.id, receipt, userStore).order;
  }
  if (status === 3 || status === 4) {
    const nextStatus = status === 3 ? "expired" : "canceled";
    return publicOrder(updateOrder(dataDir, order.id, current => ({ ...current, status: nextStatus, updatedAt: new Date().toISOString() })));
  }
  if (order.status === "pending" && timestampOf(order.expiresAt) > 0 && timestampOf(order.expiresAt) <= Date.now()) {
    return publicOrder(updateOrder(dataDir, order.id, current => ({ ...current, status: "expired", updatedAt: new Date().toISOString() })));
  }
  return publicOrder(order);
}

export async function cancelPaymentOrder({ dataDir, orderId, userId, payserverBaseUrl, fetchImpl = fetch }) {
  const order = findPaymentOrder(dataDir, orderId);
  if (!order || String(order.userId) !== String(userId)) throw paymentError("支付订单不存在", 404, "PAYMENT_ORDER_NOT_FOUND");
  if (order.status !== "pending") return publicOrder(order);
  let nextStatus = "canceled";
  if (payserverBaseUrl) {
    const payload = await requestPayServer(`${String(payserverBaseUrl).replace(/\/+$/, "")}/api/v1/order/${encodeURIComponent(order.payOrderUid)}/cancel`, { method: "POST" }, fetchImpl);
    const data = payServerOrderData(payload);
    const ack = payload && Object.hasOwn(payload, "data") ? payload.data : payload;
    if (ack !== null && ack !== undefined && (!data || Array.isArray(ack))) throw invalidPayServerOrder();
    const orderFields = ["uid", "order_id", "app_id", "pre_order", "sched_price", "sched_pay_type", "status", "expires_in", "qr_data", "qr_image_url", "sched_agent_uid", "pay_record"];
    if (data && orderFields.some(field => Object.hasOwn(data, field))) {
      const remote = verifiedPayServerOrderData(payload, order);
      if (remote.status === 2) throw paymentError("已支付订单不能重新生成二维码", 409, "PAYMENT_ALREADY_PAID");
      if (remote.status === 1) throw paymentError("支付订单尚未取消，请稍后重试", 409, "PAYMENT_CANCEL_NOT_CONFIRMED");
      if (![3, 4].includes(remote.status)) throw invalidPayServerOrder();
      nextStatus = remote.status === 3 ? "expired" : "canceled";
    }
  }
  return publicOrder(updateOrder(dataDir, order.id, current => {
    // A concurrent verified refresh may have fulfilled this order while cancellation was in flight.
    if (current.status === "paid") throw paymentError("已支付订单不能重新生成二维码", 409, "PAYMENT_ALREADY_PAID");
    return { ...current, status: nextStatus, updatedAt: new Date().toISOString() };
  }));
}

export async function recreateSubscriptionPaymentOrder(options = {}) {
  const current = findPaymentOrder(options.dataDir, options.orderId);
  if (!current || String(current.userId) !== String(options.user?.id)) {
    throw paymentError("支付订单不存在", 404, "PAYMENT_ORDER_NOT_FOUND");
  }
  const binding = paymentRequestBinding({ ...options, skuId: current.skuId, method: current.method, refreshSourceOrderId: current.id });
  const existing = existingPaymentRequest(options.dataDir, options.user.id, binding);
  if (existing) return publicOrder(existing);
  return sharePaymentRequest(paymentRefreshesInFlight, binding, () => recreateSubscriptionPaymentOrderOnce({ ...options, idempotencyKey: binding.key }));
}

async function recreateSubscriptionPaymentOrderOnce({
  dataDir,
  orderId,
  user,
  userStore,
  idempotencyKey = "",
  payserverBaseUrl,
  payserverAppId,
  requireDynamicQr = false,
  publicAppUrl,
  fetchImpl = fetch,
  now = Date.now(),
}) {
  const current = findPaymentOrder(dataDir, orderId);
  if (!current || String(current.userId) !== String(user?.id)) {
    throw paymentError("支付订单不存在", 404, "PAYMENT_ORDER_NOT_FOUND");
  }
  if (current.status === "paid") throw paymentError("已支付订单不能重新生成二维码", 409, "PAYMENT_ALREADY_PAID");
  if (current.status === "pending") {
    const canceled = await cancelPaymentOrder({ dataDir, orderId: current.id, userId: user.id, payserverBaseUrl, fetchImpl });
    if (canceled?.status === "paid") throw paymentError("已支付订单不能重新生成二维码", 409, "PAYMENT_ALREADY_PAID");
    if (!canceled || !["canceled", "expired"].includes(canceled.status)) {
      throw paymentError("支付订单尚未取消，请稍后重试", 409, "PAYMENT_CANCEL_NOT_CONFIRMED");
    }
  }
  return createSubscriptionPaymentOrder({
    dataDir,
    user: userStore?.findById ? userStore.findById(user.id, { decryptFields: ["email"] }) || user : user,
    skuId: current.skuId,
    method: current.method,
    idempotencyKey: idempotencyKey || `refresh:${current.id}:${Number(now) || Date.now()}`,
    refreshSourceOrderId: current.id,
    payserverBaseUrl,
    payserverAppId,
    requireDynamicQr,
    publicAppUrl,
    fetchImpl,
    now,
  });
}

export function normalizeWebhookPayload(body = {}) {
  if (body?.event && body?.data) {
    return {
      orderId: body.data.order_uid,
      number: body.data.order_number,
      status: String(body.event).replace(/^order\./, ""),
      amount: body.data.amount,
      payType: body.data.pay_type,
      paidAt: body.data.paid_at,
    };
  }
  return {
    orderId: body.order_id,
    number: body.number,
    status: body.status,
    amount: body.amount,
    payType: body.pay_type,
    recordId: body.record_id,
    paidAt: body.timestamp,
  };
}

export function verifyPayserverWebhook({ rawBody, signature, timestamp, secret, toleranceSeconds = 300 }) {
  if (!signature || !timestamp || !secret || !rawBody) return false;
  const timestampNumber = Number(timestamp);
  if (!Number.isFinite(timestampNumber) || Math.abs(Date.now() / 1000 - timestampNumber) > toleranceSeconds) return false;
  const expected = crypto.createHmac("sha256", secret).update(String(timestamp) + rawBody).digest("hex");
  const received = String(signature).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(received)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(received, "hex"));
}

export function getPaymentOrderForWebhook(dataDir, payload) {
  return findPaymentOrder(dataDir, String(payload.orderId || payload.number || ""));
}
