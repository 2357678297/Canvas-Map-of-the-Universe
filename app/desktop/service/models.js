import { randomUUID } from 'node:crypto';
import { effectiveCapabilities, normalizeCapabilitySpec } from '../../shared/model-capability-schema.js';
import { desktopError } from './store.js';

export const FEATURES = ['agent', 'vision', 'text-to-image', 'image-to-image', 'masked-edit', 'image-compose', 'text-to-video', 'image-to-video', 'reference-to-video'];
export const ADAPTERS = {
  'chat_completions': { protocol: 'openai', capabilities: ['agent', 'vision'] },
  responses: { protocol: 'openai', capabilities: ['agent', 'vision'] },
  messages: { protocol: 'anthropic', capabilities: ['agent', 'vision'] },
  generate_content: { protocol: 'gemini', capabilities: ['agent', 'vision'] },
  'openai-images': { protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'masked-edit', 'image-compose'] },
  'openai-chat': { protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'gemini-image': { protocol: 'gemini', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'openai-videos': { protocol: 'openai', capabilities: ['text-to-video', 'image-to-video'] },
  'gemini-video': { protocol: 'gemini', capabilities: ['text-to-video', 'image-to-video', 'reference-to-video'] },
};
export const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const safeId = value => /^[A-Za-z0-9_-]{1,128}$/.test(value);
const text = (value, max) => String(value || '').trim().slice(0, max);
const invalid = message => desktopError(message, 'DESKTOP_MODEL_CONFIG_INVALID');

export function normalizeBase(value) {
  let url;
  try { url = new URL(value); } catch { throw invalid('服务地址无效'); }
  if (url.username || url.password || url.hash || url.search || (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname)))) {
    throw invalid('请输入 HTTPS 地址或本机回环服务地址');
  }
  return url.toString().replace(/\/+$/, '');
}

function normalizedConnection(value, previous, id) {
  const protocol = text(value.protocol || previous?.protocol, 20);
  if (!['openai', 'anthropic', 'gemini'].includes(protocol)) throw invalid('请选择 API 协议');
  const baseUrl = normalizeBase(value.baseUrl ?? previous?.baseUrl);
  const sourceModels = value.models ?? previous?.models ?? [];
  if (!Array.isArray(sourceModels) || sourceModels.length > 32) throw invalid('每个连接最多配置 32 个模型');
  const ids = new Set();
  const models = sourceModels.map(row => {
    const model = text(row?.model, 200);
    const requestedAdapter = text(row?.adapter, 32);
    const adapter = { 'openai-chat-completions': 'chat_completions', 'openai-responses': 'responses', 'anthropic-messages': 'messages', 'gemini-content': 'generate_content' }[requestedAdapter] || requestedAdapter;
    const declaration = Object.hasOwn(ADAPTERS, adapter) ? ADAPTERS[adapter] : null;
    if (!model || (protocol === 'gemini' && !/^[A-Za-z0-9._-]+$/.test(model)) || declaration?.protocol !== protocol) throw invalid('模型名或协议模板无效');
    const capabilities = [...new Set(Array.isArray(row.capabilities) ? row.capabilities : declaration.capabilities.slice(0, 1))];
    if (!capabilities.length || capabilities.some(feature => !declaration.capabilities.includes(feature))) throw invalid('模型能力与协议模板不匹配');
    const modelId = text(row.id || randomUUID(), 128);
    if (!safeId(modelId) || ids.has(modelId)) throw invalid('模型标识重复或无效');
    ids.add(modelId);
    return { id: modelId, model, label: text(row.label || model, 120), adapter, capabilities, tools: capabilities.includes('agent') && row.tools === true };
  });
  return { id, name: text(value.name || previous?.name || new URL(baseUrl).hostname, 100), protocol, baseUrl, models };
}

function optionId(option) {
  return option.source === 'custom' ? `desktop:${option.modelId}` : option.modelId;
}

