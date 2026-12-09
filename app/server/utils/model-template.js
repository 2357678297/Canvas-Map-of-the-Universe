import { join, dirname } from "path"
import { fileURLToPath } from "url"
import fs from "fs"

const __dirname = dirname(fileURLToPath(import.meta.url))

function replaceVals(obj, params) {
  if (typeof obj === 'string') {
    const match = obj.match(/^\{\{(\w+)\}\}$/);
    if (match && params[match[1]] !== undefined) return params[match[1]];
    return obj.replace(/\{\{(\w+)\}\}/g, (_, key) => {
      if (params[key] === undefined) return '{{' + key + '}}';
      const val = params[key];
      return typeof val === 'object' ? JSON.stringify(val) : String(val);
    });
  }
  if (Array.isArray(obj)) return obj.map(item => replaceVals(item, params));
  if (obj && typeof obj === 'object') {
    const result = {};
    for (const [k, v] of Object.entries(obj)) result[k] = replaceVals(v, params);
    return result;
  }
  return obj;
}

function normalizeOpenAIImageSize(size) {
  const raw = String(size || '').trim();
  if (/^\d+x\d+$/i.test(raw)) return raw.toLowerCase();
  if (/^4k$/i.test(raw)) return '4096x4096';
  if (/^2k$/i.test(raw)) return '2048x2048';
  if (/^1k$/i.test(raw)) return '1024x1024';
  return raw || '1024x1024';
}

function base64ToBlob(base64, mime = 'image/png') {
  const clean = String(base64 || '').replace(/^data:[^;]+;base64,/, '');
  const bytes = Buffer.from(clean, 'base64');
  return new Blob([bytes], { type: mime });
}

function buildAuthHeaders(apiCfg = {}, base = {}) {
  const headers = { ...base };
  const apiKey = apiCfg.apiKey || '';
  if (apiCfg.authMode === 'xApiKey') headers['X-API-Key'] = apiKey;
  else headers.Authorization = 'Bearer ' + apiKey;
  return headers;
}

function resolveRefHttpUrl(img) {
  if (!img) return '';
  if (typeof img === 'string') {
    const s = img.trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }
  const u = String(img.originalUrl || img._originalUrl || img.publicUrl || img.url || '').trim();
  return /^https?:\/\//i.test(u) ? u : '';
}

