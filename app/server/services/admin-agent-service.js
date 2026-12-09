import fs from "fs";
import { dirname, join } from "path";
import { createControlledWebSearch, normalizeWebSearchConfig } from "./controlled-web-search.js";
import { createAdminAgentSkillRuntime, publicAgentSkillRun, publicModelAliasHints } from "./admin-agent-skills.js";
import { createAdminAgentExecutorRegistry, planAdminAgentAction } from "./admin-agent-executors.js";
import { normalizeOpenClawBridgeConfig, redactOpenClawBridgeConfig } from "./openclaw-agent-bridge.js";

const DEFAULT_AGENT_CONFIG = {
  enabled: true,
  textProvider: "qwen",
  textModel: "qwen-3.7-plus",
  // 用户侧浪浪对话模型独立于后台运维 Agent 的 textModel。
  chatModelId: "gemini-3.8-flash",
  textBaseUrl: "",
  textApiKey: "",
  visionEnabled: false,
  visionProvider: "qwen",
  visionModel: "",
  visionBaseUrl: "",
  webSearch: {
    enabled: true,
    autoTrigger: true,
    endpoint: "",
    apiKey: "",
    maxResults: 3,
    cacheMinutes: 720,
    dailyLimitPerUser: 20,
    costNotice: true,
  },
  rag: {
    enabled: true,
    topK: 3,
    summaryMaxChars: 800,
    recentRounds: 3,
  },
  skills: {
    enabled: true,
    allowReadOnlyExecution: true,
    allowConfirmedExecution: true,
  },
  openClaw: {
    enabled: false,
    inboundEnabled: false,
    sharedSecret: "",
    maxClockSkewSeconds: 300,
  },
  ops: {
    minInspectIntervalMinutes: 210,
    quietHours: { start: "20:00", end: "07:00" },
    dailyReportAt: "19:30",
    repairPolicy: {
      consecutiveFailureThreshold: 3,
      failureWindowMinutes: 10,
      baselineMaxAgeHours: 36,
    },
  },
  safety: {
    allowDirectWrite: false,
    requireConfirmForDangerousActions: true,
    dangerousActions: ["refund", "restart", "deploy", "delete", "overwrite", "model_config"],
  },
  updatedAt: null,
};

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function loadJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function saveJSON(file, data) {
  ensureDir(dirname(file));
  const tempFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tempFile, file);
}

function describeActionReview(action, status) {
  const title = action?.title || action?.type || "该操作";
  if (status === "completed") {
    return `已执行「${title}」，执行结果已写入运维日记。`;
  }
  if (status === "failed") {
    return `「${title}」执行失败，未伪装为成功；请查看任务错误后再决定是否手动处理。`;
  }
  if (status === "rolled_back") {
    return `「${title}」验证未通过，已自动回滚到执行前快照；没有保留半完成修改。`;
  }
  if (status === "acknowledged") {
    return `已确认知晓「${title}」。该记录没有白名单执行器，因此只更新告警状态，没有修改系统。`;
  }
  if (status === "rejected") {
    return `已拒绝「${title}」。未执行任何系统修改。`;
  }
  return `已更新「${title}」状态为 ${status}。`;
}

function mergeConfig(current, patch) {
  const next = {
    ...DEFAULT_AGENT_CONFIG,
    ...current,
    ...patch,
    webSearch: normalizeWebSearchConfig({ ...DEFAULT_AGENT_CONFIG.webSearch, ...(current.webSearch || {}), ...(patch.webSearch || {}) }),
    rag: { ...DEFAULT_AGENT_CONFIG.rag, ...(current.rag || {}), ...(patch.rag || {}) },
    skills: { ...DEFAULT_AGENT_CONFIG.skills, ...(current.skills || {}), ...(patch.skills || {}) },
    openClaw: normalizeOpenClawBridgeConfig({ ...DEFAULT_AGENT_CONFIG.openClaw, ...(current.openClaw || {}), ...(patch.openClaw || {}) }),
    ops: {
      ...DEFAULT_AGENT_CONFIG.ops,
      ...(current.ops || {}),
      ...(patch.ops || {}),
      repairPolicy: {
        ...DEFAULT_AGENT_CONFIG.ops.repairPolicy,
        ...(current.ops?.repairPolicy || {}),
        ...(patch.ops?.repairPolicy || {}),
      },
    },
    safety: { ...DEFAULT_AGENT_CONFIG.safety, ...(current.safety || {}), ...(patch.safety || {}) },
    updatedAt: new Date().toISOString(),
  };
  next.rag.topK = Math.max(1, Math.min(5, Number(next.rag.topK || 3)));
  next.rag.recentRounds = Math.max(1, Math.min(6, Number(next.rag.recentRounds || 3)));
  next.webSearch.maxResults = Math.max(1, Math.min(5, Number(next.webSearch.maxResults || 3)));
  next.ops.minInspectIntervalMinutes = Math.max(210, Number(next.ops.minInspectIntervalMinutes || 210));
  next.ops.repairPolicy.consecutiveFailureThreshold = Math.max(2, Math.min(10, Number(next.ops.repairPolicy.consecutiveFailureThreshold || 3)));
  next.ops.repairPolicy.failureWindowMinutes = Math.max(1, Math.min(120, Number(next.ops.repairPolicy.failureWindowMinutes || 10)));
  next.ops.repairPolicy.baselineMaxAgeHours = Math.max(1, Math.min(168, Number(next.ops.repairPolicy.baselineMaxAgeHours || 36)));
  return next;
}

function redactConfig(config) {
  const copy = JSON.parse(JSON.stringify(config || {}));
  copy.hasTextApiKey = Boolean(copy.textApiKey);
  copy.hasVisionApiKey = Boolean(copy.visionApiKey);
  copy.webSearch = { ...(copy.webSearch || {}), hasApiKey: Boolean(copy.webSearch?.apiKey) };
  delete copy.textApiKey;
  delete copy.visionApiKey;
  if (copy.webSearch) delete copy.webSearch.apiKey;
  copy.openClaw = redactOpenClawBridgeConfig(copy.openClaw);
  return copy;
}

function redactText(text = "") {
  return String(text)
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, "sk-***")
    .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/gi, "Bearer ***")
    .slice(0, 2000);
}

function sanitizeActionValue(value, key = "", depth = 0) {
  if (depth > 6) return "[omitted]";
  if (/api.?key|authorization|cookie|password|secret|token|hash/i.test(key)) return undefined;
  if (Array.isArray(value)) {
    return value.map(item => sanitizeActionValue(item, "", depth + 1)).filter(item => item !== undefined).slice(0, 100);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .map(([childKey, childValue]) => [childKey, sanitizeActionValue(childValue, childKey, depth + 1)])
      .filter(([, childValue]) => childValue !== undefined));
  }
  if (typeof value === "string") return redactText(value).slice(0, 1000);
  if (["number", "boolean"].includes(typeof value) || value === null) return value;
  return undefined;
}

