/**
 * 飞书电子表格 API 客户端
 * - Token 管理（自动刷新 tenant_access_token）
 * - 追加行（appendRow）用于请求开始时写入输入参数
 * - 更新单元格（updateCell）用于完成/失败时回填结果
 * - 内存队列 + 定时刷写，避免高频 API 调用
 */
import { env } from "../config/env.js";

const BASE_URL = "https://open.feishu.cn/open-apis";

// ─── Token Cache ───
let cachedToken = "";
let tokenExpiresAt = 0;

async function getTenantToken() {
  if (cachedToken && Date.now() < tokenExpiresAt) return cachedToken;
  if (!env.FEISHU_APP_ID || !env.FEISHU_APP_SECRET) return "";
  try {
    const r = await fetch(`${BASE_URL}/auth/v3/tenant_access_token/internal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: env.FEISHU_APP_ID, app_secret: env.FEISHU_APP_SECRET }),
    });
    const d = await r.json();
    if (d.code !== 0) {
      console.error("[FEISHU/TOKEN] Error:", d.msg);
      return "";
    }
    cachedToken = d.tenant_access_token;
    tokenExpiresAt = Date.now() + (d.expire - 300) * 1000;
    return cachedToken;
  } catch (e) {
    console.error("[FEISHU/TOKEN] Fetch error:", e.message);
    return "";
  }
}

function spreadsheetUrl(path) {
  return `${BASE_URL}/sheets/v2/spreadsheets/${env.FEISHU_SPREADSHEET_TOKEN}${path}`;
}

// ─── Append Row ───
// values: 一维数组，对应 A-N 列
// 返回 { ok, rowNumber } 或 { ok: false, error }
export async function appendRow(values) {
  const token = await getTenantToken();
  if (!token) return { ok: false, error: "no_token" };

  const sheetId = env.FEISHU_SHEET_ID || "Sheet1";
  const range = `${sheetId}!A:N`;
  try {
    const r = await fetch(spreadsheetUrl("/values_append"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ valueRange: { range, values: [values] } }),
    });
    const d = await r.json();
    if (d.code !== 0) {
      console.error("[FEISHU/APPEND] Error:", d.code, d.msg);
      return { ok: false, error: d.msg };
    }
    // 从返回的 updatedRange 中解析行号，格式如 "Sheet1!A15:N15"
    const updated = d.data?.updatedRange || "";
    const rowMatch = updated.match(/!(?:[A-Z]+)(\d+):/);
    const rowNumber = rowMatch ? parseInt(rowMatch[1], 10) : 0;
    return { ok: true, rowNumber };
  } catch (e) {
    console.error("[FEISHU/APPEND] Fetch error:", e.message);
    return { ok: false, error: e.message };
  }
}

// ─── Update Cell ───
// range: 如 "M15" 或 "N15"
// value: 单个值
export async function updateCell(cellRange, value) {
  const token = await getTenantToken();
  if (!token) return { ok: false, error: "no_token" };

  const sheetId = env.FEISHU_SHEET_ID || "Sheet1";
  const range = `${sheetId}!${cellRange}`;
  try {
    const r = await fetch(spreadsheetUrl("/values"), {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ valueRange: { range, values: [[value]] } }),
    });
    const d = await r.json();
    if (d.code !== 0) {
      console.error("[FEISHU/UPDATE] Error:", d.code, d.msg);
      return { ok: false, error: d.msg };
    }
    return { ok: true };
  } catch (e) {
    console.error("[FEISHU/UPDATE] Fetch error:", e.message);
    return { ok: false, error: e.message };
  }
}

// ─── Batch Queue ───
// 用于批量追加行，减少 API 调用
const queue = [];
let flushTimer = null;

export function enqueueAppend(values, onResult) {
  queue.push({ values, onResult });
  if (queue.length >= 10) flushQueue();
}

export function startFeishuFlush() {
  if (flushTimer) return;
  flushTimer = setInterval(flushQueue, 3000);
}

export function stopFeishuFlush() {
  if (flushTimer) { clearInterval(flushTimer); flushTimer = null; }
  if (queue.length > 0) flushQueue();
}

async function flushQueue() {
  if (queue.length === 0) return;
  const batch = queue.splice(0);
  for (const item of batch) {
    const result = await appendRow(item.values);
    if (item.onResult) item.onResult(result);
  }
}

// ─── Helper: 构建行数据 ───
export function buildRow(params) {
  const { timestamp, prompt, model, resolution, ratio, refImages, imageUrl, error } = params;
  const modelDisplay = model === "gpt-image-2" ? "跨境模型" : /qianwen|qwen/i.test(String(model || "")) ? "国产模型" : model;
  const refNames = [];
  for (let i = 0; i < 6; i++) refNames.push(refImages?.[i]?.name || "");
  // 自动从提示词中提取文案（格式：prompt...。文案：xxx）
  let copyText = "";
  const promptText = prompt || "";
  const copyMatch = promptText.match(/[。，]文案[：:](.+)$/s);
  if (copyMatch) copyText = copyMatch[1].trim();
  const cleanPrompt = copyMatch ? promptText.substring(0, copyMatch.index).trim() : promptText;
  return [
    timestamp,                          // A: 时间
    cleanPrompt.substring(0, 500),      // B: 提示词
    modelDisplay,                       // C: 模型
    resolution || "1K",                 // D: 分辨率
    ratio || "1:1",                     // E: 比例
    copyText.substring(0, 500),         // F: 文案
    ...refNames,                        // G-L: 参考图1-6
    imageUrl || "",                     // M: 返回的图
    error || "",                        // N: 失败/原因
  ];
}