function resolveRefDataUrl(img, mime = 'image/jpeg') {
  if (!img) return '';
  if (typeof img === 'string') {
    if (img.startsWith('data:')) return img;
    if (!/^https?:\/\//i.test(img) && !img.startsWith('/')) return 'data:' + mime + ';base64,' + img;
    return '';
  }
  const b64 = String(img.base64 || img.data || '');
  if (!b64) return '';
  if (b64.startsWith('data:')) return b64;
  return 'data:' + mime + ';base64,' + b64;
}

export function buildRequest(template, params, refImages, apiCfg) {
  // Accept either base64 payload or already-resolved public http(s) URLs
  const hasRef = !!(refImages && refImages.length > 0 && (
    refImages[0].base64 || resolveRefHttpUrl(refImages[0]) || (typeof refImages[0] === 'string' && refImages[0])
  ));
  const mime = refImages?.[0]?.mime
    || (/\.png$/i.test(refImages?.[0]?.name || '') ? 'image/png'
      : /\.webp$/i.test(refImages?.[0]?.name || '') ? 'image/webp'
      : /\.gif$/i.test(refImages?.[0]?.name || '') ? 'image/gif'
      : /\.bmp$/i.test(refImages?.[0]?.name || '') ? 'image/bmp'
      : 'image/jpeg');
  const ref0Http = hasRef ? resolveRefHttpUrl(refImages[0]) : '';
  const ref0Data = hasRef ? (ref0Http || resolveRefDataUrl(refImages[0], mime)) : '';
  const vars = {
    endpoint: apiCfg.endpoint?.replace(/\/+$/, '') || '',
    apiKey: apiCfg.apiKey || '',
    model: apiCfg.model || '',
    prompt: params.prompt || '',
    n: params.count || 1, count: params.count || 1,
    size: params.size || '1024x1024',
    openaiSize: normalizeOpenAIImageSize(params.size),
    quality: params.quality || 'high',
    outputFormat: params.outputFormat || 'png',
    background: params.background || 'opaque',
    refImage0: ref0Data,
    refImage0Base64: hasRef ? (refImages[0].base64 || '') : '',
    refMime: mime,
    sizeK: (() => {
      const sizeStr = params.size || '1024x1024';
      const width = parseInt(sizeStr.replace(/x.*$/, ''));
      if (width >= 4096) return '4K';
      const p = params.prompt || '';
      if (/\b4[Kk]\b|超高清|超高分辨率|超清(?!.*(?:低|普通|标准))/.test(p)) return '4K';
      return width >= 2048 ? '2K' : '1K';
    })(),
    ratio: params.ratio || '1:1',
    ...params,
  };
  let endpointPath = template.endpointPath || '';
  let accept = template.accept || 'application/json';
  let bodyTemplate = template.requestBody;
  let isStream = false;
  if (hasRef && template.requestBodyWithRef) {
    bodyTemplate = template.requestBodyWithRef;
    if (template.refEndpointPath) endpointPath = template.refEndpointPath;
    if (template.refAccept) accept = template.refAccept;
    isStream = template.refIsStream !== false;
  } else if (hasRef) {
    const promptWithRef = vars.prompt + '\n[参考图已提供]';
    vars.prompt = promptWithRef;
  }
  const endpoint = (template.baseUrl || vars.endpoint) + endpointPath;
  if (hasRef && template.refContentType === 'multipart/form-data') {
    const form = new FormData();
    form.append('model', vars.model);
    form.append('prompt', vars.prompt);
    if (vars.openaiSize && vars.openaiSize !== '1024x1024') form.append('size', vars.openaiSize);
    else if (vars.size) form.append('size', vars.size);
    for (let i = 0; i < refImages.length; i++) {
      const img = refImages[i];
      const imgMime = img.mime
        || img.type
        || (/\.png$/i.test(img.name || '') ? 'image/png'
          : /\.webp$/i.test(img.name || '') ? 'image/webp'
          : /\.gif$/i.test(img.name || '') ? 'image/gif'
          : /\.bmp$/i.test(img.name || '') ? 'image/bmp'
          : 'image/jpeg');
      const ext = imgMime.split('/')[1] || 'png';
      const filename = img.name || `image-${i + 1}.${ext}`;
      if (img?.base64) {
        form.append('image[]', base64ToBlob(img.base64, imgMime), filename);
      } else {
        const httpUrl = resolveRefHttpUrl(img);
        if (httpUrl) form.append('image_url[]', httpUrl);
      }
    }
    if (params.mask?.base64) {
      const maskMime = params.mask.mime || params.mask.type || 'image/png';
      form.append('mask', base64ToBlob(params.mask.base64, maskMime), params.mask.name || 'mask.png');
    }
    const headers = buildAuthHeaders(apiCfg);
    if (accept) headers['Accept'] = accept;
    return { url: endpoint, headers, body: form, isStream };
  }
  const body = bodyTemplate ? replaceVals(bodyTemplate, vars) : {};
  const headers = buildAuthHeaders(apiCfg, { 'Content-Type': 'application/json' });
  if (accept) headers['Accept'] = accept;

  // 多图注入：当 refImages > 1 且模板使用 messages[].content 数组时，直接注入所有图片
  // DashScope 多模态兼容模式原生支持 content 数组里放多张 image_url
  if (hasRef && refImages.length > 1 && body?.messages?.[0]?.content && Array.isArray(body.messages[0].content)) {
    const content = [];
    const existing = body.messages[0].content;
    const textBlock = existing.find(c => c.type === 'text') || existing[existing.length - 1];
    for (const img of refImages) {
      const imgMime = img.mime
        || (/\.png$/i.test(img.name || '') ? 'image/png'
          : /\.webp$/i.test(img.name || '') ? 'image/webp'
          : /\.gif$/i.test(img.name || '') ? 'image/gif'
          : /\.bmp$/i.test(img.name || '') ? 'image/bmp'
          : 'image/jpeg');
      const url = resolveRefHttpUrl(img) || resolveRefDataUrl(img, imgMime);
      if (!url) continue;
      content.push({
        type: 'image_url',
        image_url: { url }
      });
    }
    if (textBlock.type === 'text') content.push(textBlock);
    else content.push({ type: 'text', text: vars.prompt });
    body.messages[0].content = content;
  }

  // 多图注入：grsai-generate 模板（body.images 数组），扩展所有参考图
  if (hasRef && refImages.length > 1 && Array.isArray(body.images)) {
    const mime0 = refImages?.[0]?.mime
      || (/\.png$/i.test(refImages?.[0]?.name || '') ? 'image/png'
        : /\.webp$/i.test(refImages?.[0]?.name || '') ? 'image/webp'
        : /\.gif$/i.test(refImages?.[0]?.name || '') ? 'image/gif'
        : /\.bmp$/i.test(refImages?.[0]?.name || '') ? 'image/bmp'
        : 'image/jpeg');
    body.images = refImages.map(img => {
      const http = resolveRefHttpUrl(img);
      if (http) return http;
      return resolveRefDataUrl(img, mime0);
    }).filter(Boolean);
  }

  // Single-ref templates that still carry a base64-only placeholder: upgrade to http if available
  if (hasRef && ref0Http) {
    if (Array.isArray(body.images) && body.images.length === 1) body.images = [ref0Http];
    if (body?.messages?.[0]?.content && Array.isArray(body.messages[0].content)) {
      body.messages[0].content = body.messages[0].content.map((c) => {
        if (c?.type === 'image_url' && c.image_url) {
          return { ...c, image_url: { ...c.image_url, url: ref0Http } };
        }
        return c;
      });
    }
  }

  return { url: endpoint, headers, body, isStream };
}

function getByPath(obj, path) {
  if (!obj || !path) return null;
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current == null) return null;
    if (part === '*') {
      if (Array.isArray(current)) return current.length > 0 ? current : null;
      return null;
    }
    if (/^\d+$/.test(part)) {
      const idx = parseInt(part, 10);
      if (Array.isArray(current) && idx < current.length) current = current[idx];
      else return null;
    } else current = current[part];
  }
  return current;
}

