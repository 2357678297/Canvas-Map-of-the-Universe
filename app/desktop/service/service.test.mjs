import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { startDesktopService } from './index.mjs';
import { createCanvasProjectService } from '../../server/services/canvas-project-service.js';

const token = 'desktop-integration-token-is-private';
const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: 'red' } }).png().toBuffer();
const mask = await sharp(Buffer.concat([Buffer.alloc(128), Buffer.alloc(128, 255)]), { raw: { width: 16, height: 16, channels: 1 } }).png().toBuffer();
const mp4 = Buffer.from('test video payload');
const offline = { status: async () => ({ connected: false }) };

async function openService(dataDir, usage, platform = offline) {
  const service = await startDesktopService({
    dataDir, sessionToken: token, platform,
    sealSecret: text => Buffer.from(text).toString('base64'),
    openSecret: text => Buffer.from(text, 'base64').toString(),
    recordCreativeTask: id => usage.add(id),
  });
  async function request(path, body, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch(service.origin + path, {
      method,
      headers: { 'x-walangx-desktop-session': token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert.ok(response.ok, JSON.stringify(data));
    return data;
  }
  return { ...service, request };
}

async function waitFor(request, path, check) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await request(path);
    assert.notEqual(result.task?.status || result.status, 'failed', JSON.stringify(result));
    if (check(result)) return result;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail('Task did not reach expected status');
}

test('desktop workspace persists local media, project chat and video work across restarts, including dot-prefixed folders', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), '.walangx-service-'));
  let service;
  const usage = new Set();
  const paths = [];
  const provider = createServer(async (req, res) => {
    const input = [];
    for await (const chunk of req) input.push(chunk);
    const bytes = Buffer.concat(input);
    paths.push(req.url);
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'image' }, { id: 'chat' }, { id: 'video' }] }));
    if (req.url === '/v1/chat/completions') {
      const body = JSON.parse(bytes);
      const wantsCard = body.messages.some(message => message.content === 'make an image');
      if (wantsCard) return res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'call1', function: { name: 'generate_image', arguments: JSON.stringify({ prompt: 'a circle' }) } }] } }] }));
      return res.end(JSON.stringify({ choices: [{ message: { content: '本机对话正常' } }] }));
    }
    if (req.url === '/v1/images/edits' && !bytes.includes(Buffer.from('name="mask"'))) {
      res.statusCode = 400;
      return res.end('{}');
    }
    if (req.url === '/v1/videos') return res.end(JSON.stringify({ id: 'video-id', status: 'queued' }));
    if (req.url === '/v1/videos/video-id') return res.end(JSON.stringify({ id: 'video-id', status: 'completed' }));
    if (req.url === '/v1/videos/video-id/content') {
      res.setHeader('Content-Type', 'video/mp4');
      return res.end(mp4);
    }
    if (req.url.startsWith('/v1/images/')) return res.end(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }));
    res.statusCode = 404;
    res.end('{}');
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  try {
    service = await openService(dataDir, usage);
    const req = service.request;
    const denied = await fetch(service.origin + '/auth/me');
    assert.equal(denied.status, 403);
    await denied.body.cancel();
    const baseUrl = 'http://127.0.0.1:' + provider.address().port + '/v1';
    const discovery = await req('/api/desktop/connections/local/discover', { baseUrl, protocol: 'openai' });
    assert.equal(discovery.models.length, 3);
    const models = [
      { id: 'p', model: 'image', adapter: 'openai-images', capabilities: ['text-to-image', 'image-to-image', 'masked-edit'] },
      { id: 'a', model: 'chat', adapter: 'chat_completions', capabilities: ['agent', 'vision'], tools: true },
      { id: 'v', model: 'video', adapter: 'openai-videos', capabilities: ['text-to-video', 'image-to-video'] },
    ];
    await req('/api/desktop/connections/local', { baseUrl, protocol: 'openai', models }, 'PUT');
    const catalog = await req('/api/models');
    assert.equal(catalog.defaultModelId, 'desktop:p');
    assert.deepEqual(catalog.models.map(model => [model.id, model.capabilitySpec.family, model.supportsRefs]), [['desktop:p', 'image', true], ['desktop:a', 'multimodal', true], ['desktop:v', 'video', true]]);
    assert.equal((await req('/api/function-routes')).routes['image-local-edit'].modelId, 'desktop:p');
    const { project } = await req('/api/canvas/projects', { name: '剪辑台' });
    await req('/api/desktop/projects/' + project.id + '/chat', { messages: [{ role: 'user', c: '保存对话' }] }, 'PUT');
    const { upload } = await req('/api/canvas/images/direct-upload/init', { name: 'reference.png', mime: 'image/png', size: png.length });
    const uploadResult = await fetch(service.origin + upload.original.signedUrl, { method: 'PUT', headers: { 'x-walangx-desktop-session': token, 'Content-Type': 'image/png' }, body: png });
    assert.equal(uploadResult.status, 200, await uploadResult.text());
    const { item } = await req('/api/canvas/images/direct-upload/complete', { id: upload.id });
    const image = await fetch(service.origin + item.url, { headers: { 'x-walangx-desktop-session': token } });
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
    const { task } = await req('/api/desktop/tasks', { kind: 'image', prompt: '画一个红圆', modelId: 'desktop:p', idempotencyKey: 'image-unique' });
    assert.equal(task.status, 'confirmation_required');
    await Promise.all([req('/api/desktop/tasks/image-unique/confirm', {}), req('/api/desktop/tasks/image-unique/confirm', {})]);
    const complete = await waitFor(req, '/api/desktop/tasks/image-unique', r => r.task.status === 'completed');
    assert.equal(complete.task.outputs.length, 1);
    assert.equal(paths.filter(path => path === '/v1/images/generations').length, 1);

    const edit = await req('/api/ai-edit', { prompt: '将一半改成蓝色', modelId: 'desktop:p', editMode: 'brush', referenceImages: [item.url], mask: { base64: mask.toString('base64') } });
    assert.equal(edit.data.length, 1);
    assert.equal(paths.filter(path => path === '/v1/images/edits').length, 1);

    const chat = await req('/api/chat', { messages: [{ role: 'user', content: 'make an image' }], stream: false });
    assert.equal(chat.tasks[0].status, 'confirmation_required');
    assert.equal(chat.tasks[0].modelId, 'p');
    const response = await fetch(service.origin + '/api/chat', { method: 'POST', headers: { 'x-walangx-desktop-session': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) });
    assert.match(await response.text(), /本机对话正常.*\[DONE\]/s);

    const video = await req('/api/generate/video', { modelId: 'desktop:v', prompt: '红圆旋转', idempotencyKey: 'video-unique' });
    assert.equal(video.taskId, 'video-unique');
    for (let attempt = 0; !paths.includes('/v1/videos') && attempt < 50; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
    await new Promise(resolve => setTimeout(resolve, 80));
    await service.close();
    service = await openService(dataDir, usage);
    const finished = await waitFor(service.request, '/api/generate/video/video-unique', r => r.status === 'finished');
    assert.equal(finished.item.kind, 'video');
    const ranged = await fetch(service.origin + finished.item.url, { headers: { 'x-walangx-desktop-session': token, Range: 'bytes=0-3' } });
    assert.equal(ranged.status, 206);
    assert.deepEqual(Buffer.from(await ranged.arrayBuffer()), mp4.subarray(0, 4));
    assert.equal(paths.filter(path => path === '/v1/videos').length, 1);
    assert.equal((await service.request('/api/desktop/projects/' + project.id + '/chat')).messages[0].c, '保存对话');
    assert.equal((await service.request('/api/canvas/images/mine')).total, 4);
    assert.equal(usage.size, 5);
  } finally {
    await service?.close();
    provider.closeAllConnections();
    provider.close();
    await rm(dataDir, { force: true, recursive: true });
  }
});

