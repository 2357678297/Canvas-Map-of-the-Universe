import { renderProtocolRequest, extractResponseContent, extractResponseError, deepPathGet } from "./protocol-template-engine.js";
import { readFile } from "node:fs/promises";
import { effectiveCapabilities } from "../../shared/model-capability-schema.js";
import { validateModelRequest } from "../../shared/model-capability-schema.js";
import sharp from 'sharp';
import { buildGenerationRequestForModel, extractGenerationImagesForModel, resolveGenerationAdapterId } from '../utils/model-request-adapters.js';
import { requestAiEditCandidates, requestSeedreamEdit, resolveGenerationImageSize, isVelApiBananaEditRoute, isGeminiImageRoute } from '../image-gen.js';

/**
 * 发布前连接测试：按「声明的能力」逐项发真实最小请求，验证上游确实可用。
 *
 * 设计要点：
 *   - 只测声明过的能力项；图片生成类使用固定图片预设与独立效果校验；
 *   - 附件统一用 OpenAI 形态的 messages 构造，由协议层（含 Gemini dialect）转成上游形态，
 *     这样测试走的与线上完全同一条链路，不会出现「测试通过、实际失败」；
 *   - 每项都返回真实 HTTP 状态、耗时与响应片段，失败时给出可直接照做的原因。
 */

const PROBE_IMAGE = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="128"><rect width="256" height="128" fill="white"/><text x="128" y="82" text-anchor="middle" font-family="sans-serif" font-size="56" fill="black">TEST</text></svg>');
const PROBE_VIDEO = new URL("../public/provider-health-video.mp4", import.meta.url);

const PROBE_TEXT = "只回复两个字：可用";
const PROBE_TIMEOUT_MS = Number(process.env.WALANGX_CONNECTION_PROBE_TIMEOUT_MS || 30000);
// 推理模型会把 token 先花在思考上，预算太小会拿不到正文
const PROBE_MAX_TOKENS = Number(process.env.WALANGX_CONNECTION_PROBE_MAX_TOKENS || 512);
const PROBE_RETRIES = Number(process.env.WALANGX_CONNECTION_PROBE_RETRIES || 1);

