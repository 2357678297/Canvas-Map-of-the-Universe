import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const MAX_ASSET_BYTES = 256 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 48 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp', 'image/heic', 'image/heif']);
const VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'video/mpeg', 'video/x-msvideo', 'video/x-matroska']);

export function desktopError(message, code = 'DESKTOP_INVALID_REQUEST', status = 400) {
  return Object.assign(new Error(message), { code, status });
}

export function assetMime(value) {
  const mime = String(value || '').split(';')[0].trim().toLowerCase();
  if (IMAGE_TYPES.has(mime) || VIDEO_TYPES.has(mime)) return mime;
  throw desktopError('不支持此媒体文件格式', 'DESKTOP_ASSET_TYPE');
}

export function openStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'studio.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS records (
      category TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY (category, id)
    );
    CREATE TABLE IF NOT EXISTS request_keys (
      category TEXT NOT NULL, request_key TEXT NOT NULL, resource_id TEXT NOT NULL,
      PRIMARY KEY (category, request_key)
    );
  `);
  const get = db.prepare('SELECT data FROM records WHERE category = ? AND id = ?');
  const all = db.prepare('SELECT data FROM records WHERE category = ? ORDER BY updated_at DESC');
  const save = db.prepare(`INSERT INTO records (category, id, data, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (category, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`);
  const remove = db.prepare('DELETE FROM records WHERE category = ? AND id = ?');
  const lookupKey = db.prepare('SELECT resource_id FROM request_keys WHERE category = ? AND request_key = ?');
  const insertKey = db.prepare('INSERT INTO request_keys (category, request_key, resource_id) VALUES (?, ?, ?)');
  const read = (category, id) => JSON.parse(get.get(category, id)?.data || 'null');
  const list = category => all.all(category).map(row => JSON.parse(row.data));
  const write = (category, id, data) => {
    save.run(category, id, JSON.stringify(data), Date.now());
    return data;
  };
  function once(category, key, id, create) {
    if (!key) return { id, created: true, value: create?.() };
    db.exec('BEGIN IMMEDIATE');
    try {
      const previous = lookupKey.get(category, key)?.resource_id;
      if (previous) {
        db.exec('COMMIT');
        return { id: previous, created: false };
      }
      const value = create?.();
      insertKey.run(category, key, id);
      db.exec('COMMIT');
      return { id, created: true, value };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    read, list, write, once,
    remove: (category, id) => remove.run(category, id),
    chat: id => read('chat', id) || { messages: [], summary: '' },
    saveChat: (id, data) => write('chat', id, data),
    close: () => db.close(),
  };
}

function assetLink(id) { return `/api/canvas/images/${encodeURIComponent(id)}`; }

export function openAssets(dataDir, store) {
  const root = join(dataDir, 'assets');
  mkdirSync(root, { recursive: true });
  const digestText = /^[a-f0-9]{64}$/;
  const file = digest => {
    if (!digestText.test(digest)) throw desktopError('媒体标识无效');
    return join(root, digest);
  };
  let operations = Promise.resolve();
  function serialize(work) {
    const result = operations.then(work);
    operations = result.catch(() => {});
    return result;
  }
  function get(id) {
    const record = store.read('asset', String(id || ''));
    return record ? { ...record, path: file(record.sha256), ...(record.previewSha256 ? { previewPath: file(record.previewSha256) } : {}) } : null;
  }
  function list() { return store.list('asset'); }
  async function storeBytes(bytes) {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const target = file(sha256);
    const current = await stat(target).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!current) {
      const temporary = `${target}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
        await rename(temporary, target);
      } finally {
        await unlink(temporary).catch(() => {});
      }
    }
    return sha256;
  }
  async function save({ bytes, mime, name, source = 'upload', layout = {}, id = randomUUID(), previewBytes }) {
    if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes || []);
    mime = assetMime(mime);
    const kind = mime.startsWith('video/') ? 'video' : 'image';
    if (!bytes.length || bytes.length > (kind === 'image' ? MAX_IMAGE_BYTES : MAX_ASSET_BYTES)) {
      throw desktopError('媒体文件为空或超过大小限制', 'DESKTOP_ASSET_SIZE', 413);
    }
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw desktopError('素材标识无效');
    return serialize(async () => {
      const previous = store.read('asset', id);
      if (previous) return previous;
      const sha256 = await storeBytes(bytes);
      const previewSha256 = previewBytes?.length ? await storeBytes(previewBytes) : undefined;
      const url = assetLink(id);
      return store.write('asset', id, {
        id, assetId: id, url, originalUrl: url, publicUrl: url, previewUrl: previewSha256 ? `${url}/preview` : url,
        name: String(name || (kind === 'video' ? 'video.mp4' : 'image.png')).slice(0, 255),
        mime, size: bytes.length, sha256, previewSha256, kind, type: kind, mediaType: kind, source, layout,
        expiresAt: null, persistent: true, createdAt: Date.now(),
      });
    });
  }
  function remove(id) {
    return serialize(async () => {
      const record = get(id);
      if (!record) return false;
      store.remove('asset', String(id));
      const used = new Set(list().flatMap(item => [item.sha256, item.previewSha256]));
      for (const digest of new Set([record.sha256, record.previewSha256])) {
        if (digest && !used.has(digest)) await unlink(file(digest)).catch(error => {
          if (!['ENOENT', 'EPERM', 'EBUSY'].includes(error.code)) throw error;
        });
      }
      return true;
    });
  }
  function updateLayout(id, update) {
    const item = store.read('asset', id);
    if (!item) throw desktopError('素材不存在', 'DESKTOP_ASSET_MISSING', 404);
    return store.write('asset', id, { ...item, layout: { ...item.layout, ...update } });
  }
  return { get, list, save, remove, updateLayout, wait: () => operations };
}
