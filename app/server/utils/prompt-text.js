/**
 * 把提示词库里的「JSON 结构化提示词」转成可读文本。
 *
 * 背景：库里 161/1718（9.4%）条提示词的 prompt 字段是 JSON 规格，且它们的 description
 * 只是同一段 JSON 的截断。直接展示/填入输入框时用户看到的是原始 JSON
 *（"预设卡填充的不是资料而是 json"）。
 *
 * 真实形态不止"整条是 JSON"一种，实测有三类：
 *   1. 整条就是 JSON：            {"type":"...","subject":{...}}
 *   2. 方括号前缀 + JSON：        [中文] { "相机参数": {...} }
 *   3. 前缀 + JSON + 尾随内容：   [中文] {...} [English] {...}
 * 所以这里不做"剥前缀再 parse"的猜测，而是**扫描文本中所有能解析的 JSON 片段，
 * 就地拍平成「键: 值」，其余文字原样保留**；一个 JSON 都没找到时原样返回，
 * 绝不让转换把正常提示词改坏（库里还有 26 条提示词恰好以 {argument ...} 占位开头，
 * 它们不是 JSON，必须保持原样）。
 */

export const READABLE_PROMPT_MAX_LENGTH = 2000;

/** {argument name="host name" default="小鹿运动优选"} → 小鹿运动优选 */
function unwrapArgumentTemplate(text) {
  return text
    .replace(/\{argument\s+name=(?:"[^"]*"|'[^']*')\s+default=(?:"([^"]*)"|'([^']*)')\s*\}/gi, (_m, dq, sq) => dq ?? sq ?? "")
    .replace(/\{argument\s+name=(?:"[^"]*"|'[^']*')\s*\}/gi, "")
    .trim();
}

function scalarToText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return unwrapArgumentTemplate(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function flatten(value, key, lines) {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    if (value.every(item => item === null || typeof item !== "object")) {
      const scalars = value.map(scalarToText).filter(Boolean);
      if (scalars.length) lines.push(`${key}: ${scalars.join("、")}`);
      return;
    }
    for (const item of value) flatten(item, key, lines);
    return;
  }
  if (typeof value === "object") {
    for (const [childKey, childValue] of Object.entries(value)) flatten(childValue, childKey, lines);
    return;
  }
  const text = scalarToText(value);
  if (text) lines.push(`${key}: ${text}`);
}

/** JSON 值 → 可读规格清单（空对象等无内容的情况返回空串） */
function flattenJson(value) {
  if (typeof value === "string") return unwrapArgumentTemplate(value);
  if (typeof value !== "object" || value === null) return String(value ?? "");
  const lines = [];
  flatten(value, "", lines);
  return lines.map(line => line.replace(/^:\s*/, "").trim()).filter(Boolean).join("\n");
}

/**
 * 扫描文本，找出所有括号平衡且能 JSON.parse 的片段，替换为可读文本。
 * 返回 null 表示"一个 JSON 片段都没有"，调用方据此原样返回。
 */
function replaceEmbeddedJson(text) {
  const out = [];
  let plainStart = 0;
  let found = false;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char !== "{" && char !== "[") { index += 1; continue; }
    const end = matchBalanced(text, index);
    if (end < 0) { index += 1; continue; }
    const slice = text.slice(index, end + 1);
    let parsed;
    try { parsed = JSON.parse(slice); } catch { index += 1; continue; }
    found = true;
    const head = text.slice(plainStart, index);
    if (head.trim()) out.push(head.trim());
    const body = flattenJson(parsed);
    if (body) out.push(body);
    plainStart = end + 1;
    index = end + 1;
  }
  if (!found) return null;
  const tail = text.slice(plainStart);
  if (tail.trim()) out.push(tail.trim());
  return out.join("\n");
}

/** 返回与 text[start] 匹配的收尾括号下标；考虑字符串与转义。找不到返回 -1 */
function matchBalanced(text, start) {
  const open = text[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * 提示词 → 可读文本。含 JSON 片段时拍平，模板壳剥成默认值，否则原样返回。
 */
export function promptToReadableText(raw) {
  const source = String(raw ?? "").trim();
  if (!source) return "";
  let body = source;
  if (source.includes("{")) {
    const converted = replaceEmbeddedJson(source);
    if (converted !== null && converted.trim()) body = converted.trim();
  }
  // 模板壳在纯文本提示词里同样存在（例如「一位优雅的 {argument name="subject" default="日本女性"} 身着和服」），
  // 对用户来说它和 JSON 一样是机器语法，统一剥成默认值。
  body = unwrapArgumentTemplate(body);
  if (!body) return source;
  return body.length > READABLE_PROMPT_MAX_LENGTH ? `${body.slice(0, READABLE_PROMPT_MAX_LENGTH)}…` : body;
}

/**
 * 卡片副标题：优先用条目自带的 description，但它若含 JSON 就改用可读化的提示词。
 */
export function readablePromptDescription(item, limit = 80) {
  const own = String(item?.description ?? "").trim();
  const ownHasJson = own.includes("{") && replaceEmbeddedJson(own) !== null;
  const text = own && !ownHasJson ? own : promptToReadableText(item?.prompt ?? "");
  const flat = text.replace(/\s*\n+\s*/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}