test('desktop routes keep local Gemini and platform requests on their selected sources', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'walangx-service-mixed-'));
  const usage = new Set();
  const platformCalls = [];
  let account = { id: 'platform-user' };
  const platform = {
    status: async () => ({ connected: Boolean(account), account }),
    async request(path, init = {}) {
      platformCalls.push(path);
      if (init.expectedAccountId) assert.equal(init.expectedAccountId, account.id);
      if (path === '/api/models') return Response.json({ models: [
        { id: 'official-image', role: 'generate', capabilities: { family: 'image', operations: ['text-to-image'] } },
        { id: 'official-agent', role: 'text' }, { id: 'unavailable-agent', role: 'text' },
      ] });
      if (path === '/api/function-routes') return Response.json({ routes: { 'lalang-chat': { modelId: 'official-agent', options: [{ id: 'official-agent', features: ['agent'] }] } } });
      if (path === '/api/chat/desktop') {
        assert.equal(JSON.parse(init.body).modelId, 'official-agent');
        return Response.json({ content: '平台 Agent 正常' });
      }
      if (path === '/api/generate/image2') {
        assert.equal(JSON.parse(init.body).modelId, 'official-image');
        return Response.json({ data: [{ url: 'data:image/png;base64,' + png.toString('base64') }] });
      }
      return Response.json({ error: 'Unexpected platform call' }, { status: 404 });
    },
  };
  const localCalls = [];
  const provider = createServer(async (req, res) => {
    localCalls.push(req.url);
    const body = [];
    for await (const chunk of req) body.push(chunk);
    const request = JSON.parse(Buffer.concat(body));
    assert.equal(req.headers['x-goog-api-key'], 'gemini-test-key');
    assert.deepEqual(request.generationConfig.responseModalities, ['TEXT', 'IMAGE']);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png.toString('base64') } }] } }] }));
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  const service = await openService(dataDir, usage, platform);
  try {
    const req = service.request;
    await req('/api/desktop/connections/gemini', {
      baseUrl: 'http://127.0.0.1:' + provider.address().port + '/v1beta',
      protocol: 'gemini', key: 'gemini-test-key',
      models: [{ id: 'gemini-image', model: 'gemini-test-image', adapter: 'gemini-image', capabilities: ['text-to-image'] }],
    }, 'PUT');
    const platformOption = { source: 'platform', modelId: 'official-image' };
    const customOption = { source: 'custom', modelId: 'gemini-image' };
    const candidates = [platformOption, customOption];
    await req('/api/desktop/routes/text-to-image', { candidates, default: platformOption }, 'PUT');
    assert.equal((await req('/api/models')).defaultModelId, 'official-image');
    await req('/api/generate/image2', { prompt: 'official', _taskId: 'official-generation' });
    await waitFor(req, '/api/generate/result/official-generation', r => r.status === 'completed');
    await req('/api/desktop/routes/text-to-image', { candidates, default: customOption }, 'PUT');
    assert.equal((await req('/api/models')).defaultModelId, 'desktop:gemini-image');
    await req('/api/generate/image2', { prompt: 'custom', _taskId: 'custom-generation' });
    await waitFor(req, '/api/generate/result/custom-generation', r => r.status === 'completed');
    assert.equal(platformCalls.filter(path => path === '/api/generate/image2').length, 1);
    assert.deepEqual(localCalls, ['/v1beta/models/gemini-test-image:generateContent']);
    assert.equal(usage.size, 2);
    const chat = await req('/api/chat', { messages: [{ role: 'user', content: '你好' }], stream: false });
    assert.equal(chat.content, '平台 Agent 正常');
    const mediaChat = await req('/api/chat', { messages: [{ role: 'user', content: '画一张红色海报' }], stream: false });
    assert.deepEqual(mediaChat.tasks.map(({ ownerUserId, source, modelId, status }) => ({ ownerUserId, source, modelId, status })), [
      { ownerUserId: 'desktop', source: 'custom', modelId: 'gemini-image', status: 'confirmation_required' },
    ]);
    assert.equal(platformCalls.filter(path => path === '/api/chat/desktop').length, 1);
    assert.equal(localCalls.length, 1);
    const settings = await req('/api/desktop/settings');
    assert.equal(settings.connections[0].hasKey, true);
    assert.equal(JSON.stringify(settings).includes('gemini-test-key'), false);
    account = null;
    assert.equal((await req('/api/models')).models.some(row => row.source === 'platform'), false);
    assert.equal((await req('/api/models')).defaultModelId, 'desktop:gemini-image');
  } finally {
    await service.close();
    provider.closeAllConnections();
    provider.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('an opted-in project moves chat and assets in both directions, retries offline, and preserves a conflict copy', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'walangx-sync-desktop-'));
  const cloudDir = await mkdtemp(join(tmpdir(), 'walangx-sync-cloud-'));
  const usage = new Set();
  const account = { id: 'sync-fixture-user' };
  const attachments = new Map();
  const cloud = createCanvasProjectService({ dataDir: cloudDir, ownsAsset: (_user, id) => attachments.has(id) });
  let online = true;
  const platform = {
    status: async () => ({ connected: true, account }),
    async request(path, init = {}) {
      assert.equal(init.expectedAccountId, account.id);
      if (!online) throw new TypeError('fixture offline');
      const body = init.body && JSON.parse(init.body);
      if (path === '/api/desktop-studio/assets') {
        const id = 'cloud-asset-' + attachments.size;
        attachments.set(id, body);
        return Response.json({ item: { id } });
      }
      if (path.startsWith('/api/desktop-studio/assets/')) {
        const value = attachments.get(path.split('/').at(-1));
        return new Response(Buffer.from(value.base64, 'base64'), { headers: { 'content-type': value.mime } });
      }
      if (path === '/api/canvas/projects' && init.method === 'POST') return Response.json({ project: await cloud.create(account.id, body) });
      const [, id, suffix] = path.match(/^\/api\/canvas\/projects\/([^/]+)(?:\/(.+))?$/);
      if (!suffix && init.method === 'GET') return Response.json({ project: await cloud.get(account.id, id) });
      if (suffix === 'document' && init.method === 'PUT') {
        try { return Response.json({ project: (await cloud.save(account.id, id, body)).project }); }
        catch (error) { return Response.json({ code: error.code, error: error.message }, { status: 409 }); }
      }
      assert.fail(path);
    },
  };
  let service;
  try {
    service = await openService(dataDir, usage, platform);
    const req = service.request;
    const initialCloudProjects = await cloud.list(account.id);
    const { project } = await req('/api/canvas/projects', { name: '同步画布' });
    const chatPath = '/api/desktop/projects/' + project.id + '/chat';
    const syncPath = '/api/desktop/sync/' + project.id;
    const { upload } = await req('/api/canvas/images/direct-upload/init', { name: 'reference.png', mime: 'image/png', size: png.length });
    assert.equal((await fetch(service.origin + upload.original.signedUrl, { method: 'PUT', headers: { 'x-walangx-desktop-session': token, 'Content-Type': 'image/png' }, body: png })).status, 200);
    const { item } = await req('/api/canvas/images/direct-upload/complete', { id: upload.id });
    await req(chatPath, { sessionId: 'thread-1', messages: [{ id: 'one', role: 'user', c: '桌面消息', createdAt: 1, files: [{ assetId: item.id }] }] }, 'PUT');
    assert.deepEqual(await cloud.list(account.id), initialCloudProjects);
    assert.equal(attachments.size, 0);
    assert.equal((await req(syncPath, { mode: 'enable' })).status, 'synced');
    const { cloudId } = await req(syncPath);
    let remote = await cloud.get(account.id, cloudId);
    const turn = remote.document.desktopConversations[0].messages[0];
    assert.equal(turn.createdAt, '1970-01-01T00:00:00.001Z');
    assert.deepEqual(Buffer.from(attachments.get(turn.assetIds[0]).base64, 'base64'), png);
    const webAsset = 'added-in-browser';
    attachments.set(webAsset, { base64: png.toString('base64'), mime: 'image/png' });
    remote.document.desktopConversations[0].messages.push({ id: 'web', role: 'assistant', text: '网页回复', assetIds: [webAsset] });
    await cloud.save(account.id, cloudId, remote);
    assert.equal((await req(syncPath, { mode: 'sync' })).status, 'synced');
    const chat = await req(chatPath);
    assert.equal(chat.messages.at(-1).c, '网页回复');
    const restored = await fetch(service.origin + chat.messages.at(-1).files[0].url, { headers: { 'x-walangx-desktop-session': token } });
    assert.deepEqual(Buffer.from(await restored.arrayBuffer()), png);
    await req(chatPath, { ...chat, messages: [...chat.messages, { id: 'offline', role: 'user', c: '离线编辑' }] }, 'PUT');
    online = false;
    assert.equal((await req(syncPath, { mode: 'sync' })).status, 'queued');
    await service.close();
    online = true;
    service = await openService(dataDir, usage, platform);
    await waitFor(service.request, syncPath, data => data.pending === null);
    remote = await cloud.get(account.id, cloudId);
    assert.equal(remote.document.desktopConversations[0].messages.at(-1).text, '离线编辑');
    const saved = await service.request(chatPath);
    await service.request(chatPath, { ...saved, messages: [...saved.messages, { id: 'conflict', role: 'user', c: '本机的新修改' }] }, 'PUT');
    await cloud.save(account.id, cloudId, { ...remote, name: '网页重命名' });
    const result = await service.request(syncPath, { mode: 'sync' });
    assert.equal(result.status, 'conflict');
    const copy = await service.request('/api/desktop/projects/' + result.conflictId + '/chat');
    assert.equal(copy.messages.at(-1).c, '本机的新修改');
    assert.equal((await service.request('/api/canvas/projects/' + project.id)).project.name, '网页重命名');
    assert.equal((await service.request(syncPath, { mode: 'disable' })).status, 'disabled');
  } finally {
    await service?.close();
    await rm(dataDir, { recursive: true, force: true });
    await rm(cloudDir, { recursive: true, force: true });
  }
});
