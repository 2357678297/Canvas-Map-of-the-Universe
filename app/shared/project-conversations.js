import { isAllowedCanvasMediaMime, normalizeMediaMime } from './media-mime.js'

const SAFE_ID = /^[A-Za-z0-9_-]{1,120}$/;
const ASSET_URL = /^(?:walangx-studio:\/\/workbench)?\/api\/canvas\/images\/([A-Za-z0-9_-]{1,120})(?=\/|\?|#|$)/;
const CARD_STATES = new Set(['confirmation_required', 'pending', 'submitting', 'processing', 'completed', 'failed', 'cancelled']);

function mediaId(item) {
  return [item?.assetId, item?.imageId, String(item?.url || '').match(ASSET_URL)?.[1]]
    .find(id => SAFE_ID.test(id || ''));
}

function mediaIds(items) {
  return [...new Set(items.map(mediaId).filter(Boolean))].slice(0, 16);
}

export function normalizeConversationAttachments(items, assetIds) {
  if (!Array.isArray(items)) return undefined;
  const allowed = new Set(assetIds);
  const found = new Map();
  for (const item of items.slice(0, 16)) {
    if (!allowed.has(item?.assetId) || found.has(item.assetId) || typeof item.mime !== 'string') continue;
    const mime = normalizeMediaMime(item.mime);
    if (!isAllowedCanvasMediaMime(mime)) continue;
    const name = typeof item.name === 'string'
      ? item.name.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 240)
      : '';
    found.set(item.assetId, { assetId: item.assetId, mime, ...(name ? { name } : {}) });
  }
  return found.size ? assetIds.flatMap(id => found.has(id) ? [found.get(id)] : []) : undefined;
}

function syncedCard(row) {
  if (row.syncedCard?.readOnly) return row.syncedCard;
  const card = row.customApiTasks?.at(-1) || row.generation || row.action;
  if (!card || row.role !== 'assistant') return undefined;
  const status = { submitted: 'processing', running: 'processing', ready: 'confirmation_required', success: 'completed', error: 'failed' }[card.status] || card.status;
  if (!CARD_STATES.has(status)) return undefined;
  return {
    kind: String(card.kind || card.type || '').includes('video') ? 'video' : 'image',
    status,
    assetIds: mediaIds([...(Array.isArray(card.results) ? card.results : []), ...(Array.isArray(card.outputs) ? card.outputs : [])]),
    model: String(card.model || card.modelId || '').slice(0, 160),
    readOnly: true,
  };
}

export function exportConversations(chat, projectId) {
  const messages = (chat.messages || []).filter(row => !row.__cardPreview && ['user', 'assistant'].includes(row.role)).slice(-300);
  if (!messages.length) return [];
  const id = SAFE_ID.test(chat.sessionId || '') ? chat.sessionId : projectId;
  const seen = new Set();
  return [{ id, title: '浪浪对话', messages: messages.map((row, index) => {
    let messageId = SAFE_ID.test(row.id || '') ? row.id : `history_${index}`;
    while (seen.has(messageId)) messageId = `history_${index}_${seen.size}_${messageId.slice(0, 24)}`;
    seen.add(messageId);
    const timestamp = new Date(row.createdAt ?? NaN);
    const files = Array.isArray(row.files) ? row.files : [];
    const assetIds = mediaIds(files);
    return {
      id: messageId,
      role: row.role,
      text: String(row.c || '').slice(0, 32_000),
      createdAt: Number.isFinite(timestamp.valueOf()) ? timestamp.toISOString() : undefined,
      assetIds,
      attachments: normalizeConversationAttachments(files.map(file => ({
        assetId: mediaId(file), mime: file?.mime || file?.mimeType || file?.type, name: file?.originalName || file?.name,
      })), assetIds),
      card: syncedCard(row),
    };
  }) }];
}

export function importConversations(conversations, getAsset = () => null) {
  const sessions = Array.isArray(conversations) ? conversations : [];
  return {
    sessionId: sessions[0]?.id,
    messages: sessions.flatMap(session => (session.messages || []).map(row => {
      const ids = [...new Set(row.assetIds || [])];
      const attachments = new Map((normalizeConversationAttachments(row.attachments, ids) || []).map(item => [item.assetId, item]));
      return {
        id: row.id,
        role: row.role,
        c: row.text,
        status: 'completed',
        createdAt: row.createdAt,
        files: ids.map(id => {
          const asset = getAsset(id);
          const attachment = attachments.get(id);
          const mime = asset?.mime || attachment?.mime || (asset?.kind === 'video' ? 'video/mp4' : 'image/png');
          const url = '/api/canvas/images/' + encodeURIComponent(id);
          return { id, attachmentId: id, assetId: id, url, name: attachment?.name || asset?.name || '同步素材', mime, type: mime, kind: mime.startsWith('video/') ? 'video' : 'image' };
        }),
        syncedCard: row.card,
      };
    })),
    summary: '',
  };
}
