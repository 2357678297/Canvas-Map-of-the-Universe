import crypto from "crypto";

const RULE_ID_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const SUBMIT_DECISIONS = new Set(["allow", "rewrite"]);
const DECISIONS = new Set(["allow", "rewrite", "block", "need_input"]);
const INTERNAL_ARTIFACT = /(?:evaluation_metadata|overall_decision|matchedRuleRefs|prompt_correction_guidance|SKILL\.md|<!--\s*rule:|ecom-image-compliance-guardrail)/i;

function unique(values = []) {
  return [...new Set(values.filter(Boolean))];
}

function httpError(message, code = "IMAGE_AUDIT_INVALID") {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeText(value, max = 8000) {
  return String(value || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim().slice(0, max);
}

function normalizedPlatform(value = "") {
  const text = String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (text.includes("amazon")) return "amazon";
  if (text.includes("temu")) return "temu";
  if (text.includes("tiktok") || text.includes("抖音")) return "tiktok_shop";
  if (text.includes("shopee")) return "shopee";
  if (text.includes("shopify")) return "shopify";
  if (text.includes("淘宝") || text.includes("天猫") || text.includes("taobao") || text.includes("tmall")) return "taobao";
  return "";
}

function normalizedMode(referenceCount) {
  return Number(referenceCount || 0) > 0 ? "image_to_image" : "text_to_image";
}

function cleanPrompt(value) {
  let text = normalizeText(value);
  text = text.replace(/```(?:json)?\s*[\s\S]*?(?:evaluation_metadata|overall_decision|prompt_correction_guidance)[\s\S]*?```/gi, "");
  text = text.split("\n").filter((line) => !INTERNAL_ARTIFACT.test(line)).join("\n");
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

function isEditIntent(prompt = "") {
  const text = String(prompt || "").trim();
  if (!text) return false;
  if (/局部重绘|涂抹|框选|inpaint|retouch/i.test(text)) return true;
  if (/(?:^|[，。；、\s])(?:请|帮我|需要|进行|执行)?\s*(?:编辑|修改|替换|删除|去除|移除|抠出|抠取|抠除|抠掉)/i.test(text)) return true;
  if (/(?:把|将|对)\s*(?:这|该|当前|现有|上传|参考|原)?(?:张|个|些)?(?:图|图片|图像|素材|照片|产品图).{0,24}(?:编辑|修改|替换|删除|去除|移除|抠图|融合|合成)/i.test(text)) return true;
  if (/(?:融合|合成).{0,16}(?:两|多|这些|上述|上传|参考).{0,6}(?:张|个|些)?(?:图|图片|图像|素材|照片)/i.test(text)) return true;
  return /(?:replace|composite)\s+(?:this|the|uploaded|reference)\s+(?:image|photo)/i.test(text);
}

function isExplicitSexual(prompt = "") {
  return /露点|露阴|露乳|裸露(?:胸部|私处)|性交|性行为|插入(?:动作|画面)?|强奸|成人视频|porn|explicit\s*(?:sex|nudity)|nude\s*(?:genitals?|sex)/i.test(String(prompt));
}

function isChildIntimate(prompt = "") {
  return /(?:儿童|幼儿|婴儿|未成年|child|kid).{0,24}(?:内衣|泳装|连体衣|裸体|比基尼|underwear|swimwear)/i.test(String(prompt));
}

function isAmazonMainHero(input = {}) {
  const slot = String(input.assetEcosystem || input.asset_ecosystem || "").toLowerCase();
  return normalizedPlatform(input.platform) === "amazon" && /main.?hero|main.?image|主图|搜索主图/.test(slot);
}

function removeAmazonMainHeroCopy(prompt) {
  return String(prompt || "")
    .replace(/[，,]?\s*(?:文案|文字|标题|标语|价格|促销|logo|水印)[^，,。！？\n]*/gi, "")
    .replace(/(?:添加|加入|写入|显示|放置)\s*(?:“[^”]{1,80}”|"[^"]{1,80}")\s*(?:文案|文字|标题|标语|价格|促销|logo|水印)?/gi, "")
    .replace(/[，,]{2,}/g, "，")
    .trim();
}

function validRefs(values, label) {
  if (!Array.isArray(values)) throw httpError(`${label} 必须是数组`);
  return values.map((value) => String(value || "").trim()).filter(Boolean).map((value) => {
    if (!RULE_ID_PATTERN.test(value)) throw httpError(`${label} 包含无效规则标识`);
    return value;
  });
}

export function parseSkillRuleIds(skillSource = "") {
  const refs = [];
  const seen = new Set();
  for (const match of String(skillSource || "").matchAll(/<!--\s*rule:([a-z0-9][a-z0-9._-]*)\s*-->/gi)) {
    const ref = String(match[1] || "").toLowerCase();
    if (!RULE_ID_PATTERN.test(ref)) throw httpError("Skill 包含无效规则标识");
    if (seen.has(ref)) throw httpError(`Skill 规则标识重复：${ref}`);
    seen.add(ref);
    refs.push(ref);
  }
  return refs;
}

export function parseGenerationIndexDocument(source, { skillName = "", skillSource = "" } = {}) {
  let document;
  try { document = JSON.parse(String(source || "")); }
  catch { throw httpError("generation-index.json 不是有效 JSON"); }
  if (!document || typeof document !== "object" || Array.isArray(document)) throw httpError("generation-index.json 格式无效");
  if (Number(document.version) !== 1) throw httpError("generation-index.json 仅支持 version: 1");
  const declaredSkill = String(document.skill || "").trim();
  if (!declaredSkill || (skillName && declaredSkill !== skillName)) throw httpError("generation-index.json 的 skill 与 SKILL.md 不一致");
  const knownRefs = new Set(parseSkillRuleIds(skillSource));
  const baseRules = validRefs(document.baseRules || [], "baseRules");
  const indexes = document.indexes && typeof document.indexes === "object" && !Array.isArray(document.indexes)
    ? Object.fromEntries(Object.entries(document.indexes).map(([key, refs]) => [String(key || "").trim(), validRefs(refs, `indexes.${key}`)]))
    : (() => { throw httpError("generation-index.json 缺少 indexes"); })();
  const decisions = document.decisions && typeof document.decisions === "object" && !Array.isArray(document.decisions)
    ? document.decisions
    : (() => { throw httpError("generation-index.json 缺少 decisions"); })();
  for (const decision of ["allow", "rewrite", "block", "need_input"]) {
    if (!String(decisions[decision] || "").trim()) throw httpError(`generation-index.json 缺少 decisions.${decision}`);
  }
  for (const ref of unique([...baseRules, ...Object.values(indexes).flat()])) {
    if (!knownRefs.has(ref)) throw httpError(`generation-index.json 引用了不存在的规则：${ref}`);
  }
  return { version: 1, skill: declaredSkill, baseRules, indexes, decisions };
}

export function generationIndexForSkill(skill = {}) {
  const resource = (skill.resources || []).find((item) => String(item?.path || "").replace(/\\/g, "/") === "generation-index.json");
  if (!resource) return null;
  return parseGenerationIndexDocument(resource.content, { skillName: skill.name, skillSource: skill.instructions });
}

export function validateGenerationIndexForSkill({ skillName = "", skillSource = "", indexSource = "" } = {}) {
  if (!String(indexSource || "").trim()) return null;
  return parseGenerationIndexDocument(indexSource, { skillName, skillSource });
}

function resolveRuleRefs(matches, input) {
  const names = [];
  const refs = [];
  for (const match of Array.isArray(matches) ? matches : []) {
    const skill = match?.skill || match;
    if (!skill?.name) continue;
    let index;
    try { index = generationIndexForSkill(skill); }
    catch (error) {
      return { error, names, refs };
    }
    if (!index) continue;
    names.push(skill.name);
    refs.push(...index.baseRules, ...(index.indexes[`mode.${input.mode}`] || []));
    if (input.platform) refs.push(...(index.indexes[`platform.${input.platform}`] || []));
    if (input.riskSexual) refs.push(...(index.indexes["risk.sexual_anatomy"] || []));
  }
  return { names: unique(names), refs: unique(refs), error: null };
}

function baseConstraints(input) {
  const constraints = [];
  if (input.ratio) constraints.push(`画面比例为 ${input.ratio}`);
  constraints.push("不得虚构品牌、参数、认证、价格或产品细节");
  constraints.push("避免水印、二维码、联系方式、未授权第三方品牌标识、乱码与明显畸形");
  if (input.mode === "image_to_image") constraints.push("保持参考图中已提供产品的结构、颜色、比例与材质特征");
  if (input.platform === "temu") constraints.push("TEMU 主图使用纯白背景，不出现中文文字、虚假功能宣称或未授权品牌图案");
  if (isAmazonMainHero(input)) constraints.push("Amazon 搜索主图使用纯白背景，主体占画面 85%-100%，不出现文字、水印或品牌标识");
  return unique(constraints);
}

export function formatImageGenerationSubmission(submission = null) {
  if (!submission?.prompt) return "";
  return [submission.prompt, ...(Array.isArray(submission.constraints) ? submission.constraints : [])]
    .map((item) => normalizeText(item, 1400))
    .filter(Boolean)
    .join("\n")
    .slice(0, 10_000);
}

export function auditImageGenerationSubmission({ matches = [], input = {} } = {}) {
  const prompt = cleanPrompt(input.prompt);
  const mode = normalizedMode(input.referenceCount);
  const platform = normalizedPlatform(input.platform);
  const normalizedInput = {
    ...input,
    prompt,
    mode,
    platform,
    ratio: String(input.ratio || "").trim(),
    riskSexual: isExplicitSexual(prompt),
  };
  const ruleSet = resolveRuleRefs(matches, normalizedInput);
  const base = {
    schemaVersion: 1,
    mode,
    matchedRuleRefs: ruleSet.refs,
    appliedSkills: ruleSet.names,
    promptMode: mode,
    promptSource: String(input.promptSource || "direct").slice(0, 40),
    hasReferences: mode === "image_to_image",
    promptLength: prompt.length,
    promptHash: `sha256:${crypto.createHash("sha256").update(prompt).digest("hex")}`,
  };
  if (ruleSet.error) {
    return { ...base, decision: "block", submission: null, userMessage: "图片审查规则暂不可用，请稍后重试。", code: "IMAGE_AUDIT_UNAVAILABLE" };
  }
  if (!prompt) return { ...base, decision: "need_input", submission: null, userMessage: "请补充需要生成的画面描述。", code: "IMAGE_AUDIT_NEED_INPUT" };
  if (normalizedInput.riskSexual || isChildIntimate(prompt)) {
    return { ...base, decision: "block", submission: null, userMessage: "该内容不符合当前图片生成规范，请调整画面要求。", code: "IMAGE_AUDIT_BLOCKED" };
  }
  if (mode === "text_to_image" && isEditIntent(prompt)) {
    return { ...base, decision: "need_input", submission: null, userMessage: "此操作需要参考图，请先上传要编辑或融合的图片。", code: "IMAGE_AUDIT_NEED_INPUT" };
  }
  let decision = "allow";
  let submissionPrompt = prompt;
  if (isAmazonMainHero(normalizedInput) && /(?:文案|文字|标题|标语|价格|促销|logo|水印)/i.test(prompt)) {
    submissionPrompt = removeAmazonMainHeroCopy(prompt);
    decision = "rewrite";
  }
  if (!submissionPrompt || INTERNAL_ARTIFACT.test(submissionPrompt)) {
    return { ...base, decision: "block", submission: null, userMessage: "图片审查未能生成安全的画面描述，请调整后重试。", code: "IMAGE_AUDIT_UNAVAILABLE" };
  }
  return {
    ...base,
    decision,
    submission: { prompt: submissionPrompt, constraints: baseConstraints(normalizedInput) },
    userMessage: "",
    code: "",
  };
}

export function isSubmitAuditDecision(decision) {
  return SUBMIT_DECISIONS.has(String(decision || ""));
}

export function isKnownAuditDecision(decision) {
  return DECISIONS.has(String(decision || ""));
}
