import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vendorVideoAdapters } from './vendor-video-adapters.js';

const picture = 'data:image/png;base64,aQ==';
const imageUrl = 'https://media.invalid/frame.png';
const sourceVideo = 'https://media.invalid/reference.mp4';
const sourceAudio = 'https://media.invalid/reference.mp3';
const videoUrl = 'https://media.invalid/result.mp4';
const prompt = '镜头缓慢向前移动。';

function fixture(model, replies, overrides = {}) {
  const calls = [];
  const media = [];
  const ctx = {
    model, prompt, feature: overrides.feature || 'text-to-video', taskId: 'task-1',
    parameters: { ratio: '16:9', resolution: '720p', duration: 5, ...overrides.parameters },
    references: { firstFrame: null, lastFrame: null, images: [], videos: [], audios: [], ...overrides.references },
    async request(path, options) {
      calls.push({ path, ...options });
      assert.ok(replies.length, `Unexpected request: ${path}`);
      return replies.shift();
    },
    async media(value, type, format = 'url') {
      media.push({ value, type, format });
      if (format === 'public') assert.match(value, /^https:\/\//);
      return value;
    },
    result(result) { return { ...result, urls: result.urls?.filter(Boolean) || [] }; },
  };
  return { ctx, calls, media };
}

test('Seedance builds the Ark job, preserves media roles, and gets the video URL', async () => {
  const { ctx, calls, media } = fixture('doubao-seedance-2-0-260128', [
    { id: 'task-1' },
    { status: 'succeeded', content: { video_url: videoUrl } },
  ], {
    feature: 'reference-to-video', references: { images: [picture], videos: [sourceVideo], audios: [sourceAudio] },
    parameters: { generateAudio: false },
  });
  const adapter = vendorVideoAdapters['seedance-video'];
  assert.equal((await adapter.create(ctx)).id, 'task-1');
  assert.deepEqual(calls[0], { path: '/api/v3/contents/generations/tasks', json: {
    model: ctx.model, content: [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: picture }, role: 'reference_image' },
      { type: 'video_url', video_url: { url: sourceVideo }, role: 'reference_video' },
      { type: 'audio_url', audio_url: { url: sourceAudio }, role: 'reference_audio' },
    ], ratio: '16:9', resolution: '720p', duration: 5, generate_audio: false,
  } });
  assert.deepEqual(media.map(row => row.format), ['url', 'public', 'public']);
  assert.deepEqual((await adapter.poll(ctx)).urls, [videoUrl]);
  assert.deepEqual(calls[1], { path: '/api/v3/contents/generations/tasks/task-1', method: 'GET' });
});

test('Seedance frame roles preserve order and reject a request containing only a last frame', async () => {
  const { ctx, calls } = fixture('doubao-seedance-2-5-260628', [{ id: 'task-1' }], { references: { firstFrame: picture, lastFrame: imageUrl } });
  const adapter = vendorVideoAdapters['seedance-video'];
  await adapter.create(ctx);
  assert.deepEqual(calls[0].json.content.slice(1).map(row => row.role), ['first_frame', 'last_frame']);
  assert.equal(calls[0].json.ratio, 'adaptive');
  ctx.references.firstFrame = null;
  await assert.rejects(adapter.create(ctx), { code: 'DESKTOP_VIDEO_INPUT' });
  assert.equal(calls.length, 1);
});

test('Wan chooses the native parameters and async endpoints for current and older models', async () => {
  const responses = () => [{ output: { task_id: 'task-1', task_status: 'PENDING' } }, { output: { task_status: 'SUCCEEDED', video_url: videoUrl } }];
  const cases = [
    { model: 'wan2.7-t2v', references: { audios: [sourceAudio] }, input: { prompt, audio_url: sourceAudio }, output: { duration: 5, resolution: '720P', ratio: '16:9' } },
    { model: 'wan2.7-i2v', references: { firstFrame: picture, lastFrame: imageUrl, audios: [sourceAudio] }, input: { prompt, media: [
      { type: 'first_frame', url: picture }, { type: 'last_frame', url: imageUrl }, { type: 'driving_audio', url: sourceAudio },
    ] }, output: { duration: 5, resolution: '720P' } },
    { model: 'wan2.7-r2v', references: { images: [picture], videos: [sourceVideo], audios: [sourceAudio] }, input: { prompt, media: [
      { type: 'reference_image', url: picture, reference_voice: sourceAudio }, { type: 'reference_video', url: sourceVideo },
    ] }, output: { duration: 5, resolution: '720P', ratio: '16:9' } },
    { model: 'wan2.6-i2v', references: { images: [picture] }, input: { prompt, img_url: picture }, output: { duration: 5, resolution: '720P' } },
    { model: 'wan2.6-r2v', references: { videos: [sourceVideo] }, input: { prompt, reference_urls: [sourceVideo] }, output: { duration: 5, size: '1280*720' } },
    { model: 'wan2.2-kf2v-flash', references: { firstFrame: imageUrl, lastFrame: imageUrl }, legacyPair: true, input: { prompt, first_frame_url: imageUrl, last_frame_url: imageUrl }, output: { duration: 5, resolution: '720P' } },
  ];
  const adapter = vendorVideoAdapters['wan-video'];
  for (const row of cases) {
    const { ctx, calls } = fixture(row.model, responses(), { references: row.references });
    assert.equal((await adapter.create(ctx)).state, 'pending', row.model);
    assert.deepEqual(calls[0], {
      path: `/api/v1/services/aigc/${row.legacyPair ? 'image2video' : 'video-generation'}/video-synthesis`,
      json: { model: row.model, input: row.input, parameters: row.output },
      headers: { 'X-DashScope-Async': 'enable' },
    }, row.model);
    assert.deepEqual((await adapter.poll(ctx)).urls, [videoUrl], row.model);
    assert.deepEqual(calls[1], { path: '/api/v1/tasks/task-1', method: 'GET' }, row.model);
  }
  const expiredTask = fixture('wan2.6-t2v', [{ output: { task_status: 'UNKNOWN' } }]);
  assert.equal((await adapter.poll(expiredTask.ctx)).state, 'expired');
});

