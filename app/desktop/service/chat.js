import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { desktopError } from './store.js';
import { normalizeTaskWorkflow } from '../../shared/task-workflow.js';

const workflowTool = {
  name: 'plan_canvas_workflow',
  description: '仅在明确要求编排时使用，不执行生成。按交付目标精简步骤。图生图用 image_input → image_prompt → image_output，文生图用 image_prompt → image_output。每个提示词只配一个输出，多个独立分支可复用原图。不要将补画、放大或衍生图当成默认步骤。其他说明用 info。',
  parameters: { type: 'object', required: ['title', 'nodes'], properties: {
    title: { type: 'string' },
    nodes: { type: 'array', minItems: 2, maxItems: 12, items: {
      type: 'object', required: ['id', 'kind', 'title', 'goal', 'action', 'output', 'dependsOn'],
      properties: {
        id: { type: 'string', description: '短英文标识，整组唯一' }, title: { type: 'string' }, goal: { type: 'string' },
        kind: { type: 'string', enum: ['info', 'image_input', 'image_prompt', 'image_output'] },
        action: { type: 'string', description: 'image_prompt 填可直接用于图像模型的提示词，可依赖原图及信息卡；image_input 无依赖；image_output 只依赖对应的提示词。' }, output: { type: 'string' },
        dependsOn: { type: 'array', items: { type: 'string' }, description: '依赖的节点 ID，必须在本节点之前出现；并行分支可依赖同一节点' },
      },
    } },
  } },
};
import { inferChatImageActionMode, isChatImageEditDraft, isChatImageGenerateRequest } from '../../server/services/chat-image-actions.js';

const toolDefinitions = [
  { name: 'generate_image', description: '准备一张需要用户确认的图片生成或编辑卡。用户提供的当前参考图会随任务传入。', parameters: { type: 'object', properties: { prompt: { type: 'string' }, ratio: { type: 'string' }, resolution: { type: 'string' }, count: { type: 'integer', minimum: 1, maximum: 4 } }, required: ['prompt'] } },
  { name: 'generate_video', description: '准备一张需要用户确认的视频生成卡。用户提供的当前参考图会随任务传入。', parameters: { type: 'object', properties: { prompt: { type: 'string' }, ratio: { type: 'string' }, resolution: { type: 'string' }, duration: { type: 'integer' } }, required: ['prompt'] } },
];

function mediaIntent(prompt, references, editSelection) {
  if (prompt.length <= 2000 && !/怎么|如何|能不能|为什么|教我|[？?]$/.test(prompt)
    && /^(?:请|帮我|给我|请帮我)?(?:生成|做|制作|渲染|剪辑).{0,40}(?:视频|动画|短片)|^(?:please )?(?:generate|create|render|make)\b.{0,80}\b(?:a video|a clip|an animation)\b/i.test(prompt)) return { kind: 'video', imageUrls: references };
  if (references.length && (editSelection || isChatImageEditDraft(prompt, references.length))) {
    const compose = !editSelection && inferChatImageActionMode(prompt, references.length) === 'fusion';
    return { kind: 'edit', referenceImages: references, ...(editSelection ? { editSelection } : {}), ...(compose ? { operation: 'compose' } : {}) };
  }
  return isChatImageGenerateRequest(prompt, references.length) ? { kind: 'image' } : null;
}

