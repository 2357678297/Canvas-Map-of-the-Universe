import { desktopError } from './store.js';

const seedanceTasks = '/api/v3/contents/generations/tasks';
const wanServices = '/api/v1/services/aigc';
const viduAuth = { authScheme: 'Token' };
const wanLegacySizes = {
  '480p': { '16:9': '832*480', '9:16': '480*832', '1:1': '624*624' },
  '720p': { '16:9': '1280*720', '9:16': '720*1280', '1:1': '960*960', '4:3': '1088*832', '3:4': '832*1088' },
  '1080p': { '16:9': '1920*1080', '9:16': '1080*1920', '1:1': '1440*1440', '4:3': '1632*1248', '3:4': '1248*1632' },
};

const invalid = message => desktopError(message, 'DESKTOP_VIDEO_INPUT');
const failure = provider => `${provider} 视频任务失败，请检查模型、素材和账户权限。`;
const pollOptions = { method: 'GET' };
const urls = values => values.filter(value => typeof value === 'string' && value.length > 0);
const resultUrls = rows => urls(Array.isArray(rows) ? rows.map(row => row?.url) : []);
const failedCode = code => ![undefined, null, '', 0, '0'].includes(code);

function itemId(value) {
  const id = String(value ?? '');
  if (!/^[\w.-]{1,240}$/.test(id) || id === '.' || id === '..') {
    throw desktopError('上游视频任务编号无效。', 'DESKTOP_VIDEO_FAILED', 502);
  }
  return id;
}

function hasVisualReference({ firstFrame, lastFrame, images }) {
  return Boolean(firstFrame || lastFrame || images.length);
}

function frameInputs(references, provider) {
  const { firstFrame, lastFrame, images, videos, audios } = references;
  if (images.length > (firstFrame ? 0 : 1) || videos.length || audios.length) {
    throw invalid(`${provider} 此调用只接受首帧和尾帧图片。请移除其他参考素材。`);
  }
  return { first: firstFrame || images[0], last: lastFrame };
}

async function mediaPart(ctx, input, kind, role, format) {
  const type = `${kind}_url`;
  return { type, [type]: { url: await ctx.media(input, kind, format) }, role };
}

function seedanceResult(ctx, reply) {
  return ctx.result({
    id: reply?.id, state: reply?.status, urls: urls([reply?.content?.video_url]), progress: reply?.progress,
    error: reply?.error ? failure('Seedance') : undefined,
  });
}

const seedance = {
  async create(ctx) {
    const { model, prompt, feature, parameters, references } = ctx;
    const { firstFrame, lastFrame, images, videos, audios } = references;
    const content = [{ type: 'text', text: prompt }];
    const useFrames = firstFrame || lastFrame || (feature === 'image-to-video' && images.length === 1 && !videos.length && !audios.length);
    if (useFrames) {
      const { first, last } = frameInputs(references, 'Seedance');
      if (!first) throw invalid('Seedance 尾帧需要同时提供首帧。');
      content.push(await mediaPart(ctx, first, 'image', 'first_frame'));
      if (last) content.push(await mediaPart(ctx, last, 'image', 'last_frame'));
    } else {
      if (audios.length && !images.length && !videos.length) throw invalid('Seedance 音频参考需要同时提供图片或视频。');
      for (const image of images) content.push(await mediaPart(ctx, image, 'image', 'reference_image'));
      for (const video of videos) content.push(await mediaPart(ctx, video, 'video', 'reference_video', 'public'));
      for (const audio of audios) content.push(await mediaPart(ctx, audio, 'audio', 'reference_audio', 'public'));
    }
    const requiresAdaptive = useFrames && /seedance[-_.]?2[-_.]5/i.test(model);
    const ratio = requiresAdaptive || parameters.ratio === 'auto' ? 'adaptive' : parameters.ratio;
    const reply = await ctx.request(seedanceTasks, { json: {
      model, content, ratio, resolution: parameters.resolution.toLowerCase(), duration: parameters.duration,
      ...(typeof parameters.generateAudio === 'boolean' ? { generate_audio: parameters.generateAudio } : {}),
    } });
    return seedanceResult(ctx, reply);
  },
  async poll(ctx) {
    return seedanceResult(ctx, await ctx.request(`${seedanceTasks}/${encodeURIComponent(itemId(ctx.taskId))}`, pollOptions));
  },
};

