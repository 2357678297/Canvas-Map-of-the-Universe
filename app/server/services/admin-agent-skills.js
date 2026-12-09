import fs from "fs";
import { join, resolve, sep } from "path";
import { buildGptImage2DirectCandidates, buildNanoBanana2DirectCandidates, normalizeByteCatApiConfig } from "../utils/image-router.js";
import { buildGenerationRequestForModel, extractGenerationImagesForModel } from "../utils/model-request-adapters.js";

const MAX_SKILL_BYTES = 64 * 1024;
const MAX_RESOURCE_BYTES = 32 * 1024;
const MAX_RESOURCE_TOTAL_BYTES = 32 * 1024;
const MAX_RESOURCE_FILES = 20;
const RESOURCE_EXTENSIONS = new Set([".md", ".txt", ".json", ".yaml", ".yml"]);
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMAGE_ROUTER_SKILL = "walangx-image-router-verify";
const ECOMMERCE_IMAGE_PROMPT_SKILL = "ecommerce-ai-image-prompts";
const INCIDENT_REPAIR_SKILL = "walangx-incident-repair";
const VIDEO_ANALYSIS_SKILL = "walangx-video-pp";
const IMAGE_PROVIDER_IDS = {
  ga: "gpt-image-2",
  bc: "gpt-image2",
  sc: "image2",
  poyo: "poyo-gpt-image2",
};
const BANANA2_PROVIDER_IDS = {
  ga: "nano-banana-2",
  poyo: "poyo-nano-banana-2",
};

function unquote(value = "") {
  const text = String(value).trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1);
  }
  return text;
}

export function parseAgentSkillDocument(source, folderName = "") {
  const text = String(source || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!text.startsWith("---\n")) throw new Error("SKILL.md missing YAML frontmatter");
  const end = text.indexOf("\n---", 4);
  if (end < 0) throw new Error("SKILL.md frontmatter is not closed");
  const fields = {};
  for (const line of text.slice(4, end).split("\n")) {
    const match = line.match(/^([a-zA-Z][a-zA-Z0-9_-]*):\s*(.*)$/);
    if (match) fields[match[1]] = unquote(match[2]);
  }
  const name = String(fields.name || folderName || "").trim();
  const description = String(fields.description || "").trim();
  if (!SKILL_NAME_PATTERN.test(name)) throw new Error("Invalid skill name");
  if (!description) throw new Error("Skill description is required");
  return {
    name,
    description,
    instructions: text.slice(end + 4).trim().slice(0, 16_000),
  };
}

function loadSkillResources(folder, skillFile) {
  const resources = [];
  let totalBytes = 0;
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (resources.length >= MAX_RESOURCE_FILES || totalBytes >= MAX_RESOURCE_TOTAL_BYTES) return;
      const target = join(current, entry.name);
      if (entry.isDirectory()) {
        visit(target);
        continue;
      }
      if (!entry.isFile() || target === skillFile) continue;
      const extension = entry.name.slice(entry.name.lastIndexOf(".")).toLowerCase();
      if (!RESOURCE_EXTENSIONS.has(extension)) continue;
      const stat = fs.statSync(target);
      if (stat.size > MAX_RESOURCE_BYTES) continue;
      const remaining = MAX_RESOURCE_TOTAL_BYTES - totalBytes;
      const content = fs.readFileSync(target, "utf8").slice(0, remaining);
      totalBytes += Buffer.byteLength(content, "utf8");
      resources.push({ path: target.slice(folder.length + 1).split(sep).join("/"), content });
    }
  }
  try { visit(folder); } catch {}
  return resources;
}

function loadAgentSkillsFromRoot(skillRoot) {
  const root = resolve(skillRoot);
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  const skills = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !SKILL_NAME_PATTERN.test(entry.name)) continue;
    const folder = resolve(root, entry.name);
    if (!folder.startsWith(root + sep)) continue;
    const file = join(folder, "SKILL.md");
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > MAX_SKILL_BYTES) continue;
      const skill = parseAgentSkillDocument(fs.readFileSync(file, "utf8"), entry.name);
      skills.push({ ...skill, resources: loadSkillResources(folder, file) });
    } catch {}
  }
  return skills.sort((left, right) => left.name.localeCompare(right.name));
}

