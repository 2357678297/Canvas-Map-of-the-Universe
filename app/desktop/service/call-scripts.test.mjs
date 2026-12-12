import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { builtInCallTemplates, makeCallScriptDocument } from '../../shared/desktop-call-templates.js';
import { desktopAdapters } from '../../shared/desktop-model-config.js';
import { runCallScript, validateCallSource } from './call-script-runtime.js';
import { scriptMediaResult } from './call-script-broker.js';
import { startDesktopService } from './index.mjs';

const defaultIds = ['openai-images', 'openai-chat', 'openai-responses-image', 'gemini-image', 'agnes-image', 'grok-image'];
const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: 'skyblue' } }).png().toBuffer();
const base64 = png.toString('base64');
const image = `data:image/png;base64,${base64}`;
const sample = Buffer.alloc(44 + 8000 * 2);
sample.write('RIFF', 0);
sample.writeUInt32LE(sample.length - 8, 4);
sample.write('WAVEfmt ', 8);
sample.writeUInt32LE(16, 16);
sample.writeUInt16LE(1, 20);
sample.writeUInt16LE(1, 22);
sample.writeUInt32LE(8000, 24);
sample.writeUInt32LE(16000, 28);
sample.writeUInt16LE(2, 32);
sample.writeUInt16LE(16, 34);
sample.write('data', 36);
sample.writeUInt32LE(sample.length - 44, 40);
const secret = 'fixture-owned-group-key';
const token = 'local-call-scripts-integration-session';
const platform = { status: async () => ({ connected: false }) };
const scriptId = 'script_images_test';
const savedEntry = builtInCallTemplates[0];

async function setup(t) {
  const dirs = [];
  const instances = [];
  const calls = [];
  const provider = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const raw = Buffer.concat(parts).toString();
    const multipart = String(req.headers['content-type']).startsWith('multipart/');
    const body = raw && !multipart ? JSON.parse(raw) : {};
    calls.push({ url: req.url, authorization: req.headers.authorization, googleKey: req.headers['x-goog-api-key'], body });
    if (req.url === '/v1/audio/speech' || req.url === '/sample.wav') {
      res.setHeader('content-type', 'audio/x-wav');
      return res.end(sample);
    }
    if (req.url === '/v1/chat/completions' && body.audio) {
      const content = body.model === 'chat-audio-link' ? '[试听](/sample.wav)' : '普通文字回复';
      const message = body.model === 'chat-audio-base64' ? { audio: { data: sample.toString('base64') } }
        : body.model === 'chat-audio-image' ? { audio: { data: base64 } } : { content };
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ choices: [{ message }] }));
    }
    const result = req.url === '/v1/responses' ? { output: [{ type: 'image_generation_call', result: base64 }] }
      : req.url === '/v1/chat/completions' ? { choices: [{ message: { content: body.model === 'chat-test' ? '文本结果' : image } }] }
      : req.url.startsWith('/v1beta/models/') ? { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: base64 } }] } }] }
      : { data: [{ b64_json: base64 }] };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(result));
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  t.after(async () => {
    await Promise.all(instances.map(service => service.close()));
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
    for (const dir of dirs) await rm(dir, { recursive: true, force: true });
  });
  async function start(existing) {
    const dir = existing || await mkdtemp(join(tmpdir(), 'walangx-call-script-'));
    if (!existing) dirs.push(dir);
    const service = await startDesktopService({ dataDir: dir, sessionToken: token, platform, sealSecret: value => Buffer.from(value).toString('base64'), openSecret: value => Buffer.from(value, 'base64').toString() });
    instances.push(service);
    async function request(path, payload, method = payload === undefined ? 'GET' : 'POST', status) {
      const r = await fetch(service.origin + path, { method, headers: { 'x-walangx-desktop-session': token, 'content-type': 'application/json' }, body: payload === undefined ? undefined : JSON.stringify(payload) });
      const data = await r.json();
      if (status !== undefined) assert.equal(r.status, status, JSON.stringify(data));
      else assert.ok(r.ok, JSON.stringify(data));
      return data;
    }
    return { service, request, dir };
  }
  const baseUrl = `http://127.0.0.1:${provider.address().port}`;
  const { service, request, dir } = await start();
  async function saveModels(models, api = request) {
    await api('/api/desktop/channels/test-channel', { name: '本机服务', baseUrl }, 'PUT');
    return api('/api/desktop/connections/test-group', { channelId: 'test-channel', name: '测试组', protocol: 'openai', key: secret, models }, 'PUT');
  }
  async function generate(id, modelId, options = {}, expected = 'completed', api = request) {
    await api('/api/generate/image2', { prompt: '生成测试图片', _taskId: id, modelId: `desktop:${modelId}`, ...options });
    for (let i = 0; i < 120; i++) {
      const result = await api('/api/generate/result/' + id);
      if (result.status === expected) return result;
      assert.notEqual(result.status, 'failed', JSON.stringify(result));
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail('Task did not reach the expected status');
  }
  return { calls, service, request, saveModels, generate, start, dir, baseUrl };
}