export function extractImages(template, responseBody, options = {}) {
  const { sseText, isStream } = options;
  const respConfig = template.response || {};
  const imagePath = respConfig.imagePath;
  const proxyImages = respConfig.proxyImages;
  const sseKeys = template.sseExtractKeys || [];
  const results = [];
  if (isStream && sseText) {
    const lines = sseText.split('\n');
    for (const line of lines) {
      for (const key of sseKeys) {
        const re = new RegExp('"' + key + '":\\s*"([^"]+)"');
        const m = line.match(re);
        if (m) { results.push({ url: m[1].startsWith('data:') ? m[1] : 'data:image/png;base64,' + m[1] }); break; }
      }
      if (results.length > 0) break;
    }
    // SSE 没结果时降级到 JSON imagePath 提取
    if (results.length === 0 && imagePath) {
      const extracted = getByPath(responseBody, imagePath);
      if (extracted) {
        const items = Array.isArray(extracted) ? extracted : [extracted];
        return items.map(item => {
          if (typeof item === 'string') return { url: item };
          if (item.url) return { url: item.url };
          if (item.image) return { url: item.image };
          if (item.b64_json) return { url: 'data:image/png;base64,' + item.b64_json };
          return { url: String(item) };
        });
      }
    }
    return results;
  }
  if (imagePath) {
    const extracted = getByPath(responseBody, imagePath);
    if (extracted) {
      const items = Array.isArray(extracted) ? extracted : [extracted];
      return items.map(item => {
        if (typeof item === 'string') return { url: item };
        if (item.url) return { url: item.url };
        if (item.image) return { url: item.image };
        if (item.b64_json) return { url: 'data:image/png;base64,' + item.b64_json };
        return { url: String(item) };
      });
    }
  }
  return results;
}

