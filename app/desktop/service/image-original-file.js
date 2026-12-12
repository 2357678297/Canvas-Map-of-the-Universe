import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { formatFromBytes } from './media-proxy.js';
import { desktopError, MAX_IMAGE_BYTES } from './store.js';

const extensions = new Map([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/gif', 'gif'],
  ['image/avif', 'avif'], ['image/bmp', 'bmp'], ['image/heic', 'heic'], ['image/heif', 'heif'],
]);

function imageStem(asset) {
  const name = String(asset.name || '').split(/[\\/]/).at(-1).replace(/\.[a-z\d]+$/i, '');
  if (asset.source === 'generated' && (!name || name.toLowerCase() === 'image')) return '生成图片';
  return name.replace(/[\x00-\x1f\x7f<>:"/\\|?*.]/g, '-').slice(0, 64).trim().replace(/^-+|-+$/g, '') || '图片';
}

export async function saveVisibleOriginal(asset, original, picturesDir) {
  const source = await lstat(original.path);
  if (!source.isFile() || source.isSymbolicLink() || source.size === 0 || source.size > MAX_IMAGE_BYTES) {
    throw desktopError('本机原图已损坏或不可用。', 'DESKTOP_ASSET_MISSING', 404);
  }
  const bytes = await readFile(original.path);
  const ext = extensions.get(formatFromBytes(bytes));
  if (!ext || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) {
    throw desktopError('本机原图的内容校验失败。', 'DESKTOP_ASSET_TYPE');
  }

  const parent = asset.storageKey ? original.root : picturesDir;
  if (typeof parent !== 'string' || !isAbsolute(parent)) throw desktopError('找不到图片目录。');
  if (!asset.storageKey) await mkdir(parent, { recursive: true });
  const directory = join(await realpath(parent), asset.storageKey ? '原图' : 'Walangx Studio');
  await mkdir(directory).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const folder = await lstat(directory);
  if (!folder.isDirectory() || folder.isSymbolicLink()) {
    throw desktopError('图片目录不可用，请检查目录设置。', 'DESKTOP_STORAGE_UNAVAILABLE', 409);
  }

  const stem = `${imageStem(asset)}-${asset.sha256.slice(0, 12)}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    const suffix = attempt ? ` (${attempt + 1})` : '';
    const target = join(directory, `${stem}${suffix}.${ext}`);
    try {
      await writeFile(target, bytes, { flag: 'wx' });
      return target;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    // A filename collision must preserve any file the user edited or added here.
    const existing = await lstat(target);
    if (existing.isFile() && !existing.isSymbolicLink() && existing.size === bytes.length) {
      if (bytes.equals(await readFile(target))) return target;
    }
  }
  throw desktopError('原图文件名冲突，请检查图片目录。', 'DESKTOP_IMAGE_NAME_CONFLICT', 409);
}