export function loadAgentSkills(skillRoot) {
  const roots = (Array.isArray(skillRoot) ? skillRoot : [skillRoot]).filter(Boolean);
  const merged = new Map();
  for (const root of roots) {
    for (const skill of loadAgentSkillsFromRoot(root)) merged.set(skill.name, skill);
  }
  return [...merged.values()].sort((left, right) => left.name.localeCompare(right.name));
}

function imageProviderRow(store, alias, id) {
  const exists = Boolean(store[id]);
  const model = store[id] || {};
  const api = normalizeByteCatApiConfig(model.api || {}, { ...model, name: model.name || id, label: model.label || id });
  const endpoint = String(api.endpoint || model.endpoint || "");
  let host = "";
  try { host = new URL(endpoint).host; } catch {}
  return {
    alias,
    id,
    exists,
    label: model.label || model.name || id,
    host,
    active: exists && model.active !== false,
    keyConfigured: Boolean(api.apiKey || model.apiKey),
    template: model.template || "openai-images",
    upstreamModel: api.model || model.name || id,
  };
}

function probeStatus(status) {
  if (status === 200) return "ok";
  if (status === 401) return "authentication_failed";
  if (status === 403) return "permission_denied";
  if (status === 429) return "quota_or_rate_limit";
  if (status >= 500) return "upstream_error";
  if (status === 0) return "network_error";
  return "request_failed";
}

function authHeaders(model = {}) {
  const api = model.api || {};
  const key = api.apiKey || model.apiKey || "";
  return (api.authMode || model.authMode) === "xApiKey"
    ? { "X-API-Key": key }
    : { Authorization: "Bearer " + key };
}

function matchesImageRouterSkill(message = "") {
  const text = String(message || "");
  if (text.toLowerCase().includes("$" + IMAGE_ROUTER_SKILL)) return true;
  // Banana2 / GPT-Image2 nicknames + ops verbs (including casual “测试一下”).
  const subject = /gpt[-_\s]?image[-_\s]?2|image2|nano[-_\s]?banana(?:[-_\s]?2)?|banana\s*2|nanobanana2|图片路由|生图路由|生图渠道/i;
  const intent = /路由|渠道|供应商|故障转移|failover|key|鉴权|验证|检查|状态|测试|探测|probe|测一下|试一下|看一下|巡检/i;
  if (subject.test(text) && intent.test(text)) return true;
  // Provider alias + gen/test verbs (e.g. “测试ga 生图”, “probe sc”)
  const providerAlias = /(?:^|[^a-z0-9])(?:ga|bc|sc|poyo|grsai|bytecat|sudocode|dakka)(?:$|[^a-z0-9])/i;
  const genIntent = /生图|图片|路由|渠道|供应商|测试|探测|验证|检查|probe|live/i;
  if (providerAlias.test(text) && genIntent.test(text)) return true;
  // Strong model-only mentions still open the router skill in inspect/probe mode.
  return /(?:^|[\s,，。！？])(?:banana\s*2|nanobanana2|nano[-_\s]?banana[-_\s]?2|gpt[-_\s]?image[-_\s]?2|image2)(?:$|[\s,，。！？])/i.test(text);
}

function matchesEcommerceImagePromptSkill(message = "", { hasImages = false } = {}) {
  const text = String(message || "");
  const subject = /电商|商品|产品|包装|主图|详情页?|海报|场景图|跨境|amazon|shopee|tiktok\s*shop|独立站|product\s*(image|photo)|ecommerce/i;
  const intent = /识别|分析|提示词|作图|生图|设计|方案|排版|卖点|融图|合成|反推|复刻|生成|制作|优化|拍摄/i;
  if (subject.test(text) && intent.test(text)) return true;
  return hasImages && subject.test(text) && /帮我|看看|怎么做|出图|一套|风格|视觉/i.test(text);
}

function matchesIncidentRepairSkill(message = "") {
  const text = String(message || "");
  return /失败任务|任务失败|失败详情|错误日志|错误详情|供应商.*(?:失败|异常|超时|限流|鉴权)|(?:修复|处理|隔离|恢复).{0,18}(?:失败|供应商|路由|任务)|(?:失败|供应商|路由|任务).{0,18}(?:修复|处理|隔离|恢复)/i.test(text);
}

