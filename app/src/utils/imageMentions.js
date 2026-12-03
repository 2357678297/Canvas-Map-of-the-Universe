const CN_NUMBERS = [
  "一", "二", "三", "四", "五", "六", "七", "八", "九", "十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
];

export function imageMentionLabel(index) {
  const n = Number(index);
  return `图${CN_NUMBERS[n] || n + 1}`;
}

export function videoMentionLabel(index) {
  const n = Number(index);
  return `视频${CN_NUMBERS[n] || n + 1}`;
}

export function findImageMentionTrigger(text, cursor) {
  const value = String(text || "");
  const end = Math.max(0, Math.min(Number.isFinite(cursor) ? cursor : value.length, value.length));
  const before = value.slice(0, end);
  const match = before.match(/@([^\s@]*)$/u);
  if (!match) return null;
  // A complete mention is committed text, not an active autocomplete query.
  if (/^(?:图|视频)(?:二十|十[一二三四五六七八九]?|[一二三四五六七八九]|\d{1,2})/u.test(match[1])) {
    return null;
  }
  return {
    start: end - match[0].length,
    end,
    query: match[1] || "",
  };
}

export function insertVideoMention(text, range, index) {
  const value = String(text || "");
  if (!range || range.start < 0 || range.end < range.start) return { text: value, cursor: value.length };
  const mention = `@${videoMentionLabel(index)}`;
  const needsSpace = range.end < value.length && !/^\s/u.test(value.slice(range.end));
  const suffix = needsSpace ? " " : "";
  const next = value.slice(0, range.start) + mention + suffix + value.slice(range.end);
  return { text: next, cursor: range.start + mention.length + suffix.length };
}

export function insertImageMention(text, range, index) {
  const value = String(text || "");
  if (!range || range.start < 0 || range.end < range.start) return { text: value, cursor: value.length };
  const mention = `@${imageMentionLabel(index)}`;
  const needsSpace = range.end < value.length && !/^\s/u.test(value.slice(range.end));
  const suffix = needsSpace ? " " : "";
  const next = value.slice(0, range.start) + mention + suffix + value.slice(range.end);
  return { text: next, cursor: range.start + mention.length + suffix.length };
}

function mentionIndex(token) {
  const raw = String(token || "");
  const cn = CN_NUMBERS.indexOf(raw);
  if (cn >= 0) return cn;
  const numeric = Number.parseInt(raw, 10);
  return Number.isFinite(numeric) && numeric >= 1 ? numeric - 1 : -1;
}

export function parseImageMentions(prompt, referenceCount = 20) {
  const limit = Math.max(0, Math.min(20, Number(referenceCount) || 0));
  const seen = new Set();
  const mentions = [];
  const pattern = /@图(二十|十[一二三四五六七八九]?|[一二三四五六七八九]|\d{1,2})/gu;
  for (const match of String(prompt || "").matchAll(pattern)) {
    const index = mentionIndex(match[1]);
    if (index < 0 || index >= limit || seen.has(index)) continue;
    seen.add(index);
    mentions.push({ index, label: imageMentionLabel(index), token: match[0] });
  }
  return mentions;
}

export function parseVideoMentions(prompt, referenceCount = 3) {
  const limit = Math.max(0, Math.min(20, Number(referenceCount) || 0));
  const seen = new Set();
  const mentions = [];
  const pattern = /@视频(二十|十[一二三四五六七八九]?|[一二三四五六七八九]|\d{1,2})/gu;
  for (const match of String(prompt || "").matchAll(pattern)) {
    const index = mentionIndex(match[1]);
    if (index < 0 || index >= limit || seen.has(index)) continue;
    seen.add(index);
    mentions.push({ index, label: videoMentionLabel(index), token: match[0] });
  }
  return mentions;
}

export function splitImageMentionText(prompt, referenceCount = 20) {
  const value = String(prompt || "");
  const limit = Math.max(0, Math.min(20, Number(referenceCount) || 0));
  const parts = [];
  const pattern = /@图(二十|十[一二三四五六七八九]?|[一二三四五六七八九]|\d{1,2})/gu;
  let cursor = 0;
  for (const match of value.matchAll(pattern)) {
    const index = mentionIndex(match[1]);
    if (index < 0 || index >= limit) continue;
    const start = match.index ?? cursor;
    if (start > cursor) parts.push({ type: "text", text: value.slice(cursor, start) });
    parts.push({ type: "mention", text: match[0], label: imageMentionLabel(index), index });
    cursor = start + match[0].length;
  }
  if (cursor < value.length || !parts.length) parts.push({ type: "text", text: value.slice(cursor) });
  return parts;
}

