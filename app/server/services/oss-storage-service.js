import crypto from "node:crypto";
import { createCollection } from "../crypto/store.js";

const CONFIG_ID = "default";
const configStore = createCollection("oss_storage_config");

function cleanText(value, max = 240) {
  return String(value ?? "").trim().slice(0, max);
}

function normalizeEndpoint(value) {
  const raw = cleanText(value, 240).replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return raw;
}

function mask(value) {
  const text = cleanText(value, 240);
  if (!text) return "";
  if (text.length <= 8) return `${text.slice(0, 2)}***${text.slice(-2)}`;
  return `${text.slice(0, 4)}***${text.slice(-4)}`;
}

function readStored() {
  return configStore.findById(CONFIG_ID, { decryptFields: ["accessKeyId", "accessKeySecret"] }) || {};
}

function publicConfig(record = readStored()) {
  return {
    enabled: record.enabled === true,
    provider: "aliyun-oss",
    region: cleanText(record.region, 80),
    endpoint: normalizeEndpoint(record.endpoint),
    bucket: cleanText(record.bucket, 120),
    publicBaseUrl: cleanText(record.publicBaseUrl, 500),
    prefix: cleanText(record.prefix || "walangx", 120).replace(/^\/+|\/+$/g, ""),
    accessKeyIdMasked: mask(record.accessKeyId),
    accessKeyIdSet: Boolean(record.accessKeyId),
    accessKeySecretSet: Boolean(record.accessKeySecret),
    updatedAt: record.updatedAt || null,
  };
}

function assertValid(payload = {}) {
  const enabled = payload.enabled === true;
  const region = cleanText(payload.region, 80);
  const endpoint = normalizeEndpoint(payload.endpoint);
  const bucket = cleanText(payload.bucket, 120);
  if (!enabled) return { enabled: false, region, endpoint, bucket };
  if (!region || !endpoint || !bucket) {
    const error = new Error("启用 OSS 前请填写地域、Endpoint 和 Bucket");
    error.code = "OSS_CONFIG_INCOMPLETE";
    throw error;
  }
  return { enabled: true, region, endpoint, bucket };
}

