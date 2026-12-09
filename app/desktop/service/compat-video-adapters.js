import { desktopError } from './store.js';

const completed = new Set(['completed', 'succeeded', 'finished', 'success', 'done', 'complete', 'succeed', 'ok']);
const inputError = message => desktopError(message, 'DESKTOP_VIDEO_INPUT');

function videosPath(id) {
  const value = String(id ?? '');
  if (!/^[\w:-][\w.:-]{0,239}$/.test(value)) {
    throw desktopError('上游返回的视频任务编号无效。', 'DESKTOP_VIDEO_ID', 502);
  }
  return `/v1/videos/${encodeURIComponent(value)}`;
}

function responseResult(ctx, response, idFields, contentFallback = false) {
  const data = response?.data;
  const payload = (Array.isArray(data) ? data[0] : data) || response;
  const id = idFields.map(field => payload?.[field] ?? response?.[field]).find(value =>
    (typeof value === 'string' && value.trim()) || Number.isSafeInteger(value));
  const state = payload?.status ?? payload?.state ?? response?.status;
  const error = payload?.error || response?.error;
  const progress = payload?.progress ?? response?.progress;
  const output = [payload?.video?.url, payload?.video_url, payload?.videoUrl, payload?.url,
    payload?.result?.url, payload?.output?.url, response?.video?.url, response?.url]
    .find(value => typeof value === 'string' && value.trim());
  const completedId = ctx.taskId || id;
  const url = output?.trim() || (contentFallback && completedId && !error && completed.has(String(state ?? '').trim().toLowerCase())
    ? ctx.url(`${videosPath(completedId)}/content`) : '');
  return ctx.result({ id, state, urls: url ? [url] : [], progress, error });
}

async function appendFiles(form, ctx, name, values, kind) {
  for (const value of values) form.append(name, await ctx.media(value, kind, 'file'));
}

const videosExtended = {
  async create(ctx) {
    const { model, prompt, parameters, references: { firstFrame, lastFrame, images, videos, audios } } = ctx;
    if (lastFrame && !firstFrame) throw inputError('Videos 扩展模板使用尾帧时需要同时提供首帧。');
    if (firstFrame && (images.length || videos.length || audios.length)) {
      throw inputError('Videos 扩展模板的首尾帧须与参考素材分开使用。');
    }
    const body = new FormData();
    body.set('model', model);
    body.set('prompt', prompt);
    body.set('ratio', parameters.ratio);
    body.set('resolution', parameters.resolution);
    body.set('duration', String(parameters.duration));
    if (firstFrame) body.set('first_frame', await ctx.media(firstFrame, 'image', 'file'));
    if (lastFrame) body.set('last_frame', await ctx.media(lastFrame, 'image', 'file'));
    await appendFiles(body, ctx, 'image[]', images, 'image');
    await appendFiles(body, ctx, 'video[]', videos, 'video');
    await appendFiles(body, ctx, 'audio[]', audios, 'audio');
    const response = await ctx.request('/v1/videos', { body });
    return responseResult(ctx, response, ['id', 'task_id', 'request_id'], true);
  },
  async poll(ctx) {
    const response = await ctx.request(videosPath(ctx.taskId));
    return responseResult(ctx, response, ['id', 'task_id', 'request_id'], true);
  },
};