export function splitMediaMentionText(prompt, imageReferenceCount = 20, videoReferenceCount = 3) {
  const value = String(prompt || "");
  const imageLimit = Math.max(0, Math.min(20, Number(imageReferenceCount) || 0));
  const videoLimit = Math.max(0, Math.min(20, Number(videoReferenceCount) || 0));
  const parts = [];
  const pattern = /@(图|视频)(二十|十[一二三四五六七八九]?|[一二三四五六七八九]|\d{1,2})/gu;
  let cursor = 0;
  for (const match of value.matchAll(pattern)) {
    const mediaType = match[1] === "视频" ? "video" : "image";
    const index = mentionIndex(match[2]);
    const limit = mediaType === "video" ? videoLimit : imageLimit;
    if (index < 0 || index >= limit) continue;
    const start = match.index ?? cursor;
    if (start > cursor) parts.push({ type: "text", text: value.slice(cursor, start) });
    parts.push({ type: "mention", text: match[0], label: mediaType === "video" ? videoMentionLabel(index) : imageMentionLabel(index), index, mediaType });
    cursor = start + match[0].length;
  }
  if (cursor < value.length || !parts.length) parts.push({ type: "text", text: value.slice(cursor) });
  return parts;
}

export function findInvalidVideoMentions(prompt, referenceCount = 3) {
  const limit = Math.max(0, Math.min(20, Number(referenceCount) || 0));
  const invalid = [];
  const seen = new Set();
  const pattern = /@视频(二十|十[一二三四五六七八九]?|[一二三四五六七八九]|\d{1,2})/gu;
  for (const match of String(prompt || "").matchAll(pattern)) {
    const index = mentionIndex(match[1]);
    if (index >= 0 && index < limit) continue;
    if (seen.has(match[0])) continue;
    seen.add(match[0]);
    invalid.push(match[0]);
  }
  return invalid;
}

export function buildMediaMentionPrompt(prompt, imageReferences = [], videoReferences = []) {
  const rawPrompt = String(prompt || "").trim();
  const imageMentions = parseImageMentions(rawPrompt, imageReferences.length).map((mention) => ({ ...mention, mediaType: "image" }));
  const videoMentions = parseVideoMentions(rawPrompt, videoReferences.length).map((mention) => ({ ...mention, mediaType: "video" }));
  const mentions = [...imageMentions, ...videoMentions];
  if (!mentions.length) return { prompt: rawPrompt, mentions: [] };
  const mapping = mentions.map((mention) => mention.mediaType === "video"
    ? `${mention.token} = 第${mention.index + 1}个参考视频（referenceVideoUrls[${mention.index}]）`
    : `${mention.token} = 第${mention.index + 1}张参考图（referenceImageUrls[${mention.index}]）`).join("；");
  return { prompt: `[媒体指代，必须严格按以下对应关系理解：${mapping}]\n${rawPrompt}`, mentions };
}

export function findInvalidImageMentions(prompt, referenceCount = 20) {
  const limit = Math.max(0, Math.min(20, Number(referenceCount) || 0));
  const invalid = [];
  const seen = new Set();
  const pattern = /@图(二十|十[一二三四五六七八九]?|[一二三四五六七八九]|\d{1,2})/gu;
  for (const match of String(prompt || "").matchAll(pattern)) {
    const index = mentionIndex(match[1]);
    if (index >= 0 && index < limit) continue;
    if (seen.has(match[0])) continue;
    seen.add(match[0]);
    invalid.push(match[0]);
  }
  return invalid;
}

export function buildImageMentionPrompt(prompt, references = []) {
  const rawPrompt = String(prompt || "").trim();
  const mentions = parseImageMentions(rawPrompt, references.length).map((mention) => ({
    ...mention,
    cardId: references[mention.index]?.cardId ?? references[mention.index]?.id ?? null,
  }));
  if (!mentions.length) return { prompt: rawPrompt, mentions: [] };
  const mapping = mentions
    .map((mention) => `${mention.token} = 第${mention.index + 1}张参考图（referenceImages[${mention.index}]）`)
    .join("；");
  return {
    prompt: `[图片指代，必须严格按以下对应关系理解：${mapping}]\n${rawPrompt}`,
    mentions,
  };
}

export function stripImageMentionPrompt(prompt) {
  return String(prompt || "")
    .replace(/^(?:\[图片指代，必须严格按以下对应关系理解：[^\r\n]*\]\s*)+/u, "")
    .trimStart();
}