function pdfProbeFixture() {
  const text = "BT /F1 22 Tf 24 48 Td (TEST) Tj ET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 256 128] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${text.length} >>\nstream\n${text}endstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const xref = pdf.length;
  return Buffer.from(`${pdf}xref\n0 6\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

/** 声明里支持的输入承载 → 对应的附件形态 */
async function attachmentPart(kind) {
  if (kind === "referenceImages") {
    const png = await sharp(PROBE_IMAGE).png().toBuffer();
    return { type: "image_url", image_url: { url: `data:image/png;base64,${png.toString("base64")}`, mime_type: "image/png" } };
  }
  if (kind === "referenceVideos") {
    const video = await readFile(PROBE_VIDEO);
    return { type: "video", url: `data:video/mp4;base64,${video.toString("base64")}`, mime_type: "video/mp4" };
  }
  if (kind === "referenceDocuments") return { type: "file", file_url: `data:application/pdf;base64,${pdfProbeFixture().toString("base64")}`, mime_type: "application/pdf" };
  return null;
}

const OPERATION_LABELS = Object.freeze({
  chat: "文本对话",
  completion: "文本补全",
  "image-understanding": "图片理解",
  "video-understanding": "视频理解",
  "document-understanding": "PDF 文档",
  ocr: "OCR 文字识别",
});

const OPERATION_ATTACHMENT = Object.freeze({
  "image-understanding": "referenceImages",
  "video-understanding": "referenceVideos",
  "document-understanding": "referenceDocuments",
  ocr: "referenceImages",
});

/** 按声明推导要测的项：能力项 + 它需要的附件承载（以现行分类模板为准，避免历史快照多测） */
export function planConnectionProbes(specInput = {}, options = {}) {
  if (options.operations !== undefined && !Array.isArray(options.operations)) {
    throw new Error("探测项必须是数组");
  }
  const spec = effectiveCapabilities({ capabilitySpec: specInput, capabilityProfileId: options.profileId || specInput?.capabilityProfileId || "" });
  const templateOperations = Array.isArray(options.allowedOperations) && options.allowedOperations.length
    ? new Set(options.allowedOperations)
    : null;
  const declared = new Set((spec.operations || []).map(String));
  const inputs = spec.inputs || {};
  const items = [];
  for (const operation of declared) {
    const label = OPERATION_LABELS[operation];
    if (!label) continue;
    if (templateOperations && !templateOperations.has(operation)) continue;
    const attachmentKey = OPERATION_ATTACHMENT[operation];
    if (attachmentKey && inputs[attachmentKey]?.enabled === false) continue; // 承载没开就不测这一项
    items.push({ operation, label, attachmentKey: attachmentKey || "" });
  }
  // 没有可探测项时只在分类允许对话的前提下回退到 chat；生图 / 生视频分类不能拿对话请求去打图片端点
  if (!items.length && (!templateOperations || templateOperations.has("chat"))) {
    items.push({ operation: "chat", label: OPERATION_LABELS.chat, attachmentKey: "" });
  }
  const requested = [...new Set((options.operations || []).map(String).filter(Boolean))];
  if (!requested.length) return { spec, items };
  const declaredOperations = new Set(items.map(item => item.operation));
  if (requested.some(operation => !declaredOperations.has(operation))) {
    throw new Error("探测项不在当前模型声明的能力范围内");
  }
  const selected = new Set(requested);
  return { spec, items: items.filter(item => selected.has(item.operation)) };
}

/**
 * 解析探测目标：已存在的渠道模型直接使用；尚未发布的候选模型（id 以 candidate: 开头）
 * 用请求体里的渠道与上游模型临时构造，只用于本次探测，不落盘。
 */
export function resolveProbeTarget({ channelModels = [], id = "", draft = null } = {}) {
  const key = String(id || "").trim();
  if (!key) return null;
  const existing = (Array.isArray(channelModels) ? channelModels : Object.values(channelModels || {})).find(item => item?.id === key);
  if (existing) return existing;
  if (!key.startsWith("candidate:") || !draft || typeof draft !== "object") return null;
  const channelId = String(draft.channelId || "").trim();
  const upstreamModel = String(draft.upstreamModel || "").trim();
  if (!channelId || !upstreamModel) return null;
  return {
    id: key,
    channelId,
    upstreamModel,
    capabilityProfileId: String(draft.capabilityProfileId || "").trim(),
    protocolPresetId: String(draft.protocolPresetId || "").trim(),
    adapterId: String(draft.adapterId || '').trim(),
    requestPath: String(draft.requestPath || "").trim(),
    requestTemplate: draft.requestTemplate && typeof draft.requestTemplate === "object" ? draft.requestTemplate : null,
    responseTemplate: draft.responseTemplate && typeof draft.responseTemplate === "object" ? draft.responseTemplate : null,
    candidate: true,
  };
}

/** 构造一次探测请求（返回 while 统一形态，便于协议层渲染） */
async function buildProbeUnified({ attachmentKey, model, stream = false }) {
  const parts = [{ type: "text", text: PROBE_TEXT }];
  const part = attachmentKey ? await attachmentPart(attachmentKey) : null;
  if (part) parts.push(part);
  const content = parts.length > 1 ? parts : PROBE_TEXT;
  return {
    model,
    messages: [{ role: "user", content }],
    maxTokens: PROBE_MAX_TOKENS,
    temperature: 0,
    stream,
  };
}

async function postOnce(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const startedAt = Date.now();
  try {
    const response = await fetch(request.url, {
      method: request.method || "POST",
      headers: request.headers,
      body: typeof request.body === "string" ? request.body : JSON.stringify(request.body || {}),
      signal: controller.signal,
    });
    const text = await response.text();
    return { status: response.status, ok: response.ok, text, latencyMs: Date.now() - startedAt };
  } catch (error) {
    return { status: 0, ok: false, text: "", latencyMs: Date.now() - startedAt, error: String(error?.message || error) };
  } finally {
    clearTimeout(timer);
  }
}

/** 探测单项：非流式请求 + 正文校验；流式模板会因协议差异自动切换端点 */
export async function probeChannelCapability({ channel = {}, channelModel = {}, spec = {}, item, preset: presetInput = null }) {
  const upstreamModel = String(channelModel.upstreamModel || "").trim();
  if (!upstreamModel) return { ...item, ok: false, detail: "上游模型 ID 为空" };
  const endpoint = String(channel.endpoint || "").trim();
  if (!endpoint) return { ...item, ok: false, detail: "供应商 Endpoint 为空" };
  const apiKey = String(channel.apiKey || "").trim();
  const preset = presetInput || {
    authMode: channel.authMode || "bearer",
    requestTemplate: channel.requestTemplate,
    responseTemplate: channel.responseTemplate,
  };
  const unified = await buildProbeUnified({ attachmentKey: item.attachmentKey, model: upstreamModel });
  const request = renderProtocolRequest({ preset, endpoint, apiKey, unified, defaultModel: upstreamModel });
  // 中转站偶发网络抖动：失败重试一次，避免把抖动当成配置错误
  let result = await postOnce(request);
  for (let attempt = 0; attempt < PROBE_RETRIES && !result.ok && result.error; attempt += 1) {
    result = await postOnce(request);
  }
  if (result.error) return { ...item, ok: false, status: result.status, latencyMs: result.latencyMs, detail: `请求失败：${result.error}` };
  if (!result.ok) {
    let detail = `上游返回 HTTP ${result.status}`;
    try {
      const parsed = JSON.parse(result.text);
      const upstreamError = extractResponseError({ preset, payload: parsed }) || parsed?.error?.message || parsed?.message;
      if (upstreamError) detail += `：${String(upstreamError).slice(0, 200)}`;
    } catch {
      if (result.text) detail += `：${String(result.text).slice(0, 200)}`;
    }
    return { ...item, ok: false, status: result.status, latencyMs: result.latencyMs, detail };
  }
  let payload = null;
  try {
    payload = JSON.parse(result.text);
  } catch {
    return { ...item, ok: false, status: result.status, latencyMs: result.latencyMs, detail: "上游响应不是 JSON（可能协议形态不匹配）", preview: String(result.text).slice(0, 200) };
  }
  const content = extractResponseContent({ preset, payload });
  if (!String(content || "").trim()) {
    // 推理模型可能把生成预算全花在思考上：连通正常但本轮无正文，不应判为配置错误
    const reasoningOnly = Boolean(deepPathGet(payload, "choices.0.message.reasoning_content"))
      || (payload?.candidates?.[0]?.content?.parts || []).some(part => part?.thought === true || part?.thought === "true");
    if (reasoningOnly) {
      return { ...item, ok: true, status: result.status, latencyMs: result.latencyMs, detail: "连通正常：本轮只返回推理内容（推理模型），链路已可用" };
    }
    return { ...item, ok: false, status: result.status, latencyMs: result.latencyMs, detail: "上游返回成功但没有正文（检查响应提取路径或该模型是否为纯推理模型）", preview: JSON.stringify(payload).slice(0, 200) };
  }
  return { ...item, ok: true, status: result.status, latencyMs: result.latencyMs, detail: `返回正文 ${String(content).trim().slice(0, 40)}`, preview: String(content).trim().slice(0, 120) };
}

/** 按声明逐项探测，返回汇总结果（供管理端发布前调用） */
export async function probeChannelConnection({ channel = {}, channelModel = {}, capabilitySpec = {}, preset = null, operations = [] }) {
  // 探测项跟随「现行分类」而不是历史快照：分类改成大语言模型后就不该再测图片/视频
  const profileId = String(channelModel.capabilityProfileId || "").trim();
  if (profileId === 'image-generation') return probeImageConnection({ channel, channelModel, capabilitySpec, preset, operations });
  const profileSpec = profileId ? effectiveCapabilities({ capabilityProfileId: profileId }) : null;
  const { spec, items } = planConnectionProbes(capabilitySpec, {
    profileId,
    allowedOperations: profileSpec?.operations || [],
    operations,
  });
  if (!items.length) {
    return {
      ok: false,
      supported: false,
      reason: "该模型类型暂不支持自动探测：仅对话与理解类能力可发最小真实请求",
      model: String(channelModel.upstreamModel || ""),
      profile: profileId,
      endpoint: String(channel.endpoint || ""),
      protocol: String(channel.presetId || ""),
      items: [],
      ranAt: new Date().toISOString(),
    };
  }
  const results = [];
  for (const item of items) {
    results.push(await probeChannelCapability({ channel, channelModel, spec, item, preset }));
  }
  return {
    ok: results.every(row => row.ok),
    supported: true,
    model: String(channelModel.upstreamModel || ""),
    profile: String(channelModel.capabilityProfileId || ""),
    endpoint: String(channel.endpoint || ""),
    protocol: String(preset?.id || channel.presetId || ""),
    items: results,
    ranAt: new Date().toISOString(),
  };
}

export const IMAGE_PROBE_PRESETS = Object.freeze({
  'text-to-image': { label: '文生图', expected: '蓝色圆形、红色矩形（位置与尺寸不限）', prompt: 'Create a flat geometric test image with a solid blue (#1769d1) circle and a solid red (#ef4444) rectangle, both fully visible on a white background. Position and size are flexible. No text, shadows, gradients or other objects.' },
  'image-to-image': { label: '图生图', expected: '蓝色圆形变绿色，红色矩形和白色背景保留', prompt: 'Edit the supplied image: change only the left blue circle to solid green (#16a34a). Preserve its exact shape, size and location. Keep the right red rectangle and white background unchanged. No text, shadows or other objects.' },
  'masked-edit': { label: '局部编辑', expected: '遮罩内红色矩形变黄色，遮罩外保持不变', prompt: 'Edit only the masked right rectangle region (x=55%-83%, y=34%-66%): change the red rectangle to solid yellow (#facc15). Preserve its exact position and dimensions. The left blue circle and all pixels outside the mask must remain unchanged. Keep pure white background. Do not draw the mask.' },
});

export async function imageProbeFixture(operation = 'image-to-image') {
  const circle = operation === 'image-to-image-result' ? '#16a34a' : '#1769d1';
  const rectangle = operation === 'masked-edit-result' ? '#facc15' : '#ef4444';
  const image = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="white"/><circle cx="160" cy="256" r="70" fill="${circle}"/><rect x="302" y="184" width="100" height="144" fill="${rectangle}"/></svg>`)).png().toBuffer();
  // OpenAI 遮罩：透明像素为编辑区域；其它编辑协议复用原生适配器解释。
  const mask = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><path fill="white" d="M0 0H512V512H0Z M282 174V338H422V174Z" fill-rule="evenodd"/></svg>')).png().toBuffer();
  return { image, mask };
}