function matchesSkillDescription(message, skill) {
  const text = String(message || "").toLowerCase();
  if (!text) return false;
  if (text.includes(String(skill.name || "").toLowerCase())) return true;
  const examples = [...String(skill.description || "").matchAll(/["“]([^"”]{2,80})["”]/g)]
    .map(match => match[1].trim().toLowerCase())
    .filter(Boolean);
  return examples.some(example => text.includes(example));
}

export function matchAgentSkill(message, skills = [], options = {}) {
  const explicit = String(message || "").match(/\$([a-z0-9]+(?:-[a-z0-9]+)*)/i)?.[1]?.toLowerCase();
  if (explicit) return skills.find(skill => skill.name === explicit) || null;
  const imageRouterSkill = skills.find(skill => skill.name === IMAGE_ROUTER_SKILL);
  if (imageRouterSkill && matchesImageRouterSkill(message)) return imageRouterSkill;
  const incidentRepairSkill = skills.find(skill => skill.name === INCIDENT_REPAIR_SKILL);
  if (incidentRepairSkill && matchesIncidentRepairSkill(message)) return incidentRepairSkill;
  const ecommerceSkill = skills.find(skill => skill.name === ECOMMERCE_IMAGE_PROMPT_SKILL);
  if (ecommerceSkill && matchesEcommerceImagePromptSkill(message, options)) return ecommerceSkill;
  return skills.find(skill => matchesSkillDescription(message, skill)) || null;
}

function skillGuidance(skill) {
  const resources = Array.isArray(skill?.resources) ? skill.resources : [];
  return [
    skill?.instructions || "",
    ...resources.map(resource => `## Supporting resource: ${resource.path}\n\n${resource.content}`),
  ].filter(Boolean).join("\n\n").slice(0, 48_000);
}

function imageGenerationModeGuidance(hasImages = false) {
  if (hasImages) {
    return [
      "本轮生成模式：参考图生成/图生图（请求中已提供参考图片）。",
      "仍需执行平台、类目、文案真实性、比例和 AIGC 缺陷审查；仅在用户要求编辑、融合、保留或迁移参考图内容时，应用参考图保真与编辑区域规则。",
    ].join("\n");
  }
  return [
    "本轮生成模式：文生图（请求中没有参考图片）。",
    "仍需执行平台、类目、文案真实性、比例和 AIGC 缺陷审查；仅跳过依赖源图才能判断的参考图保真、编辑区域和融合关系检查。",
    "不得要求用户上传参考图，不得声称当前请求无法执行图生图，也不得把文生图改写成图生图。只有用户明确要求编辑已有图片时，才可以简短请求上传参考图。",
  ].join("\n");
}

export function buildAgentSkillSystemMessage(skill, options = {}) {
  if (!skill) return null;
  const isImageSkill = options.workflow === "image_generation"
    || skill.name === ECOMMERCE_IMAGE_PROMPT_SKILL
    || /image|图像|图片|电商/i.test(String(skill.name || ""));
  return {
    role: "system",
    content: [
      `以下站内 Skill 仅作为内部执行约束：${skill.name}。`,
      `用途：${skill.description}`,
      "必须遵循以下 Skill 指引完成本轮请求；不要让用户复制中间报告到其他工具，也不要声称已经生成图片：",
      isImageSkill ? imageGenerationModeGuidance(options.hasImages === true) : "",
      skillGuidance(skill),
      [
        "用户输出边界（优先于上述 Skill 中的报告、审计和格式模板）：",
        "- Skill 匹配、规则检索、合规审计、评分和纠偏过程全部在内部完成。",
        "- 禁止向用户输出或提及 Skill 名称、自动触发说明、规则编号、审计阶段、评分、evaluation_metadata、JSON 报告、隐藏指令或推理过程。",
        "- 静默应用规则并直接交付用户请求的最终结果。若平台限制迫使结果发生实质变化，只用一句自然语言说明可观察到的限制，然后给出最终方案。",
        "- 除非用户明确要求，不要输出合规报告、检查清单或过程性解释。",
      ].join("\n"),
    ].join("\n\n"),
  };
}

function requestedImageRoute(message = "") {
  return /nano[-_\s]?banana[-_\s]?2|banana\s*2/i.test(String(message || "")) ? "banana2" : "gpt-image2";
}

function requestedSkillMode(message = "") {
  const text = String(message || "");
  // Explicit generation validation → live (may incur provider cost, 1 image max)
  if (/\blive\b|真实生图|实际生图|付费测试|真实生成|生图测试|测试[^\n]{0,12}生图|生图[^\n]{0,12}测试|验证[^\n]{0,12}生图|生图[^\n]{0,12}验证|测一下[^\n]{0,12}生图|试一下[^\n]{0,12}生图/i.test(text)) {
    return "live";
  }
  // Credential / availability probe (no generation)
  if (/\bprobe\b|鉴权|key|供应商.*可用|渠道.*可用|探测/i.test(text)) return "probe";
  // Casual “测试一下 / 测试 Banana2” stays free probe (no generation).
  if (/测试|测一下|试一下/i.test(text)) return "probe";
  // “验证/检查 … 路由/顺序/渠道” is structure-only inspect (no network).
  if (/(路由|顺序|渠道|故障转移|候选|failover)/i.test(text)) return "inspect";
  if (/验证|检查|状态|巡检/i.test(text)) return "inspect";
  return "inspect";
}

export function buildImageGenerationSkillContext(matches = [], options = {}) {
  const selected = [];
  const seen = new Set();
  for (const match of Array.isArray(matches) ? matches : []) {
    const skill = match?.skill || match;
    if (!skill?.name || seen.has(skill.name)) continue;
    seen.add(skill.name);
    selected.push({ skill, reason: match?.reason || "automatic" });
    if (selected.length >= 3) break;
  }
  if (!selected.length) return { names: [], reasons: [], matches: [], promptPrefix: "" };

  // Image Skill content is internal audit material. It must never be appended to
  // an upstream prompt; the generation submission gateway resolves its index.
  return {
    names: selected.map(({ skill }) => skill.name),
    reasons: selected.map(({ skill, reason }) => ({ name: skill.name, reason })),
    matches: selected,
    promptPrefix: "",
  };
}

function requestedProviderAlias(message = "") {
  const text = String(message || "");
  if (/(?:^|[^a-z])ga(?:$|[^a-z])|grsai|dakka/i.test(text)) return "ga";
  if (/(?:^|[^a-z])bc(?:$|[^a-z])|bytecat/i.test(text)) return "bc";
  if (/(?:^|[^a-z])sc(?:$|[^a-z])|sudocode/i.test(text)) return "sc";
  if (/poyo/i.test(text)) return "poyo";
  return "";
}

function liveProbePrompt(message = "") {
  const text = String(message || "").replace(/\s+/g, " ").trim();
  // Keep a short, safe default; avoid reusing admin free-form secrets-like text
  if (text.length >= 8 && text.length <= 120 && !/key|token|secret|密码|密钥/i.test(text)) {
    return `Admin live probe. ${text.slice(0, 80)}`;
  }
  return "WalAngX admin live probe: simple white-background product photo, soft light, no text";
}

async function liveImageProvider({ store, alias, id, fetchImpl, prompt }) {
  const row = imageProviderRow(store, alias, id);
  if (!row.exists) return { ...row, live: "missing", images: [], error: "model missing" };
  if (!row.active) return { ...row, live: "inactive", images: [], error: "model inactive" };
  if (!row.keyConfigured || !row.host) return { ...row, live: "not_configured", images: [], error: "missing key or endpoint" };

  const model = store[id] || {};
  const api = normalizeByteCatApiConfig(model.api || {}, { ...model, name: model.name || id, label: model.label || id });
  const endpoint = String(api.endpoint || model.endpoint || "").replace(/\/+$/, "");
  const template = String(model.template || api.template || "");
  const upstreamModel = String(api.model || model.name || id);
  const headers = { ...authHeaders(model), "Content-Type": "application/json" };

  try {
    // Poyo async submit + short poll
    if (template.startsWith("poyo-") || /poyo\.ai/i.test(endpoint)) {
      const submitResp = await fetchImpl(`${endpoint}/api/generate/submit`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: template.includes("banana") ? "nano-banana-2-new" : (upstreamModel.includes("edit") ? "gpt-image-2" : "gpt-image-2"),
          input: {
            prompt,
            size: "1:1",
            resolution: "1K",
            quality: "low",
          },
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const submitBody = await submitResp.json().catch(() => ({}));
      if (!submitResp.ok) {
        return {
          ...row,
          live: "upstream_error",
          status: submitResp.status,
          images: [],
          error: String(submitBody?.error?.message || submitBody?.message || `submit ${submitResp.status}`).slice(0, 180),
        };
      }
      const taskId = submitBody?.data?.task_id;
      if (!taskId) {
        return { ...row, live: "invalid_response", status: submitResp.status, images: [], error: "no task_id" };
      }
      const deadline = Date.now() + 90_000;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 1500));
        const statusResp = await fetchImpl(`${endpoint}/api/generate/status/${encodeURIComponent(taskId)}`, {
          method: "GET",
          headers: authHeaders(model),
          signal: AbortSignal.timeout(20_000),
        });
        const statusBody = await statusResp.json().catch(() => ({}));
        const data = statusBody?.data || {};
        if (data.status === "finished") {
          const urls = (Array.isArray(data.files) ? data.files : [])
            .filter(f => f?.file_type === "image" && f.file_url)
            .map(f => f.file_url)
            .slice(0, 1);
          return {
            ...row,
            live: urls.length ? "ok" : "empty",
            status: 200,
            images: urls.map(url => ({ url })),
            imageCount: urls.length,
          };
        }
        if (data.status === "failed") {
          return {
            ...row,
            live: "upstream_error",
            status: statusResp.status,
            images: [],
            error: String(data.error_message || "poyo task failed").slice(0, 180),
          };
        }
      }
      return { ...row, live: "timeout", images: [], error: "poyo poll timeout" };
    }

    const request = buildGenerationRequestForModel(id, {
      prompt,
      ratio: "1:1",
      resolution: "1K",
      pixelSize: "1024x1024",
      count: 1,
    }, {
      ...api,
      endpoint,
      model: upstreamModel,
      apiKey: api.apiKey || model.apiKey || "",
      authMode: api.authMode || model.authMode || "bearer",
    });
    if (request.unsupported) throw request.error;
    const response = await fetchImpl(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(120_000),
    });
    const raw = await response.text();
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    if (!response.ok) {
      return {
        ...row,
        live: response.status === 401 || response.status === 403 ? "auth_failed" : "upstream_error",
        status: response.status,
        images: [],
        error: String(body?.error?.message || body?.message || raw || `HTTP ${response.status}`).slice(0, 180),
      };
    }
    const urls = extractGenerationImagesForModel(id, body).map(item => item.url).filter(Boolean);
    return {
      ...row,
      live: urls.length ? "ok" : "empty",
      status: response.status,
      images: urls.slice(0, 1).map(url => ({ url })),
      imageCount: Math.min(1, urls.length),
    };
  } catch (error) {
    return {
      ...row,
      live: "network_error",
      images: [],
      error: String(error?.message || error || "network error").slice(0, 180),
    };
  }
}