function wanResult(ctx, reply) {
  const output = reply?.output || reply;
  const state = String(output?.task_status ?? output?.status ?? '').toLowerCase();
  return ctx.result({
    id: output?.task_id, state: state === 'unknown' ? 'expired' : state,
    urls: urls([output?.video_url, ...(Array.isArray(output?.results) ? output.results.map(row => row?.video_url) : [])]),
    progress: output?.progress,
    error: failedCode(reply?.code) || failedCode(output?.code) ? failure('Wan') : undefined,
  });
}

async function wanPart(ctx, input, kind, type, format) {
  return { type, url: await ctx.media(input, kind, format) };
}

async function wanReferenceMedia(ctx) {
  const { firstFrame, lastFrame, images, videos, audios } = ctx.references;
  if (lastFrame || (!images.length && !videos.length)) throw invalid('Wan 参考生视频需要图片或视频参考，尾帧请选择图生视频模型。');
  if (audios.length > images.length + videos.length) throw invalid('Wan 参考音频的数量不能超过图片和视频参考的数量。');
  const media = [];
  for (const image of images) media.push(await wanPart(ctx, image, 'image', 'reference_image'));
  for (const video of videos) media.push(await wanPart(ctx, video, 'video', 'reference_video', 'public'));
  for (const [index, audio] of audios.entries()) media[index].reference_voice = await ctx.media(audio, 'audio', 'public');
  if (firstFrame) media.unshift(await wanPart(ctx, firstFrame, 'image', 'first_frame'));
  return media;
}

async function buildWanRequest(ctx) {
  const { model, prompt, feature, parameters, references } = ctx;
  const { firstFrame, lastFrame, images, videos, audios } = references;
  const legacy = /wanx?[-_]?2[._-][1-6](?!\d)/i.test(model) || /^wanx-v1$/i.test(model);
  const pairedLegacy = /(?:^|[-_/])kf2v(?:$|[-_/])/i.test(model);
  const wan3 = /wan[-_]?3[._-]0(?!\d)/i.test(model);
  const referenceModel = /(?:^|[-_/])r2v(?:$|[-_/])/i.test(model);
  const imageModel = /(?:^|[-_/])i2v(?:$|[-_/])/i.test(model);
  if (/(?:^|[-_/])t2v(?:$|[-_/])/i.test(model) && (hasVisualReference(references) || videos.length)) {
    throw invalid('Wan 文生视频模型不接受图片或视频参考，请选择图生视频或参考生视频模型。');
  }
  const useReferences = referenceModel || (!imageModel && !pairedLegacy && !lastFrame
    && (images.length > (firstFrame ? 0 : 1) || (feature === 'reference-to-video' && images.length > 0) || (videos.length && images.length)));
  const input = { prompt };
  const output = { duration: parameters.duration, resolution: parameters.resolution.toUpperCase() };
  const ratio = ['adaptive', 'auto'].includes(parameters.ratio) ? undefined : parameters.ratio;
  let path = `${wanServices}/video-generation/video-synthesis`;
  if (audios.length > 1 && !useReferences && !wan3) throw invalid('Wan 当前视频模式只接受一段驱动音频。');
  if (pairedLegacy) {
    if (audios.length || videos.length || !lastFrame) throw invalid('Wan 首尾帧专用模型需要两张帧图片，支持 5 秒视频。');
    const { first, last } = frameInputs(references, 'Wan');
    if (!first || parameters.duration !== 5) throw invalid('Wan 首尾帧专用模型需要首帧、尾帧和 5 秒时长。');
    path = `${wanServices}/image2video/video-synthesis`;
    input.first_frame_url = await ctx.media(first, 'image', 'public');
    input.last_frame_url = await ctx.media(last, 'image', 'public');
  } else if (legacy) {
    if (useReferences) {
      if (firstFrame || lastFrame || audios.length || (!images.length && !videos.length)) {
        throw invalid('旧版 Wan 参考生视频只接受公开的参考图片和视频。');
      }
      input.reference_urls = [];
      for (const image of images) input.reference_urls.push(await ctx.media(image, 'image', 'public'));
      for (const video of videos) input.reference_urls.push(await ctx.media(video, 'video', 'public'));
    } else if (hasVisualReference(references) || imageModel) {
      const { first, last } = frameInputs({ ...references, audios: [] }, 'Wan');
      if (!first || last) throw invalid('旧版 Wan 图生视频模型需要一张首帧；首尾帧请用支持尾帧的模型。');
      input.img_url = await ctx.media(first, 'image');
    } else if (videos.length) throw invalid('旧版 Wan 视频参考请选择支持参考视频的模型。');
    if (!input.img_url) {
      const size = wanLegacySizes[parameters.resolution]?.[ratio || '16:9'];
      if (!size) throw invalid('该 Wan 模型不支持所选比例或分辨率。');
      delete output.resolution;
      output.size = size;
    }
    if (audios.length) input.audio_url = await ctx.media(audios[0], 'audio', 'public');
  } else if (wan3 && (useReferences || (!hasVisualReference(references) && (videos.length || audios.length)))) {
    if (firstFrame || lastFrame) throw invalid('Wan3.0 的首尾帧与多素材参考须分别生成。');
    input.media = [];
    for (const image of images) input.media.push(await wanPart(ctx, image, 'image', 'reference_image'));
    for (const video of videos) input.media.push(await wanPart(ctx, video, 'video', 'reference_video', 'public'));
    for (const audio of audios) input.media.push(await wanPart(ctx, audio, 'audio', 'reference_audio', 'public'));
    output.ratio = ratio;
  } else if (useReferences) {
    input.media = await wanReferenceMedia(ctx);
    output.ratio = ratio;
  } else if (hasVisualReference(references) || videos.length || imageModel) {
    if (videos.length > 1 || images.length > (firstFrame ? 0 : 1)) throw invalid('Wan 图生视频仅接受一张首帧，或一段待续写视频。');
    const first = firstFrame || images[0];
    if ((!first && !videos.length) || (videos.length && (first || audios.length)) || (wan3 && (videos.length || audios.length))) {
      throw invalid('Wan 图生视频需要首帧，视频续写时仅可附加尾帧。');
    }
    input.media = [first ? await wanPart(ctx, first, 'image', 'first_frame')
      : await wanPart(ctx, videos[0], 'video', 'first_clip', 'public')];
    if (lastFrame) input.media.push(await wanPart(ctx, lastFrame, 'image', 'last_frame'));
    if (audios.length) input.media.push(await wanPart(ctx, audios[0], 'audio', 'driving_audio', 'public'));
  } else {
    output.ratio = ratio;
    if (audios.length) input.audio_url = await ctx.media(audios[0], 'audio', 'public');
  }
  if ((wan3 || /wan2\.6-(?:i2v|r2v)-flash/i.test(model)) && typeof parameters.generateAudio === 'boolean') {
    output.audio = parameters.generateAudio;
  }
  return { path, json: { model, input, parameters: output } };
}