function customCatalog(connection, model) {
  const enabled = model.capabilities;
  const video = enabled.some(feature => feature.endsWith('video'));
  const image = enabled.some(feature => feature.startsWith('image-') || feature.endsWith('-image') || feature === 'masked-edit');
  const family = video ? 'video' : image ? 'image' : enabled.includes('vision') ? 'multimodal' : 'text';
  const operations = enabled.flatMap(feature => feature === 'agent' ? ['chat'] : feature === 'vision' ? ['image-understanding'] : feature === 'image-compose' ? ['image-compose', 'image-to-image'] : [feature]);
  const allowsReference = enabled.includes('image-to-image') || enabled.includes('image-compose') || enabled.includes('masked-edit') || enabled.includes('image-to-video') || enabled.includes('reference-to-video') || enabled.includes('vision');
  const desktop = optionId({ source: 'custom', modelId: model.id });
  const maxReferences = video ? (enabled.includes('reference-to-video') ? 3 : 1) : 8;
  const imageOutputs = model.adapter === 'openai-images'
    ? { ratio: { enabled: true, type: 'enum', values: ['auto', '1:1', '3:2', '2:3'], default: '1:1' }, resolution: { enabled: true, type: 'enum', values: ['1K'], default: '1K' } }
    : model.adapter === 'gemini-image' ? { count: { enabled: true, type: 'number', min: 1, max: 1, default: 1 } } : {};
  const capabilitySpec = normalizeCapabilitySpec({ family, templateId: `generic.${family}`, operations: [...new Set(operations)], inputs: {
    referenceImages: { enabled: allowsReference, type: 'media-list', min: 0, max: allowsReference ? maxReferences : 0, roles: ['reference_image', 'edit-image'] },
    referenceVideos: { enabled: false, type: 'media-list', min: 0, max: 0 },
    mask: { enabled: enabled.includes('masked-edit'), type: 'media', mimeTypes: ['image/png'] },
  }, ...(video ? { outputs: {
    ratio: { enabled: true, type: 'enum', values: ['16:9', '9:16'], default: '16:9' },
    resolution: { enabled: true, type: 'enum', values: model.adapter === 'openai-videos' ? ['720p'] : ['720p', '1080p'], default: '720p' },
    duration: { enabled: true, type: 'number', min: 4, max: model.adapter === 'openai-videos' ? 12 : 8, options: model.adapter === 'openai-videos' ? [4, 8, 12] : [4, 6, 8], default: 8 },
  }, controls: { generateAudio: { enabled: false, type: 'boolean', default: false } } } : { outputs: imageOutputs }) });
  return { id: desktop, modelId: desktop, role: video ? 'video-generate' : image ? 'generate' : family, label: model.label, name: model.label, source: 'custom', active: true, available: true, visible: true, allowed: true, tierAllowed: true, adapterId: model.adapter, protocol: connection.protocol, desktopFeatures: enabled, supportsRefs: allowsReference, supportsMask: enabled.includes('masked-edit'), maxReferenceImages: capabilitySpec.inputs.referenceImages.max, capabilities: capabilitySpec, capabilitySpec };
}

const functionFeatures = { 'image-edit': 'image-to-image', 'image-local-edit': 'masked-edit', 'image-compose': 'image-compose', 'media-description': 'vision', 'video-generate': 'text-to-video' };
const platformOperations = { 'image-compose': 'image-to-image' };

function platformSupports(model, feature, routes) {
  if (model.active === false || model.available === false || model.eligible === false || model.allowed === false || model.locked === true) return false;
  if (feature === 'agent' || feature === 'vision') return routes?.['lalang-chat']?.options?.some(item => item.id === model.id && item.features?.includes(feature)) || false;
  const key = Object.entries(functionFeatures).find(([, item]) => item === feature)?.[0];
  const options = routes?.[key]?.options;
  if (Array.isArray(options) && !options.some(item => item.id === model.id)) return false;
  return effectiveCapabilities(model).operations.includes(platformOperations[feature] || feature);
}