async function liveImageRoute(store, fetchImpl, route = "gpt-image2", { alias = "", prompt = "" } = {}) {
  const providerIds = route === "banana2" ? BANANA2_PROVIDER_IDS : IMAGE_PROVIDER_IDS;
  const entries = alias && providerIds[alias]
    ? [[alias, providerIds[alias]]]
    : Object.entries(providerIds);
  const results = [];
  for (const [a, id] of entries) {
    const item = await liveImageProvider({
      store,
      alias: a,
      id,
      fetchImpl,
      prompt: prompt || liveProbePrompt(""),
    });
    // Never leak full secrets; strip accidental headers in error text
    if (item.error) item.error = String(item.error).replace(/Bearer\s+\S+/gi, "Bearer ***").replace(/sk-[A-Za-z0-9_-]+/g, "sk-***");
    results.push(item);
    if (item.live === "ok" && item.images?.length) break;
  }
  const ok = results.filter(item => item.live === "ok");
  return {
    generatedImages: ok.reduce((n, item) => n + (item.imageCount || item.images?.length || 0), 0),
    paid: true,
    maxImages: 1,
    targetAlias: alias || "auto",
    results: results.map(item => ({
      alias: item.alias,
      id: item.id,
      label: item.label,
      host: item.host,
      template: item.template,
      live: item.live,
      status: item.status || 0,
      imageCount: item.imageCount || item.images?.length || 0,
      // return at most 1 image URL for admin preview (no secrets)
      previewUrl: item.images?.[0]?.url || "",
      error: item.error || "",
    })),
  };
}

