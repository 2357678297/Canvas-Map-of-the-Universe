export const desktopFeatureLabels = {
  agent: '浪浪对话', vision: '看图与图片描述', 'text-to-image': '文生图', 'image-to-image': '整图编辑',
  'masked-edit': '局部编辑', 'image-compose': '多图融合', 'text-to-video': '文生视频',
  'image-to-video': '图生视频', 'reference-to-video': '参考媒体生视频',
};

// A saved route is a model allow-list, not a retry budget.
export const MAX_ROUTE_CANDIDATES = 500;
export const MAX_GROUP_MODELS = 500;
export const MAX_ROUTE_RETRIES = 3;
export const supportsRouteFallback = feature => feature === 'agent' || feature === 'vision';

// Discovery format and inference protocol are independent. Do not match text models like gpt-5-nano.
export function isNanoImageModel(name) {
  const id = String(name || '').trim().replace(/\s+/g, '-');
  return /(?:^|[._-])nano[._-]?banana/i.test(id)
    || /^(?:gemini[._-])?nano(?:$|[._-]?(?:\d|(?:pro|image|flash)(?:$|[._-])))/i.test(id)
    || /^gemini[-_.](?:2\.5|3(?:\.\d+)?)[-_.](?:flash|pro)[-_.]image(?:$|[-_.])/i.test(id);
}

export const desktopAudioFeature = 'text-to-audio';
export const desktopModelFeatureLabels = { ...desktopFeatureLabels, [desktopAudioFeature]: '文生音频' };

export const desktopListFormats = [
  { value: 'openai', label: '/v1/models', description: 'OpenAI 兼容' },
  { value: 'anthropic', label: '/v1/models · Anthropic', description: 'Anthropic 原生' },
  { value: 'gemini', label: '/v1beta/models', description: 'Gemini 原生' },
];

const videoCapabilities = ['text-to-video', 'image-to-video'];
const referenceVideoCapabilities = [...videoCapabilities, 'reference-to-video'];

export const desktopAdapters = {
  'chat_completions': { label: 'Chat Completions', kind: 'text', protocol: 'openai', capabilities: ['agent', 'vision'] },
  responses: { label: 'Responses', kind: 'text', protocol: 'openai', capabilities: ['agent', 'vision'] },
  messages: { label: 'Anthropic Messages', kind: 'text', protocol: 'anthropic', capabilities: ['agent', 'vision'] },
  generate_content: { label: 'Gemini GenerateContent', kind: 'text', protocol: 'gemini', capabilities: ['agent', 'vision'] },
  'agnes-chat': { label: 'Agnes 协议文本', kind: 'text', protocol: 'openai', capabilities: ['agent', 'vision'] },
  'openai-images': { label: 'Images 协议生图', kind: 'image', protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'masked-edit', 'image-compose'] },
  'openai-chat': { label: 'Chat Completions 生图', kind: 'image', protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'gemini-image': { label: 'Gemini 协议生图', kind: 'image', protocol: 'gemini', capabilities: ['text-to-image', 'image-to-image', 'masked-edit', 'image-compose'] },
  'openai-responses-image': { label: 'Responses 协议生图', kind: 'image', protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'agnes-image': { label: 'Agnes 协议生图', kind: 'image', protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'grok-image': { label: 'Grok 协议生图', kind: 'image', protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'openai-videos': { label: 'Videos 协议生视频', kind: 'video', protocol: 'openai', capabilities: videoCapabilities },
  'openai-videos-extended': { label: 'Videos 扩展协议视频', kind: 'video', protocol: 'openai', capabilities: referenceVideoCapabilities },
  'gemini-video': { label: 'Gemini 原生生视频', kind: 'video', protocol: 'gemini', capabilities: referenceVideoCapabilities },
  'agnes-video': { label: 'Agnes 协议视频', kind: 'video', protocol: 'openai', capabilities: referenceVideoCapabilities },
  'seedance-video': { label: 'Seedance 协议视频', kind: 'video', protocol: 'openai', capabilities: referenceVideoCapabilities },
  'wan-video': { label: 'Wan 协议视频', kind: 'video', protocol: 'openai', capabilities: referenceVideoCapabilities },
  'kling-video': { label: 'Kling 协议视频', kind: 'video', protocol: 'openai', capabilities: videoCapabilities },
  'vidu-video': { label: 'Vidu 协议视频', kind: 'video', protocol: 'openai', capabilities: referenceVideoCapabilities },
  'minimax-video': { label: 'MiniMax 协议视频', kind: 'video', protocol: 'openai', capabilities: videoCapabilities },
  'grok-video': { label: 'Grok 协议视频', kind: 'video', protocol: 'openai', capabilities: referenceVideoCapabilities },
  'grok2api-video': { label: 'Grok2API 协议视频', kind: 'video', protocol: 'openai', capabilities: referenceVideoCapabilities },
  'openai-speech': { label: 'Speech 协议音频', kind: 'audio', protocol: 'openai', capabilities: [desktopAudioFeature] },
  'openai-chat-audio': { label: 'Chat Completions 协议音频', kind: 'audio', protocol: 'openai', capabilities: [desktopAudioFeature] },
};
