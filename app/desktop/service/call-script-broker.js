import { joinCustomApiUrl } from '../../shared/user-custom-api.js';
import { desktopGptImageProfile, STANDARD_IMAGE_QUALITIES } from '../../shared/image-size-presets.js';
import { imageReturnSource, limitedResponse, parseCustomMediaResult } from '../../server/services/custom-api-media.js';
import { runCallScript } from './call-script-runtime.js';
import { desktopError } from './store.js';

const invalid = message => desktopError(message, 'DESKTOP_CALL_SCRIPT_REQUEST');
const failed = message => desktopError(message, 'DESKTOP_CALL_SCRIPT_RESULT', 502);

function scriptUrl(baseUrl, path) {
  if (typeof path !== 'string' || path.length > 4000 || !/^\/(?!\/)/.test(path) || /[\\#\s\x00-\x1f\x7f]/.test(path)) {
    throw invalid('脚本请求必须使用当前渠道的相对路径。');
  }
  const [pathname] = path.split('?');
  try {
    for (const segment of pathname.split('/')) {
      const value = decodeURIComponent(segment);
      if (value === '.' || value === '..' || /[\\/%\x00-\x1f\x7f]/.test(value)) throw new Error();
    }
  } catch { throw invalid('脚本请求路径无效。'); }
  return joinCustomApiUrl(baseUrl, path);
}

function authHeaders(protocol, key, adapter) {
  if (protocol === 'gemini') return key ? { 'x-goog-api-key': key } : {};
  if (protocol === 'anthropic') return { 'anthropic-version': '2023-06-01', ...(key ? { 'x-api-key': key } : {}) };
  return key ? { Authorization: `${adapter === 'vidu-video' ? 'Token' : 'Bearer'} ${key}` } : {};
}

function recordMediaUrls(value, received, depth = 0) {
  if (depth > 20 || received.size >= 1024) return;
  if (typeof value === 'string') {
    if (value.length > 16384) return;
    const text = value.trim();
    if (/^https:\/\//i.test(text) && !/\s/.test(text)) received.add(text);
    for (const match of text.matchAll(/!\[[^\]]*\]\((https:\/\/[^\s)]+)\)/gi)) {
      if (received.size >= 1024) break;
      received.add(match[1]);
    }
    return;
  }
  if (value && typeof value === 'object') for (const item of Object.values(value)) recordMediaUrls(item, received, depth + 1);
}

export function invokeModelScript(selection, params, { request, getKey, native, signal, received, timeout }) {
  const { model, connection, callScript } = selection;
  return runCallScript(callScript.code, { model: model.model, prompt: '', images: [], options: {}, ...params }, {
    signal, timeout,
    runBuiltin: native,
    async request(input, requestSignal) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).every(key => ['method', 'path', 'body'].includes(key))) {
        throw invalid('脚本请求仅接受 method、path 和 body。');
      }
      const method = input.method || 'POST';
      if (!['GET', 'POST'].includes(method) || (method === 'GET' && input.body !== undefined)) throw invalid('脚本请求只支持 GET 和 POST。');
      const url = scriptUrl(connection.baseUrl, input.path);
      const headers = { Accept: 'application/json', ...authHeaders(connection.protocol, await getKey(selection), model.adapter) };
      const body = input.body === undefined ? undefined : JSON.stringify(input.body);
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const response = await request(selection, url, { method, headers, body, signal: requestSignal });
      if (response.status === 204 || response.status === 205) return null;
      const data = JSON.parse(await limitedResponse(response, 18 * 1024 * 1024));
      if (received) recordMediaUrls(data, received);
      return data;
    },
  });
}

export function scriptPrompt(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !value.trim() || value.length > 32000) throw invalid('脚本提示词需为 1 到 32000 字符。');
  return value;
}

