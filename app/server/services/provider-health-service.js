import fs from "fs";
import crypto from "crypto";
import { dirname, join } from "path";
import { normalizeVideoResolutionKey, VIDEO_RESOLUTION_KEYS } from "../../shared/video-pricing.js";

const DEFAULT_PROBE = Object.freeze({
  enabled: false,
  scheduleEnabled: false,
  scheduleTime: "12:00",
  timezone: "Asia/Shanghai",
  resolution: "1K",
  ratio: "1:1",
  quality: "low",
  prompt: "Create a simple blue circle on a plain white background.",
  videoPrompt: "Create a short product turntable video on a plain background.",
  duration: 5,
  textPrompt: "Reply with exactly: WALANGX_OK",
  visionPrompt: "Read the uppercase word inside the red rectangle. Reply with that word only.",
  mediaPrompt: "Read the uppercase code displayed in the final green frame. Reply with the code only. Do not infer or guess a code that is not visible in the video.",
  expectedMediaText: "TANGERINE",
  target: "blue circle",
  instruction: "Split the image into distinct non-overlapping editable layers.",
  layers: 4,
  expectedText: "WALANGX",
});

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeJson(file, value) {
  ensureDir(dirname(file));
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temp, file);
}
function validTime(value) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || "")); }
function safeMessage(error) {
  return String(error?.message || error || "供应商请求失败")
    .replace(/(Bearer\s+|api[_-]?key[=:]\s*)[^\s,;]+/gi, "$1***")
    .replace(/https?:\/\/[^\s)]+/gi, "[endpoint]")
    .slice(0, 300);
}

