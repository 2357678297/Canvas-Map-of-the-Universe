import { limitedResponse } from '../../server/services/custom-api-media.js';
import { desktopAudioFeature } from '../../shared/desktop-model-config.js';
import { joinCustomApiUrl } from '../../shared/user-custom-api.js';
import { invokeModelScript, scriptMediaResult } from './call-script-broker.js';
import { MAX_AUDIO_PREVIEW_BYTES, readRemoteMediaResponse } from './media-proxy.js';
import { desktopError } from './store.js';

const missingAudio = () => desktopError('上游没有返回可播放的音频，请检查模型和调用协议。', 'DESKTOP_AUDIO_MISSING', 502);
const acceptedAudio = { kind: 'audio' };

function previewParameters(input, voice = 'alloy') {
  if (typeof input !== 'string' || !input.trim() || input.length > 4096) {
    throw desktopError('试听文本需为 1 到 4096 字符。', 'DESKTOP_AUDIO_INPUT');
  }
  if (typeof voice !== 'string' || !voice.trim() || voice.length > 100 || /[\x00-\x1f\x7f]/.test(voice)) {
    throw desktopError('音色需为 1 到 100 字符。', 'DESKTOP_AUDIO_VOICE');
  }
  return { prompt: input.trim(), voice: voice.trim() };
}

function audioLink(value) {
  if (typeof value !== 'string') return '';
  const link = value.trim();
  if (/^data:/i.test(link)) return link;
  return link.length <= 8192 && /^(?:https?:\/\/|\/(?!\/))[^\s]+$/i.test(link) ? link : '';
}

function structuredAudio(value) {
  const base64 = value?.data ?? value?.b64_json;
  if (typeof base64 === 'string' && base64) {
    return /^data:/i.test(base64) ? base64 : `data:application/octet-stream;base64,${base64}`;
  }
  return audioLink(value) || audioLink(value?.url) || audioLink(value?.audio_url?.url ?? value?.audio_url);
}

function messageAudio(message) {
  const audio = structuredAudio(message?.audio);
  if (audio) return audio;
  const content = message?.content;
  if (typeof content === 'string') {
    const markdownLink = content.slice(0, 32768).match(/\]\(((?:https?:\/\/|\/(?!\/))[^\s)]+)\)/i)?.[1];
    return audioLink(content) || audioLink(markdownLink);
  }
  if (!Array.isArray(content)) return '';
  return content.map(part => structuredAudio(part?.audio ?? part?.output_audio ?? part)).find(Boolean) || '';
}

function audioSource(result) {
  const choices = Array.isArray(result?.choices) ? result.choices : [];
  const data = Array.isArray(result?.data) ? result.data : [];
  return choices.map(choice => messageAudio(choice?.message)).find(Boolean)
    || structuredAudio(result?.audio) || structuredAudio(result) || data.map(structuredAudio).find(Boolean);
}

async function readAudioSource(source, { selection, download, signal, authorize }) {
  if (/^data:/i.test(source)) {
    const match = /^data:([^;,]*);base64,/i.exec(source);
    if (!match) throw missingAudio();
    const encoded = source.slice(match[0].length);
    if (encoded.length > Math.ceil(MAX_AUDIO_PREVIEW_BYTES / 3) * 4) {
      throw desktopError('试听音频超过 12 MB。', 'DESKTOP_ASSET_SIZE', 413);
    }
    if (encoded.length % 4 === 1 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(encoded)) throw missingAudio();
    return readRemoteMediaResponse(new Response(Buffer.from(encoded, 'base64'), {
      headers: { 'Content-Type': match[1] || 'application/octet-stream' },
    }), acceptedAudio);
  }
  return download(source, selection, signal, authorize, 'audio');
}

export async function generateAudioPreview(selection, input, { request, getKey, download, signal }) {
  const { prompt, voice } = previewParameters(input?.text, input?.voice);
  const { model, connection } = selection;
  const speech = model.adapter === 'openai-speech';
  const path = speech ? '/v1/audio/speech' : '/v1/chat/completions';
  const url = joinCustomApiUrl(connection.baseUrl, path);

  async function runBuiltin(text, voiceName, requestSignal) {
    const key = await getKey(selection);
    const headers = { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) };
    const body = speech
      ? { model: model.model, input: text, voice: voiceName, response_format: 'wav' }
      : { model: model.model, messages: [{ role: 'user', content: text }], modalities: ['text', 'audio'], audio: { voice: voiceName, format: 'wav' }, stream: false };
    const response = await request(selection, url, { method: 'POST', headers, body: JSON.stringify(body), signal: requestSignal });
    const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() || '';
    if (!response.ok) await limitedResponse(response);
    const jsonReply = /(?:\/|\+)json$/.test(type);
    const binaryReply = type.startsWith('audio/') || ['application/octet-stream', 'binary/octet-stream', 'application/ogg'].includes(type);
    if (binaryReply || (speech && !jsonReply)) return readRemoteMediaResponse(response, acceptedAudio);
    if (!response.body) throw missingAudio();
    const raw = await limitedResponse(response, 18 * 1024 * 1024);
    let result;
    try { result = JSON.parse(raw); } catch { throw missingAudio(); }
    const source = audioSource(result);
    if (!source) throw missingAudio();
    return readAudioSource(source, { selection, download, signal: requestSignal, authorize: true });
  }

  if (!selection.callScript) return runBuiltin(prompt, voice, signal);
  const received = new Set();
  const result = await invokeModelScript(selection, {
    capability: 'audio', feature: desktopAudioFeature, prompt, options: { voice },
  }, {
    request, getKey, signal, received,
    native: async (overrides, requestSignal) => {
      const params = previewParameters(overrides?.prompt ?? prompt, overrides?.options?.voice ?? voice);
      const { bytes, mime } = await runBuiltin(params.prompt, params.voice, requestSignal);
      return `data:${mime};base64,${bytes.toString('base64')}`;
    },
  });
  const { urls, authorize } = scriptMediaResult(result, 'audio', null, selection, received);
  return readAudioSource(urls[0], { selection, download, signal, authorize });
}