function encodeObjectPath(objectPath) {
  return String(objectPath || "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function endpointUrl(endpoint) {
  const value = normalizeEndpoint(endpoint);
  return /^https?:\/\//i.test(String(endpoint || "")) ? String(endpoint).replace(/\/+$/, "") : `https://${value}`;
}

function bucketEndpoint(config) {
  const base = new URL(endpointUrl(config.endpoint));
  const bucket = String(config.bucket || "").trim();
  if (bucket && !base.hostname.toLowerCase().startsWith(`${bucket.toLowerCase()}.`)) {
    base.hostname = `${bucket}.${base.hostname}`;
  }
  return base.toString().replace(/\/+$/, "");
}

function canonicalResource(config, objectPath) {
  return `/${config.bucket}/${String(objectPath || "").replace(/^\/+/, "")}`;
}

function canonicalHeaders(headers = {}) {
  return Object.entries(headers)
    .map(([key, value]) => [String(key).toLowerCase().trim(), String(value).trim()])
    .filter(([key]) => key.startsWith("x-oss-"))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}:${value}\n`)
    .join("");
}

function signAuthorization(config, method, objectPath, { contentMd5 = "", contentType = "", date = "", headers = {} } = {}) {
  const stringToSign = [
    method.toUpperCase(),
    contentMd5,
    contentType,
    date,
    canonicalHeaders(headers) + canonicalResource(config, objectPath),
  ].join("\n");
  const signature = crypto.createHmac("sha1", config.accessKeySecret).update(stringToSign).digest("base64");
  return `OSS ${config.accessKeyId}:${signature}`;
}

function objectUrl(config, objectPath) {
  const encodedPath = encodeObjectPath(objectPath);
  const base = String(config.publicBaseUrl || "").replace(/\/+$/, "");
  if (base) return `${base}/${encodedPath}`;
  return `${bucketEndpoint(config)}/${encodedPath}`;
}

function runtimeReady(config = getOssStorageRuntimeConfig()) {
  return Boolean(config.enabled && config.region && config.endpoint && config.bucket && config.accessKeyId && config.accessKeySecret);
}

async function requestObject(method, objectPath, { body = undefined, contentType = "", contentLength = "", timeoutMs = 60000, requestHeaders = {} } = {}) {
  const config = getOssStorageRuntimeConfig();
  if (!runtimeReady(config)) throw new Error("OSS 尚未配置完整");
  const date = new Date().toUTCString();
  const headers = { Date: date, ...requestHeaders };
  if (contentType) headers["Content-Type"] = contentType;
  if (contentLength !== "") headers["Content-Length"] = String(contentLength);
  headers.Authorization = signAuthorization(config, method, objectPath, { contentType, date, headers });
  const response = await fetch(`${bucketEndpoint(config)}/${encodeObjectPath(objectPath)}`, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  return response;
}

export function isOssStorageEnabled() {
  return runtimeReady();
}

export function getOssObjectUrl(objectPath, config = getOssStorageRuntimeConfig()) {
  if (!runtimeReady(config) || !objectPath) return "";
  return objectUrl(config, objectPath);
}

export function getOssSignedObjectUrl(objectPath, { expiresInSeconds = 900 } = {}, config = getOssStorageRuntimeConfig()) {
  if (!runtimeReady(config) || !objectPath) return "";
  const expires = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(3600, Number(expiresInSeconds) || 900));
  const stringToSign = ["GET", "", "", String(expires), canonicalResource(config, objectPath)].join("\n");
  const signature = crypto.createHmac("sha1", config.accessKeySecret).update(stringToSign).digest("base64");
  const url = new URL(objectUrl({ ...config, publicBaseUrl: "" }, objectPath));
  url.searchParams.set("OSSAccessKeyId", config.accessKeyId);
  url.searchParams.set("Expires", String(expires));
  url.searchParams.set("Signature", signature);
  return url.toString();
}

export async function putOssObject(objectPath, body, contentType = "application/octet-stream") {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body || "");
  if (!buffer.length) throw new Error("OSS 对象内容为空");
  const response = await requestObject("PUT", objectPath, { body: buffer, contentType, contentLength: buffer.length });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`OSS 上传失败 (${response.status})${detail ? `：${detail.slice(0, 180)}` : ""}`);
  }
  const config = getOssStorageRuntimeConfig();
  return { path: objectPath, publicUrl: config.publicBaseUrl ? getOssObjectUrl(objectPath, config) : "", size: buffer.length };
}

export async function headOssObject(objectPath) {
  const response = await requestObject("HEAD", objectPath);
  if (!response.ok) return { ok: false, status: response.status, size: 0, mime: "" };
  return {
    ok: true,
    status: response.status,
    size: Number(response.headers.get("content-length") || 0),
    mime: String(response.headers.get("content-type") || "").toLowerCase(),
    publicUrl: getOssObjectUrl(objectPath),
  };
}

export async function getOssObjectBuffer(objectPath, { timeoutMs = 60000 } = {}) {
  const response = await requestObject("GET", objectPath, { timeoutMs });
  if (!response.ok) throw new Error(`OSS 读取失败 (${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Return the upstream response so HTTP media routes can forward Range reads
 * without buffering the complete object in the application process.
 */
export async function getOssObjectResponse(objectPath, { range = "", timeoutMs = 60000 } = {}) {
  const response = await requestObject("GET", objectPath, {
    timeoutMs,
    requestHeaders: range ? { Range: String(range) } : {},
  });
  if (!response.ok && response.status !== 416) throw new Error(`OSS 读取失败 (${response.status})`);
  return response;
}

export async function deleteOssObjects(objectPaths = []) {
  const paths = [...new Set((Array.isArray(objectPaths) ? objectPaths : [objectPaths]).map((value) => String(value || "").replace(/^\/+/, "")).filter(Boolean))];
  const results = [];
  for (const objectPath of paths) {
    const response = await requestObject("DELETE", objectPath);
    if (!response.ok && response.status !== 404) {
      const detail = await response.text().catch(() => "");
      throw new Error(`OSS 删除失败 (${response.status})${detail ? `：${detail.slice(0, 180)}` : ""}`);
    }
    results.push(objectPath);
  }
  return results;
}

export async function testOssStorageConnection() {
  const validation = validateOssStorageConfig();
  if (!validation.ok) return { ok: false, validation, message: validation.message };
  const config = getOssStorageRuntimeConfig();
  const key = `${config.prefix || "walangx"}/.walangx/health/${crypto.randomUUID()}.txt`;
  try {
    await putOssObject(key, Buffer.from("walangx-oss-health", "utf8"), "text/plain; charset=utf-8");
    const head = await headOssObject(key);
    await deleteOssObjects([key]);
    return { ok: Boolean(head.ok && head.size === 18), validation, objectPath: key, message: "OSS 真实连接、写入、读取和删除测试通过" };
  } catch (error) {
    try { await deleteOssObjects([key]); } catch {}
    return { ok: false, validation, objectPath: key, message: error?.message || "OSS 连接测试失败" };
  }
}

export function getOssStorageConfig() {
  return publicConfig();
}

export function getOssStorageRuntimeConfig() {
  const record = readStored();
  return {
    ...publicConfig(record),
    accessKeyId: cleanText(record.accessKeyId, 240),
    accessKeySecret: cleanText(record.accessKeySecret, 500),
  };
}

export function saveOssStorageConfig(payload = {}) {
  const current = readStored();
  const base = assertValid(payload);
  const updates = {
    ...base,
    publicBaseUrl: cleanText(payload.publicBaseUrl, 500),
    prefix: cleanText(payload.prefix || "walangx", 120).replace(/^\/+|\/+$/g, ""),
    updatedAt: new Date().toISOString(),
  };
  const accessKeyId = cleanText(payload.accessKeyId, 240);
  const accessKeySecret = cleanText(payload.accessKeySecret, 500);
  if (accessKeyId) updates.accessKeyId = accessKeyId;
  if (accessKeySecret) updates.accessKeySecret = accessKeySecret;
  const record = current.id
    ? configStore.update(CONFIG_ID, updates, { encryptFields: ["accessKeyId", "accessKeySecret"] })
    : configStore.insert({ id: CONFIG_ID, ...updates }, { encryptFields: ["accessKeyId", "accessKeySecret"] });
  return publicConfig(record ? readStored() : record);
}

export function clearOssStorageConfig() {
  configStore.delete(CONFIG_ID);
  return publicConfig({});
}

export function validateOssStorageConfig() {
  const config = getOssStorageRuntimeConfig();
  const missing = [];
  if (!config.region) missing.push("region");
  if (!config.endpoint) missing.push("endpoint");
  if (!config.bucket) missing.push("bucket");
  if (!config.accessKeyId) missing.push("accessKeyId");
  if (!config.accessKeySecret) missing.push("accessKeySecret");
  return {
    ok: config.enabled && missing.length === 0,
    enabled: config.enabled,
    missing,
    message: !config.enabled
      ? "OSS 尚未启用"
      : missing.length
        ? `OSS 配置不完整，缺少：${missing.join("、")}`
        : "OSS 配置字段完整，尚未执行真实连接测试",
  };
}
