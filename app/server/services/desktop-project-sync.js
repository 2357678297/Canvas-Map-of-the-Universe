import { normalizeConversationAttachments } from '../../shared/project-conversations.js';

const SAFE_ID = /^[A-Za-z0-9_-]{1,120}$/;
const TEXT_LIMIT = 32_000;
const CONVERSATION_LIMIT = 48;
const MESSAGE_LIMIT = 300;
const CONVERSATIONS_SIZE_LIMIT = 1024 * 1024;
const ASSET_LIMIT = 16;
const ROLES = new Set(["user", "assistant"]);
const CARD_KINDS = new Set(["image", "video"]);
const CARD_STATES = new Set(["confirmation_required", "pending", "submitting", "processing", "completed", "failed", "cancelled"]);
const CARD_SOURCES = new Set(["platform", "custom", "local"]);

function syncError(code, message) {
  return Object.assign(new Error(message), { code });
}

function safeText(value, limit) {
  return typeof value === "string" ? value.slice(0, limit) : "";
}

function safeDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T[^\s]+$/.test(value)) return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

function assetIds(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id) => typeof id === "string" && SAFE_ID.test(id)))].slice(0, ASSET_LIMIT);
}

function normalizeCard(card) {
  if (!card || !CARD_KINDS.has(card.kind) || !CARD_STATES.has(card.status)) return undefined;
  return {
    kind: card.kind,
    status: card.status,
    taskId: typeof card.taskId === "string" && SAFE_ID.test(card.taskId) ? card.taskId : undefined,
    source: CARD_SOURCES.has(card.source) ? card.source : undefined,
    model: safeText(card.model, 160),
    assetIds: assetIds(card.assetIds),
    readOnly: true,
  };
}

function checkedRecords(rows, max, label) {
  if (!Array.isArray(rows) || rows.length > max) {
    throw syncError("PROJECT_CONVERSATIONS_INVALID", `同步${label}格式不正确或超过数量上限`);
  }
  const seen = new Set();
  return rows.map((entry) => {
    if (!entry || typeof entry.id !== "string" || !SAFE_ID.test(entry.id) || seen.has(entry.id)) {
      throw syncError("PROJECT_CONVERSATIONS_INVALID", `同步${label}包含无效或重复的 ID`);
    }
    seen.add(entry.id);
    return entry;
  });
}

export function normalizeDesktopConversations(value) {
  const conversations = checkedRecords(value, CONVERSATION_LIMIT, "会话")
    .map(({ id, title, updatedAt, messages }) => ({
      id,
      title: safeText(title, 120),
      updatedAt: safeDate(updatedAt),
      messages: checkedRecords(messages, MESSAGE_LIMIT, "消息").map((message) => {
        const { id: messageId, role, createdAt, text, assetIds: assetRefs, attachments, card } = message;
        if (!ROLES.has(role)) throw syncError("PROJECT_CONVERSATIONS_INVALID", "同步消息角色无效");
        const ids = assetIds(assetRefs);
        return {
          id: messageId,
          role,
          createdAt: safeDate(createdAt),
          text: safeText(text, TEXT_LIMIT),
          assetIds: ids,
          attachments: normalizeConversationAttachments(attachments, ids),
          card: role === "assistant" ? normalizeCard(card) : undefined,
        };
      }),
    }));
  if (Buffer.byteLength(JSON.stringify(conversations), "utf8") > CONVERSATIONS_SIZE_LIMIT) {
    throw syncError("PROJECT_CONVERSATIONS_TOO_LARGE", "项目会话超过 1 MB，请清理历史后再同步");
  }
  return conversations;
}

export function collectDesktopConversationAssetIds(conversations = []) {
  const ids = new Set();
  for (const conversation of conversations) {
    for (const message of conversation.messages || []) {
      for (const id of assetIds(message.assetIds)) ids.add(id);
      for (const id of assetIds(message.card?.assetIds)) ids.add(id);
    }
  }
  return [...ids];
}