const agnesVideo = {
  async create(ctx) {
    const { model, prompt, parameters, references: { firstFrame, lastFrame, images, videos, audios } } = ctx;
    const frames = firstFrame || lastFrame;
    const references = images.length || videos.length || audios.length;
    if (frames && references) throw inputError('Agnes 模板的关键帧须与参考素材分开使用。');
    const flash = model.toLowerCase() === 'agnes-video-2.5-flash';
    if (flash && videos.length) throw inputError('Agnes Video 2.5 Flash 不支持参考视频。');
    const maxImages = flash ? 5 : 8;
    if (images.length > maxImages || videos.length > 1 || audios.length > 3) {
      throw inputError(`当前 Agnes 模板最多接受 ${maxImages} 张参考图、${flash ? 0 : 1} 段参考视频和 3 段参考音频。`);
    }
    const json = {
      model, prompt, n: 1, mode: frames ? 'keyframe' : references ? 'reference' : 'text',
      seconds: String(parameters.duration), size: parameters.resolution.toUpperCase(), aspect_ratio: parameters.ratio,
    };
    if (firstFrame) json.first_frame = await ctx.media(firstFrame, 'image', 'public');
    if (lastFrame) json.last_frame = await ctx.media(lastFrame, 'image', 'public');
    if (images.length) json.images = await Promise.all(images.map(image => ctx.media(image, 'image', 'public')));
    if (videos.length) json.videos = [{ url: await ctx.media(videos[0], 'video', 'public') }];
    if (audios.length) json.audios = await Promise.all(audios.map(audio => ctx.media(audio, 'audio', 'public')));
    const response = await ctx.request('/v1/videos', { json });
    return responseResult(ctx, response, ['video_id', 'id', 'task_id']);
  },
  async poll(ctx) {
    const query = new URLSearchParams({ video_id: ctx.taskId, model_name: ctx.model });
    const response = await ctx.request(`/agnesapi?${query}`);
    return responseResult(ctx, response, ['video_id', 'id', 'task_id']);
  },
};

function grokVideo({ gateway }) {
  const name = gateway ? 'Grok2API' : 'Grok';
  return {
    async create(ctx) {
      const { model, prompt, parameters, references: { firstFrame, lastFrame, images, videos, audios } } = ctx;
      if (videos.length) throw inputError(`${name} 生成模板不支持参考视频。`);
      if (gateway && (lastFrame || audios.length)) throw inputError('Grok2API 生成模板不支持尾帧或参考音频文件。');
      const modelName = model.toLowerCase().split('/').at(-1);
      const legacy = modelName === 'grok-imagine-video';
      const lite = modelName === 'grok-imagine-video-1.5-lite';
      if (!gateway && (legacy || lite) && (lastFrame || audios.length)) {
        throw inputError('当前 Grok 模型不支持尾帧或参考音频，请选择支持这些能力的模型。');
      }
      if (!gateway && lite && images.length) throw inputError('Grok Imagine Video 1.5 Lite 仅支持单张首帧。');
      if (firstFrame && images.length && (gateway || legacy)) throw inputError('当前模板的首帧与参考图须分开使用。');
      const maxImages = gateway ? 8 : legacy ? 7 : 14;
      if (images.length > maxImages || audios.length > 3) {
        throw inputError(`${name} 模板最多接受 ${maxImages} 张参考图${gateway ? '' : '和 3 段参考音频'}。`);
      }
      const json = { model, prompt, duration: parameters.duration, aspect_ratio: parameters.ratio, resolution: parameters.resolution };
      if (!gateway && typeof parameters.generateAudio === 'boolean') json.generate_audio = parameters.generateAudio;
      if (firstFrame) json.image = { url: await ctx.media(firstFrame, 'image') };
      if (lastFrame) json.last_frame = { url: await ctx.media(lastFrame, 'image') };
      if (images.length) json.reference_images = await Promise.all(images.map(async image => ({ url: await ctx.media(image, 'image') })));
      if (audios.length) json.reference_audios = await Promise.all(audios.map(async audio => ({ url: await ctx.media(audio, 'audio') })));
      const response = await ctx.request('/v1/videos/generations', { json });
      return responseResult(ctx, response, ['request_id', 'id', 'task_id'], gateway);
    },
    async poll(ctx) {
      const response = await ctx.request(videosPath(ctx.taskId));
      return responseResult(ctx, response, ['request_id', 'id', 'task_id'], gateway);
    },
  };
}

export const compatVideoAdapters = {
  'openai-videos-extended': videosExtended,
  'agnes-video': agnesVideo,
  'grok-video': grokVideo({ gateway: false }),
  'grok2api-video': grokVideo({ gateway: true }),
};