export function createModelService({ store, credentials, getPlatformCatalog }) {
  const all = () => store.list('connection');
  const publicConnection = ({ credential, ...row }) => ({ ...row, hasKey: Boolean(credential) });
  const modelRows = () => all().flatMap(connection => connection.models.map(model => ({ connection, model })));
  const route = feature => store.read('route', feature);
  const settings = () => ({ connections: all().map(publicConnection), routes: Object.fromEntries(store.list('route').map(({ feature, ...item }) => [feature, item])) });
  let changes = Promise.resolve();
  function change(operation) {
    const result = changes.then(operation);
    changes = result.catch(() => {});
    return result;
  }
  const get = id => store.read('connection', id);
  async function save(id, body) {
    return change(async () => {
      if (!safeId(id)) throw invalid('连接标识无效');
      const previous = get(id);
      const next = normalizedConnection(body, previous, id);
      const occupied = new Set(all().filter(row => row.id !== id).flatMap(row => row.models.map(model => model.id)));
      if (next.models.some(model => occupied.has(model.id))) throw invalid('模型标识已用于其他连接');
      if (body.key !== undefined) {
        if (typeof body.key !== 'string' || body.key.length > 4096 || /[\r\n\0]/.test(body.key)) throw invalid('API Key 格式无效');
        if (body.key.trim()) {
          next.credential = `connection:${id}:${randomUUID()}`;
          await credentials.set(next.credential, body.key.trim());
        }
      } else if (previous?.baseUrl === next.baseUrl && previous?.protocol === next.protocol) {
        next.credential = previous.credential;
      }
      try { store.write('connection', id, next); } catch (error) {
        if (next.credential && next.credential !== previous?.credential) await credentials.delete(next.credential);
        throw error;
      }
      await clearUnusedCredentials();
      return publicConnection(next);
    });
  }
  function clearUnusedCredentials() {
    const used = new Set(all().map(row => row.credential));
    for (const task of store.list('task')) {
      if (['confirmation_required', 'submitting', 'processing'].includes(task.status)) used.add(task.selection.connection?.credential);
    }
    const former = new Set(store.list('credential').map(row => row.id));
    for (const reference of used) {
      if (reference) store.write('credential', reference, { id: reference });
    }
    return Promise.all([...former].filter(id => !used.has(id)).map(async id => {
      await credentials.delete(id);
      store.remove('credential', id);
    }));
  }
  async function remove(id) {
    return change(async () => {
      store.remove('connection', id);
      for (const row of store.list('route')) {
        const candidates = row.candidates.filter(item => item.source !== 'custom' || modelRows().some(({ model }) => model.id === item.modelId));
        const selected = candidates.find(item => item.source === row.default?.source && item.modelId === row.default?.modelId) || candidates[0] || null;
        store.write('route', row.feature, { ...row, candidates, default: selected });
      }
      await clearUnusedCredentials();
    });
  }
  function saveRoute(feature, body) {
    if (!FEATURES.includes(feature)) throw invalid('未知的功能路由');
    const requested = Array.isArray(body.candidates) ? body.candidates : [];
    if (requested.length > 32) throw invalid('每个功能最多配置 32 个候选模型');
    const candidates = [];
    for (const entry of requested) {
      const option = { source: text(entry.source, 20), modelId: text(entry.modelId, 250).replace(/^desktop:/, '') };
      if (!['custom', 'platform'].includes(option.source) || !option.modelId) throw invalid('候选模型无效');
      if (option.source === 'custom' && !modelRows().some(({ model }) => model.id === option.modelId && model.capabilities.includes(feature))) throw invalid('候选模型不支持此功能');
      if (!candidates.some(row => row.source === option.source && row.modelId === option.modelId)) candidates.push(option);
    }
    const selected = body.default ? candidates.find(item => item.source === body.default.source && item.modelId === String(body.default.modelId || '').replace(/^desktop:/, '')) : candidates[0];
    if (body.default && !selected) throw invalid('默认模型必须来自候选列表');
    return store.write('route', feature, { feature, candidates, default: selected || null });
  }
  async function eligible(feature) {
    const local = modelRows().filter(({ model }) => model.capabilities.includes(feature)).map(({ model }) => ({ source: 'custom', modelId: model.id }));
    const cloud = await getPlatformCatalog();
    const platform = (cloud.models || []).filter(model => platformSupports(model, feature, cloud.routes)).map(model => ({ source: 'platform', modelId: model.id, accountId: cloud.accountId }));
    const available = [...local, ...platform];
    const saved = route(feature);
    const filter = option => available.some(candidate => candidate.source === option.source && candidate.modelId === option.modelId);
    const candidates = saved ? saved.candidates.filter(filter) : available;
    const key = feature === 'agent' || feature === 'vision' ? 'lalang-chat' : Object.entries(functionFeatures).find(([, item]) => item === feature)?.[0];
    const platformDefault = cloud.routes?.[key]?.modelId;
    const selection = candidates.find(item => item.source === 'custom') || candidates.find(item => item.modelId === platformDefault) || candidates[0];
    const selected = saved?.default && filter(saved.default) ? saved.default : selection;
    return { candidates, selected, cloud };
  }
  async function select(feature, requested) {
    if (!FEATURES.includes(feature)) throw invalid('未知的功能路由');
    const { candidates, selected, cloud } = await eligible(feature);
    const id = text(requested, 250);
    const option = id ? candidates.find(item => optionId(item) === id) : selected;
    if (!option) throw desktopError('当前功能没有可用模型，请在桌面设置选择模型', 'DESKTOP_MODEL_UNAVAILABLE', 409);
    if (option.source === 'platform') return { ...option, accountId: cloud.accountId };
    const match = modelRows().find(({ model }) => model.id === option.modelId);
    if (!match) throw invalid('自有模型已移除');
    return { ...option, ...match, modelId: option.modelId, connection: { ...match.connection, models: undefined } };
  }
  async function catalog() {
    const cloud = await getPlatformCatalog();
    const custom = modelRows().map(({ connection, model }) => customCatalog(connection, model));
    const { selected } = await eligible('text-to-image');
    const platform = (cloud.models || []).map(row => ({ ...row, source: 'platform', desktopFeatures: FEATURES.filter(feature => platformSupports(row, feature, cloud.routes)) }));
    return { ...cloud, models: [...custom, ...platform], defaultModelId: selected ? optionId(selected) : '' };
  }
  async function functionRoutes() {
    const catalogData = await catalog();
    const labels = new Map(catalogData.models.map(model => [model.id, model.label || model.id]));
    return Object.fromEntries(await Promise.all(Object.entries(functionFeatures).map(async ([key, feature]) => {
      const { candidates, selected } = await eligible(feature);
      if (key === 'video-generate') {
        const grouped = await Promise.all(['image-to-video', 'reference-to-video'].map(item => eligible(item)));
        const combined = new Map([...candidates, ...grouped.flatMap(item => item.candidates)].map(item => [optionId(item), item]));
        const defaultVideo = selected || grouped.find(item => item.selected)?.selected;
        return [key, { modelId: defaultVideo ? optionId(defaultVideo) : '', source: defaultVideo?.source || 'none', ready: Boolean(defaultVideo), options: [...combined.keys()].map(id => ({ id, label: labels.get(id) || id })) }];
      }
      return [key, { modelId: selected ? optionId(selected) : '', source: selected?.source || 'none', ready: Boolean(selected), options: candidates.map(item => ({ id: optionId(item), label: labels.get(optionId(item)) || optionId(item) })) }];
    })));
  }
  return { settings, get, save, remove, saveRoute, select, catalog, functionRoutes, normalizedConnection, clearUnusedCredentials: () => change(clearUnusedCredentials) };
}
