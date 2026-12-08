import { desktopAdapters } from './desktop-model-config.js';

export const callKinds = { image: '生图', video: '视频', text: '文本', audio: '音频' };
export const callBundleFormat = 'walangx-call-scripts';
export const maxCallScriptChars = 24_000;
export const maxCallBundleBytes = 8 * 1024 * 1024;

export const callScriptHelp = `/**
 * 工作台调用 main(params)，无需手动调用。脚本只在绑定模型实际调用时运行。
 * 脚本在独立环境内执行，没有文件、浏览器或 Node.js 权限。
 * 不要在源码中填写 API Key；请求使用当前 Key 分组的密钥，由工作台管理。
 *
 * @param {object} params 本次调用的参数
 * @param {'image'|'video'|'text'} params.capability 当前用途
 * @param {string} params.feature 工作台功能，例如 text-to-image、image-compose
 * @param {string} params.model 上游模型名称，不含渠道前缀
 * @param {string} params.prompt 本次提示词；对话时也可读取 messages
 * @param {string[]} params.images 本次选用的参考图（data URL）
 * @param {object[]} params.messages 对话消息，含系统消息和图片内容
 * @param {string} [params.taskId] 视频查询阶段的上游任务编号
 * @param {object} params.options 当前比例、分辨率、质量和数量等
 * @param {string} [params.options.ratio] 图片或视频比例，例如 16:9 或 auto
 * @param {string} [params.options.resolution] 分辨率，例如 1K 或 720p
 * @param {number} [params.options.count] 生成数量
 * @param {number} [params.options.duration] 视频秒数
 * @param {object} params.utils 受限的工作台调用工具
 * @param {Function} params.utils.request 发送 JSON 并返回 JSON；入参 {method, path, body}
 *   path 必须以 / 开头并位于当前配置的服务内；只能使用 GET 或 POST，不能传请求头。
 * @param {Function} params.utils.runBuiltin 调用一次原模板，保留鉴权和素材处理。
 *   可传 {prompt, options}；视频查询只允许调用原模板或使用 taskId 查询。
 *
 * 生图可返回图片 URL/data URL、数组、{urls} 或 {data:[{url,b64_json}]}。
 * 外部素材 URL 必须由当前渠道返回，不能任意拼接其他域名的下载地址。
 * 对话可返回字符串或 {content}。视频可返回 {status, urls, upstreamTaskId}。
 */`;

const delegateCode = note => `${callScriptHelp}\n\nasync function main(params) {\n  const { prompt, utils } = params;\n  // ${note}\n  return await utils.runBuiltin({ prompt });\n}\n`;

const geminiCode = `${callScriptHelp}\n\nasync function main(params) {\n  const { model, prompt, images, options, utils } = params;\n  if (options.count !== 1) throw new Error('Gemini 图片模板每次生成一张。');\n  const parts = [\n    { text: prompt },\n    ...images.map((image) => {\n      const [header, data] = image.split(',');\n      return { inlineData: { mimeType: header.slice(5, -7), data } };\n    }),\n  ];\n  const imageConfig = { imageSize: options.resolution };\n  if (options.ratio !== 'auto') imageConfig.aspectRatio = options.ratio;\n  const result = await utils.request({\n    method: 'POST',\n    path: '/v1beta/models/' + encodeURIComponent(model) + ':generateContent',\n    body: {\n      contents: [{ role: 'user', parts }],\n      generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig },\n    },\n  });\n  return (result.candidates || []).flatMap(({ content }) =>\n    (content?.parts || []).filter(({ inlineData }) => inlineData?.data)\n      .map(({ inlineData }) => 'data:' + inlineData.mimeType + ';base64,' + inlineData.data),\n  );\n}\n`;

const template = (id, icon, description, note, { code, name } = {}) => ({
  id, baseAdapter: id, icon, kind: desktopAdapters[id].kind, source: 'builtin',
  name: name || desktopAdapters[id].label, description, code: code || delegateCode(note),
});

export const builtInCallTemplates = [
  template('openai-images', 'openai', '生图：POST /v1/images/generations\n编辑：POST /v1/images/edits', '原模板会按参考图及选区切换生成或 multipart 编辑。'),
  template('openai-chat', 'openai', 'POST /v1/chat/completions\n需支持聊天生图。', '原模板通过 Chat Completions 提交提示词与参考图。', { name: 'Chat Completions 协议生图' }),
  template('openai-responses-image', 'openai', 'POST /v1/responses\n需支持 image_generation 工具。', '原模板提交 image_generation 工具并读取生成结果。'),
  template('gemini-image', 'gemini', 'POST /v1beta/models/{model}:generateContent', '', { code: geminiCode }),
  template('agnes-image', 'agnes', '生图 / 参考图：POST\n/v1/images/generations', '原模板通过 Agnes Images 协议附带选用的参考图。'),
  template('grok-image', 'grok', '生图：POST /v1/images/generations\n编辑：POST /v1/images/edits\n支持单图、多图参考；质量选自动、低或中。', '原模板按参考图数量构造 Grok Images 请求。'),
  template('openai-videos', 'openai', '创建：POST /v1/videos\n进度：GET /v1/videos/{task_id}', '保留视频上传、进度查询及文件下载。'),
  template('gemini-video', 'gemini', '创建：POST /v1beta/models/{model}:predictLongRunning\n进度：GET /v1beta/{task_id}', '保留 Gemini 视频创建和进度查询。'),
  template('chat_completions', 'openai', 'POST /v1/chat/completions\n支持文本对话和图片输入。', '原模板保留消息和 Agent 工具上下文。'),
  template('responses', 'openai', 'POST /v1/responses\n支持文本和图片输入。', '原模板保留消息和 Agent 工具上下文。'),
  template('messages', 'anthropic', 'POST /v1/messages\n按 Anthropic 消息协议调用。', '原模板会拆出系统消息。'),
  template('generate_content', 'gemini', 'POST /v1beta/models/{model}:generateContent\n按 Gemini 内容协议调用。', '原模板会转换消息和参考图。'),
];

export function makeCallScriptDocument(scripts) {
  return {
    format: callBundleFormat,
    version: 1,
    scripts: scripts.map(({ id, name, kind, description, baseAdapter, code }) => ({ id, name, kind, description, baseAdapter, code })),
  };
}