function readTail(file, limit = 30) {
  try {
    const content = fs.readFileSync(file, "utf8").trim();
    if (!content) return [];
    return content.split("\n").filter(Boolean).slice(-limit);
  } catch {
    return [];
  }
}

function summarizeJobs(jobs = []) {
  const summary = { total: jobs.length, queued: 0, running: 0, failed: 0, completed: 0 };
  for (const job of jobs) {
    if (["queued", "paused"].includes(job.status)) summary.queued += 1;
    else if (["running", "validating", "model_call"].includes(job.status)) summary.running += 1;
    else if (String(job.status || "").startsWith("failed")) summary.failed += 1;
    else if (job.status === "completed") summary.completed += 1;
  }
  return summary;
}

function isFailedTaskQuery(message = "") {
  const text = String(message || "").trim();
  if (!text) return false;
  return /(失败任务|任务失败|失败详情|失败明细|失败日志|错误详情|错误日志|最近.*失败|最新.*失败|为什么.*失败|失败原因)/i.test(text);
}

function redactDiagnosticText(value, max = 360) {
  return redactText(value || "")
    .replace(/([?&](?:key|token|api[-_]?key|signature|authorization)=)[^&\s]+/gi, "$1***")
    .replace(/https?:\/\/[^\s]+/gi, url => url.replace(/\?.*$/, ""))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function requestFacts(job = {}) {
  const snapshot = job?.requestSnapshot || {};
  return Object.fromEntries(Object.entries({
    resolution: snapshot.resolution || snapshot.resolutionKey,
    quality: snapshot.quality,
    ratio: snapshot.ratio || snapshot.aspectRatio,
    count: snapshot.count || snapshot.n || snapshot.outputCount,
    workflow: snapshot.role || job.workflowId,
  }).filter(([, value]) => value !== undefined && value !== null && value !== ""));
}

function explainTaskFailure(job = {}) {
  const code = String(job?.error?.code || "").trim();
  const message = redactDiagnosticText(job?.error?.message || "");
  const source = `${code} ${message}`.toLowerCase();
  let category = "上游生成失败";
  let nextStep = "根据下方的路由尝试检查首个失败供应商的日志、模型名和请求参数。";
  if (/401|403|auth|unauthori[sz]ed|forbidden|api.?key|credential/.test(source)) {
    category = "供应商鉴权失败";
    nextStep = "检查该供应商已保存的密钥是否生效、权限范围及模型白名单；不要在聊天中粘贴密钥。";
  } else if (/429|rate.?limit|quota|余额|额度/.test(source)) {
    category = "供应商限流或额度不足";
    nextStep = "检查供应商额度、并发和限流窗口；可暂时降低并发或让路由切至下一候选。";
  } else if (/timeout|timed out|超时/.test(source)) {
    category = "供应商响应超时";
    nextStep = "检查供应商响应时长与任务轮询；若持续超时，降低超时时间后让路由更快进入下一候选。";
  } else if (/model.*not found|模型.*不存在|unsupported|不支持|invalid.*(size|resolution|quality)|参数/.test(source)) {
    category = "模型或请求参数不兼容";
    nextStep = "核对该供应商适配器支持的模型、分辨率、质量和比例，避免把逻辑模型参数直接透传。";
  } else if (code === "PROCESS_RESTARTED") {
    category = "服务重启中断";
    nextStep = "该任务可安全重试；先检查部署或 PM2 重启记录，确认服务已稳定。";
  }
  return { code, message, category, nextStep };
}

function buildRecentFailureDiagnostics(jobs = [], limit = 5) {
  return [...jobs]
    .filter(job => String(job?.status || "").startsWith("failed"))
    .sort((left, right) => (Date.parse(right.updatedAt || right.createdAt || "") || 0) - (Date.parse(left.updatedAt || left.createdAt || "") || 0))
    .slice(0, limit)
    .map(job => {
      const error = explainTaskFailure(job);
      const routeAttempts = Array.isArray(job.routeAttempts) ? job.routeAttempts.map(attempt => ({
        providerId: redactDiagnosticText(attempt?.providerId || "", 120),
        index: Number.isFinite(Number(attempt?.index)) ? Number(attempt.index) + 1 : null,
        status: attempt?.status === "success" ? "success" : "failed",
        successes: Number(attempt?.successes || 0),
        failures: Number(attempt?.failures || 0),
        attemptedAt: attempt?.attemptedAt || "",
        error: {
          code: redactDiagnosticText(attempt?.error?.code || "", 120),
          message: redactDiagnosticText(attempt?.error?.message || "", 240),
        },
      })) : [];
      const routeAttemptEvents = Array.isArray(job.routeAttemptEvents) ? job.routeAttemptEvents.map(event => ({
        id: String(event?.id || ""),
        providerId: redactDiagnosticText(event?.providerId || "", 120),
        index: Number.isFinite(Number(event?.index)) ? Number(event.index) + 1 : null,
        status: event?.status === "success" ? "success" : "failed",
        attemptedAt: event?.attemptedAt || "",
        error: {
          code: redactDiagnosticText(event?.error?.code || "", 120),
          message: redactDiagnosticText(event?.error?.message || "", 240),
        },
      })) : [];
      return {
        jobId: String(job.jobId || ""),
        status: String(job.status || "failed"),
        modelId: String(job.modelId || ""),
        workflowId: String(job.workflowId || ""),
        createdAt: job.createdAt || "",
        updatedAt: job.updatedAt || "",
        request: requestFacts(job),
        routeAttempts,
        routeAttemptEvents,
        costStatus: String(job.costStatus || "none"),
        error,
      };
    });
}

function formatFailureDiagnostics(diagnostics = []) {
  if (!diagnostics.length) return "最近任务中没有已记录的失败任务。";
  const rows = diagnostics.map((item, index) => {
    const facts = Object.entries(item.request || {}).map(([key, value]) => `${key}=${value}`).join("，");
    const routeRows = item.routeAttemptEvents?.length ? item.routeAttemptEvents.slice(-8) : item.routeAttempts;
    const routes = routeRows.length
      ? routeRows.map(attempt => {
        const failure = attempt.status === "success" ? "成功" : `失败${attempt.failures ? ` (${attempt.failures} 次)` : ""}`;
        const detail = attempt.error?.message ? `，${attempt.error.code ? `${attempt.error.code}：` : ""}${attempt.error.message}` : "";
        return `${attempt.index ? `#${attempt.index} ` : ""}${attempt.providerId}：${failure}${detail}`;
      }).join(" -> ")
      : "未保存逐供应商路由尝试";
    return [
      `${index + 1}. 任务 ${item.jobId || "(无 ID)"}：${item.modelId || "未记录模型"} / ${item.workflowId || "生成"}，${item.status}。`,
      facts ? `请求：${facts}。` : "请求参数：历史任务未保存可读参数。",
      `路由：${routes}。`,
      `结论：${item.error.category}${item.error.code ? `（${item.error.code}）` : ""}${item.error.message ? `；原始摘要：${item.error.message}` : ""}。`,
      `建议：${item.error.nextStep}`,
      `账务：${item.costStatus === "refunded" ? "已退款" : item.costStatus === "charged" ? "已扣费，需结合账本确认是否已退款" : "未扣费或未记录扣费"}。`,
    ].join("\n");
  });
  return ["最近失败任务诊断（只读，已隐藏敏感信息）", ...rows].join("\n\n");
}

const REPAIR_PLAYBOOKS = Object.freeze([
  {
    id: "isolate_provider_and_verify_fallback",
    title: "隔离失败供应商并验证备用路由",
    appliesTo: ["供应商鉴权失败", "供应商限流或额度不足", "供应商响应超时", "上游生成失败"],
    effect: "仅停用失败供应商；备份原开关后测试同一逻辑模型的备用供应商，验证失败自动恢复。",
    requiresConfirmation: true,
  },
  {
    id: "adapter_release_required",
    title: "适配器参数不兼容",
    appliesTo: ["模型或请求参数不兼容"],
    effect: "仅给出受限排查清单，不自动改代码、模型参数或生产路由。",
    requiresConfirmation: false,
  },
  {
    id: "retry_after_restart",
    title: "服务重启中断",
    appliesTo: ["服务重启中断"],
    effect: "任务可安全重试；不修改模型或部署配置。",
    requiresConfirmation: false,
  },
]);

function isRepairRequest(message = "") {
  return /(?:修复|处理|隔离|恢复).{0,18}(?:失败|任务|供应商|路由)|(?:失败|任务|供应商|路由).{0,18}(?:修复|处理|隔离|恢复)/i.test(String(message || ""));
}

function hasFreshBaseline(provider, maxAgeHours) {
  const capturedAt = Date.parse(provider?.baseline?.capturedAt || "");
  return Number.isFinite(capturedAt) && Date.now() - capturedAt <= maxAgeHours * 60 * 60 * 1000;
}

function providerFailureEligibility(jobs = [], providerId = "", policy = {}) {
  const now = Date.now();
  const windowMs = Number(policy.failureWindowMinutes || 10) * 60 * 1000;
  const threshold = Number(policy.consecutiveFailureThreshold || 3);
  const events = jobs.flatMap(job => (Array.isArray(job?.routeAttemptEvents) ? job.routeAttemptEvents : []))
    .filter(event => event?.providerId === providerId && Number.isFinite(Date.parse(event?.attemptedAt || "")))
    .filter(event => now - Date.parse(event.attemptedAt) <= windowMs)
    .sort((left, right) => Date.parse(right.attemptedAt) - Date.parse(left.attemptedAt));
  let consecutiveFailures = 0;
  for (const event of events) {
    if (event.status === "success") break;
    consecutiveFailures += 1;
  }
  return {
    providerId,
    threshold,
    windowMinutes: Number(policy.failureWindowMinutes || 10),
    consecutiveFailures,
    eventCount: events.length,
    eligible: consecutiveFailures >= threshold,
  };
  next.chatModelId = String(next.chatModelId || "qwen-3.7-plus").trim().slice(0, 120);
}

function planFailureRepair(message, diagnostics = [], modelStore = {}, jobs = [], providerHealth = {}, policy = {}) {
  if (!isRepairRequest(message) || !diagnostics.length) return null;
  const latest = diagnostics[0];
  const providerId = [...(latest.routeAttemptEvents || []), ...(latest.routeAttempts || [])]
    .filter(item => item.status === "failed" && String(item.providerId || "").startsWith("model:"))
    .sort((left, right) => Date.parse(right.attemptedAt || 0) - Date.parse(left.attemptedAt || 0))[0]?.providerId || "";
  const providerModelId = providerId.replace(/^model:/, "");
  const playbook = REPAIR_PLAYBOOKS.find(item => item.appliesTo.includes(latest.error.category));
  if (!playbook) return null;
  if (playbook.id !== "isolate_provider_and_verify_fallback") {
    return {
      type: "repair_advice",
      title: `受限修复建议：${playbook.title}`,
      summary: playbook.effect,
      message: "该场景未开放自动修改，避免 Agent 用不确定参数覆盖生产适配器。",
      riskLevel: "read_only",
      executable: false,
      requiresConfirmation: false,
    };
  }
  if (!providerModelId || !modelStore?.[providerModelId]) return null;
  const eligibility = providerFailureEligibility(jobs, providerId, policy);
  if (!eligibility.eligible) {
    return {
      type: "repair_advice",
      title: "尚未达到自动隔离阈值",
      summary: `${providerModelId} 在 ${eligibility.windowMinutes} 分钟内连续失败 ${eligibility.consecutiveFailures}/${eligibility.threshold} 次；仅记录与复测，不修改路由。`,
      riskLevel: "read_only",
      executable: false,
      requiresConfirmation: false,
    };
  }
  const providers = Array.isArray(providerHealth?.providers) ? providerHealth.providers : [];
  const target = providers.find(item => item.id === providerModelId);
  const maxAgeHours = Number(policy.baselineMaxAgeHours || 36);
  const fallback = providers.find(item => item.id !== providerModelId && item.logicalModelId === target?.logicalModelId && item.active && item.credentialConfigured && hasFreshBaseline(item, maxAgeHours));
  if (target?.baselineConfigurationMatches === false || fallback?.baselineConfigurationMatches === false) {
    return {
      type: "repair_advice",
      title: "成功基线配置已变化，拒绝自动隔离",
      summary: "供应商的模型、协议、模板、路由或参数适配配置已在成功基线后改变；请先完成一次新的健康测试。",
      riskLevel: "read_only",
      executable: false,
      requiresConfirmation: false,
    };
  }
  if (!hasFreshBaseline(target, maxAgeHours) || !fallback) {
    return {
      type: "repair_advice",
      title: "缺少可用基线，拒绝自动隔离",
      summary: "失败供应商与至少一个备用供应商必须具有新鲜的成功基线；请先完成健康检查后再决定修复。",
      riskLevel: "read_only",
      executable: false,
      requiresConfirmation: false,
    };
  }
  return {
    type: "repair_playbook",
    title: `${playbook.title}：${providerModelId}`,
    summary: `${playbook.effect} 来源任务：${latest.jobId || "未知"}。`,
    executor: "run_repair_playbook",
    payload: { playbookId: playbook.id, providerModelId },
    riskLevel: "safe_write",
    executable: true,
    requiresConfirmation: true,
  };
}

function isProviderRecoveryRequest(message = "") {
  const text = String(message || "");
  return /(?:复测|测试|验证).{0,28}(?:恢复|启用)|(?:恢复|启用).{0,28}(?:复测|测试|验证)/i.test(text);
}

function isProviderProbeRequest(message = "") {
  if (isProviderRecoveryRequest(message)) return false;
  return /(?:立即|手动|真实|健康)?(?:测试|复测|验证).{0,28}(?:供应商|节点|模型|[a-z][a-z0-9_-]*)|(?:供应商|节点|模型|[a-z][a-z0-9_-]*).{0,28}(?:立即|手动|真实|健康)?(?:测试|复测|验证)/i.test(String(message || ""));
}

function isProviderHealthOverviewRequest(message = "") {
  return /(?:检查|查看|查询).{0,28}(?:路由健康|路由状态|供应商健康|节点健康|熔断状态|故障中心|冷却状态)|(?:路由健康|路由状态|供应商健康|节点健康|熔断状态|故障中心|冷却状态).{0,28}(?:检查|查看|查询)/i.test(String(message || ""));
}

function findRecoveryProvider(message = "", providers = []) {
  const text = String(message || "").toLowerCase();
  const candidates = providers
    .map(provider => {
      const aliases = [provider?.id, provider?.label, provider?.logicalModelId, provider?.upstreamModel]
        .map(value => String(value || "").trim())
        .filter(Boolean);
      const matched = aliases.some(alias => text.includes(alias.toLowerCase()));
      return { provider, matched, longestAlias: Math.max(0, ...aliases.map(alias => alias.length)) };
    })
    .filter(item => item.matched)
    .sort((left, right) => right.longestAlias - left.longestAlias);
  return candidates[0]?.provider || null;
}

function planProviderRecovery(message, modelStore = {}, providerHealth = {}, policy = {}) {
  if (!isProviderRecoveryRequest(message)) return null;
  const providers = Array.isArray(providerHealth?.providers) ? providerHealth.providers : [];
  const provider = findRecoveryProvider(message, providers);
  if (!provider || !modelStore?.[provider.id]) return null;
  const maxAgeHours = Number(policy.baselineMaxAgeHours || 36);
  if (provider.active) {
    return {
      type: "repair_advice",
      title: "供应商当前已启用，无需恢复",
      summary: `${provider.id} 当前处于启用状态；请先查看健康测试记录，而不是重复恢复线路。`,
      riskLevel: "read_only",
      executable: false,
      requiresConfirmation: false,
    };
  }
  if (!provider.credentialConfigured) {
    return {
      type: "repair_advice",
      title: "供应商未配置凭证，不能恢复",
      summary: `${provider.id} 仍缺少可用凭证。请先在供应商配置中保存密钥，再完成一次健康测试。`,
      riskLevel: "read_only",
      executable: false,
      requiresConfirmation: false,
    };
  }
  if (provider.baselineConfigurationMatches === false) {
    return {
      type: "repair_advice",
      title: "成功基线配置已变化，不能自动恢复",
      summary: "供应商的模型、协议、模板、路由或参数适配配置已在成功基线后改变；请先手动健康测试，建立新的成功基线。",
      riskLevel: "read_only",
      executable: false,
      requiresConfirmation: false,
    };
  }
  if (!hasFreshBaseline(provider, maxAgeHours)) {
    return {
      type: "repair_advice",
      title: "缺少可用成功基线，不能自动恢复",
      summary: `${provider.id} 需要一条 ${maxAgeHours} 小时内、配置未漂移的成功基线，才能按原规格复测后恢复。`,
      riskLevel: "read_only",
      executable: false,
      requiresConfirmation: false,
    };
  }
  return {
    type: "provider_recovery",
    title: `复测并恢复供应商：${provider.id}`,
    summary: "先按最后成功基线直接验证；仅验证成功后恢复线路。验证失败则保持停用。",
    executor: "restore_provider_baseline",
    payload: { providerModelId: provider.id },
    riskLevel: "safe_write",
    executable: true,
    requiresConfirmation: true,
  };
}

function planProviderProbe(message, modelStore = {}, providerHealth = {}) {
  if (!isProviderProbeRequest(message)) return null;
  const providers = Array.isArray(providerHealth?.providers) ? providerHealth.providers : [];
  const provider = findRecoveryProvider(message, providers);
  if (!provider || !modelStore?.[provider.id]) return null;
  if (!provider.active) {
    return {
      type: "repair_advice",
      title: "供应商当前已停用，不能直接测试",
      summary: `${provider.id} 已停用。请使用“复测并恢复 ${provider.id}”，仅在最后成功基线验证通过后才会重新启用。`,
      riskLevel: "read_only",
      executable: false,
      requiresConfirmation: false,
    };
  }
  if (!provider.credentialConfigured) {
    return {
      type: "repair_advice",
      title: "供应商未配置凭证，不能测试",
      summary: `${provider.id} 缺少凭证。保存配置后再执行健康测试。`,
      riskLevel: "read_only",
      executable: false,
      requiresConfirmation: false,
    };
  }
  return {
    type: "provider_probe",
    title: `立即测试供应商：${provider.id}`,
    summary: "将发送一次不计费的直接 1K 健康请求，只写入测试记录和成功基线，不修改路由开关。",
    executor: "run_provider_probe",
    payload: { providerModelId: provider.id },
    riskLevel: "safe_write",
    executable: true,
    requiresConfirmation: true,
  };
}

function isProviderRuntimeActionRequest(message = "") {
  return /熔断|冷却|临时隔离/i.test(String(message || "")) && !isProviderHealthOverviewRequest(message);
}

function planProviderRuntimeAction(message, modelStore = {}, providerHealth = {}) {
  if (!isProviderRuntimeActionRequest(message)) return null;
  const providers = Array.isArray(providerHealth?.providers) ? providerHealth.providers : [];
  const provider = findRecoveryProvider(message, providers);
  if (!provider || !modelStore?.[provider.id]) return null;
  const recovery = /复测|恢复|解除|关闭熔断|结束冷却/i.test(String(message || ""));
  if (recovery) {
    if (!provider.circuit) {
      return { type: "repair_advice", title: "供应商当前未熔断", summary: `${provider.id} 当前可参与路由，无需执行熔断恢复。`, riskLevel: "read_only", executable: false, requiresConfirmation: false };
    }
    return {
      type: "provider_runtime_recovery",
      title: `复测并解除熔断：${provider.id}`,
      summary: "发送一次真实基线请求；仅成功时关闭熔断，失败则重新进入冷却。",
      executor: "recover_provider_runtime",
      payload: { providerModelId: provider.id },
      riskLevel: "safe_write",
      executable: true,
      requiresConfirmation: true,
    };
  }
  if (provider.circuit) {
    return { type: "repair_advice", title: "供应商已经处于熔断状态", summary: `${provider.id} 将在 ${provider.circuit.retryAt || "冷却结束后"} 自动复测。`, riskLevel: "read_only", executable: false, requiresConfirmation: false };
  }
  return {
    type: "provider_runtime_isolation",
    title: `临时隔离供应商：${provider.id}`,
    summary: "只从运行路由中临时移除，不修改模型启用配置；冷却结束后必须通过真实复测才能恢复。",
    executor: "isolate_provider_runtime",
    payload: { providerModelId: provider.id, cooldownMinutes: 15, reason: "Agent 指令临时隔离" },
    riskLevel: "safe_write",
    executable: true,
    requiresConfirmation: true,
  };
}

function formatProviderHealthOverview(message = "", providerHealth = {}) {
  if (!isProviderHealthOverviewRequest(message)) return "";
  const providers = Array.isArray(providerHealth?.providers) ? providerHealth.providers : [];
  const target = findRecoveryProvider(message, providers);
  const rows = (target ? providers.filter(item => item.logicalModelId === target.logicalModelId) : providers)
    .map(item => {
      const latest = item.latest;
      const status = !item.active ? "已停用" : item.circuit?.state === "recovering" ? "熔断恢复验证中" : item.circuit?.state === "open" ? `已熔断（${item.circuit.category || "unknown"}，复测时间 ${item.circuit.retryAt || "待定"}）` : !item.credentialConfigured ? "缺少凭证" : item.running ? "测试中" : latest?.status === "success" ? "最近测试成功" : latest?.status === "failed" ? `最近测试失败（${latest.category || "unknown"}）` : "尚无测试记录";
      return `- ${item.id}：${status}${latest?.completedAt ? `，${latest.completedAt}` : ""}`;
    });
  return rows.length ? `路由健康状态\n${rows.join("\n")}` : "未找到匹配的供应商健康记录。";
}

function isIncidentOverviewRequest(message = "") {
  return /(?:检查|查看|查询).{0,24}(?:账务对账|预留状态|账务异常|恢复中心)|(?:账务对账|预留状态|账务异常|恢复中心).{0,24}(?:检查|查看|查询)/i.test(String(message || ""));
}

function formatIncidentOverview(message = "", incident = {}) {
  if (!isIncidentOverviewRequest(message)) return "";
  const summary = incident?.reconciliation?.summary || incident?.summary || {};
  const issues = incident?.reconciliation?.issues || incident?.issues || [];
  return [
    "任务与账务对账（只读预览）",
    `待确认成功输出：${Number(summary.plannedCommits || 0)}；待释放失败预留：${Number(summary.plannedReleases || 0)}；孤儿预留：${Number(summary.orphanReservations || 0)}。`,
    issues.length ? `需要人工检查：${issues.slice(0, 5).map(item => `${item.jobId || "未知任务"}（${item.pendingOutputs || 0} 项）`).join("、")}。` : "没有发现需要人工处理的孤儿预留。",
    "Agent 仅报告预览，不会自动退款、补积分或处理孤儿预留。",
  ].join("\n");
}

function maybeDangerousAction(message) {
  const text = String(message || "").toLowerCase();
  const rules = [
    { type: "restart", words: ["重启", "restart", "pm2"] },
    { type: "refund", words: ["退款", "退积分", "refund"] },
    { type: "deploy", words: ["部署", "上线", "deploy", "push"] },
    { type: "overwrite", words: ["覆盖", "overwrite", "dist"] },
    { type: "delete", words: ["删除", "delete", "remove"] },
    { type: "model_config", words: ["修改模型", "切模型", "model config"] },
  ];
  return rules.find(rule => rule.words.some(word => text.includes(word))) || null;
}

function providerDefaultBaseUrl(provider = "") {
  const key = String(provider || "").toLowerCase();
  if (key.includes("deepseek")) return "https://api.deepseek.com/v1";
  if (key.includes("qwen") || key.includes("dashscope") || key.includes("aliyun")) return "https://dashscope.aliyuncs.com/compatible-mode/v1";
  if (key.includes("openai")) return "https://api.openai.com/v1";
  return "";
}

function compactJSONString(value, maxChars = 1600) {
  const text = JSON.stringify(value || {}, null, 2);
  return text.length > maxChars ? text.slice(0, maxChars) + "\n...[truncated]" : text;
}

function recentChatSummaries(rows = [], limit = 3) {
  return rows
    .filter(row => row?.type === "agent_chat")
    .slice(0, limit)
    .reverse()
    .map(row => {
      const user = redactText(row.message || "").slice(0, 500);
      const assistant = redactText(row.reply || row.replyPreview || "").slice(0, 700);
      return `用户：${user}\n助手：${assistant || "(无回复记录)"}`;
    });
}

export function createAdminAgentService({
  dataDir,
  apiLogFile,
  promptLogFile,
  skillRoot = join(dirname(dataDir), "skills"),
  getMaintenanceConfig,
  readJobs,
  getModelStore,
  getProviderHealthSummary = () => null,
  getProviderHealthOverview = () => ({ providers: [] }),
  getIncidentOverview = () => null,
  skillFetch,
  applyMaintenance,
  updateModelFlags,
  executeRepairPlaybook,
  executeProviderRecovery,
  executeProviderProbe,
  executeRuntimeIsolation,
  executeRuntimeRecovery,
}) {
  const agentDir = join(dataDir, "agent");
  const opsDir = join(dataDir, "ops");
  const configFile = join(agentDir, "agent-config.json");
  const actionsFile = join(agentDir, "agent-actions.json");
  const diaryFile = join(opsDir, "ops-diary.jsonl");
  const webSearch = createControlledWebSearch({ dataDir });
  const skillRuntime = createAdminAgentSkillRuntime({ skillRoot, getModelStore, fetchImpl: skillFetch || globalThis.fetch });
  const executorRegistry = createAdminAgentExecutorRegistry({ applyMaintenance, updateModelFlags, executeRepairPlaybook, executeProviderRecovery, executeProviderProbe, executeRuntimeIsolation, executeRuntimeRecovery });

  ensureDir(agentDir);
  ensureDir(opsDir);
  if (!fs.existsSync(configFile)) saveJSON(configFile, mergeConfig({}, {}));
  if (!fs.existsSync(actionsFile)) saveJSON(actionsFile, []);
  if (!fs.existsSync(diaryFile)) fs.writeFileSync(diaryFile, "", "utf8");

  function getConfig({ redacted = true } = {}) {
    const config = mergeConfig(loadJSON(configFile, DEFAULT_AGENT_CONFIG), {});
    return redacted ? redactConfig(config) : config;
  }

  function saveConfig(patch = {}) {
    const current = getConfig({ redacted: false });
    const nextPatch = { ...patch };
    if (!Object.prototype.hasOwnProperty.call(nextPatch, "textApiKey")) delete nextPatch.textApiKey;
    if (!Object.prototype.hasOwnProperty.call(nextPatch, "visionApiKey")) delete nextPatch.visionApiKey;
    if (nextPatch.textApiKey === "") delete nextPatch.textApiKey;
    if (nextPatch.visionApiKey === "") delete nextPatch.visionApiKey;
    if (nextPatch.webSearch?.apiKey === "") delete nextPatch.webSearch.apiKey;
    if (nextPatch.openClaw?.sharedSecret === "") delete nextPatch.openClaw.sharedSecret;
    const next = mergeConfig(current, nextPatch);
    saveJSON(configFile, next);
    return redactConfig(next);
  }

  function listActions() {
    return loadJSON(actionsFile, []);
  }

  function saveActions(actions) {
    saveJSON(actionsFile, actions.slice(0, 200));
  }

  function createAction({
    type,
    title,
    message,
    summary = "",
    requestedBy,
    dedupeKey = "",
    executor = "",
    payload = null,
    riskLevel = "advisory",
    executable = false,
    requiresConfirmation = true,
  }) {
    const actions = listActions();
    if (dedupeKey) {
      const existing = actions.find(item => item.dedupeKey === dedupeKey);
      if (existing) return existing;
    }
    const action = {
      id: "agent_action_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8),
      type,
      title,
      message: redactText(message),
      summary: redactText(summary || message),
      dedupeKey,
      executor: executorRegistry.has(executor) ? executor : "",
      payload: sanitizeActionValue(payload),
      riskLevel,
      executable: Boolean(executable && executorRegistry.has(executor)),
      requiresConfirmation: Boolean(requiresConfirmation),
      status: "pending",
      requestedBy,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      executed: false,
    };
    actions.unshift(action);
    saveActions(actions);
    return action;
  }

  function createHealthAlert({ modelId, jobId, level, reason }) {
    const levelLabel = {
      red: "不可用",
      orange: "可用",
      yellow: "可用",
      green: "可用",
    }[level] || level || "未知";
    return createAction({
      type: "model_health_alert",
      title: `模型告警：${modelId}`,
      message: `模型 ${modelId} 当前状态：${levelLabel}。原因：${reason || "未知"}。最新任务：${jobId || "无"}。这是待确认告警，不会自动重启、部署或修改配置。`,
      requestedBy: "agent",
      dedupeKey: `model_health:${modelId}:${jobId || "none"}:${level}`,
    });
  }

  function updateAction(id, status, userId) {
    const actions = listActions();
    const idx = actions.findIndex(item => item.id === id);
    if (idx < 0) return null;
    if (actions[idx].status !== "pending") {
      return {
        action: actions[idx],
        message: `「${actions[idx].title || actions[idx].type}」已处理，无需重复操作。`,
      };
    }
    actions[idx] = {
      ...actions[idx],
      status,
      reviewedBy: userId,
      reviewedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      executed: false,
    };
    saveActions(actions);
    return {
      action: actions[idx],
      message: describeActionReview(actions[idx], status),
    };
  }

  async function executeAction(id, userId) {
    const actions = listActions();
    const idx = actions.findIndex(item => item.id === id);
    if (idx < 0) return null;
    const action = actions[idx];
    if (action.status !== "pending") {
      return {
        action,
        message: `「${action.title || action.type}」已处理，无需重复执行。`,
      };
    }
    if (!action.executable || !action.executor || !executorRegistry.has(action.executor)) {
      actions[idx] = {
        ...action,
        status: "acknowledged",
        reviewedBy: userId,
        reviewedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        executed: false,
      };
      saveActions(actions);
      return { action: actions[idx], message: describeActionReview(actions[idx], "acknowledged") };
    }

    const config = getConfig({ redacted: false });
    if (!config.skills?.allowConfirmedExecution) {
      const error = new Error("Confirmed Agent execution is disabled");
      error.statusCode = 403;
      throw error;
    }

    actions[idx] = {
      ...action,
      status: "executing",
      reviewedBy: userId,
      reviewedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      executed: false,
    };
    saveActions(actions);

    try {
      const result = await executorRegistry.execute(action.executor, action.payload, { userId, actionId: action.id });
      const rolledBack = result?.rolledBack === true;
      actions[idx] = {
        ...actions[idx],
        status: rolledBack ? "rolled_back" : "completed",
        executed: !rolledBack,
        executedAt: new Date().toISOString(),
        executionResult: sanitizeActionValue(result),
        executionError: rolledBack ? redactText(result?.validation?.message || "验证失败，已回滚").slice(0, 500) : "",
        updatedAt: new Date().toISOString(),
      };
      saveActions(actions);
      appendDiary({
        type: "agent_action_execution",
        userId,
        message: `${action.title} / ${action.executor} / ${rolledBack ? "rolled_back" : "completed"}`,
        actionId: action.id,
        executor: action.executor,
        result: sanitizeActionValue(result),
      });
      return { action: actions[idx], message: describeActionReview(actions[idx], actions[idx].status) };
    } catch (error) {
      actions[idx] = {
        ...actions[idx],
        status: "failed",
        executed: false,
        executionError: redactText(error?.message || "Agent execution failed").slice(0, 500),
        updatedAt: new Date().toISOString(),
      };
      saveActions(actions);
      appendDiary({
        type: "agent_action_execution",
        userId,
        message: `${action.title} / ${action.executor} / failed: ${actions[idx].executionError}`,
        actionId: action.id,
        executor: action.executor,
      });
      return { action: actions[idx], message: describeActionReview(actions[idx], "failed") };
    }
  }

  function appendDiary(entry) {
    const row = {
      id: "diary_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8),
      createdAt: new Date().toISOString(),
      ...entry,
      message: redactText(entry.message || ""),
    };
    fs.appendFileSync(diaryFile, JSON.stringify(row) + "\n", "utf8");
    return row;
  }

  function listDiary(limit = 50) {
    return readTail(diaryFile, limit)
      .map(line => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean)
      .reverse();
  }

  function buildContext() {
    const jobs = readJobs();
    const models = getModelStore();
    const maintenance = getMaintenanceConfig();
    return {
      maintenance: {
        enabled: Boolean(maintenance.enabled),
        message: maintenance.message || "",
        expectedResumeAt: maintenance.expectedResumeAt || null,
      },
      jobs: summarizeJobs(jobs),
      models: {
        total: Object.keys(models || {}).filter(key => !key.startsWith("_")).length,
        active: Object.entries(models || {}).filter(([key, value]) => !key.startsWith("_") && value?.active !== false).length,
        text: Object.entries(models || {}).filter(([key, value]) => !key.startsWith("_") && value?.role === "text").length,
        // Nicknames so “Banana2 / GPT-Image2” resolve to real logical ids.
        aliases: publicModelAliasHints(models || {}),
        sampleIds: Object.keys(models || {}).filter(key => !key.startsWith("_")).slice(0, 40),
      },
      providerHealth: getProviderHealthSummary(),
      recentFailedJobs: buildRecentFailureDiagnostics(jobs, 5),
      repairPlaybooks: REPAIR_PLAYBOOKS.map(({ id, title, appliesTo, effect, requiresConfirmation }) => ({ id, title, appliesTo, effect, requiresConfirmation })),
      skills: skillRuntime.listSkills().map(skill => ({ name: skill.name, execution: skill.execution, modes: skill.modes })),
      executors: executorRegistry.list(),
      recentErrors: readTail(apiLogFile, 12).filter(line => /ERR|ERROR|FAIL|502|503|timeout/i.test(line)).slice(-5),
      recentPrompts: readTail(promptLogFile, 3),
    };
  }

  async function callTextModel(config, { message, context, action, userId, skillRun }) {
    const baseUrl = String(config.textBaseUrl || providerDefaultBaseUrl(config.textProvider)).replace(/\/+$/, "");
    if (!baseUrl || !config.textApiKey || !config.textModel) return null;
    const recent = recentChatSummaries(listDiary(20), Number(config.rag?.recentRounds || 3));
    const searchResult = await webSearch.search({ query: message, config: config.webSearch, userId });
    const searchNote = webSearch.formatForPrompt(searchResult);
    const messages = [
      {
        role: "system",
        content: [
          "你是浪浪后台 Agent，服务网站管理员。",
          "你可以基于站内 Skill/工具结果提供诊断；图片路由 Skill 支持 inspect/probe/live（live=最多1张真实生图验证）。低风险写操作只能引用本轮由服务器创建的结构化待执行任务。",
          "不得声称待确认任务已经执行。只有 action.status=completed 且 executed=true 时，才能说明执行成功。",
          "部署、PM2、退款、删除、覆盖文件、修改密钥等高风险操作没有执行器，必须明确说明仍需人工处理。",
          `RAG TopK=${config.rag?.topK || 3}，最近对话轮次=${config.rag?.recentRounds || 3}。`,
          "网络搜索只作为补充来源；站内配置、任务日志和确定事实优先。",
          "当上下文包含 recentFailedJobs 时，它就是已脱敏的任务诊断事实。管理员询问失败任务时，必须逐条说明任务 ID、路由尝试、中文结论和下一步；不能说系统未提供详情，也不能要求管理员到别处查看。若 routeAttempts 为空，明确说明历史记录没有保存到逐供应商错误，不能臆测是哪一家失败。",
          "repairPlaybooks 是唯一允许的修复路径。绝不能建议或声称执行任意代码、部署、删除、改密钥、改请求参数；受限修复操作均须管理员确认，且服务端会在验证失败时自动回滚。",
          "当提供 Skill 指引和执行结果时，必须以 Skill 执行结果为事实；不得把 instructions_loaded、live_required 声称为执行成功。若 mode=live 且 executed=true，可如实报告真实生图验证结果（含成功/失败与 previewUrl 是否返回）。",
          "回答要简洁、可执行、中文。",
          "模型别名：Banana2 / Banana 2 / nano-banana-2 均指 banana2-router 逻辑模型 nano-banana-2；GPT-Image2 / image2 / gpt-image2 均指 image-router。",
          "当管理员说“测试/验证/检查某模型”时，优先依据 Skill 执行结果与 models.aliases，不要声称模型不存在，除非 sampleIds 与 aliases 都没有对应项。",
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          "当前后台上下文：",
          compactJSONString(context),
          "",
          "最近对话摘要：",
          recent.length ? recent.join("\n\n---\n\n") : "暂无",
          "",
          action ? `本轮已创建待确认操作：\n${compactJSONString(action, 2500)}` : "本轮未触发待确认操作。",
          "",
          "受控网络搜索：",
          searchNote,
          "",
          "命中的 Skill：",
          skillRun ? [
            `名称：${skillRun.name}`,
            `模式：${skillRun.mode}；状态：${skillRun.status}；已执行：${skillRun.executed ? "是" : "否"}`,
            "Skill 指引：",
            String(skillRun.instructions || "").slice(0, 6000),
            "Skill 执行结果：",
            compactJSONString(publicAgentSkillRun(skillRun), 5000),
          ].join("\n") : "本轮未命中 Skill。",
          "",
          "管理员本轮问题：",
          message,
        ].join("\n"),
      },
    ];
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.textApiKey}`,
      },
      body: JSON.stringify({
        model: config.textModel,
        messages,
        temperature: 0.3,
        max_tokens: 1200,
      }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = data?.error?.message || data?.message || `HTTP ${resp.status}`;
      throw new Error(msg);
    }
    return data?.choices?.[0]?.message?.content || data?.choices?.[0]?.text || "";
  }

  function normalizePingError(error, status = 0) {
    const text = String(error?.message || error || "").toLowerCase();
    if (text.includes("timeout") || error?.name === "TimeoutError" || error?.name === "AbortError") return "timeout";
    if (status === 401 || status === 403 || text.includes("unauthorized") || text.includes("forbidden") || text.includes("invalid api key")) return "auth failed";
    if (status === 404 || text.includes("model") && text.includes("not found")) return "model not found";
    if (text.includes("json") || text.includes("invalid response")) return "invalid response";
    return "API Error";
  }

  async function pingTextModel() {
    const config = getConfig({ redacted: false });
    const provider = config.textProvider || "qwen";
    const model = config.textModel || "";
    const baseUrl = String(config.textBaseUrl || providerDefaultBaseUrl(provider)).replace(/\/+$/, "");
    const startedAt = Date.now();
    const resultBase = { provider, model, mode: "text", latencyMs: 0 };
    if (!baseUrl || !config.textApiKey || !model) {
      return { ok: false, ...resultBase, error: "config missing" };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.textApiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: "You are a connectivity test. Reply OK only." },
            { role: "user", content: "ping" },
          ],
          temperature: 0,
          max_tokens: 8,
        }),
        signal: controller.signal,
      });
      const latencyMs = Date.now() - startedAt;
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        return {
          ok: false,
          ...resultBase,
          latencyMs,
          error: normalizePingError(data?.error?.message || data?.message || `HTTP ${resp.status}`, resp.status),
        };
      }
      const data = await resp.json().catch(() => null);
      const text = data?.choices?.[0]?.message?.content || data?.choices?.[0]?.text || "";
      return {
        ok: Boolean(text || data),
        ...resultBase,
        latencyMs,
        error: text || data ? "" : "invalid response",
      };
    } catch (e) {
      return { ok: false, ...resultBase, latencyMs: Date.now() - startedAt, error: normalizePingError(e) };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function pingWebSearch({ query = "latest ecommerce trend", userId = "admin" } = {}) {
    const config = getConfig({ redacted: false });
    const webConfig = config.webSearch || {};
    const resultBase = {
      enabled: Boolean(webConfig.enabled),
      endpointConfigured: Boolean(webConfig.endpoint),
      hasApiKey: Boolean(webConfig.apiKey),
      query: "",
      triggered: false,
      cached: false,
      resultCount: 0,
      sample: [],
      reason: "",
      error: "",
    };
    if (!webConfig.enabled) return { ok: false, ...resultBase, reason: "disabled" };
    if (!webConfig.endpoint) return { ok: false, ...resultBase, reason: "endpoint_missing" };
    try {
      const result = await webSearch.search({ query, config: webConfig, userId });
      return {
        ok: Boolean(result.triggered && !result.error && result.results?.length),
        ...resultBase,
        query: result.query || "",
        triggered: Boolean(result.triggered),
        cached: Boolean(result.cached),
        resultCount: result.results?.length || 0,
        sample: (result.results || []).slice(0, 3),
        reason: result.reason || "",
        error: result.error || "",
      };
    } catch (e) {
      return { ok: false, ...resultBase, error: redactText(e.message || "web search test failed").slice(0, 300) };
    }
  }

  async function chat({ message, userId }) {
    const config = getConfig({ redacted: false });
    const cleanMessage = redactText(message || "");
    const failedTaskQuery = isFailedTaskQuery(cleanMessage);
    const repairRequested = isRepairRequest(cleanMessage);
    const providerRecoveryRequested = isProviderRecoveryRequest(cleanMessage);
    const providerProbeRequested = isProviderProbeRequest(cleanMessage);
    const providerHealthRequested = isProviderHealthOverviewRequest(cleanMessage);
    const providerRuntimeRequested = isProviderRuntimeActionRequest(cleanMessage);
    const incidentRequested = isIncidentOverviewRequest(cleanMessage);
    const allJobs = failedTaskQuery || repairRequested ? readJobs() : [];
    const diagnosticJobs = failedTaskQuery || repairRequested ? buildRecentFailureDiagnostics(allJobs, 5) : [];
    let skillRun = null;
    let skillError = "";
    try {
      skillRun = await skillRuntime.runIfMatched(cleanMessage, {
        enabled: Boolean(config.skills?.enabled && config.skills?.allowReadOnlyExecution),
      });
    } catch (error) {
      skillError = redactText(error?.message || "Skill execution failed").slice(0, 300);
    }
    const context = buildContext();
    const providerHealthOverview = getProviderHealthOverview();
    const planned = planProviderRuntimeAction(
      cleanMessage,
      getModelStore() || {},
      providerHealthOverview,
    ) || planProviderRecovery(
      cleanMessage,
      getModelStore() || {},
      providerHealthOverview,
      config.ops?.repairPolicy || DEFAULT_AGENT_CONFIG.ops.repairPolicy,
    ) || planProviderProbe(
      cleanMessage,
      getModelStore() || {},
      providerHealthOverview,
    ) || planFailureRepair(
      cleanMessage,
      diagnosticJobs,
      getModelStore() || {},
      allJobs,
      providerHealthOverview,
      config.ops?.repairPolicy || DEFAULT_AGENT_CONFIG.ops.repairPolicy,
    )
      || planAdminAgentAction(cleanMessage, getModelStore() || {});
    const dangerous = planned ? null : maybeDangerousAction(cleanMessage);
    const action = planned
      ? createAction({
          ...planned,
          message: cleanMessage,
          requestedBy: userId,
        })
      : dangerous
        ? createAction({
          type: dangerous.type,
          title: "待确认：" + dangerous.type,
          message: cleanMessage,
          requestedBy: userId,
        })
        : null;
    const fallbackReply = [
      skillRun?.summary || "后台 Agent 能力链路已接通。",
      `维护模式：${context.maintenance.enabled ? "开启" : "关闭"}；任务：运行 ${context.jobs.running}、失败 ${context.jobs.failed}、完成 ${context.jobs.completed}；模型：启用 ${context.models.active}/${context.models.total}。`,
      skillError ? `Skill 暂时不可用：${skillError}` : "",
      action?.executable
        ? `已生成低风险待执行任务「${action.title}」，管理员确认后才会执行。`
        : action
          ? `${action.title}${action.summary ? `：${action.summary}` : "。"}`
          : "当前请求未触发写操作，只返回只读结果。",
    ].filter(Boolean).join("\n");
    const providerHealthReply = formatProviderHealthOverview(cleanMessage, providerHealthOverview);
    const incidentReply = formatIncidentOverview(cleanMessage, incidentRequested ? getIncidentOverview() : null);
    const structuredProviderCommand = providerRecoveryRequested || providerProbeRequested || providerHealthRequested || providerRuntimeRequested || incidentRequested;
    let reply = failedTaskQuery || repairRequested ? formatFailureDiagnostics(diagnosticJobs) : incidentReply || providerHealthReply || fallbackReply;
    let mode = failedTaskQuery || repairRequested ? "task_diagnostics" : incidentReply ? "incident_overview" : providerHealthReply ? "provider_health" : "fallback";
    let aiError = "";
    if (!failedTaskQuery && !repairRequested && !structuredProviderCommand && config.textApiKey) {
      try {
        reply = await callTextModel(config, { message: cleanMessage, context, action, userId, skillRun }) || fallbackReply;
        mode = "model";
      } catch (e) {
        aiError = e.message || "模型调用失败";
        reply = `${fallbackReply}\n\n模型回复暂时不可用，已降级为只读摘要：${redactText(aiError).slice(0, 300)}`;
      }
    }
    if ((failedTaskQuery || repairRequested) && action) {
      reply += action.executable
        ? `\n\n已创建受限修复任务「${action.title}」。确认后才会执行：保存当前开关快照 -> 停用失败供应商 -> 真实验证备用供应商；验证失败将自动恢复快照。`
        : `\n\n${action.summary || action.message || "该场景目前只提供诊断，不开放自动修改。"}`;
    }
    const diary = appendDiary({
      type: "agent_chat",
      userId,
      message: cleanMessage,
      reply: redactText(reply).slice(0, 2000),
      replyPreview: redactText(reply).slice(0, 500),
      mode,
      aiError: aiError ? redactText(aiError).slice(0, 500) : "",
      contextSummary: context,
      actionId: action?.id || null,
      skill: publicAgentSkillRun(skillRun),
      skillError,
    });
    return {
      reply,
      context,
      action,
      skill: publicAgentSkillRun(skillRun),
      skillError,
      diagnostics: failedTaskQuery ? diagnosticJobs : [],
      diaryId: diary.id,
      mode,
      aiError: aiError ? redactText(aiError).slice(0, 300) : "",
    };
  }

  return {
    getConfig,
    saveConfig,
    chat,
    pingTextModel,
    pingWebSearch,
    listSkills: skillRuntime.listSkills,
    listActions,
    updateAction,
    executeAction,
    listDiary,
    createHealthAlert,
  };
}