// 固定几何预设的效果校验，不把 HTTP 200 或有图片等同于编辑成功。
export async function evaluateImageProbe(buffer, operation) {
  const metadata = await sharp(buffer, { limitInputPixels: 40_000_000 }).metadata();
  if (!metadata.width || !metadata.height || metadata.width < 128 || metadata.height < 128) throw new Error('返回图片尺寸不足，无法检查预期效果');
  const pixels = await sharp(buffer).flatten({ background: '#ffffff' }).resize(128,128,{fit:'contain',background:'#ffffff'}).removeAlpha().raw().toBuffer();
  const source = await imageProbeFixture();
  const original = await sharp(source.image).resize(128,128).removeAlpha().raw().toBuffer();
  const color = (i, name) => { const [r,g,b]=pixels.subarray(i,i+3);return name==='blue'?b>100&&b>r*1.4&&b>g*1.1:name==='red'?r>150&&r>g*1.5&&r>b*1.5:name==='green'?g>90&&g>r*1.4&&g>b*1.2:name==='yellow'?r>170&&g>140&&b<110:r>225&&g>225&&b>225; };
  if(operation==='text-to-image'){
    // 在整张图片找颜色连通区域，并按区域自身边界识别形状，不与固定构图比对。
    const regionFor=name=>{
      const mask=Uint8Array.from({length:128*128},(_,i)=>Number(color(i*3,name))),seen=new Uint8Array(mask.length);let largest=[];
      for(let start=0;start<mask.length;start++){
        if(!mask[start]||seen[start])continue;
        const queue=[start];seen[start]=1;
        for(let head=0;head<queue.length;head++){
          const i=queue[head],x=i%128,y=Math.floor(i/128);
          for(const next of [x>0?i-1:-1,x<127?i+1:-1,y>0?i-128:-1,y<127?i+128:-1])if(next>=0&&mask[next]&&!seen[next]){seen[next]=1;queue.push(next);}
        }
        if(queue.length>largest.length)largest=queue;
      }
      if(largest.length<20)return null;
      const xs=largest.map(i=>i%128),ys=largest.map(i=>Math.floor(i/128)),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys),w=x1-x0+1,h=y1-y0+1;
      const members=new Set(largest),cx=(x0+x1)/2,cy=(y0+y1)/2,radius=(w+h)/4;let intersection=0,union=0;
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){const expected=(x-cx)**2+(y-cy)**2<=radius**2,actual=members.has(y*128+x);if(expected&&actual)intersection++;if(expected||actual)union++;}
      return {count:largest.length,aspect:w/h,fill:largest.length/(w*h),circleFit:intersection/Math.max(1,union)};
    };
    const blue=regionFor('blue'),red=regionFor('red');
    const checks=[
      {label:'有效图片',ok:true,actual:`${metadata.width}×${metadata.height}`},
      {label:'蓝色区域',ok:Boolean(blue),actual:blue?'已识别':'未识别'},
      {label:'蓝色圆形',ok:Boolean(blue&&blue.aspect>=0.8&&blue.aspect<=1.25&&blue.circleFit>=0.85),actual:blue?`自身轮廓匹配 ${Math.round(blue.circleFit*100)}%`:'未识别'},
      {label:'红色区域',ok:Boolean(red),actual:red?'已识别':'未识别'},
      {label:'红色矩形',ok:Boolean(red&&red.fill>=0.9),actual:red?`自身边框填充 ${Math.round(red.fill*100)}%`:'未识别'},
    ];
    const ok=checks.every(check=>check.ok);return {ok,effectOk:ok,checks,width:metadata.width,height:metadata.height,outsideDifference:null};
  }
  const fraction = (name, region) => {let hits=0,total=0;for(let y=0;y<128;y++)for(let x=0;x<128;x++)if(region(x,y)){total++;if(color((y*128+x)*3,name))hits++;}return hits/Math.max(1,total);};
  const left=(x,y)=>x>=23&&x<57&&y>=46&&y<82;
  const right=(x,y)=>x>=76&&x<99&&y>=48&&y<80;
  const outside=(x,y)=>!(x>=70&&x<106&&y>=43&&y<85);
  const round=v=>Math.round(v*1000)/1000;
  // 编辑模型可以返回不同画布比例；只验证编辑目标、保留对象和遮罩外内容。
  const checks=[{label:'有效图片',ok:true,actual:`${metadata.width}×${metadata.height}`}];
  const addColor=(label,name,region)=>{const value=fraction(name,region);checks.push({label,ok:value>=0.5,actual:`目标颜色覆盖 ${Math.round(value*100)}%`});};
  addColor(operation==='image-to-image'?'左侧圆形已变绿色':'左侧蓝色圆形保留',operation==='image-to-image'?'green':'blue',left);
  addColor(operation==='masked-edit'?'右侧矩形已变黄色':'右侧红色矩形保留',operation==='masked-edit'?'yellow':'red',right);
  const white=fraction('white',(x,y)=>y<25||y>103);
  checks.push({label:'白色背景保留',ok:white>=0.9,actual:`白色覆盖 ${Math.round(white*100)}%`});
  let outsideDifference=null;
  if(operation==='masked-edit') {let difference=0,total=0;for(let y=0;y<128;y++)for(let x=0;x<128;x++)if(outside(x,y)){const i=(y*128+x)*3;for(let k=0;k<3;k++){difference+=Math.abs(pixels[i+k]-original[i+k])/255;total++;}}outsideDifference=round(difference/total);checks.push({label:'遮罩外区域保持不变',ok:outsideDifference<=0.04,actual:`平均像素差 ${Math.round(outsideDifference*1000)/10}%（阈值4%）`});}
  return { ok:checks.every(check=>check.ok||check.advisory), effectOk:checks.every(check=>check.ok), checks, width:metadata.width,height:metadata.height,outsideDifference };
}