const wan = {
  async create(ctx) {
    const { path, json } = await buildWanRequest(ctx);
    return wanResult(ctx, await ctx.request(path, { json, headers: { 'X-DashScope-Async': 'enable' } }));
  },
  async poll(ctx) {
    return wanResult(ctx, await ctx.request(`/api/v1/tasks/${encodeURIComponent(itemId(ctx.taskId))}`, pollOptions));
  },
};

function klingPath(references) {
  return `/v1/videos/${hasVisualReference(references) ? 'image2video' : 'text2video'}`;
}

function klingResult(ctx, reply) {
  const data = reply?.data;
  return ctx.result({
    id: data?.task_id, state: data?.task_status, urls: resultUrls(data?.task_result?.videos), progress: data?.progress,
    error: failedCode(reply?.code) ? failure('Kling') : undefined,
  });
}

const kling = {
  async create(ctx) {
    const { model, prompt, parameters, references } = ctx;
    const { first, last } = frameInputs(references, 'Kling');
    if (last && parameters.resolution === '720p') throw invalid('Kling 尾帧需要 Pro 模式，请将分辨率设为 1080p。');
    const json = { model_name: model, prompt, duration: String(parameters.duration), mode: parameters.resolution === '1080p' ? 'pro' : 'std' };
    if (first) json.image = (await ctx.media(first, 'image')).replace(/^data:image\/[^;,]+;base64,/i, '');
    if (last) json.image_tail = (await ctx.media(last, 'image')).replace(/^data:image\/[^;,]+;base64,/i, '');
    if (!first && !last) json.aspect_ratio = parameters.ratio;
    if (/kling-v(?:2-6|3)/i.test(model) && typeof parameters.generateAudio === 'boolean') json.sound = parameters.generateAudio ? 'on' : 'off';
    return klingResult(ctx, await ctx.request(klingPath(references), { json }));
  },
  async poll(ctx) {
    return klingResult(ctx, await ctx.request(`${klingPath(ctx.references)}/${encodeURIComponent(itemId(ctx.taskId))}`, pollOptions));
  },
};

async function viduVideo(ctx, input) {
  const file = await ctx.media(input, 'video', 'file');
  if (file.size > 20 * 1024 * 1024) throw invalid('Vidu 单段参考视频不能超过 20 MB。');
  return `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`;
}

