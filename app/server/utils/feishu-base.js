/**
 * 飞书多维表格 API — 记录生成结果
 * 文字信息直接写入，图片通过 file_token 挂到附件字段
 */

import { env } from "../config/env.js";

const BASE_URL = "https://open.feishu.cn/open-apis";

let cachedToken = "", tokenExpiresAt = 0;

async function getTenantToken() {
  if (cachedToken && Date.now() < tokenExpiresAt) return cachedToken;
  if (!env.FEISHU_APP_ID || !env.FEISHU_APP_SECRET) return "";
  try {
    const r = await fetch(`${BASE_URL}/auth/v3/tenant_access_token/internal`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: env.FEISHU_APP_ID, app_secret: env.FEISHU_APP_SECRET }),
    });
    const d = await r.json();
    if (d.code !== 0) return "";
    cachedToken = d.tenant_access_token;
    tokenExpiresAt = Date.now() + (d.expire - 300) * 1000;
    return cachedToken;
  } catch { return ""; }
}

const APP_TOKEN = "XzTPbrcEaabOmss6TX8c9Ey8n9f";
const TABLE_ID = "tbl0jrf8Xy3XNX0R";

// 字段名 → field_id 映射（懒加载）
let fieldMap = null;
async function getFieldMap() {
  if (fieldMap) return fieldMap;
  const token = await getTenantToken();
  if (!token) return {};
  try {
    const r = await fetch(`${BASE_URL}/bitable/v1/apps/${APP_TOKEN}/tables/${TABLE_ID}/fields`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const d = await r.json();
    if (d.code !== 0) return {};
    fieldMap = {};
    for (const f of d.data?.items || []) fieldMap[f.field_name] = f.field_id;
    return fieldMap;
  } catch { return {}; }
}

/**
 * 上传图片到飞书云盘，获取 file_token
 * parent_type=bitable_file 对应多维表格附件
 */
async function uploadImage(base64Data, filename) {
  const token = await getTenantToken();
  if (!token) return "";

  const clean64 = base64Data.replace(/^data:image\/[a-z]+;base64,/, "");
  const buf = Buffer.from(clean64, "base64");

  try {
    const formData = new FormData();
    formData.append("file_name", filename || "image.png");
    formData.append("parent_type", "bitable_image");
    formData.append("parent_node", APP_TOKEN);
    formData.append("size", buf.length.toString());
    formData.append("file", new Blob([buf], { type: "image/png" }), filename || "image.png");

    const r = await fetch(`${BASE_URL}/drive/v1/medias/upload_all`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    const d = await r.json();
    if (d.code !== 0) { console.error("[FEISHU/UPLOAD]", d.code, d.msg); return ""; }
    return d.data?.file_token || d.data?.token || "";
  } catch (e) { console.error("[FEISHU/UPLOAD]", e.message); return ""; }
}

/**
 * 挂 file_token 到记录的附件字段
 * 格式：{"fields": {"结果图1": [{"file_token": "boxxxx"}]}}
 */
async function attachFileToken(recordId, fieldName, fileToken) {
  const token = await getTenantToken();
  if (!token) return { ok: false, error: "no_token" };

  try {
    const r = await fetch(`${BASE_URL}/bitable/v1/apps/${APP_TOKEN}/tables/${TABLE_ID}/records/${recordId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields: { [fieldName]: [{ file_token: fileToken }] } }),
    });
    const d = await r.json();
    if (d.code !== 0) return { ok: false, error: d.msg };
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
}

/**
 * 创建记录（文字信息）
 */
export async function createRecord(fields) {
  const token = await getTenantToken();
  if (!token) return { ok: false, error: "no_token" };
  try {
    const r = await fetch(`${BASE_URL}/bitable/v1/apps/${APP_TOKEN}/tables/${TABLE_ID}/records`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields }),
    });
    const d = await r.json();
    if (d.code !== 0) return { ok: false, error: d.msg };
    return { ok: true, recordId: d.data?.record?.record_id || "" };
  } catch (e) { return { ok: false, error: e.message }; }
}

/**
 * 完整链路：创建记录 → 挂图片
 */
export async function recordGenerationToBase(data) {
  const { prompt, model, resolution, createdAt, refImages, resultUrls, error } = data;

  const fields = {
    "时间": createdAt ? new Date(createdAt).getTime() : Date.now(),
    "提示词": (prompt || "").substring(0, 500),
    "模型": model || "",
    "分辨率": resolution || "",
    "比例": resolution ? (resolution.match(/^(\d+)x\1$/) ? "1:1" : resolution) : "",
    "失败原因": error || "",
  };

  const record = await createRecord(fields);
  if (!record.ok) {
    console.error("[FEISHU/BASE] 创建记录失败:", record.error);
    return;
  }
  const recordId = record.recordId;
  console.log("[FEISHU/BASE] 记录创建:", recordId);

  // 上传参考图并挂附件
  if (refImages?.length > 0) {
    for (let i = 0; i < Math.min(refImages.length, 6); i++) {
      const img = refImages[i];
      if (!img) continue;
      const raw64 = typeof img === "string" ? img : (img.base64 || "");
      if (!raw64) continue;
      const mime = (typeof img === "object" && img.mime) || "image/jpeg";
      const name = img.name || `ref_${i}.${mime.split("/")[1] || "jpg"}`;
      const ft = await uploadImage(raw64, name);
      if (!ft) { console.log(`  参考图${i+1} ✗ upload failed`); continue; }
      const r = await attachFileToken(recordId, `参考图${i+1}`, ft);
      if (r.ok) console.log(`  参考图${i+1} ✓`);
      else console.log(`  参考图${i+1} ✗ ${r.error}`);
      await new Promise(r => setTimeout(r, 200));
    }
  }

  // 下载结果图并上传挂附件
  if (resultUrls?.length > 0) {
    for (let i = 0; i < Math.min(resultUrls.length, 15); i++) {
      const imgUrl = typeof resultUrls[i] === "string" ? resultUrls[i] : (resultUrls[i]?.url || "");
      if (!imgUrl) continue;
      try {
        const resp = await fetch(imgUrl);
        if (!resp.ok) { console.log(`  结果图${i+1} ✗ HTTP ${resp.status}`); continue; }
        const buf = Buffer.from(await resp.arrayBuffer());
        const b64 = buf.toString("base64");
        const ext = imgUrl.match(/\.(\w+)(\?|$)/)?.[1] || "png";
        const ft = await uploadImage(b64, `result_${i}.${ext}`);
        if (!ft) { console.log(`  结果图${i+1} ✗ upload failed`); continue; }
        const r = await attachFileToken(recordId, `结果图${i+1}`, ft);
        if (r.ok) console.log(`  结果图${i+1} ✓ (${(buf.length/1024).toFixed(1)}KB)`);
        else console.log(`  结果图${i+1} ✗ ${r.error}`);
      } catch (e) { console.log(`  结果图${i+1} ✗ ${e.message}`); }
      await new Promise(r => setTimeout(r, 200));
    }
  }

  console.log("[FEISHU/BASE] 完成");
  return recordId;
}