test('picker keeps six image templates in reference order; every starter parses without executing', () => {
  assert.deepEqual(builtInCallTemplates.filter(row => row.kind === 'image').map(row => row.id), defaultIds);
  for (const template of builtInCallTemplates) {
    assert.equal(template.kind, desktopAdapters[template.baseAdapter].kind);
    assert.equal(validateCallSource(template.code), template.code);
  }
  const source = 'throw new Error("not executed on import"); async function main() { return "ready"; }';
  assert.equal(validateCallSource(source), source);
  assert.throws(() => validateCallSource('function main('), { code: 'DESKTOP_CALL_SCRIPT_INVALID' });
});

test('isolated script waits on the request bridge and bounds calls, CPU time, and abort', async () => {
  const result = await runCallScript(`async function main({ utils, prompt }) {
    const reply = await utils.request({ method: 'POST', path: '/v1/example', body: { prompt } });
    return { reply, globals: [typeof process, typeof fetch, typeof require, typeof document] };
  }`, { prompt: '你好' }, { request: async input => ({ phrase: input.body.prompt }) });
  assert.deepEqual(result, { reply: { phrase: '你好' }, globals: ['undefined', 'undefined', 'undefined', 'undefined'] });
  let count = 0;
  await assert.rejects(runCallScript(`async function main({ utils }) { for (let n = 0; n < 7; n++) await utils.request({ path: '/demo' }); }`, {}, { request: () => ++count }), { code: 'DESKTOP_CALL_SCRIPT_FAILED' });
  assert.equal(count, 6);
  await assert.rejects(runCallScript('async function main() { while (true) {} }', {}), { code: 'DESKTOP_CALL_SCRIPT_FAILED' });
  const controller = new AbortController();
  const waiting = runCallScript('async function main({ utils }) { return await utils.request({ path: "/demo" }); }', {}, { signal: controller.signal, request: () => new Promise(() => {}) });
  setTimeout(() => controller.abort(), 40);
  await assert.rejects(waiting, { code: 'DESKTOP_CALL_SCRIPT_FAILED' });
  await assert.rejects(runCallScript('async function main() { await new Promise(() => {}); }', {}), { code: 'DESKTOP_CALL_SCRIPT_FAILED' });
});

test('script media must come from its channel or the exact URL supplied by the provider', () => {
  const selection = { connection: { baseUrl: 'https://provider.invalid/v1' } };
  const cdnUrl = 'https://cdn.invalid/asset.jpg?token=fixture';
  const received = new Set([cdnUrl]);
  assert.deepEqual(scriptMediaResult([cdnUrl], 'image', null, selection, received), { status: 'completed', urls: [cdnUrl], authorize: false });
  assert.deepEqual(scriptMediaResult([image], 'image', null, selection, received).urls, [image]);
  assert.throws(() => scriptMediaResult([`${cdnUrl}2`], 'image', null, selection, received), { code: 'DESKTOP_CALL_SCRIPT_RESULT' });
});

test('all new image template capabilities are enabled and the extra adapters use their proper endpoints', async t => {
  const { calls, saveModels, generate } = await setup(t);
  const models = defaultIds.map((adapter, i) => ({ id: `image-${i}`, model: `image-${i}`, adapter }));
  const { connection } = await saveModels(models);
  for (const row of connection.models) assert.deepEqual(row.capabilities, desktopAdapters[row.adapter].capabilities);
  for (let i = 0; i < models.length; i++) {
    const result = await generate(`builtin-${i}`, models[i].id, i >= 2 ? { referenceImages: i === 5 ? [image, image] : [image] } : {});
    assert.equal(result.data.length, 1);
  }
  assert.deepEqual(calls.map(row => row.url), ['/v1/images/generations', '/v1/chat/completions', '/v1/responses', '/v1beta/models/image-3:generateContent', '/v1/images/generations', '/v1/images/edits']);
  assert.equal(calls[2].body.tools[0].type, 'image_generation');
  assert.equal(calls[2].body.input[0].content[1].image_url, image);
  assert.equal(calls[3].googleKey, secret);
  assert.equal(calls[3].authorization, undefined);
  assert.deepEqual(calls[4].body.extra_body.image, [image]);
  assert.deepEqual(calls[5].body.images, [{ type: 'image_url', url: image }, { type: 'image_url', url: image }]);
});