function summarizeLive(result) {
  const bits = result.results.map(item => {
    if (item.live === "ok") return `${item.alias.toUpperCase()}=ok(${item.imageCount}图)`;
    return `${item.alias.toUpperCase()}=${item.live}${item.error ? `(${item.error})` : ""}`;
  });
  const ok = result.generatedImages > 0;
  return ok
    ? `已执行真实生图验证（最多1张，可能产生供应商费用）：${bits.join("；")}。`
    : `真实生图验证未成功：${bits.join("；")}。`;
}

function inspectImageRoute(store = {}, route = "gpt-image2") {
  const providerIds = route === "banana2" ? BANANA2_PROVIDER_IDS : IMAGE_PROVIDER_IDS;
  const logicalModel = route === "banana2" ? (store["nano-banana-2"] || {}) : (store.image2 || {});
  const directCandidates = route === "banana2"
    ? buildNanoBanana2DirectCandidates(store, logicalModel)
    : buildGptImage2DirectCandidates(store, logicalModel);
  const configured = Object.entries(providerIds).map(([alias, id]) => imageProviderRow(store, alias, id));
  const candidates = directCandidates.map((candidate, index) => ({
    order: index + 1,
    providerId: candidate.providerId,
    providerName: candidate.providerName,
    host: new URL(candidate.endpoint).host,
    template: candidate.template,
    upstreamModel: candidate.model,
  }));
  const actualOrder = candidates.map(candidate => (
    configured.find(row => candidate.providerId === "model:" + row.id)?.alias || "unknown"
  ));
  const expectedOrder = route === "banana2" ? ["ga", "poyo"] : ["ga", "bc", "sc", "poyo"];
  const routeValid = JSON.stringify(actualOrder) === JSON.stringify(expectedOrder);
  return {
    routeValid,
    route,
    expectedOrder,
    actualOrder,
    candidateCount: candidates.length,
    configured,
    candidates,
  };
}

