import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compatVideoAdapters } from './compat-video-adapters.js';

function fixture(model, references = {}, replies = []) {
  const calls = [];
  const mediaCalls = [];
  const ctx = {
    model, prompt: '向前推镜', parameters: { ratio: '16:9', resolution: '720p', duration: 6, generateAudio: false },
    references: { firstFrame: null, lastFrame: null, images: [], videos: [], audios: [], ...references },
    async request(path, options) {
      calls.push({ path, options });
      return replies.shift();
    },
    async media(input, kind, format = 'url') {
      mediaCalls.push([input, kind, format]);
      if (format === 'file') return new File([input], input, { type: `${kind}/test` });
      return `https://media.example/${input}`;
    },
    result: fields => fields,
    url: path => `https://provider.example${path}`,
  };
  return { ctx, calls, mediaCalls };
}

const [extended, agnes, grok, gateway] = ['openai-videos-extended', 'agnes-video', 'grok-video', 'grok2api-video'].map(id => compatVideoAdapters[id]);

const referenceSet = { images: ['one.png', 'two.png'], videos: ['motion.mp4'], audios: ['timing.wav'] };

test('Videos extension submits typed multipart references and builds an authenticated content path after polling', async () => {
  const { ctx, calls, mediaCalls } = fixture('seedance-pro', referenceSet, [{ id: 'video-id', status: 'queued' }, { status: 'completed' }]);
  const submitted = await extended.create(ctx);
  assert.equal(submitted.id, 'video-id');
  assert.equal(calls[0].path, '/v1/videos');
  const { body } = calls[0].options;
  assert.ok(body instanceof FormData);
  assert.deepEqual(Object.fromEntries(['model', 'prompt', 'ratio', 'resolution', 'duration'].map(key => [key, body.get(key)])),
    { model: 'seedance-pro', prompt: '向前推镜', ratio: '16:9', resolution: '720p', duration: '6' });
  assert.deepEqual(body.getAll('image[]').map(item => item.name), ['one.png', 'two.png']);
  assert.equal(body.get('video[]').name, 'motion.mp4');
  assert.equal(body.get('audio[]').name, 'timing.wav');
  assert.ok(mediaCalls.every(([, , format]) => format === 'file'));
  ctx.taskId = submitted.id;
  assert.deepEqual((await extended.poll(ctx)).urls, ['https://provider.example/v1/videos/video-id/content']);
  assert.equal(calls[1].path, '/v1/videos/video-id');
  await assert.rejects(extended.poll({ ...ctx, taskId: '../different' }), { code: 'DESKTOP_VIDEO_ID' });
  assert.equal(calls.length, 2);
});

test('Videos extension sends ordered first and last frames and rejects mixing frames with references', async () => {
  const frames = { firstFrame: 'first.png', lastFrame: 'last.png' };
  const { ctx, calls } = fixture('seedance-pro', frames, [{ id: 'frames' }]);
  await extended.create(ctx);
  const { body } = calls[0].options;
  assert.equal(body.get('first_frame').name, 'first.png');
  assert.equal(body.get('last_frame').name, 'last.png');
  assert.equal(body.has('image[]'), false);
  await assert.rejects(extended.create({ ...ctx, references: { ...ctx.references, firstFrame: null } }), { code: 'DESKTOP_VIDEO_INPUT' });
  await assert.rejects(extended.create({ ...ctx, references: { ...ctx.references, images: ['background.png'] } }), { code: 'DESKTOP_VIDEO_INPUT' });
  assert.equal(calls.length, 1);
});