test('transparent backgrounds follow the image model and adapter, and switch off without leaking to other requests', async t => {
  const { calls, saveModels, generate, request } = await setup(t);
  const definitions = [
    ['banana', 'nano-banana-3', 'gemini-image'], ['banana-alt', 'gemini-nano-banana-3-c', 'gemini-image'],
    ['previous', 'nano-banana-2', 'gemini-image'], ['near', 'nano-banana-30', 'gemini-image'],
    ['gpt', 'gpt-image-2.5-c', 'openai-images'], ['short', 'gpt2.5-c', 'openai-images'],
    ['images', 'banana3-cn', 'openai-images'], ['chat', 'nano-banana-3', 'openai-chat'],
    ['responses', 'gpt-image-2.5-c', 'openai-responses-image'], ['agnes', 'nano-banana-3', 'agnes-image'],
  ];
  await saveModels(definitions.map(([id, model, adapter]) => ({ id, model, adapter, label: `Display ${id}` })));
  const catalog = (await request('/api/models')).models;
  for (const [id] of definitions) {
    const entry = catalog.find(item => item.id === `desktop:${id}`);
    assert.equal(entry.capabilities.controls.background.values.includes('transparent'), !['previous', 'near'].includes(id), id);
  }
  for (const [id, model, adapter] of definitions) {
    await generate(`alpha-${id}`, id, { background: 'transparent', ...(adapter === 'gemini-image' ? { resolution: '4K', referenceImages: [image] } : {}) });
    const { body, url } = calls.at(-1);
    if (adapter === 'gemini-image') {
      assert.equal(url, `/v1beta/models/${model}:generateContent`);
      assert.equal(body.generationConfig.imageConfig.background, id.startsWith('banana') ? 'TRANSPARENT' : undefined);
      assert.equal(body.generationConfig.imageConfig.imageSize, '4K');
      assert.equal(body.contents[0].parts[1].inlineData.data, base64);
      assert.equal(body.background, undefined);
    } else {
      assert.equal(body.model, model);
      if (id === 'chat') assert.match(body.messages[0].content[0].text, /透明背景 PNG/);
      else {
        const fields = id === 'responses' ? body.tools[0] : body;
        assert.equal(fields.background, 'transparent');
        assert.equal(fields.output_format, 'png');
      }
    }
    if (['previous', 'near'].includes(id)) continue;
    await generate(`normal-${id}`, id, { background: 'auto' });
    assert.doesNotMatch(JSON.stringify(calls.at(-1).body), /transparent|透明背景|output_format/i);
  }
});

test('call script clones persist and execute with the chosen channel; backups remap references and never copy its key by default', async t => {
  const { request, calls, saveModels, generate, service, start, dir } = await setup(t);
  const path = '/api/desktop/call-scripts';
  const content = { ...savedEntry, name: '图片定制脚本', code: 'async function main(p) { return await p.utils.runBuiltin({prompt: p.prompt + " | 定制"}); }' };
  assert.equal((await request(`${path}/${scriptId}`, content, 'PUT')).script.id, scriptId);
  const model = { id: 'custom-test-image', model: 'upstream-image', adapter: 'openai-images', callScriptId: scriptId, capabilities: ['text-to-image'] };
  await saveModels([model]);
  assert.equal((await request('/api/desktop/settings')).callScriptNames[scriptId], content.name);
  await generate('custom-first', model.id);
  assert.equal(calls.at(-1).body.prompt, '生成测试图片 | 定制');
  assert.equal(calls.at(-1).authorization, `Bearer ${secret}`);
  assert.equal((await request(`${path}/${scriptId}`, undefined, 'DELETE', 409)).code, 'DESKTOP_CALL_SCRIPT_IN_USE');
  await request(`${path}/${scriptId}`, { ...content, code: 'async main(' }, 'PUT', 400);
  assert.equal((await request(path)).scripts[0].code, content.code);
  const doc = await request(path + '/export');
  assert.equal(doc.scripts.length, builtInCallTemplates.length + 1);
  assert.ok(!JSON.stringify(doc).includes(secret));
  const imported = await request(path + '/import', doc);
  assert.equal(imported.imported, 1);
  assert.notEqual(imported.scripts.find(row => row.id !== scriptId).id, scriptId);
  const invalid = makeCallScriptDocument([{ ...content, id: 'second-script' }, { ...content, id: 'invalid-script', code: 'function main(' }]);
  await request(path + '/import', invalid, 'POST', 400);
  assert.equal((await request(path)).scripts.length, 2);

  const backup = await service.channelSettings.export();
  assert.ok(!JSON.stringify(backup).includes(secret));
  assert.equal(backup.callScripts.length, 1);
  const restored = await start();
  assert.equal(await restored.service.channelSettings.import(backup), 1);
  const reloaded = (await restored.request('/api/desktop/settings')).connections[0].models[0];
  assert.notEqual(reloaded.callScriptId, scriptId);
  assert.deepEqual(reloaded.capabilities, ['text-to-image']);

  const direct = { ...content, code: 'async function main(p) { const data = await p.utils.request({ method:"POST", path:"/v1/custom-image", body:{model:p.model,prompt:p.prompt,hasKey:!!p.apiKey} }); return data; }' };
  await request(`${path}/${scriptId}`, direct, 'PUT');
  await generate('custom-direct', model.id);
  assert.equal(calls.at(-1).url, '/v1/custom-image');
  assert.equal(calls.at(-1).body.hasKey, false);
  assert.equal(calls.at(-1).authorization, `Bearer ${secret}`);
  await request(`${path}/${scriptId}`, { ...content, code: 'async function main(p) { return p.utils.request({path:"https://example.invalid/wrong",method:"GET"}); }' }, 'PUT');
  const before = calls.length;
  await generate('custom-disallowed', model.id, {}, 'failed');
  assert.equal(calls.length, before);
  await request(`${path}/${scriptId}`, direct, 'PUT');
  await service.close();
  const restarted = await start(dir);
  await generate('custom-after-restart', model.id, {}, 'completed', restarted.request);
  assert.equal(calls.at(-1).body.prompt, '生成测试图片');
});

