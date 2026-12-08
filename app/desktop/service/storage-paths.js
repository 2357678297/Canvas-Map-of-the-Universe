import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

const folders = { image: 'WalangxStudio-Images', video: 'WalangxStudio-Videos' };
const keyFor = path => process.platform === 'win32' ? path.toLowerCase() : path;
const samePath = (a, b) => keyFor(a) === keyFor(b);
const storageError = (message, code) => Object.assign(new Error(message), { code, status: 409 });
export const validStorageKind = kind => kind === 'image' || kind === 'video';
export const unavailableFolder = () => storageError('储存目录不可用，请连接原磁盘，或在「系统设置 → 储存设置」选择新目录。', 'DESKTOP_STORAGE_UNAVAILABLE');

// The renderer supplies only a media kind. Main calls this service with the user's actual directory-picker result.
export function openMediaFolders(dataDir, store) {
  const local = realpathSync(dataDir);
  const legacy = join(local, 'assets');
  mkdirSync(legacy, { recursive: true });
  function checkDirectory(path) {
    try {
      const info = lstatSync(path);
      if (info.isDirectory() && !info.isSymbolicLink() && samePath(realpathSync(path), path)) return path;
    } catch { /* A missing external drive is not a reason to write elsewhere. */ }
    throw unavailableFolder();
  }
  function pathFor(key) {
    const path = key ? store.read('mediaStorageRoot', key)?.path : legacy;
    if (!path) throw unavailableFolder();
    return path;
  }
  const activeKey = kind => store.read('mediaStorageSetting', kind)?.key || '';

  function choose(kind, parent = '') {
    if (!validStorageKind(kind)) throw storageError('未知的媒体储存类别。', 'DESKTOP_STORAGE_KIND');
    if (!parent) {
      checkDirectory(legacy);
      store.remove('mediaStorageSetting', kind);
      return;
    }
    if (typeof parent !== 'string' || !isAbsolute(parent) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(parent))) throw unavailableFolder();
    let directory;
    try { directory = realpathSync(parent); } catch { throw unavailableFolder(); }
    if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(directory)) throw unavailableFolder();
    const container = Object.values(folders).some(name => samePath(basename(directory), name)) ? dirname(directory) : directory;
    const path = join(container, folders[kind]);
    const inside = relative(keyFor(local), keyFor(path));
    if (!inside || (!isAbsolute(inside) && inside !== '..' && !inside.startsWith(`..${sep}`))) {
      throw storageError('请选择工作台数据目录以外的文件夹。', 'DESKTOP_STORAGE_OVERLAP');
    }
    try { mkdirSync(path); } catch (cause) { if (cause?.code !== 'EEXIST') throw unavailableFolder(); }
    checkDirectory(path);
    const key = createHash('sha256').update(keyFor(path)).digest('hex');
    store.write('mediaStorageRoot', key, { path });
    store.write('mediaStorageSetting', kind, { key });
  }

  function mediaFolder(kind) {
    const key = activeKey(kind);
    const path = pathFor(key);
    let available = false;
    try { checkDirectory(path); available = true; } catch {}
    return { path, available, custom: Boolean(key) };
  }
  function reveal(kind) {
    if (kind === 'local') return checkDirectory(local);
    if (!validStorageKind(kind)) throw storageError('未知的储存类别。', 'DESKTOP_STORAGE_KIND');
    return checkDirectory(pathFor(activeKey(kind)));
  }
  function summary(items) {
    const media = {};
    for (const kind of ['image', 'video']) {
      const rows = items.filter(row => row.kind === kind || (!row.kind && row.mime?.startsWith(`${kind}/`)));
      // Disk estimate for saved originals: the same bytes in a single folder are stored once.
      const unique = new Map(rows.map(row => [`${row.storageKey || ''}:${row.sha256}`, Number(row.size) || 0]));
      media[kind] = { ...mediaFolder(kind), count: rows.length, bytes: [...unique.values()].reduce((total, size) => total + size, 0) };
    }
    return {
      local: { path: local, count: media.image.count + media.video.count, bytes: media.image.bytes + media.video.bytes },
      ...media,
    };
  }
  return { choose, reveal, summary, activeKey, checkedRoot: key => checkDirectory(pathFor(key)) };
}
