import sharp from 'sharp';
import { desktopError } from './store.js';
import { formatFromBytes } from './media-proxy.js';
import { REFERENCE_TARGETS } from '../../shared/reference-preferences.js';

const raster = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/heic', 'image/heif']);
const decodeOptions = { limitInputPixels: 64 * 1024 * 1024, failOn: 'error' };
const maxSide = 16383; // WebP dimension limit
const binarySize = (row) => row.bytes.length;

export function referenceSizeMessage(prefs) {
  const tip = !prefs.compress ? '请在偏好设置中开启「自动压缩参考图」。'
    : prefs.targetMB > REFERENCE_TARGETS[0] ? `请在偏好设置中调低发送目标（当前 ${prefs.targetMB} MB），或减少参考图。`
      : '请减小原图或联系渠道确认上传上限。';
  return `上游请求体积超限（HTTP 413）。${tip}`;
}
const refError = (reason) => desktopError(reason, 'DESKTOP_REFERENCE_COMPRESS', 413);

// Allow for JSON, prompt, MIME prefixes and Base64 padding. Decimal MB keeps the
// body under a gateway using either decimal MB or MiB for the same setting.
export function referenceBudget(targetMB, count, multipart = false) {
  const body = (REFERENCE_TARGETS.includes(targetMB) ? targetMB : 8) * 1_000_000 - 200_000;
  return multipart ? body : Math.floor(body / 4) * 3 - 2 * count;
}

async function compressOne(row, limit, signal) {
  const { bytes } = row;
  signal?.throwIfAborted();
  const meta = await sharp(bytes, decodeOptions).metadata();
  // A multi-frame source must never silently turn into its first frame.
  if (meta.pages > 1 || !meta.width || !meta.height) return row;
  const original = Math.max(meta.width, meta.height);
  const smallest = Math.min(original, 512);
  let side = Math.min(original, maxSide);
  // Always start from the original to avoid accumulating resampling artifacts.
  // Large inputs are reduced before encoding to bound peak memory.
  if (meta.width * meta.height > 24_000_000) side = Math.min(side, 5120);
  for (let pass = 0; pass < 5; pass++) {
    signal?.throwIfAborted();
    const quality = [92, 86, 86, 80, 74][pass];
    let image = sharp(bytes, decodeOptions).autoOrient();
    if (side < original) image = image.resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true });
    const output = await image.webp({ quality, alphaQuality: 100, effort: 3 }).toBuffer();
    signal?.throwIfAborted();
    if (output.length <= limit && output.length < bytes.length) {
      return { bytes: output, mime: 'image/webp', name: (row.name || 'reference').replace(/\.[^.]+$/, '') + '.webp' };
    }
    if (pass === 0 && output.length < limit * 1.35) continue;
    side = Math.max(smallest, Math.floor(side * Math.min(0.93, Math.sqrt(limit / output.length) * 0.92)));
  }
  return row;
}

function canTranscode({ bytes, mime }) {
  if (!raster.has(mime) || !raster.has(formatFromBytes(bytes))) return false;
  // Some PNG decoders report APNG as one page. Check the animation control
  // chunk before IDAT so we do not silently discard the remaining frames.
  if (mime === 'image/png') {
    for (let start = 8; start + 12 <= bytes.length && start < 1_048_576; start += 12 + bytes.readUInt32BE(start)) {
      const type = bytes.toString('ascii', start + 4, start + 8);
      if (type === 'acTL') return false;
      if (type === 'IDAT') break;
    }
  }
  return true;
}

// Share a single budget across all inputs. Small originals stay byte-identical
// and any space saved by earlier encodes goes back to the remaining images.
export async function prepareReferences(rows, prefs, { signal, multipart = false } = {}) {
  signal?.throwIfAborted();
  if (!prefs?.compress || !rows.length) return rows;
  let budget = referenceBudget(prefs.targetMB, rows.length, multipart);
  if (rows.reduce((sum, row) => sum + binarySize(row), 0) <= budget) return rows;
  const result = rows.slice();
  const pending = [];
  for (const [i, row] of rows.entries()) {
    if (canTranscode(row)) pending.push(i);
    else budget -= row.bytes.length;
  }
  pending.sort((i, j) => binarySize(rows[i]) - binarySize(rows[j]));
  for (const [n, i] of pending.entries()) {
    const limit = Math.floor(budget / (pending.length - n));
    if (limit <= 0) throw refError('原格式素材已占满发送目标，请缩小参考图或调高目标。');
    if (binarySize(rows[i]) > limit) {
      try { result[i] = await compressOne(rows[i], limit, signal); }
      catch {
        signal?.throwIfAborted();
        throw refError(`第 ${i+1} 张参考图处理失败，请转换为 PNG 或 WebP 后重试，或在偏好设置中关闭自动压缩。`);
      }
    }
    budget -= binarySize(result[i]);
  }
  if (budget < 0) throw refError(`参考图未能压到 ${prefs.targetMB} MB 目标内。请缩小素材、调高发送目标或关闭自动压缩。动图保留原文件。`);
  return result;
}
