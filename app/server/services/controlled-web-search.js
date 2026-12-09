import fs from "fs";
import { createHash } from "crypto";
import { dirname, join } from "path";

const DEFAULTS = {
  enabled: false,
  autoTrigger: true,
  endpoint: "",
  apiKey: "",
  maxResults: 3,
  cacheMinutes: 720,
  dailyLimitPerUser: 20,
};

const SEARCH_INTENT_RE = /(最新|趋势|市场|平台规则|规则更新|政策|竞品|价格|爆款|热卖|热点|行业|电商知识|搜索|联网|查一下|查找|today|latest|trend|market|competitor|policy|price|search)/i;
const INTERNAL_INTENT_RE = /(积分|会员|订单|卡密|余额|我的任务|任务失败|生成失败|退款|站内|后台|配置|维护|模型状态|api key|token|手机号|邮箱)/i;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJSON(file, data) {
  ensureDir(dirname(file));
  const tempFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tempFile, file);
}

function todayKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function hashKey(text) {
  return createHash("sha256").update(String(text || "")).digest("hex");
}

export function normalizeWebSearchConfig(config = {}) {
  const merged = { ...DEFAULTS, ...(config || {}) };
  merged.maxResults = Math.max(1, Math.min(5, Number(merged.maxResults || DEFAULTS.maxResults)));
  merged.cacheMinutes = Math.max(5, Math.min(1440, Number(merged.cacheMinutes || DEFAULTS.cacheMinutes)));
  merged.dailyLimitPerUser = Math.max(0, Math.min(200, Number(merged.dailyLimitPerUser || DEFAULTS.dailyLimitPerUser)));
  return merged;
}

export function shouldTriggerWebSearch(query, config = {}) {
  const cfg = normalizeWebSearchConfig(config);
  const text = String(query || "").trim();
  if (!cfg.enabled) return { ok: false, reason: "disabled" };
  if (!text) return { ok: false, reason: "empty" };
  if (INTERNAL_INTENT_RE.test(text)) return { ok: false, reason: "internal_or_private" };
  if (!cfg.autoTrigger && !/(搜索|联网|查一下|查找|search)/i.test(text)) return { ok: false, reason: "manual_required" };
  if (!SEARCH_INTENT_RE.test(text)) return { ok: false, reason: "no_search_intent" };
  return { ok: true, reason: "matched_intent" };
}

export function sanitizeSearchQuery(query) {
  return String(query || "")
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, "sk-***")
    .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/gi, "Bearer ***")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\b1[3-9]\d{9}\b/g, "[phone]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

function normalizeSearchResults(raw, maxResults) {
  const candidates =
    raw?.results ||
    raw?.organic_results ||
    raw?.webPages?.value ||
    raw?.items ||
    raw?.data ||
    [];
  if (!Array.isArray(candidates)) return [];
  return candidates
    .map(item => ({
      title: String(item.title || item.name || item.heading || "").trim().slice(0, 120),
      snippet: String(item.snippet || item.description || item.summary || item.content || "").trim().slice(0, 280),
      url: String(item.url || item.link || item.href || "").trim().slice(0, 300),
    }))
    .filter(item => item.title || item.snippet || item.url)
    .slice(0, maxResults);
}

function buildSearchUrl(endpoint, query) {
  const encoded = encodeURIComponent(query);
  if (endpoint.includes("{query}")) return endpoint.replace(/\{query\}/g, encoded);
  const separator = endpoint.includes("?") ? "&" : "?";
  return `${endpoint}${separator}q=${encoded}`;
}

export function createControlledWebSearch({ dataDir, fetchFn = globalThis.fetch } = {}) {
  const agentDir = join(dataDir || process.cwd(), "agent");
  const cacheFile = join(agentDir, "web-search-cache.json");
  const usageFile = join(agentDir, "web-search-usage.json");

  async function search({ query, config, userId = "anonymous" } = {}) {
    const cfg = normalizeWebSearchConfig(config);
    const trigger = shouldTriggerWebSearch(query, cfg);
    const safeQuery = sanitizeSearchQuery(query);
    if (!trigger.ok) return { triggered: false, reason: trigger.reason, query: safeQuery, results: [] };
    if (!safeQuery) return { triggered: false, reason: "empty_after_sanitize", query: "", results: [] };
    if (!cfg.endpoint) return { triggered: false, reason: "endpoint_missing", query: safeQuery, results: [] };
    if (!fetchFn) return { triggered: false, reason: "fetch_missing", query: safeQuery, results: [] };

    const day = todayKey();
    const usage = readJSON(usageFile, {});
    const usageKey = `${day}:${userId || "anonymous"}`;
    const used = Number(usage[usageKey] || 0);
    if (cfg.dailyLimitPerUser > 0 && used >= cfg.dailyLimitPerUser) {
      return { triggered: false, reason: "daily_limit", query: safeQuery, results: [] };
    }

    const cache = readJSON(cacheFile, {});
    const cacheKey = hashKey(`${cfg.endpoint}\n${safeQuery}`);
    const cached = cache[cacheKey];
    if (cached?.expiresAt && Date.parse(cached.expiresAt) > Date.now()) {
      return { triggered: true, cached: true, query: safeQuery, results: cached.results || [] };
    }

    const headers = { Accept: "application/json" };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    const resp = await fetchFn(buildSearchUrl(cfg.endpoint, safeQuery), {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(12000),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const message = data?.error?.message || data?.message || `HTTP ${resp.status}`;
      return { triggered: true, ok: false, query: safeQuery, reason: "upstream_error", error: String(message).slice(0, 160), results: [] };
    }

    const results = normalizeSearchResults(data, cfg.maxResults);
    cache[cacheKey] = {
      query: safeQuery,
      results,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + cfg.cacheMinutes * 60 * 1000).toISOString(),
    };
    usage[usageKey] = used + 1;
    writeJSON(cacheFile, cache);
    writeJSON(usageFile, usage);
    return { triggered: true, cached: false, query: safeQuery, results };
  }

  function formatForPrompt(result) {
    if (!result?.triggered) return `网络搜索未触发：${result?.reason || "unknown"}`;
    if (result.error) return `网络搜索尝试失败：${result.error}`;
    if (!result.results?.length) return `网络搜索已触发，但没有可用摘要。查询：${result.query}`;
    return [
      `网络搜索摘要（查询：${result.query}${result.cached ? "，缓存" : ""}）：`,
      ...result.results.map((item, idx) => [
        `${idx + 1}. ${item.title || item.url || "Untitled"}`,
        item.snippet ? `摘要：${item.snippet}` : "",
        item.url ? `来源：${item.url}` : "",
      ].filter(Boolean).join("\n")),
    ].join("\n\n");
  }

  return { search, formatForPrompt };
}
