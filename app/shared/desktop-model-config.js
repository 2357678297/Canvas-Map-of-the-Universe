export const desktopFeatureLabels = {
  agent: '浪浪对话', vision: '看图与图片描述', 'text-to-image': '文生图', 'image-to-image': '整图编辑',
  'masked-edit': '局部编辑', 'image-compose': '多图融合', 'text-to-video': '文生视频',
  'image-to-video': '图生视频', 'reference-to-video': '参考媒体生视频',
};

export const desktopListFormats = [
  { value: 'openai', label: '/v1/models', description: 'OpenAI 兼容' },
  { value: 'anthropic', label: '/v1/models · Anthropic', description: 'Anthropic 原生' },
  { value: 'gemini', label: '/v1beta/models', description: 'Gemini 原生' },
];

export const desktopAdapters = {
  'chat_completions': { label: 'Chat Completions', kind: 'text', protocol: 'openai', capabilities: ['agent', 'vision'] },
  responses: { label: 'Responses', kind: 'text', protocol: 'openai', capabilities: ['agent', 'vision'] },
  messages: { label: 'Anthropic Messages', kind: 'text', protocol: 'anthropic', capabilities: ['agent', 'vision'] },
  generate_content: { label: 'Gemini GenerateContent', kind: 'text', protocol: 'gemini', capabilities: ['agent', 'vision'] },
  'openai-images': { label: 'Images 协议生图', kind: 'image', protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'masked-edit', 'image-compose'] },
  'openai-chat': { label: 'Chat Completions 生图', kind: 'image', protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'gemini-image': { label: 'Gemini 协议生图', kind: 'image', protocol: 'gemini', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'openai-responses-image': { label: 'Responses 协议生图', kind: 'image', protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'agnes-image': { label: 'Agnes 协议生图', kind: 'image', protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'grok-image': { label: 'Grok 协议生图', kind: 'image', protocol: 'openai', capabilities: ['text-to-image', 'image-to-image', 'image-compose'] },
  'openai-videos': { label: 'Videos 协议生视频', kind: 'video', protocol: 'openai', capabilities: ['text-to-video', 'image-to-video'] },
  'gemini-video': { label: 'Gemini 原生生视频', kind: 'video', protocol: 'gemini', capabilities: ['text-to-video', 'image-to-video', 'reference-to-video'] },
};
