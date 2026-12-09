import { isIP } from 'node:net';
import { isPublicApiAddress } from '../../server/services/custom-api-http.js';
import { limitedResponse } from '../../server/services/custom-api-media.js';
import { joinCustomApiUrl } from '../../shared/user-custom-api.js';
import { compatVideoAdapters } from './compat-video-adapters.js';
import { downloadRemoteMedia, MAX_AUDIO_PREVIEW_BYTES } from './media-proxy.js';
import { vendorVideoAdapters } from './vendor-video-adapters.js';
import { desktopError } from './store.js';

const adapters = { ...compatVideoAdapters, ...vendorVideoAdapters };
const failureStates = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled', 'rejected', 'expired']);
const completedStates = new Set(['completed', 'succeeded', 'finished', 'success', 'done', 'complete', 'succeed', 'ok']);
const pendingStates = new Set(['', 'created', 'submitted', 'queued', 'queueing', 'pending', 'processing', 'running', 'in_progress', 'inprogress', 'waiting', 'preparing', 'reviewing']);
const invalidInput = (message) => desktopError(message, 'DESKTOP_VIDEO_INPUT');

export const isExtraVideoAdapter = adapter => Object.hasOwn(adapters, adapter);
export const videoResultAuthScheme = adapter => adapter === 'vidu-video' ? 'Token' : 'Bearer';

export function videoOperationPath(baseUrl, path) {
  // Channels may include the vendor's API prefix. Keep any gateway prefix.
  const prefix = path.match(/^\/(?:api\/v[13]|ent\/v2)\//)?.[0]?.slice(0, -1);
  if (prefix && baseUrl.endsWith(prefix)) return baseUrl + path.slice(prefix.length);
  if (/^\/agnesapi(?:\?|$)/.test(path)) return baseUrl.replace(/\/v1$/i, '') + path;
  return joinCustomApiUrl(baseUrl, path);
}

export function videoTaskId(value) {
  const id = String(value ?? '');
  if (!/^[A-Za-z0-9_:-][A-Za-z0-9_./:-]{0,239}$/.test(id) || id.split('/').some(segment => !segment || segment === '.' || segment === '..')) {
    throw desktopError('上游未返回有效的视频任务编号', 'DESKTOP_VIDEO_ID', 502);
  }
  return id;
}

function videoResult({ id, state, urls = [], progress, error }, taskId) {
  const status = String(state ?? '').trim().toLowerCase().replace(/[ -]/g, '_');
  if (error || failureStates.has(status)) throw desktopError('上游视频生成失败，请检查模型、参数或服务商任务记录', 'DESKTOP_VIDEO_FAILED', 502);
  const outputs = [...new Set(urls.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))];
  if (outputs.length) {
    if (outputs.length > 4) throw desktopError('上游返回的视频数量超出限制', 'DESKTOP_VIDEO_FAILED', 502);
    return { status: 'completed', urls: outputs, authorize: true };
  }
  if (completedStates.has(status) || !pendingStates.has(status)) {
    throw desktopError(completedStates.has(status) ? '上游任务已完成，但未返回视频文件' : '上游返回了无法识别的视频任务状态', 'DESKTOP_VIDEO_FAILED', 502);
  }
  const percent = Number(String(progress ?? '').replace(/%$/, '')) || 0;
  return { status: 'processing', upstreamTaskId: videoTaskId(taskId || id), progress: Math.max(0, Math.min(99, percent)) };
}

function publicUrl(input) {
  const value = typeof input === 'string' ? input : input?.originalUrl || input?.url;
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || value.length > 8192) return '';
  let url;
  try { url = new URL(value); } catch { throw invalidInput('参考素材的 HTTPS 链接无效'); }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (url.username || url.password || (isIP(host) ? !isPublicApiAddress(host) : !host.includes('.') || /\.(?:localhost|local|internal)$/.test(host))) {
    throw invalidInput('参考素材需要公开可访问的 HTTPS 链接');
  }
  url.hash = '';
  return url.href;
}

function mediaReader(readMedia, signal) {
  let totalBytes = 0;
  return async (input, kind, format = 'url') => {
    signal?.throwIfAborted();
    const link = publicUrl(input);
    if (link && format !== 'file') return link;
    if (format === 'public') throw invalidInput(`此协议需要可公开访问的${{ image: '图片', video: '视频', audio: '音频' }[kind]} HTTPS 链接，可从链接导入后连接到提示词卡`);
    const data = kind === 'audio'
      ? link && await downloadRemoteMedia(link, { signal, kind: 'audio', maxBytes: MAX_AUDIO_PREVIEW_BYTES })
      : await readMedia(input, signal, kind);
    if (!data?.mime.startsWith(`${kind}/`)) throw invalidInput('参考素材格式与选择的用途不匹配');
    totalBytes += data.bytes.length;
    if (totalBytes > 80 * 1024 * 1024) throw desktopError('本次参考素材合计超过 80 MB', 'DESKTOP_ASSET_SIZE', 413);
    if (format === 'file') {
      const extension = ({ 'image/jpeg': 'jpg', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3' })[data.mime] || data.mime.split('/')[1];
      return new File([data.bytes], `reference.${extension}`, { type: data.mime });
    }
    return `data:${data.mime};base64,${data.bytes.toString('base64')}`;
  };
}

export function videoReferences(task) {
  const firstFrame = task.firstFrame || null;
  const images = task.references || [];
  const useSingleAsFirst = !firstFrame && task.feature === 'image-to-video' && images.length === 1;
  return {
    firstFrame: useSingleAsFirst ? images[0] : firstFrame,
    lastFrame: task.lastFrame || null,
    images: useSingleAsFirst ? [] : images,
    videos: task.videoReferences || [],
    audios: task.audioReferences || [],
  };
}

export async function runExtraVideo(task, { request, key, readMedia, signal }, polling = false) {
  const { selection: { model, connection }, feature, prompt, parameters } = task;
  const adapter = adapters[model.adapter];
  const taskId = polling ? videoTaskId(task.upstreamTaskId) : undefined;
  const url = path => videoOperationPath(connection.baseUrl, path);
  return adapter[polling ? 'poll' : 'create']({
    model: model.model, prompt, parameters, feature, taskId, url,
    references: videoReferences(task),
    media: mediaReader(readMedia, signal),
    result: value => videoResult(value, taskId),
    async request(path, { json, body, method, headers = {}, authScheme = videoResultAuthScheme(model.adapter) } = {}) {
      const options = {
        method: method || (json === undefined && body === undefined ? 'GET' : 'POST'),
        headers: { Accept: 'application/json', ...headers, ...(key ? { Authorization: `${authScheme} ${key}` } : {}) },
        signal,
        timeout: polling ? 30_000 : 180_000,
      };
      if (json !== undefined) {
        options.body = JSON.stringify(json);
        options.headers['Content-Type'] = 'application/json';
      } else if (body !== undefined) options.body = body;
      const bytes = await limitedResponse(await request(url(path), options), 4 * 1024 * 1024);
      try { return JSON.parse(bytes); } catch { throw desktopError('上游视频响应不是 JSON，请检查接口类型和服务地址', 'DESKTOP_VIDEO_RESPONSE', 502); }
    },
  });
}