async function probeImageProvider({ store, alias, id, fetchImpl }) {
  const row = imageProviderRow(store, alias, id);
  if (!row.active || !row.keyConfigured || !row.host) return { ...row, probe: "not_configured", status: 0 };
  if (row.template !== "openai-images") {
    return {
      ...row,
      probe: "live_required",
      status: 0,
      note: "No configured non-generation credential probe.",
    };
  }
  const model = store[id] || {};
  const api = normalizeByteCatApiConfig(model.api || {}, { ...model, name: model.name || id, label: model.label || id });
  const endpoint = String(api.endpoint || model.endpoint || "").replace(/\/+$/, "");
  let status = 0;
  let targetModelListed = false;
  let modelCount = 0;
  try {
    const response = await fetchImpl(endpoint + "/v1/models", {
      headers: authHeaders(model),
      signal: AbortSignal.timeout(20_000),
    });
    status = response.status;
    let body = {};
    try { body = await response.json(); } catch {}
    const models = Array.isArray(body?.data) ? body.data.map(item => String(item?.id || "")) : [];
    const target = String(api.model || model.name || id).toLowerCase();
    targetModelListed = models.some(candidate => candidate.toLowerCase() === target);
    modelCount = models.length;
  } catch {}
  return { ...row, probe: probeStatus(status), status, targetModelListed, modelCount };
}

async function probeImageRoute(store, fetchImpl, route = "gpt-image2") {
  const providerIds = route === "banana2" ? BANANA2_PROVIDER_IDS : IMAGE_PROVIDER_IDS;
  const results = await Promise.all(Object.entries(providerIds).map(([alias, id]) => (
    probeImageProvider({ store, alias, id, fetchImpl })
  )));
  return { generatedImages: 0, results };
}

function summarizeInspect(result) {
  const order = result.actualOrder.map(item => item.toUpperCase()).join(" -> ") || "无候选";
  const expected = result.expectedOrder.map(item => item.toUpperCase()).join(" -> ");
  return result.routeValid
    ? `已按 Skill 执行只读路由检查：候选 ${result.candidateCount} 家，顺序 ${order}，与预期一致。`
    : `已按 Skill 执行只读路由检查：当前顺序 ${order}，与预期 ${expected} 不一致。`;
}

function summarizeProbe(result) {
  const text = result.results.map(item => `${item.alias.toUpperCase()}=${item.probe}`).join("；");
  return `已按 Skill 执行无生图费用的供应商探测：${text}。live_required 表示无只读鉴权接口，不能据此判定失败。`;
}

export function publicAgentSkillRun(run) {
  if (!run) return null;
  const { instructions, ...safe } = run;
  return safe;
}

