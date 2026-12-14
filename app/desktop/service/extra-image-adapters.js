import { imageReturnSource, limitedResponse, parseCustomMediaResult } from '../../server/services/custom-api-media.js';
import { OPENAI_FIXED_IMAGE_SIZES } from '../../shared/image-size-presets.js';
import { imageBackgroundMode, resolveImageOutputFields } from '../../shared/image-output-fields.js';
import { desktopError } from './store.js';

const EXTRA = new Set(['openai-responses-image', 'agnes-image', 'grok-image']);
export const isExtraImageAdapter = id => EXTRA.has(id);

export async function generateExtraImage(id, { model, prompt, parameters, imageUrls, request, transport = 'auto' }) {
  const { ratio, count, resolution, quality, background } = parameters;
  const backgroundFields = imageBackgroundMode(id, model) && ['transparent', 'opaque'].includes(background)
    ? resolveImageOutputFields('openai-images', { background }).fields : {};
  let path, body;
  if (id === 'openai-responses-image') {
    if (count !== 1) throw desktopError('Responses 生图模板每次生成一张，请将数量设为 1。');
    path = '/v1/responses';
    body = {
      model, input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }, ...imageUrls.map(image_url => ({ type: 'input_image', image_url }))] }],
      tools: [{ type: 'image_generation', ...backgroundFields, ...(OPENAI_FIXED_IMAGE_SIZES[ratio] ? { size: OPENAI_FIXED_IMAGE_SIZES[ratio] } : {}), ...(quality ? { quality } : {}) }],
      tool_choice: { type: 'image_generation' },
    };
  } else if (id === 'agnes-image') {
    path = '/v1/images/generations';
    body = { model, prompt, ...backgroundFields, size: resolution, ...(ratio !== 'auto' ? { ratio } : {}), ...(count > 1 ? { n: count } : {}),
      ...(imageUrls.length ? { extra_body: { image: imageUrls, response_format: transport === 'url' ? 'url' : 'b64_json' } } : { return_base64: transport !== 'url' }) };
  } else if (id === 'grok-image') {
    if (imageUrls.length > 5) throw desktopError('Grok 生图模板最多支持 5 张参考图。');
    path = imageUrls.length ? '/v1/images/edits' : '/v1/images/generations';
    const images = imageUrls.map(url => ({ type: 'image_url', url }));
    body = { model, prompt, n: count, ...(ratio !== 'auto' ? { aspect_ratio: ratio } : {}),
      ...(transport === 'auto' ? {} : { response_format: transport === 'url' ? 'url' : 'b64_json' }),
      ...(quality === 'low' || quality === 'medium' ? { quality } : {}),
      ...(images.length === 1 ? { image: images[0] } : images.length ? { images } : {}) };
  } else throw desktopError('未知的图片调用方式。');
  const response = await request(path, { method: 'POST', body: JSON.stringify(body) });
  const payload = JSON.parse(await limitedResponse(response, 128 * 1024 * 1024));
  if (id !== 'openai-responses-image') return parseCustomMediaResult(payload, 'image', { svg: true, transport });
  const outputs = Array.isArray(payload.output) ? payload.output : [];
  const urls = outputs.filter(row => row?.type === 'image_generation_call')
    .map(row => imageReturnSource({ ...row, b64_json: row.result || row.b64_json }, transport)).filter(Boolean);
  if (!urls.length) throw desktopError('Responses 未返回图片，请检查模型是否支持 image_generation 工具。', 'DESKTOP_IMAGE_MISSING', 502);
  return { status: 'completed', urls: urls.slice(0, 4) };
}