export function scriptOptions(input, base, kind, model) {
  if (input == null) return base;
  if (typeof input !== 'object' || Array.isArray(input)) throw invalid('脚本的 options 必须是对象。');
  const { ratio = base.ratio, resolution = base.resolution, duration = base.duration, count = base.count, quality = base.quality, background = base.background, generateAudio = base.generateAudio } = input;
  const qualities = desktopGptImageProfile(model)?.qualities ?? STANDARD_IMAGE_QUALITIES;
  if (typeof ratio !== 'string' || !/^(?:\d{1,2}:\d{1,2}|auto|adaptive)$/.test(ratio)
      || typeof resolution !== 'string' || !(kind === 'video' ? /^(?:2K|4K|360p|480p|512p|540p|720p|768p|1080p)$/ : /^(?:1K|2K|4K|480p|720p|1080p)$/).test(resolution)
      || !Number.isInteger(count) || count < 1 || count > 4 || (kind === 'video' && (count !== 1 || !Number.isInteger(duration) || duration < 1 || duration > 30))
      || (quality && !qualities.includes(quality)) || (background && !['auto', 'opaque', 'transparent'].includes(background))) {
    throw invalid('脚本提供的生成参数无效。');
  }
  return { ratio, resolution, duration, count, quality, background,
    ...(kind === 'image' && base.acceptSvg ? { acceptSvg: true } : {}),
    ...(kind === 'video' && typeof generateAudio === 'boolean' ? { generateAudio } : {}) };
}

function outputUrls(value, transport) {
  if (typeof value === 'string') return [value];
  if (!Array.isArray(value)) return [];
  if (value.length > 4) throw failed('调用脚本每次最多返回 4 个结果。');
  const urls = value.map(item => imageReturnSource(item, transport));
  if (urls.some(url => typeof url !== 'string' || !url.trim())) throw failed('调用脚本返回了无效的素材。');
  return urls;
}

export function scriptMediaResult(result, kind, nativeResult, selection, received, transport) {
  const nativeUrls = nativeResult?.urls || [];
  const { baseUrl } = selection.connection;
  const origin = new URL(baseUrl).origin;
  function completed(urls) {
    for (const url of urls) {
      if (typeof url !== 'string') throw failed('脚本返回的素材地址无效。');
      if (url.startsWith('data:') || nativeUrls.includes(url)) continue;
      let target;
      try { target = new URL(url, baseUrl + '/'); } catch { throw failed('脚本返回的素材地址无效。'); }
      if (target.username || target.password || (target.origin !== origin && !received.has(url))) {
        throw failed('脚本只能使用当前渠道或其返回的素材地址。');
      }
    }
    return { status: 'completed', urls, authorize: nativeResult?.authorize === true && urls.every(url => nativeUrls.includes(url)) };
  }
  if (kind === 'image') {
    const urls = outputUrls(result?.urls ?? result ?? [], transport);
    if (urls.length) return completed(urls);
    if (result && typeof result === 'object' && !Array.isArray(result)) return completed(parseCustomMediaResult(result, 'image', { svg: true, transport }).urls);
    throw failed('调用脚本没有返回图片。');
  }
  const urls = outputUrls(result?.urls ?? (typeof result === 'string' || Array.isArray(result) ? result : []));
  if (kind === 'audio' && urls.length !== 1) throw failed('音频调用脚本必须返回一个可播放的音频地址。');
  if (urls.length) return completed(urls);
  if (result?.status === 'failed') throw failed('上游视频生成失败。');
  if (result?.status !== 'processing') throw failed('调用脚本未返回视频或有效的任务状态。');
  const upstreamTaskId = result.upstreamTaskId;
  if (upstreamTaskId !== undefined && (typeof upstreamTaskId !== 'string' || !/^[A-Za-z0-9_./:-]{1,240}$/.test(upstreamTaskId))) throw failed('脚本返回的视频任务编号无效。');
  return { status: 'processing', upstreamTaskId, progress: Math.max(0, Math.min(100, Number(result.progress) || 0)) };
}
