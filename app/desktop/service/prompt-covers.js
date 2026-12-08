import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { downloadRemoteMedia, resolveRemoteMediaUrl } from './media-proxy.js';
import { desktopError } from './store.js';

const MAX_BYTES = 6 * 1024 * 1024;
const extensions = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp',
};
const allowedMimes = new Set(Object.keys(extensions));
const cachedName = /^[a-f0-9]{64}\.(?:png|jpg|webp|gif|avif|bmp)$/;
const coverKey = (id, url) => createHash('sha256').update(`${id}\n${url}`).digest('hex');

export function createPromptCovers({ dir, allowedHosts: listHosts }) {
  const pending = new Map();
  let hosts;
  let disk = Promise.resolve();
  let cacheEpoch = 0;
  const missing = error => { if (error.code !== 'ENOENT') throw error; };
  async function verifyDir(create = false) {
    if (create) await mkdir(dir, { recursive: true });
    const info = await lstat(dir).catch(missing);
    if (!info) return false;
    if (!info.isDirectory() || info.isSymbolicLink()) throw desktopError('封面缓存目录不可用', 'DESKTOP_CACHE_DIRECTORY', 409);
    return true;
  }
  function serialize(operation) {
    const result = disk.then(operation);
    disk = result.catch(() => {});
    return result;
  }
  async function readCache(key) {
    if (!await verifyDir()) return null;
    for (const [mime, ext] of Object.entries(extensions)) {
      const file = join(dir, `${key}.${ext}`);
      const info = await lstat(file).catch(missing);
      if (!info?.isFile() || info.isSymbolicLink() || !info.size || info.size > MAX_BYTES) continue;
      const bytes = await readFile(file).catch(missing);
      if (bytes?.length && bytes.length <= MAX_BYTES) return { bytes, mime };
    }
    return null;
  }

  async function load(url, key, epoch) {
    const cached = await readCache(key).catch(() => null);
    if (cached) return cached;
    const image = await downloadRemoteMedia(url, {
      allowedHosts: hosts, allowedMimes, kind: 'image', maxBytes: MAX_BYTES, timeout: 8_000,
    });
    await serialize(async () => {
      if (epoch !== cacheEpoch) return;
      await verifyDir(true);
      const file = join(dir, `${key}.${extensions[image.mime]}`);
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, image.bytes, { flag: 'wx', mode: 0o600 });
        await rename(temporary, file);
      } finally { await unlink(temporary).catch(() => {}); }
    }).catch(() => { /* A cache write failure does not prevent the cover from displaying. */ });
    return image;
  }

  function get(itemId, value) {
    hosts ||= listHosts();
    const address = resolveRemoteMediaUrl(value);
    if (address.protocol !== 'https:' || address.port || address.username || address.password || !hosts.has(address.hostname)) {
      throw desktopError('封面域名不在允许列表', 'COVER_HOST_BLOCKED', 415);
    }
    const url = address.href;
    const key = coverKey(itemId, url);
    if (!pending.has(key)) pending.set(key, load(url, key, cacheEpoch).finally(() => pending.delete(key)));
    return pending.get(key);
  }

  async function cachedIds(items) {
    if (!await verifyDir().catch(() => false)) return new Set();
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const keys = new Set(entries.filter(entry => entry.isFile() && cachedName.test(entry.name)).map(entry => entry.name.slice(0, 64)));
    const ids = new Set();
    for (const item of items) {
      if (keys.has(coverKey(item.id, new URL(item.coverUrl).href))) ids.add(item.id);
    }
    return ids;
  }

  async function scan(clear) {
    let bytes = 0, count = 0;
    if (!await verifyDir()) return { bytes, count };
    // Only known cover files, no recursion, project drafts, upload staging, or original media.
    for (const name of await readdir(dir)) {
      if (!cachedName.test(name)) continue;
      const file = join(dir, name);
      const info = await lstat(file).catch(missing);
      if (!info?.isFile() || info.isSymbolicLink()) continue;
      if (clear && !await unlink(file).then(() => true, missing)) continue;
      bytes += info.size;
      count++;
    }
    return { bytes, count };
  }
  return {
    get, cachedIds, usage: () => scan(false),
    clear() { cacheEpoch++; return serialize(() => scan(true)); },
  };
}