export function registerChat(app, { store, models, upstream, platform, tasks }) {
  app.get('/api/chat/skills', (_req, res) => res.json({ ok: true, skills: [] }));
  app.get('/api/chat/config', (_req, res) => res.json({ ok: true }));
  app.post('/api/chat', async (req, res, next) => {
    const body = req.body || {};
    if (!Array.isArray(body.messages) || !body.messages.some(row => row.role === 'user')) throw desktopError('请输入一条消息');
    const messages = body.messages.filter(row => ['user', 'assistant', 'system'].includes(row.role)).slice(-40);
    const last = messages.findLast(row => row.role === 'user');
    if (!last) throw desktopError('请输入一条消息');
    const references = Array.isArray(last.images) ? last.images : [];
    const requestId = String(body.idempotencyKey || randomUUID());
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(requestId)) throw desktopError('请求标识无效');
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const signal = controller.signal;
    let streaming = false;
    function start() {
      if (streaming) return;
      streaming = true;
      res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.flushHeaders();
    }
    const emit = value => {
      if (!res.destroyed) res.write(`data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`);
    };
    const stage = (id, status, detail = '') => {
      if (body.stream === false) return;
      start();
      emit({ _execution: { id, status, detail } });
    };
    try {
      const prompt = typeof body.accountOperationText === 'string' && body.accountOperationText.trim() ? body.accountOperationText.trim() : String(last?.content || '').trim();
      const wantsWorkflow = body.assistantContext?.canvasWorkflow === true && /工作流|任务编排|workflow/i.test(prompt);
      const intent = !wantsWorkflow && !last?.media && (body.assistantContext?.mode === 'image' && !references.length ? { kind: 'image' } : mediaIntent(prompt, references, body.editSelection));
      if (intent) {
        const modelStep = intent.kind === 'video' ? 'videoModel' : 'imageModel';
        stage(modelStep, 'running', '查找支持本次任务的模型');
        const task = await tasks.create(intent.kind, { ...intent, prompt, idempotencyKey: requestId });
        const card = tasks.view(task);
        stage(modelStep, 'completed', card.model || card.modelId);
        const content = '已准备任务，请确认后提交。';
        if (body.stream === false) return res.json({ ok: true, content, tasks: [card] });
        start();
        emit({ content, _customApiTask: card });
        emit('[DONE]');
        return res.end();
      }
      const selection = await models.select(messages.some(row => row.images?.length) ? 'vision' : 'agent', body.modelId);
      const selectedLabel = selection.model?.label || selection.modelId;
      const request = store.once('agent', requestId, requestId, () => store.write('agent', requestId, { id: requestId }));
      if (!request.created) throw desktopError('此对话已提交', 'IDEMPOTENT_REQUEST_REUSED', 409);
      if (selection.source === 'platform') {
        const accountId = selection.accountId || (await platform.status()).account?.id;
        if (!accountId) throw desktopError('请先连接平台账号', 'PLATFORM_LOGIN_REQUIRED', 401);
        const cloudMessages = await Promise.all(messages.map(async row => {
          if (!row.images?.length) return row;
          const images = await Promise.all(row.images.map(async image => {
            const { base64, mime } = await upstream.platformInput(image, signal);
            return { url: `data:${mime};base64,${base64}`, assetId: image?.assetId };
          }));
          return { ...row, images };
        }));
        const response = await platform.request('/api/chat/desktop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, modelId: selection.modelId, messages: cloudMessages }), signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]), expectedAccountId: accountId });
        res.status(response.status);
        if (response.ok) tasks.queueUsage(`agent-${requestId}`);
        res.set('Content-Type', response.headers.get('content-type') || 'application/json');
        if (response.body && response.ok && body.stream !== false && response.headers.get('content-type')?.includes('text/event-stream')) {
          stage('textModel', 'completed', selectedLabel);
          await pipeline(Readable.fromWeb(response.body), res);
        } else if (response.body) await pipeline(Readable.fromWeb(response.body), res);
        else res.end();
        return;
      }
      if (last.media || body.videoAnalysis) throw desktopError('当前自有对话模板支持文字与图片输入');
      const clean = await Promise.all(messages.map(async row => {
        const content = typeof row.content === 'string' ? row.content.slice(0, 128000) : '';
        if (!row.images?.length) return { role: row.role, content };
        if (!selection.model.capabilities.includes('vision')) throw desktopError('当前模型不支持图片输入');
        const imageUrls = await upstream.inputImages(row.images, signal);
        return { role: row.role, content: [{ type: 'text', text: content }, ...imageUrls.map(url => ({ type: 'image_url', image_url: { url } }))] };
      }));
      const system = ['你是浪浪创意工作台中的创意智能体。用户明确要求创作媒体时可准备确认卡，用户确认后才提交生成。'];
      if (typeof body.summary === 'string' && body.summary.trim()) system.push(`此前对话摘要\n${body.summary.slice(0, 16000)}`);
      clean.unshift({ role: 'system', content: system.join('\n\n') });
      if (body.stream !== false) start();
      stage('textModel', 'completed', selectedLabel);
      tasks.queueUsage(`agent-${requestId}`);
      const result = await upstream.agent(selection, clean, { signal, onEvent: body.stream === false ? () => {} : emit, tools: selection.model.tools ? (wantsWorkflow ? [workflowTool] : toolDefinitions) : [] });
      let workflow = null;
      if (wantsWorkflow && selection.model.tools) {
        const call = result.toolCalls.find(item => item.function.name === workflowTool.name);
        if (call) {
          try { workflow = normalizeTaskWorkflow(JSON.parse(call.function.arguments)); } catch { /* Model returned invalid arguments. */ }
        }
        if (workflow && body.stream !== false) emit({ _workflow: workflow });
      }
      const pending = [];
      if (selection.model.tools) for (const call of result.toolCalls.slice(0, 4)) {
        const kind = call.function.name === 'generate_image' ? 'image' : call.function.name === 'generate_video' ? 'video' : '';
        if (!kind || wantsWorkflow) continue;
        try {
          const parameters = JSON.parse(call.function.arguments);
          const operation = kind === 'image' && !body.editSelection && inferChatImageActionMode(parameters.prompt, references.length) === 'fusion' ? 'compose' : undefined;
          const task = await tasks.create(kind, { prompt: parameters.prompt, ratio: parameters.ratio, resolution: parameters.resolution, count: parameters.count, duration: parameters.duration, ...(kind === 'video' ? { imageUrls: references } : { referenceImages: references, editSelection: body.editSelection, operation }) });
          const card = tasks.view(task);
          pending.push(card);
          if (body.stream !== false) emit({ _customApiTask: card });
        } catch (error) {
          if (body.stream !== false) emit({ content: `\n${error.status ? error.message : '无法准备生成任务，请检查功能路由。'}` });
        }
      }
      if (body.stream === false) return res.json({ ok: true, content: result.content, tasks: pending, ...(workflow ? { workflow } : {}) });
      if (workflow && !result.content) emit({ content: '已整理工作流节点和依赖。' });
      if (wantsWorkflow && !workflow) stage('plan', 'failed', selection.model.tools ? '模型未返回有效的节点编排。可重试或更换模型。' : '此模型未启用工具调用。请切换支持工具调用的模型。');
      emit('[DONE]');
      res.end();
    } catch (error) {
      if (res.destroyed) return;
      if (!res.headersSent) return next(error);
      emit({ error: error.status ? error.message : '上游对话请求失败', code: error.code });
      res.end();
    }
  });
}