export const BUILTIN_TEMPLATES = {
  'grsai-generate': {
    label: 'Grsai API',
    description: 'Grsai /v1/api/generate JSON 接口',
    endpointPath: '/v1/api/generate',
    accept: 'application/json',
    healthProbe: {
      urls: ['/v1/api/generate'],
      okStatus: [200, 401, 403, 405]
    },
    requestBody: {
      model: '{{model}}',
      prompt: '{{prompt}}',
      image: '',
      aspectRatio: '{{ratio}}',
      replyType: 'json'
    },
    requestBodyWithRef: {
      model: '{{model}}',
      prompt: '{{prompt}}',
      images: ['{{refImage0}}'],
      aspectRatio: '{{ratio}}',
      replyType: 'json'
    },
    response: {
      imagePath: 'results.0.url',
      proxyImages: false
    },
    isStream: false,
    refIsStream: false,
    refEndpointPath: '/v1/api/generate',
    sseExtractKeys: ['status', 'results']
  },
  'volcano-ark-image': {
    label: 'Volcano Ark Seedream',
    description: 'Volcano Ark /api/v3/images/generations',
    endpointPath: '/api/v3/images/generations',
    accept: 'application/json',
    requestBody: {
      model: '{{model}}',
      prompt: '{{prompt}}',
      size: '{{sizeK}}',
      output_format: 'png',
      response_format: 'url',
      watermark: false,
    },
    requestBodyWithRef: {
      model: '{{model}}',
      prompt: '{{prompt}}',
      image: '{{refImage0}}',
      size: '{{sizeK}}',
      output_format: 'png',
      response_format: 'url',
      watermark: false,
    },
    response: { imagePath: 'data' },
    isStream: false,
    refIsStream: false,
  },
  'wan27-image': {
    label: '万相2.7 文生图/图生图',
    endpointPath: '/api/v1/services/aigc/multimodal-generation/generation',
    accept: 'application/json',
    healthProbe: {
      urls: ['/api/v1/services/aigc/multimodal-generation/generation'],
      okStatus: [200, 401, 403]
    },
    requestBody: {
      model: '{{model}}',
      input: { messages: [{ role: 'user', content: [{ text: '{{prompt}}' }] }] },
      parameters: { size: '{{sizeK}}', n: '{{n}}', watermark: false, thinking_mode: true }
    },
    requestBodyWithRef: {
      model: '{{model}}',
      input: { messages: [{ role: 'user', content: [{ image: '{{refImage0}}' }, { text: '{{prompt}}' }] }] },
      parameters: { size: '{{sizeK}}', n: '{{n}}', watermark: false }
    },
    response: {
      imagePath: 'output.choices.0.message.content'
    },
    isStream: false,
    refIsStream: false
  },
  'dashscope-compat': {
    label: 'DashScope 兼容模式（多模态）',
    description: 'OpenAI 兼容 /compatible-mode/v1/chat/completions',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    endpointPath: '/chat/completions',
    healthProbe: {
      urls: ['/models'],
      okStatus: [200, 401, 403]
    },
    requestBody: {
      model: '{{model}}',
      messages: [{ role: 'user', content: [{ type: 'text', text: '{{prompt}}' }] }],
      max_tokens: 4096,
    },
    requestBodyWithRef: {
      model: '{{model}}',
      messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: '{{refImage0}}' } }, { type: 'text', text: '{{prompt}}' }] }],
      max_tokens: 4096,
    },
    response: { imagePath: 'choices.0.message.content' },
    isStream: false,
    refIsStream: false,
    sseExtractKeys: []
  },
  'dashscope-chat': {
    label: 'DashScope 通义千问多模态对话',
    description: 'DashScope 原生 API 多模态对话（支持图片理解）',
    baseUrl: 'https://dashscope.aliyuncs.com',
    endpointPath: '/api/v1/services/aigc/multimodal-generation/generation',
    healthProbe: {
      urls: ['/api/v1/services/aigc/multimodal-generation/generation'],
      okStatus: [200, 401, 403]
    },
    requestBody: {
      model: '{{model}}',
      input: {
        messages: [{
          role: 'user',
          content: [{ text: '{{prompt}}' }]
        }]
      },
      parameters: {}
    },
    requestBodyWithRef: {
      model: '{{model}}',
      input: {
        messages: [{
          role: 'user',
          content: [{ image: '{{refImage0}}' }, { text: '{{prompt}}' }]
        }]
      },
      parameters: {}
    },
    response: {
      imagePath: 'output.choices.0.message.content'
    },
    accept: 'application/json',
    isStream: false,
    refIsStream: false,
    sseExtractKeys: []
  },
  'dashscope-image': {
    label: 'DashScope 通义万相图片生成',
    description: 'DashScope 图生图 / 文生图 API',
    baseUrl: 'https://dashscope.aliyuncs.com',
    endpointPath: '/api/v1/services/aigc/text2image/image-synthesis',
    accept: 'application/json',
    healthProbe: {
      urls: ['/api/v1/services/aigc/text2image/image-synthesis'],
      okStatus: [200, 401, 403]
    },
    requestBody: {
      model: '{{model}}',
      input: { prompt: '{{prompt}}' },
      parameters: { size: '{{size}}', n: 1 }
    },
    requestBodyWithRef: {
      model: '{{model}}',
      input: { prompt: '{{prompt}}' },
      parameters: { size: '{{size}}', n: 1 }
    },
    baseUrl: 'https://dashscope.aliyuncs.com',
    response: {
      imagePath: 'output.results.0.url',
      proxyImages: false
    },
    isStream: false,
    refIsStream: false,
    sseExtractKeys: []
  },
  'gpt5-vision': {
    label: 'GPT-5.5 视觉分析',
    description: 'GPT-5.5 图片语义分析（区块分类）',
    baseUrl: '',  // 从 api.endpoint 取
    endpointPath: '/v1/chat/completions',
    accept: 'application/json',
    healthProbe: {
      urls: ['/v1/models'],
      okStatus: [200, 401, 403]
    },
    requestBody: {
      model: '{{model}}',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: '{{refImage0}}' } },
            { type: 'text', text: '{{prompt}}' }
          ]
        }
      ],
      max_tokens: 1024
    },
    response: {
      imagePath: 'choices.0.message.content'
    },
    isStream: false,
    refIsStream: false,
    sseExtractKeys: []
  },
  'openai-images': {
    label: 'OpenAI 兼容图片生成',
    description: 'OpenAI Images API 兼容 (/v1/images/generations 文生图, /v1/images/edits 图生图)',
    endpointPath: '/v1/images/generations',
    accept: 'application/json',
    healthProbe: {
      urls: ['/v1/models'],
      okStatus: [200, 401, 403]
    },
    requestBody: {
      model: '{{model}}',
      prompt: '{{prompt}}',
      size: '{{openaiSize}}'
    },
    requestBodyWithRef: {
      model: '{{model}}',
      prompt: '{{prompt}}',
      image: '{{refImage0}}',
      size: '{{openaiSize}}'
    },
    response: {
      imagePath: 'data'
    },
    refEndpointPath: '/v1/images/edits',
    refContentType: 'multipart/form-data',
    isStream: false,
    refIsStream: false,
    sseExtractKeys: []
  },
  'officesai-responses': {
    label: 'OfficesAI Responses API',
    description: 'officesai.top /v1/responses 图片生成',
    endpointPath: '/v1/responses',
    accept: 'application/json',
    healthProbe: {
      urls: ['/v1/models'],
      okStatus: [200, 401, 403]
    },
    requestBody: {
      model: '{{model}}',
      prompt: '{{prompt}}',
      n: '{{n}}',
      size: '{{size}}',
      response_format: 'b64_json'
    },
    requestBodyWithRef: {
      model: '{{model}}',
      prompt: '{{prompt}}',
      image: '{{refImage0}}',
      n: '{{n}}',
      size: '{{size}}',
      response_format: 'b64_json'
    },
    response: {
      imagePath: 'data'
    },
    isStream: false,
    refIsStream: false,
    sseExtractKeys: []
  }
};