async function readProbeImage(url) {
  if (/^data:image\/[^;]+;base64,/i.test(url)) {
    const bytes=Buffer.from(url.split(',')[1],'base64');if(bytes.length>12*1024*1024)throw new Error('探测图片超过12MB');return bytes;
  }
  const parsed=new URL(url);if(!['http:','https:'].includes(parsed.protocol))throw new Error('上游返回无效图片地址');
  const response=await fetch(url,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw new Error(`结果图片下载失败 HTTP ${response.status}`);
  const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.length;if(size>12*1024*1024)throw new Error('探测图片超过12MB');chunks.push(chunk);}return Buffer.concat(chunks);
}

async function probeImageConnection({ channel, channelModel, capabilitySpec, preset, operations }) {
  const spec=effectiveCapabilities({capabilitySpec,capabilityProfileId:'image-generation'});
  const declared=Object.keys(IMAGE_PROBE_PRESETS).filter(operation=>spec.operations?.includes(operation));
  if(!Array.isArray(operations)||operations.some(operation=>!declared.includes(operation)))throw new Error('探测预设不在当前模型声明的能力范围内');
  const selected=operations.length? [...new Set(operations)]:declared;
  const protocol=channelModel.protocolPresetId||channel.presetId;
  const upstream={...channel, model:channelModel.upstreamModel, providerId:channelModel.id, presetId:protocol, protocol, adapterId:channelModel.adapterId||preset?.adapterId, requestPath:channelModel.requestPath||'', requestTemplate:preset?.requestTemplate, responseTemplate:preset?.responseTemplate, capabilitySpec:spec};
  // 导入模型可能继承渠道上的非生图适配器；使用当前图片协议的生成适配器兜底。
  const bananaRoute=isVelApiBananaEditRoute(upstream);
  const adapterId=(bananaRoute?'velapi-images':'')||resolveGenerationAdapterId(channelModel.upstreamModel,upstream)
    ||resolveGenerationAdapterId(channelModel.upstreamModel,{...upstream,adapterId:preset?.adapterId});
  const resolution=spec.outputs?.resolution?.values?.find(value=>['1K','2K','4K'].includes(value))||'1K';
  const results=[];
  for(const operation of selected){const started=Date.now(),definition=IMAGE_PROBE_PRESETS[operation],item={operation,label:definition.label,expected:definition.expected};let requestStatus=0;
    try {
      const fixture=await imageProbeFixture();
      const refs=operation==='text-to-image'?[]:[{base64:fixture.image.toString('base64'),mime:'image/png',name:'probe.png'}];
      // 探测只检测颜色、形状和编辑效果，不强制上游画幅；避免 Nano 模型拒绝显式比例。
      const ratioField=spec.outputs?.ratio;
      const ratioValues=ratioField?.values||[];
      const ratioEnabled=Boolean(ratioField&&ratioField.enabled!==false);
      const ratio=ratioEnabled
        ? ratioValues.includes('auto') ? 'auto'
          : ratioValues.includes('1:1') ? '1:1' : ratioValues.includes(ratioField.default) ? ratioField.default : ratioValues[0]||'auto'
        : 'auto';
      const validation=validateModelRequest(spec,{operation,prompt:definition.prompt,resolution,...(ratioEnabled?{ratio}:{}),count:1,referenceImages:refs});
      if(!validation.ok)throw new Error(validation.errors.map(e=>e.message).join('；'));
      let output;
      if(operation==='text-to-image'){
        const generationUpstream=bananaRoute?{...upstream,requestPath:upstream.requestPath.replace(/\/images\/(?:edits|generations)(?=$|[?])/i,'/chat/completions')}:upstream;
        const built=buildGenerationRequestForModel(adapterId,{prompt:definition.prompt,resolution,ratio,count:1,pixelSize:resolveGenerationImageSize(resolution,ratio)},generationUpstream,[]);
        if(built.unsupported||!built.url)throw built.error||new Error('当前图片协议需要异步任务，尚未提供该探测传输');
        const customTemplate=channelModel.requestTemplate||((!channelModel.protocolPresetId||channelModel.protocolPresetId===channel.presetId)?channel.requestTemplate:null);
        const path=generationUpstream.requestPath||built.url.slice(String(upstream.endpoint).replace(/\/+$/,'').length);
        const rendered=renderProtocolRequest({preset:{...preset,requestTemplate:{...(customTemplate||{}),path}},endpoint:upstream.endpoint,apiKey:upstream.apiKey,unified:{model:upstream.model,...built.body,prompt:definition.prompt,resolution,ratio,count:1,n:1,size:resolveGenerationImageSize(resolution,ratio)}});
        const response=await fetch(rendered.url,{method:rendered.method||'POST',headers:{...built.headers,...rendered.headers},body:JSON.stringify({...built.body,...(customTemplate?rendered.body:{})}),signal:AbortSignal.timeout(250000)});requestStatus=response.status;
        const payload=await response.json();if(!response.ok)throw new Error(extractResponseError({preset,payload})||`上游 HTTP ${response.status}`);
        const configured=preset?.responseTemplate?.content?.path ? deepPathGet(payload,preset.responseTemplate.content.path) : null;
        const first=Array.isArray(configured)?configured[0]:configured;
        output=(typeof first==='string'?first:first?.url||(first?.b64_json?'data:image/png;base64,'+first.b64_json:''))||extractGenerationImagesForModel(adapterId,payload)?.[0]?.url;
      }else{
        // 对话编辑把遮罩作为黑白参考图：白色编辑、黑色保留，不能提交 OpenAI 的透明遮罩。
        const maskBytes=operation==='masked-edit'&&(bananaRoute||isGeminiImageRoute(upstream))
          ?await sharp(fixture.mask).extractChannel('alpha').negate().png().toBuffer():fixture.mask;
        const mask=operation==='masked-edit'?{base64:maskBytes.toString('base64'),mime:'image/png',name:'probe-mask.png'}:null;
        const edited=adapterId==='volcengine.seedream'&&operation==='image-to-image'
          ?await requestSeedreamEdit({upstream,prompt:definition.prompt,size:resolution,refImages:refs})
          :await requestAiEditCandidates({upstreams:[upstream],maskUpstreams:mask?[upstream]:[],modelId:adapterId,prompt:definition.prompt,ratio,size:resolution,imageSize:resolution,refImages:refs,mask,userId:'admin-connection-probe'});
        // 编辑适配器只返回结果/错误时不猜测 HTTP 状态。
        requestStatus=Number(edited.upstreamStatus)||0;
        if(edited.error)throw edited.error;output=edited.url;
      }
      if(!output)throw new Error('上游返回成功但没有图片');
      const buffer=await readProbeImage(output),effect=await evaluateImageProbe(buffer,operation);
      const preview=await sharp(buffer).resize(256,256,{fit:'inside'}).jpeg({quality:70}).toBuffer();
      results.push({...item,ok:effect.ok,requestOk:true,effectOk:effect.effectOk,status:requestStatus,latencyMs:Date.now()-started,detail:effect.effectOk?'图片返回且预期效果检查通过':effect.ok?'基础效果通过，精确构图存在偏差，不阻断发布':'图片已成功返回，构图或编辑效果与预期存在偏差',checks:effect.checks,previewUrl:'data:image/jpeg;base64,'+preview.toString('base64'),request:{operation,referenceImageCount:refs.length,hasMask:Boolean(operation==='masked-edit'),ratio,resolution,count:1}});
    }catch(error){const message=String(error?.message||error);results.push({...item,ok:false,requestOk:false,effectOk:null,status:requestStatus,latencyMs:Date.now()-started,detail:(message.includes('upstream response exceeds local limit')?'请求返回响应限额错误，具体限制来源尚未确认（'+message+'）':message).slice(0,300)});}
  }
  return {ok:results.length>0&&results.every(item=>item.ok),supported:declared.length>0,model:upstream.model,profile:'image-generation',protocol,items:results,requiredOperations:declared,ranAt:new Date().toISOString()};
}
