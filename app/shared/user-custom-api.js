export const CUSTOM_API_SCHEMA_VERSION = 1;
export const CUSTOM_API_PROTOCOLS = ['openai', 'anthropic', 'gemini'];
export const CUSTOM_API_AGENT_ENDPOINTS = { openai: ['chat_completions', 'responses'], anthropic: ['messages'], gemini: ['generate_content'] };
export const CUSTOM_API_IMAGE_ENDPOINTS = ['openai-images', 'openai-chat', 'gemini-image', 'custom'];
export const CUSTOM_API_VIDEO_ENDPOINTS = ['openai-videos', 'custom'];
export const CUSTOM_API_DEFAULT_CONFIG = {
  schemaVersion: 1, baseUrl: 'https://api.velapi.cc', protocol: 'openai',
  agent: { model: 'grok-4.7', endpointMode: 'chat_completions' },
  image: { model: 'Nano-Banana-2', endpointMode: 'openai-chat', generationPath: '/v1/images/generations', editPath: '/v1/images/edits' },
  video: { model: 'veo-3.1-flash', endpointMode: 'custom', createPath: '/v1/video/generations', statusPath: '/v1/videos/{task_id}', contentPath: '' },
};

// Only literal user text can open account cards; assistant output and attachments
// cannot establish an activation context.
function customApiUserText(message) {
  const text = typeof message?.accountOperationText === 'string' ? message.accountOperationText : message?.content;
  return typeof text === 'string' ? text.split(/\n--- [^\n]+ ---\n/)[0].trim() : '';
}
const CUSTOM_API_TOPIC = /^(?:(?:我想|我要|想|要|请|帮我)\s*)?(?:(?:设置|配置|打开|切换到|查看|开通|购买|续费|启用|使用|如何开通|怎么开通|支持)\s*)?自定义\s*api(?:\s*(?:设置|配置|周卡|使用权|怎么开通|如何开通|开通|套餐|吗))?[。！!？?\s]*$/i;
const CUSTOM_API_FOLLOWUP = /^(?:(?:我想|我要|想|要|请|帮我|继续)\s*)?(?:开通|购买|续费|启用|如何开通|怎么开通|查看套餐|购买周卡|开通周卡)[。！!？?\s]*$/;
export function customApiRequestIntent(input = {}) {
  const users = (Array.isArray(input.messages) ? input.messages : []).filter(message => message?.role === 'user').slice(-4);
  const latest = typeof input.accountOperationText === 'string' ? input.accountOperationText.trim() : customApiUserText(users.at(-1));
  const activate = /开通|购买|续费|套餐|周卡/.test(latest);
  if (CUSTOM_API_TOPIC.test(latest)) return activate ? 'activate' : 'configure';
  if (!CUSTOM_API_FOLLOWUP.test(latest)) return '';
  for (const previous of users.slice(0,-1).reverse()) {
    const text = customApiUserText(previous);
    if (CUSTOM_API_TOPIC.test(text)) return 'activate';
    if (!CUSTOM_API_FOLLOWUP.test(text)) return '';
  }
  return '';
}
export function isCustomApiRequest(input = {}) {
  return Boolean(customApiRequestIntent(input));
}

export function customApiEndpointPath(config, capability, operation = '') {
  const binding = config[capability] || {};
  if (capability === 'agent') return {
    chat_completions: '/v1/chat/completions', responses: '/v1/responses', messages: '/v1/messages', generate_content: '/v1beta/models/{model}:generateContent',
  }[binding.endpointMode];
  if (capability === 'image') {
    if (binding.endpointMode === 'openai-chat') return '/v1/chat/completions';
    if (binding.endpointMode === 'gemini-image') return '/v1beta/models/{model}:generateContent';
    return operation === 'edit' ? binding.editPath : binding.generationPath;
  }
  return operation === 'status' ? binding.statusPath : operation === 'content' ? binding.contentPath : binding.createPath;
}

export function joinCustomApiUrl(baseUrl, path, values = {}) {
  const base = String(baseUrl).replace(/\/+$/, '');
  let relative = String(path).replace(/\{(model|task_id|video_id)\}/g, (_, key) => encodeURIComponent(String(values[key] || values.task_id || '')));
  const version = base.match(/\/(v\d+(?:beta)?)$/i)?.[1];
  if (version && relative.startsWith('/' + version + '/')) relative = relative.slice(version.length + 1);
  return base + relative;
}