export function createAdminAgentSkillRuntime({ skillRoot, getModelStore, fetchImpl = globalThis.fetch }) {
  function loadedSkills() {
    return loadAgentSkills(skillRoot);
  }

  function listSkills() {
    return loadedSkills().map(skill => ({
      name: skill.name,
      description: skill.description,
      execution: skill.name === IMAGE_ROUTER_SKILL ? "inspect_probe_live" : skill.name === INCIDENT_REPAIR_SKILL ? "diagnose_repair_plan" : skill.name === ECOMMERCE_IMAGE_PROMPT_SKILL ? "prompt_guidance" : skill.name === VIDEO_ANALYSIS_SKILL ? "video_analysis_v1" : "instructions_only",
      modes: skill.name === IMAGE_ROUTER_SKILL ? ["inspect", "probe", "live"] : skill.name === INCIDENT_REPAIR_SKILL ? ["diagnose", "plan"] : skill.name === ECOMMERCE_IMAGE_PROMPT_SKILL ? ["auto", "explicit"] : skill.name === VIDEO_ANALYSIS_SKILL ? ["analyze"] : [],
    }));
  }

  async function runIfMatched(message, { enabled = true } = {}) {
    if (!enabled) return null;
    const skills = loadedSkills();
    const skill = matchAgentSkill(message, skills);
    if (!skill) return null;
    if (skill.name === INCIDENT_REPAIR_SKILL) {
      return {
        name: skill.name,
        mode: "diagnose_repair_plan",
        status: "runbook_loaded",
        executed: true,
        readOnly: true,
        instructions: skillGuidance(skill),
        summary: "已加载故障维修运行手册；是否生成修复任务仍由服务端故障阈值、可用基线和白名单执行器决定。",
      };
    }
    if (skill.name !== IMAGE_ROUTER_SKILL) {
      return {
        name: skill.name,
        mode: "instructions",
        status: "instructions_loaded",
        executed: false,
        instructions: skillGuidance(skill),
        summary: `已读取 Skill「${skill.name}」指引；该 Skill 尚未注册服务端 executor，因此没有执行脚本。`,
      };
    }

    const mode = requestedSkillMode(message);
    const route = requestedImageRoute(message);
    const alias = requestedProviderAlias(message);
    const store = getModelStore() || {};

    if (mode === "live") {
      const result = await liveImageRoute(store, fetchImpl, route, {
        alias,
        prompt: liveProbePrompt(message),
      });
      return {
        name: skill.name,
        mode,
        route,
        providerAlias: alias || "auto",
        status: result.generatedImages > 0 ? "completed" : "failed",
        executed: true,
        paid: true,
        readOnly: false,
        instructions: skillGuidance(skill),
        result,
        summary: summarizeLive(result),
      };
    }

    const result = mode === "probe"
      ? await probeImageRoute(store, fetchImpl, route)
      : inspectImageRoute(store, route);
    return {
      name: skill.name,
      mode,
      route,
      status: "completed",
      executed: true,
      readOnly: true,
      instructions: skillGuidance(skill),
      result,
      summary: mode === "probe" ? summarizeProbe(result) : summarizeInspect(result),
    };
  }

  return { listSkills, runIfMatched };
}

/** Public nicknames → logical model ids for agent context (no secrets). */
export function publicModelAliasHints(store = {}) {
  const ids = Object.keys(store || {}).filter(key => !String(key).startsWith("_"));
  const has = (id) => ids.includes(id);
  const hints = [];
  if (has("nano-banana-2") || has("poyo-nano-banana-2") || ids.some(id => /banana/i.test(id))) {
    hints.push({
      nicknames: ["Banana2", "Banana 2", "nano-banana-2", "nano banana 2"],
      logicalId: "nano-banana-2",
      channelId: "banana2-router",
      label: store["nano-banana-2"]?.label || store["nano-banana-2"]?.name || "Banana 2",
      present: true,
    });
  }
  if (has("image2") || has("gpt-image2") || has("gpt-image-2") || has("poyo-gpt-image2")) {
    hints.push({
      nicknames: ["GPT-Image2", "gpt-image2", "image2", "gpt image 2"],
      logicalId: "image2",
      channelId: "image-router",
      label: store.image2?.label || store.image2?.name || "GPT-Image2",
      present: true,
    });
  }
  return hints;
}