function viduResult(ctx, reply) {
  return ctx.result({
    id: reply?.task_id, state: reply?.state, urls: resultUrls(reply?.creations), progress: reply?.progress,
    error: failedCode(reply?.err_code) ? failure('Vidu') : undefined,
  });
}

const vidu = {
  async create(ctx) {
    const { model, prompt, feature, parameters, references } = ctx;
    const { firstFrame, lastFrame, images, videos, audios } = references;
    if (audios.length) throw invalid('Vidu 视频协议支持图片和部分模型的视频参考。请移除参考音频。');
    const json = { model, prompt, duration: parameters.duration, resolution: parameters.resolution };
    let operation = 'text2video';
    if (firstFrame || lastFrame || (feature !== 'reference-to-video' && images.length === 1 && !videos.length)) {
      const { first, last } = frameInputs(references, 'Vidu');
      if (!first) throw invalid('Vidu 的尾帧需要同时提供首帧。');
      operation = last ? 'start-end2video' : 'img2video';
      json.images = [await ctx.media(first, 'image')];
      if (last) json.images.push(await ctx.media(last, 'image'));
    } else if (images.length || videos.length) {
      operation = 'reference2video';
      if (videos.length && /^vidu/i.test(model) && !/^viduq2-pro$/i.test(model)) throw invalid('Vidu 参考视频请选择 Vidu Q2 Pro。');
      if (videos.length > 2 || images.length > (videos.length ? 4 : 7)) throw invalid('Vidu 可使用最多七张参考图，搭配视频时最多两段视频和四张图片。');
      if (images.length) {
        json.images = [];
        for (const image of images) json.images.push(await ctx.media(image, 'image'));
      }
      if (videos.length) {
        json.videos = [];
        for (const video of videos) json.videos.push(await viduVideo(ctx, video));
      }
    }
    if (['text2video', 'reference2video'].includes(operation)) json.aspect_ratio = parameters.ratio;
    return viduResult(ctx, await ctx.request(`/ent/v2/${operation}`, { ...viduAuth, json }));
  },
  async poll(ctx) {
    const reply = await ctx.request(`/ent/v2/tasks/${encodeURIComponent(itemId(ctx.taskId))}/creations`, { ...viduAuth, ...pollOptions });
    return viduResult(ctx, reply);
  },
};

const minimax = {
  async create(ctx) {
    const { model, prompt, parameters, references } = ctx;
    const { first, last } = frameInputs(references, 'MiniMax');
    if (first && /^T2V-01/i.test(model)) throw invalid('MiniMax T2V-01 仅接受文本。');
    if (!first && /^(?:I2V-01|MiniMax-Hailuo-2\.3-Fast)/i.test(model)) throw invalid('所选 MiniMax 图生视频模型需要首帧。');
    if (last && (!first || /(?:hailuo[-_]?2\.3|[ti]2v[-_]?01)/i.test(model))) {
      throw invalid('MiniMax 首尾帧需要两张图片及支持首尾帧的 Hailuo-02 模型。');
    }
    const json = { model, prompt, duration: parameters.duration, resolution: parameters.resolution.toUpperCase() };
    if (first) json.first_frame_image = await ctx.media(first, 'image');
    if (last) json.last_frame_image = await ctx.media(last, 'image');
    const reply = await ctx.request('/v1/video_generation', { json });
    return ctx.result({ id: reply?.task_id, state: reply?.status, error: failedCode(reply?.base_resp?.status_code) ? failure('MiniMax') : undefined });
  },
  async poll(ctx) {
    const query = new URLSearchParams({ task_id: itemId(ctx.taskId) });
    const reply = await ctx.request(`/v1/query/video_generation?${query}`, pollOptions);
    const error = failedCode(reply?.base_resp?.status_code) ? failure('MiniMax') : undefined;
    const state = reply?.status;
    let url;
    if (!error && /^success$/i.test(state)) {
      const fileQuery = new URLSearchParams({ file_id: itemId(reply?.file_id) });
      const info = await ctx.request(`/v1/files/retrieve?${fileQuery}`, pollOptions);
      if (failedCode(info?.base_resp?.status_code)) return ctx.result({ state, error: failure('MiniMax') });
      url = info?.file?.download_url;
    }
    return ctx.result({ id: reply?.task_id, state: /^fail$/i.test(state) ? 'failed' : state, progress: reply?.progress, urls: urls([url]), error });
  },
};

export const vendorVideoAdapters = Object.freeze({
  'seedance-video': seedance,
  'wan-video': wan,
  'kling-video': kling,
  'vidu-video': vidu,
  'minimax-video': minimax,
});