function videoCapabilitiesFromParameters(parameters = {}) {
  const values = name => {
    const item = parameters?.[name];
    return Array.isArray(item) ? item : item?.values || item?.options || [];
  };
  const number = (name, key) => {
    const value = parameters?.[name]?.[key];
    return value === undefined || value === "" ? undefined : Number(value);
  };
  const duration = parameters?.duration || {};
  const referenceLimit = name => Math.max(0, Number(parameters?.[name]?.max ?? 0));
  return {
    resolutions: values("resolution").map(value => normalizeVideoResolutionKey(value)).filter(Boolean),
    ratios: [...new Set(values("ratio").map(value => String(value || "").trim()).filter(Boolean))],
    ...(number("duration", "min") !== undefined ? { durationMin: number("duration", "min") } : {}),
    ...(number("duration", "max") !== undefined ? { durationMax: number("duration", "max") } : {}),
    ...(number("duration", "step") !== undefined ? { durationStep: number("duration", "step") } : {}),
    ...(Array.isArray(duration.options) ? { durationOptions: duration.options } : {}),
    maxReferenceImages: referenceLimit("referenceImageCount"),
    maxReferenceVideos: referenceLimit("referenceVideoCount"),
  };
}
export function classifyProviderHealthError(error) {
  const message = safeMessage(error);
  const status = Number(String(message).match(/(?:HTTP|API\s*(?:返回|returned))\s*(\d{3})/i)?.[1] || 0);
  if (status === 401 || status === 403 || /invalid[_\s-]?(key|token)|unauthori[sz]ed|forbidden|鉴权|权限/i.test(message)) return { category: "auth", httpStatus: status, message };
  if (status === 429 || /rate.?limit|quota|额度|频率/i.test(message)) return { category: "rate_limit", httpStatus: status, message };
  if (/abort|timeout|timed out|超时/i.test(message)) return { category: "timeout", httpStatus: status, message };
  if (status >= 500 || /upstream|service unavailable|bad gateway|服务器错误/i.test(message)) return { category: "upstream", httpStatus: status, message };
  if (status >= 400 && status < 500 || /unsupported|invalid request|参数|不支持/i.test(message)) return { category: "request_invalid", httpStatus: status, message };
  if (/no images|invalid json|返回.*图|返回.*json/i.test(message)) return { category: "response_invalid", httpStatus: status, message };
  return { category: "unknown", httpStatus: status, message };
}
function dateKey(now, timezone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
function timeKey(now, timezone) {
  return now.toLocaleTimeString("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false });
}
function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
}
function configurationFingerprint(configuration) {
  return crypto.createHash("sha256").update(stableJson(configuration), "utf8").digest("hex");
}
function providerRows(store, resolveBillingModelId, resolveProbeKind) {
  return Object.entries(store || {})
    .filter(([id, model]) => id && !id.startsWith("_") && model && resolveProbeKind(id, model) !== "unsupported")
    .filter(([, model]) => Boolean(model.api?.endpoint || model.endpoint))
    .map(([id, model]) => {
      const endpoint = String(model.api?.endpoint || model.endpoint || "");
      let endpointHost = "";
      let endpointTarget = "";
      try {
        const parsedEndpoint = new URL(endpoint);
        endpointHost = parsedEndpoint.host.toLowerCase();
        endpointTarget = `${parsedEndpoint.origin}${parsedEndpoint.pathname}`;
      } catch {}
      const probeKind = resolveProbeKind(id, model);
      const baselineConfiguration = {
        endpointHost,
        endpointTargetFingerprint: configurationFingerprint(endpointTarget),
        upstreamModel: String(model.api?.model || model.name || id),
        role: model.role || "generate",
        probeKind,
        protocol: String(model.protocol || model.api?.protocol || ""),
        channelId: String(model.channelId || model.providerId || model.imageProviderId || model.channel || ""),
        template: String(model.template || ""),
        authMode: String(model.api?.authMode || model.authMode || ""),
        timeoutSeconds: Number(model.api?.timeoutSeconds || model.timeoutSeconds || 0),
        requestShapeFingerprint: configurationFingerprint({
          paramAdapter: model.paramAdapter || {},
          reqTemplate: model.reqTemplate || model.api?.reqTemplate || "",
          resTemplate: model.resTemplate || model.api?.resTemplate || "",
        }),
      };
      return {
        id,
        providerId: `model:${id}`,
        logicalModelId: resolveBillingModelId(id, store),
        label: model.label || model.name || id,
        active: model.active !== false,
        endpointConfigured: Boolean(endpoint),
        endpointHost,
        credentialConfigured: Boolean(model.api?.apiKey || model.apiKey),
        template: model.template || "",
        protocol: String(model.protocol || model.api?.protocol || model.template || ""),
        upstreamModel: String(model.api?.model || model.name || id),
        role: model.role || "generate",
        ...(model.parameterCapabilities ? { parameterCapabilities: model.parameterCapabilities } : {}),
        videoCapabilities: videoCapabilitiesFromParameters(model.parameterCapabilities || {}),
        probeKind,
        baselineConfiguration,
        baselineConfigurationFingerprint: configurationFingerprint(baselineConfiguration),
      };
    })
    .sort((left, right) => providerPriority(left) - providerPriority(right) || left.id.localeCompare(right.id));
}
function providerPriority(provider = {}) {
  const identity = `${provider.id || ""} ${provider.label || ""}`.toLowerCase();
  if (/grsai|dakka|gpt-image-2/.test(identity)) return 0;
  if (/bytecat|gpt-image2/.test(identity)) return 1;
  if (/sudocode|(?:^|\s)image2(?:$|\s)/.test(identity)) return 2;
  if (/poyo/.test(identity)) return 3;
  return 10;
}
function normalizeProbe(input = {}, model = {}) {
  const next = { ...DEFAULT_PROBE, ...(input || {}) };
  // Migrate the former self-answering video fixture. It could pass even when
  // a provider ignored the media input, because the expected word was in the prompt.
  if (next.mediaPrompt === "The one-second video changes from a red screen to a green screen. Reply with exactly: GREEN."
    && next.expectedMediaText === "GREEN") {
    next.mediaPrompt = DEFAULT_PROBE.mediaPrompt;
    next.expectedMediaText = DEFAULT_PROBE.expectedMediaText;
  }
  next.enabled = Boolean(next.enabled);
  next.scheduleEnabled = Boolean(next.scheduleEnabled) && next.enabled;
  next.scheduleTime = validTime(next.scheduleTime) ? next.scheduleTime : DEFAULT_PROBE.scheduleTime;
  next.timezone = String(next.timezone || DEFAULT_PROBE.timezone) || DEFAULT_PROBE.timezone;
  const isVideoGeneration = String(model.role || "").toLowerCase() === "video-generate";
  if (isVideoGeneration) {
    const configuredCapabilities = videoCapabilitiesFromParameters(model.parameterCapabilities || {});
    const configuredResolutions = Array.isArray(configuredCapabilities.resolutions)
      ? configuredCapabilities.resolutions.map(value => normalizeVideoResolutionKey(value)).filter(Boolean)
      : [];
    const protocol = String(model.protocol || model.api?.protocol || model.template || "").toLowerCase();
    const requiresExplicitCapabilities = protocol === "walangx-video-generations";
    const allowedResolutions = configuredResolutions.length
      ? [...new Set(configuredResolutions)]
      : requiresExplicitCapabilities ? [] : VIDEO_RESOLUTION_KEYS;
    const videoResolution = normalizeVideoResolutionKey(next.resolution);
    const fallbackResolution = allowedResolutions.includes("720p") ? "720p" : (allowedResolutions[0] || "");
    next.resolution = allowedResolutions.includes(videoResolution) ? videoResolution : fallbackResolution;
    const configuredRatios = Array.isArray(configuredCapabilities.ratios)
      ? [...new Set(configuredCapabilities.ratios.map(value => String(value || "").trim()).filter(Boolean))]
      : [];
    const fallbackRatio = configuredRatios[0] || (requiresExplicitCapabilities ? "" : "16:9");
    const requestedRatio = String(next.ratio || "").trim();
    next.ratio = (configuredRatios.includes(requestedRatio) ? requestedRatio : fallbackRatio).slice(0, 12);
    const durationOptions = Array.isArray(configuredCapabilities.durationOptions)
      ? [...new Set(configuredCapabilities.durationOptions
          .map(Number)
          .filter(value => Number.isFinite(value) && value >= 1 && value <= 60)
          .map(Math.round))].sort((left, right) => left - right)
      : [];
    const minDuration = Math.max(1, Number(configuredCapabilities.durationMin) || durationOptions[0] || (requiresExplicitCapabilities ? 1 : 4));
    const maxDuration = Math.min(60, Math.max(minDuration, Number(configuredCapabilities.durationMax) || durationOptions.at(-1) || (requiresExplicitCapabilities ? minDuration : 15)));
    const durationStep = Math.max(1, Math.round(Number(configuredCapabilities.durationStep) || 1));
    const requestedDuration = Math.min(maxDuration, Math.max(minDuration, Math.round(Number(next.duration) || minDuration)));
    next.duration = durationOptions.length
      ? durationOptions.reduce((closest, value) => Math.abs(value - requestedDuration) < Math.abs(closest - requestedDuration) ? value : closest, durationOptions[0])
      : Math.min(maxDuration, Math.max(minDuration, minDuration + Math.round((requestedDuration - minDuration) / durationStep) * durationStep));
  } else {
    next.resolution = ["1K", "2K", "4K"].includes(String(next.resolution).toUpperCase()) ? String(next.resolution).toUpperCase() : DEFAULT_PROBE.resolution;
    next.ratio = String(next.ratio || DEFAULT_PROBE.ratio).slice(0, 12);
  }
  next.quality = ["", "low", "medium", "high"].includes(String(next.quality || "").toLowerCase()) ? String(next.quality || "").toLowerCase() : DEFAULT_PROBE.quality;
  next.prompt = String(next.prompt || DEFAULT_PROBE.prompt).trim().slice(0, 800) || DEFAULT_PROBE.prompt;
  next.videoPrompt = String(next.videoPrompt || DEFAULT_PROBE.videoPrompt).trim().slice(0, 800) || DEFAULT_PROBE.videoPrompt;
  next.textPrompt = String(next.textPrompt || DEFAULT_PROBE.textPrompt).trim().slice(0, 800) || DEFAULT_PROBE.textPrompt;
  next.visionPrompt = String(next.visionPrompt || DEFAULT_PROBE.visionPrompt).trim().slice(0, 800) || DEFAULT_PROBE.visionPrompt;
  next.mediaPrompt = String(next.mediaPrompt || DEFAULT_PROBE.mediaPrompt).trim().slice(0, 800) || DEFAULT_PROBE.mediaPrompt;
  next.expectedMediaText = String(next.expectedMediaText || DEFAULT_PROBE.expectedMediaText).trim().slice(0, 80) || DEFAULT_PROBE.expectedMediaText;
  next.target = String(next.target || DEFAULT_PROBE.target).trim().slice(0, 120) || DEFAULT_PROBE.target;
  next.instruction = String(next.instruction || DEFAULT_PROBE.instruction).trim().slice(0, 800) || DEFAULT_PROBE.instruction;
  next.layers = Math.min(6, Math.max(2, Math.round(Number(next.layers) || DEFAULT_PROBE.layers)));
  next.expectedText = String(next.expectedText || DEFAULT_PROBE.expectedText).trim().slice(0, 80) || DEFAULT_PROBE.expectedText;
  return next;
}

function defaultProbeKind(_id, model = {}) {
  const role = String(model.role || "generate").toLowerCase();
  if (role === "text") return "text";
  if (role === "multimodal") return "media-understanding";
  if (role === "vision") return "vision";
  if (role === "video-understanding") return "media-understanding";
  if (role === "video-generate") return "video-generation";
  if (role === "ocr") return "ocr";
  if (role === "segment") return String(model.protocol || model.api?.protocol || "").includes("qwen-layered") ? "layer-decompose" : "segmentation";
  return ["generate", "cross-border", "domestic"].includes(role) ? "image-generation" : "unsupported";
}

function probeRequestSnapshot(probe, kind) {
  if (kind === "image-generation") return { resolution: probe.resolution, ratio: probe.ratio, quality: probe.quality || "default" };
  if (kind === "video-generation") return { videoPrompt: probe.videoPrompt, resolution: probe.resolution, ratio: probe.ratio, duration: probe.duration };
  if (kind === "text") return { textPrompt: probe.textPrompt };
  if (kind === "vision") return { visionPrompt: probe.visionPrompt };
  if (kind === "media-understanding") return {
    mediaType: "video",
    mediaPrompt: probe.mediaPrompt,
    expectedMediaText: probe.expectedMediaText,
  };
  if (kind === "segmentation") return { target: probe.target };
  if (kind === "layer-decompose") return { instruction: probe.instruction, layers: probe.layers };
  if (kind === "ocr") return { expectedText: probe.expectedText };
  return {};
}

function normalizedProbeResult(result, kind) {
  const outputCount = Number.isFinite(Number(result?.outputCount))
    ? Math.max(0, Number(result.outputCount))
    : Array.isArray(result?.images) ? result.images.length
      : Array.isArray(result) ? result.length : 0;
  return {
    outputCount,
    outputUnit: String(result?.outputUnit || probeOutputUnit(kind)),
    summary: String(result?.summary || "").slice(0, 200),
    outputs: Array.isArray(result?.outputs) ? result.outputs.slice(0, 8) : [],
    upstreamTaskId: String(result?.upstreamTaskId || ""),
    requestSummary: result?.requestSummary && typeof result.requestSummary === "object" ? result.requestSummary : null,
  };
}

function probeOutputUnit(kind) {
  return ({
    "image-generation": "张图片",
    "video-generation": "个视频",
    text: "段文本",
    vision: "段识别文本",
    "video-understanding": "段识别文本",
    "media-understanding": "段识别文本",
    segmentation: "个分割对象",
    "layer-decompose": "个图层",
    ocr: "段识别文本",
  })[kind] || "项结果";
}

export function createProviderHealthService({ dataDir, getModelStore, resolveBillingModelId, resolveProbeKind = defaultProbeKind, runProbe, getRuntimePolicy = () => null, resolveOutput = output => output, now = () => new Date() }) {
  const file = join(dataDir, "provider-health.json");
  const running = new Set();
  let timer = null;
  const readState = () => {
    const state = readJson(file, { schemaVersion: 2, probes: {}, baselines: {}, records: [] });
    return {
      schemaVersion: 2,
      probes: state.probes && typeof state.probes === "object" ? state.probes : {},
      baselines: state.baselines && typeof state.baselines === "object" ? state.baselines : {},
      records: Array.isArray(state.records) ? state.records : [],
    };
  };
  const saveState = (state) => writeJson(file, { ...state, schemaVersion: 2, records: (state.records || []).slice(0, 1000) });
  const withLiveOutputs = record => record ? {
    ...record,
    outputs: (Array.isArray(record.outputs) ? record.outputs : []).map(resolveOutput).filter(Boolean),
  } : null;

  function overview() {
    const state = readState();
    const rows = providerRows(getModelStore(), resolveBillingModelId, resolveProbeKind);
    const runtime = getRuntimePolicy() || {};
    const circuits = runtime.circuits && typeof runtime.circuits === "object" ? runtime.circuits : {};
    const providers = rows.map(row => {
      const probe = normalizeProbe(state.probes[row.id], getModelStore()[row.id] || {});
      const baseline = state.baselines[row.id] || null;
      const baselineConfigurationMatches = !baseline?.configurationFingerprint
        || baseline.configurationFingerprint === row.baselineConfigurationFingerprint;
      const latest = withLiveOutputs(state.records.find(record => record.providerModelId === row.id) || null);
      const fresh = latest && now().getTime() - Date.parse(latest.completedAt || latest.startedAt || 0) < 26 * 60 * 60 * 1000;
      const circuit = circuits[row.id] || null;
      const level = !row.active ? "gray" : circuit?.state === "open" || circuit?.state === "recovering" ? "red" : !probe.enabled ? "gray" : !row.credentialConfigured ? "red" : !latest ? "gray" : !fresh ? "gray" : latest.status === "success" ? "green" : "red";
      return {
        ...row,
        probe,
        baseline,
        latest,
        running: running.has(row.id),
        circuit,
        baselineConfigurationMatches,
        health: { level, fresh: Boolean(fresh), baselineFresh: Boolean(baseline && now().getTime() - Date.parse(baseline.capturedAt || 0) < 36 * 60 * 60 * 1000), baselineConfigurationMatches },
      };
    });
    const groups = Object.values(providers.reduce((all, provider) => {
      const id = provider.logicalModelId || provider.id;
      const group = all[id] ||= { id, providers: [] };
      group.providers.push(provider);
      return all;
    }, {})).map(group => {
      const enabled = group.providers.filter(item => item.active && item.probe.enabled);
      const green = enabled.filter(item => item.health.level === "green").length;
      const level = !enabled.length ? "gray" : green === enabled.length ? "green" : green > 0 ? "yellow" : "red";
      return { ...group, health: { level, enabled: enabled.length, green } };
    }).map(group => ({ ...group, providers: group.providers.sort((left, right) => providerPriority(left) - providerPriority(right) || left.id.localeCompare(right.id)) }));
    return { providers, groups, records: state.records.slice(0, 100).map(withLiveOutputs), runtime, generatedAt: now().toISOString() };
  }

  function saveProbe(modelId, patch = {}) {
    const state = readState();
    if (!providerRows(getModelStore(), resolveBillingModelId, resolveProbeKind).some(item => item.id === modelId)) throw new Error("供应商模型不存在或未配置端点");
    state.probes[modelId] = { ...normalizeProbe({ ...(state.probes[modelId] || {}), ...patch }, getModelStore()[modelId] || {}), updatedAt: now().toISOString() };
    saveState(state);
    return overview().providers.find(item => item.id === modelId);
  }

  async function execute(modelId, trigger = "manual", options = {}) {
    if (running.has(modelId)) throw new Error("该供应商正在测试中");
    const state = readState();
    const provider = providerRows(getModelStore(), resolveBillingModelId, resolveProbeKind).find(item => item.id === modelId);
    if (!provider) throw new Error("供应商模型不存在或未配置端点");
    if (provider.probeKind === "video-generation" && provider.protocol.toLowerCase() === "walangx-video-generations") {
      const capabilities = videoCapabilitiesFromParameters(provider.parameterCapabilities || {});
      const hasDuration = (Array.isArray(capabilities.durationOptions) && capabilities.durationOptions.length)
        || (Number.isFinite(Number(capabilities.durationMin)) && Number.isFinite(Number(capabilities.durationMax)));
      if (!capabilities.resolutions?.length || !capabilities.ratios?.length || !hasDuration) {
        throw new Error("供应商未完整配置实际支持的视频分辨率、比例和时长，请先在供应商配置中补充");
      }
    }
    const previousBaseline = state.baselines[modelId] || null;
    if (options.useBaseline === true && !previousBaseline) throw new Error("供应商没有已验证可用基线，拒绝执行修复验证");
    if (options.useBaseline === true && previousBaseline?.configurationFingerprint && previousBaseline.configurationFingerprint !== provider.baselineConfigurationFingerprint) {
      throw new Error("供应商非敏感配置已在成功基线后变化，需重新健康测试后才能修复验证");
    }
    const probe = normalizeProbe({
      ...(state.probes[modelId] || {}),
      ...(options.useBaseline ? (previousBaseline?.request || {}) : {}),
    }, getModelStore()[modelId] || {});
    if (!provider.active && options.allowInactive !== true) throw new Error("供应商已停用");
    if (!provider.credentialConfigured) throw new Error("供应商未配置凭证");
    if (!probe.enabled && trigger === "schedule") return null;
    running.add(modelId);
    const startedAt = now();
    try {
      const result = await runProbe({ modelId, probe, provider, actorUserId: String(options.actorUserId || "") });
      const outcome = normalizedProbeResult(result, provider.probeKind);
      if (!outcome.outputCount) throw new Error(`供应商未返回有效${outcome.outputUnit}`);
      const completedAt = now().toISOString();
      const request = { ...probeRequestSnapshot(probe, provider.probeKind), ...(outcome.requestSummary || {}) };
      const record = { id: `probe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, providerModelId: modelId, logicalModelId: provider.logicalModelId, probeKind: provider.probeKind, trigger, status: "success", category: "success", actorUserId: String(options.actorUserId || ""), protocol: provider.protocol || "", upstreamModel: provider.upstreamModel || "", upstreamTaskId: outcome.upstreamTaskId, requestSummary: request, outputs: outcome.outputs, startedAt: startedAt.toISOString(), completedAt, durationMs: now().getTime() - startedAt.getTime(), ...probeRequestSnapshot(probe, provider.probeKind), outputCount: outcome.outputCount, outputUnit: outcome.outputUnit, summary: outcome.summary, baselineId: previousBaseline?.id || "" };
      if (options.captureBaseline !== false) {
        const baseline = {
          id: `baseline_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          capturedAt: completedAt,
          providerModelId: provider.id,
          logicalModelId: provider.logicalModelId,
          endpointHost: provider.endpointHost,
          template: provider.template,
          upstreamModel: provider.upstreamModel,
          configuration: provider.baselineConfiguration,
          configurationFingerprint: provider.baselineConfigurationFingerprint,
          probeKind: provider.probeKind,
          request,
          durationMs: record.durationMs,
          outputCount: outcome.outputCount,
          outputUnit: outcome.outputUnit,
          sourceRecordId: record.id,
        };
        state.baselines[modelId] = baseline;
        record.baselineId = baseline.id;
      }
      state.records.unshift(record); saveState(state); return record;
    } catch (error) {
      const detail = classifyProviderHealthError(error);
      const audit = error?.probeAudit && typeof error.probeAudit === "object" ? error.probeAudit : {};
      const record = { id: `probe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, providerModelId: modelId, logicalModelId: provider.logicalModelId, probeKind: provider.probeKind, trigger, status: "failed", actorUserId: String(options.actorUserId || ""), protocol: provider.protocol || "", upstreamModel: provider.upstreamModel || "", upstreamTaskId: String(audit.upstreamTaskId || ""), requestSummary: { ...probeRequestSnapshot(probe, provider.probeKind), ...(audit.requestSummary || {}) }, ...detail, startedAt: startedAt.toISOString(), completedAt: now().toISOString(), durationMs: now().getTime() - startedAt.getTime(), ...probeRequestSnapshot(probe, provider.probeKind), outputCount: 0, outputUnit: probeOutputUnit(provider.probeKind) };
      state.records.unshift(record); saveState(state); return record;
    } finally { running.delete(modelId); }
  }

  async function tick() {
    const state = readState();
    const current = now();
    for (const provider of providerRows(getModelStore(), resolveBillingModelId, resolveProbeKind)) {
      const probe = normalizeProbe(state.probes[provider.id], getModelStore()[provider.id] || {});
      if (!provider.active || !probe.enabled || !probe.scheduleEnabled || !validTime(probe.scheduleTime)) continue;
      const key = `${dateKey(current, probe.timezone)}:${probe.scheduleTime}`;
      if (probe.scheduleTime > timeKey(current, probe.timezone) || state.probes[provider.id]?.lastScheduleKey === key) continue;
      state.probes[provider.id] = { ...(state.probes[provider.id] || {}), lastScheduleKey: key };
      saveState(state);
      await execute(provider.id, "schedule");
    }
  }
  function start() { if (!timer) { timer = setInterval(() => { tick().catch(() => {}); }, 60_000); timer.unref?.(); } return tick(); }
  function stop() { if (timer) clearInterval(timer); timer = null; }
  function agentSummary() {
    const current = overview();
    const alerts = current.providers.filter(item => item.health.level === "red").map(item => ({ providerModelId: item.id, label: item.label, logicalModelId: item.logicalModelId, reason: item.latest?.message || (!item.credentialConfigured ? "未配置凭证" : "健康检查失败"), latestAt: item.latest?.completedAt || null }));
    return {
      generatedAt: current.generatedAt,
      groups: current.groups.map(group => ({ id: group.id, health: group.health })),
      baselines: current.providers.filter(item => item.baseline).map(item => ({ providerModelId: item.id, capturedAt: item.baseline.capturedAt, request: item.baseline.request, configurationMatches: item.baselineConfigurationMatches })),
      alerts,
    };
  }
  return { overview, saveProbe, execute, tick, start, stop, agentSummary };
}