test('audio templates synthesize playable bytes through the configured Key group and survive script export and import', async t => {
  const { calls, request, saveModels, service } = await setup(t);
  const [speech, chat] = builtInCallTemplates.filter(row => row.kind === 'audio');
  assert.deepEqual([speech.name, chat.name], ['Speech 协议音频', 'Chat Completions 协议音频']);
  const script = {
    ...speech, name: '音频自定义',
    code: 'async function main(p) { return p.utils.runBuiltin({ prompt: p.prompt + "。", options: { voice: "nova" } }); }',
  };
  await request('/api/desktop/call-scripts/script_speech', script, 'PUT');
  const exportDoc = await request('/api/desktop/call-scripts/export?id=script_speech');
  const imported = await request('/api/desktop/call-scripts/import', exportDoc);
  const importedId = imported.scripts.find(row => row.id !== 'script_speech').id;
  const models = [
    { id: 'speech', model: 'tts-fixture', adapter: speech.id },
    { id: 'audio-script', model: 'tts-script-fixture', adapter: speech.id, callScriptId: importedId },
    ...['base64', 'link', 'empty', 'image'].map(mode => ({ id: mode, model: `chat-audio-${mode}`, adapter: chat.id })),
    { id: 'chat-text', model: 'chat-test', adapter: 'chat_completions' },
  ];
  const { connection } = await saveModels(models);
  assert.deepEqual(connection.models[0].capabilities, ['text-to-audio']);
  assert.deepEqual((await request('/api/models')).models.map(row => row.id), ['desktop:chat-text']);
  function preview(modelId, overrides = {}, group = 'test-group') {
    return fetch(`${service.origin}/api/desktop/connections/${group}/audio-preview`, {
      method: 'POST', headers: { 'x-walangx-desktop-session': token, 'content-type': 'application/json' },
      body: JSON.stringify({ modelId, text: '请朗读这句话', voice: 'alloy', ...overrides }),
    });
  }
  for (const modelId of ['speech', 'audio-script', 'base64', 'link']) {
    const result = await preview(modelId);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('content-type'), 'audio/wav');
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), sample);
  }
  assert.deepEqual(calls.map(row => row.url), ['/v1/audio/speech', '/v1/audio/speech', '/v1/chat/completions', '/v1/chat/completions', '/sample.wav']);
  assert.ok(calls.every(row => row.authorization === `Bearer ${secret}`));
  assert.deepEqual(calls[0].body, { model: 'tts-fixture', input: '请朗读这句话', voice: 'alloy', response_format: 'wav' });
  assert.equal(calls[1].body.input, '请朗读这句话。');
  assert.equal(calls[1].body.voice, 'nova');
  assert.deepEqual(calls[2].body.audio, { voice: 'alloy', format: 'wav' });
  assert.deepEqual(calls[2].body.modalities, ['text', 'audio']);
  assert.equal(calls[2].body.messages[0].content, '请朗读这句话');

  for (const result of [await preview('speech', { text: '  ' }), await preview('speech', {}, 'other-group'), await preview('chat-text')]) {
    assert.equal(result.status, 400);
    await result.json();
  }
  assert.equal(calls.length, 5);
  const missing = await preview('empty');
  assert.equal(missing.status, 502);
  assert.equal((await missing.json()).code, 'DESKTOP_AUDIO_MISSING');
  const wrongFormat = await preview('image');
  assert.equal(wrongFormat.status, 415);
  assert.equal((await wrongFormat.json()).code, 'DESKTOP_MEDIA_TYPE');
});