test('Agnes uses public media, documented JSON modes, and video_id rather than the generation id', async () => {
  const { ctx, calls, mediaCalls } = fixture('agnes-video-2.5', referenceSet, [
    { id: 'generation-id', video_id: 'video-1', status: 'queued' },
    { status: 'completed', url: 'https://media.example/agnes.mp4' },
    { video_id: 'video-2' },
  ]);
  const submission = await agnes.create(ctx);
  assert.equal(submission.id, 'video-1');
  assert.deepEqual(calls[0].options.json, {
    model: 'agnes-video-2.5', prompt: '向前推镜', mode: 'reference', n: 1, seconds: '6', size: '720P', aspect_ratio: '16:9',
    images: ['https://media.example/one.png', 'https://media.example/two.png'],
    videos: [{ url: 'https://media.example/motion.mp4' }], audios: ['https://media.example/timing.wav'],
  });
  assert.ok(mediaCalls.every(([, , format]) => format === 'public'));
  assert.deepEqual((await agnes.poll({ ...ctx, taskId: submission.id })).urls, ['https://media.example/agnes.mp4']);
  assert.equal(calls[1].path, '/agnesapi?video_id=video-1&model_name=agnes-video-2.5');
  await agnes.create({ ...ctx, references: { firstFrame: null, lastFrame: 'closing.png', images: [], videos: [], audios: [] } });
  assert.equal(calls[2].options.json.mode, 'keyframe');
  assert.equal(calls[2].options.json.last_frame, 'https://media.example/closing.png');
  await assert.rejects(agnes.create({ ...ctx, model: 'agnes-video-2.5-flash' }), { code: 'DESKTOP_VIDEO_INPUT' });
});

test('Grok uses native frames and media references and reports nested results through its request id', async () => {
  const { ctx, calls } = fixture('grok-imagine-video-1.5', {
    firstFrame: 'first.png', lastFrame: 'last.png', images: ['one.png', 'two.png'], audios: ['timing.wav'],
  }, [{ request_id: 'request-1' }, { data: { status: 'done', video: { url: 'https://media.example/grok.mp4' } } }]);
  assert.equal((await grok.create(ctx)).id, 'request-1');
  assert.equal(calls[0].path, '/v1/videos/generations');
  assert.deepEqual(calls[0].options.json, {
    model: 'grok-imagine-video-1.5', prompt: '向前推镜', duration: 6, aspect_ratio: '16:9', resolution: '720p',
    generate_audio: false, image: { url: 'https://media.example/first.png' }, last_frame: { url: 'https://media.example/last.png' },
    reference_images: [{ url: 'https://media.example/one.png' }, { url: 'https://media.example/two.png' }],
    reference_audios: [{ url: 'https://media.example/timing.wav' }],
  });
  assert.deepEqual((await grok.poll({ ...ctx, taskId: 'request-1' })).urls, ['https://media.example/grok.mp4']);
  assert.equal(calls[1].path, '/v1/videos/request-1');
  await assert.rejects(grok.create({ ...ctx, references: { ...ctx.references, videos: ['sample.mp4'] } }), { code: 'DESKTOP_VIDEO_INPUT' });
});

test('Grok2API omits unsupported fields, refuses incompatible media before the request, and uses protected content when needed', async () => {
  const { ctx, calls } = fixture('grok-imagine-video-1.5', { images: ['one.png', 'two.png'] }, [
    { request_id: 'job-id' }, { data: { status: 'done' } },
    { status: 'failed', error: { message: 'task failed' } },
  ]);
  assert.equal((await gateway.create(ctx)).id, 'job-id');
  assert.deepEqual(calls[0].options.json, {
    model: 'grok-imagine-video-1.5', prompt: '向前推镜', duration: 6, aspect_ratio: '16:9', resolution: '720p',
    reference_images: [{ url: 'https://media.example/one.png' }, { url: 'https://media.example/two.png' }],
  });
  for (const invalid of [{ firstFrame: 'opening.png' }, { lastFrame: 'closing.png' }, { videos: ['test.mp4'] }, { audios: ['test.mp3'] }]) {
    await assert.rejects(gateway.create({ ...ctx, references: { ...ctx.references, ...invalid } }), { code: 'DESKTOP_VIDEO_INPUT' });
  }
  assert.equal(calls.length, 1);
  assert.deepEqual((await gateway.poll({ ...ctx, taskId: 'job-id' })).urls, ['https://provider.example/v1/videos/job-id/content']);
  const failure = await gateway.poll({ ...ctx, taskId: 'job-id' });
  assert.equal(failure.state, 'failed');
  assert.equal(failure.error.message, 'task failed');
  assert.deepEqual(failure.urls, []);
});