test('Kling chooses the matching legacy create and query route and strips data URL headers', async () => {
  const adapter = vendorVideoAdapters['kling-video'];
  for (const withImage of [false, true]) {
    const { ctx, calls } = fixture('kling-v2-6', [
      { code: 0, data: { task_id: 'task-1', task_status: 'submitted' } },
      { code: 0, data: { task_status: 'succeed', task_result: { videos: [{ url: videoUrl }] } } },
    ], { references: withImage ? { firstFrame: picture, lastFrame: imageUrl } : {}, parameters: { resolution: '1080p' } });
    const path = `/v1/videos/${withImage ? 'image2video' : 'text2video'}`;
    assert.equal((await adapter.create(ctx)).state, 'submitted');
    assert.deepEqual(calls[0], { path, json: { model_name: ctx.model, prompt, duration: '5', mode: 'pro',
      ...(withImage ? { image: 'aQ==', image_tail: imageUrl } : { aspect_ratio: '16:9' }),
    } });
    assert.deepEqual((await adapter.poll(ctx)).urls, [videoUrl]);
    assert.deepEqual(calls[1], { path: `${path}/task-1`, method: 'GET' });
  }
  const badId = fixture('kling-v2-6', []);
  badId.ctx.taskId = '..';
  await assert.rejects(adapter.poll(badId.ctx), { code: 'DESKTOP_VIDEO_FAILED' });
  assert.equal(badId.calls.length, 0);
});

test('Vidu selects all four creation paths and uses Token authentication for create and query', async () => {
  const adapter = vendorVideoAdapters['vidu-video'];
  const cases = [
    ['text2video', {}, { aspect_ratio: '16:9' }],
    ['img2video', { images: [picture] }, { images: [picture] }],
    ['start-end2video', { firstFrame: picture, lastFrame: imageUrl }, { images: [picture, imageUrl] }],
    ['reference2video', { images: [picture, imageUrl], videos: [new File(['video'], 'ref.mp4', { type: 'video/mp4' })] }, { images: [picture, imageUrl], videos: ['data:video/mp4;base64,dmlkZW8='], aspect_ratio: '16:9' }],
  ];
  for (const [mode, references, fields] of cases) {
    const { ctx, calls } = fixture('viduq2-pro', [
      { task_id: 'task-1', state: 'created' }, { err_code: '', state: 'success', creations: [{ url: videoUrl }] },
    ], { references });
    await adapter.create(ctx);
    assert.deepEqual(calls[0], {
      path: `/ent/v2/${mode}`, authScheme: 'Token', json: { model: ctx.model, prompt, duration: 5, resolution: '720p', ...fields },
    });
    assert.deepEqual((await adapter.poll(ctx)).urls, [videoUrl]);
    assert.deepEqual(calls[1], { path: '/ent/v2/tasks/task-1/creations', authScheme: 'Token', method: 'GET' });
  }
});

test('native video adapters reject unsupported combinations before reading media or requesting generation', async () => {
  const cases = [
    ['wan-video', 'wan2.7-t2v', { images: [picture] }],
    ['kling-video', 'kling-v2-6', { firstFrame: picture, videos: [sourceVideo] }],
    ['vidu-video', 'viduq2', { videos: [sourceVideo] }],
    ['minimax-video', 'MiniMax-Hailuo-2.3', { firstFrame: picture, lastFrame: imageUrl }],
  ];
  for (const [id, model, references] of cases) {
    const { ctx, calls, media } = fixture(model, [], { references });
    await assert.rejects(vendorVideoAdapters[id].create(ctx), { code: 'DESKTOP_VIDEO_INPUT' });
    assert.deepEqual(calls, []);
    assert.deepEqual(media, []);
  }
});

test('MiniMax downloads using the file ID only after generation succeeds', async () => {
  const { ctx, calls } = fixture('MiniMax-Hailuo-02', [
    { task_id: 'task-1', base_resp: { status_code: 0 } },
    { task_id: 'task-1', status: 'Processing' },
    { task_id: 'task-1', status: 'Success', file_id: 'file-1' },
    { file: { download_url: videoUrl }, base_resp: { status_code: 0 } },
  ], { references: { firstFrame: picture, lastFrame: imageUrl }, parameters: { duration: 6, resolution: '768p' } });
  const adapter = vendorVideoAdapters['minimax-video'];
  assert.equal((await adapter.create(ctx)).id, 'task-1');
  assert.deepEqual(calls[0], { path: '/v1/video_generation', json: {
    model: ctx.model, prompt, first_frame_image: picture, last_frame_image: imageUrl, duration: 6, resolution: '768P',
  } });
  assert.equal((await adapter.poll(ctx)).state, 'Processing');
  assert.equal(calls.length, 2);
  assert.deepEqual((await adapter.poll(ctx)).urls, [videoUrl]);
  assert.deepEqual(calls.slice(1).map(row => row.path), [
    '/v1/query/video_generation?task_id=task-1', '/v1/query/video_generation?task_id=task-1', '/v1/files/retrieve?file_id=file-1',
  ]);
});
