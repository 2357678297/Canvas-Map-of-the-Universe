import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { desktopError } from './store.js';
import { requestsWorkflow, planningInstruction, compilePlan } from '../../shared/workflow-planner.js';

async function cloudPlan(response) {
  if (!response.headers.get('content-type')?.includes('text/event-stream')) return (await response.json()).content;
  const decoder = new TextDecoder();
  let tail='', text='';
  for await (const chunk of response.body) {
    const lines=(tail+decoder.decode(chunk,{stream:true})).split(/\r?\n/);
    tail=lines.pop();
    if(tail.length+text.length>256000) throw desktopError('规划结果过长，请分批处理。');
    for(const line of lines) {
      if(!line.startsWith('data:'))continue;
      const value=line.slice(5).trim();
      if(value==='[DONE]')return text;
      if(!value)continue;
      const event=JSON.parse(value);
      if(event.error)throw desktopError('平台规划失败，请核对视觉模型。');
      if(typeof event.content==='string')text+=event.content;
    }
  }
  return text;
}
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
      const wantsWorkflow = body.assistantContext?.canvasWorkflow === true && requestsWorkflow(prompt) && !body.actionId && !last.media && !body.videoAnalysis;
      const finishPlan = raw => {
        let result;
        try { result=compilePlan(raw,references.length,prompt); }
        catch (err) {
          const reason = err instanceof SyntaxError || err instanceof TypeError ? '模型没有返回完整的结构化计划' : err.message;
          result={content:`${reason}。本次未创建节点，请核对目标范围和交付数量后重试。`,invalid:true};
        }
        if (body.stream===false) return res.json({ok:true,...result,tasks:[]});
        if (result.workflow) emit({_workflow:result.workflow});
        else stage('plan',result.invalid?'failed':'completed','未创建节点，请查看回复');
        emit({content:result.content});emit('[DONE]');return res.end();
      };
      if(wantsWorkflow) {
        if(references.length>8)throw desktopError('每次最多使用 8 张参考图。');
        last.content=String(last.content||prompt)+'\n\n'+planningInstruction(references.length);
      }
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
      const feature = messages.some(row => row.images?.length) ? 'vision' : 'agent';
      let selection = await models.select(feature, body.modelId);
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
        if (wantsWorkflow && response.ok) {
          stage('textModel','completed',selectedLabel);stage('plan','running','分析目标和交付数量');
          tasks.queueUsage('agent-'+requestId);
          return finishPlan(await cloudPlan(response));
        }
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
      if(wantsWorkflow) stage('plan','running','分析目标和交付数量');
      let started = false;
      const ask = () => upstream.agent(selection, clean, { signal, onEvent: event => {
        started = true;
        if (body.stream !== false && !wantsWorkflow) emit(event);
      }, tools: selection.model.tools && !wantsWorkflow ? toolDefinitions : [] });
      let result;
      const queue = models.fallbackFor(feature,selection);
      let retries=0;
      while (true) {
        try { result = await ask(); break; }
        catch (err) {
          if (started || signal.aborted || !/^CUSTOM_API_UPSTREAM_(400|404)$/.test(err.code) || !/model_not_found|model.{0,100}(does not exist|not found)|模型不存在/i.test(err.message)) throw err;
          let backup;
          while (queue.length && !backup && !signal.aborted) backup=await models.select(feature,queue.shift()).catch(()=>null);
          if (!backup || signal.aborted) throw err;
          selection=backup;
          stage('textModel','running','正在使用备用模型 '+(++retries)+' · '+(backup.model.label || backup.modelId));
        }
      }
      if (retries) stage('textModel','completed','已回退到 '+(selection.model.label || selection.modelId));
      if(wantsWorkflow) return finishPlan(result.content);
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
      if (body.stream === false) return res.json({ ok: true, content: result.content, tasks: pending });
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
