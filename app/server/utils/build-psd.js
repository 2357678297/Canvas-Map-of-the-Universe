/**
 * PSD 组装工具
 * 基于 ag-psd 将多层 PNG 组装为 PSD 文件
 *
 * manifest 结构（自底向上）：
 *   Layer 1: 背景纹理（保持原样）
 *   Layer 2: 商品主图（去底优化）
 *   Layer 3: 标题文字（去底优化）
 *   Layer 4: 功能卖点（去底优化）
 */
import sharp from 'sharp';
import { writePsdBuffer } from 'ag-psd';

/**
 * 将单张 PNG buffer 转换为 ag-psd 所需的 imageData 格式
 * @param {Buffer} pngBuffer
 * @returns {Promise<{ width: number, height: number, data: Uint8ClampedArray }>}
 */
async function bufferToImageData(pngBuffer) {
  const { data, info } = await sharp(pngBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return {
    width: info.width,
    height: info.height,
    data: new Uint8ClampedArray(data),
  };
}

/**
 * 按 manifest 组装 PSD
 *
 * @param {object} opts
 * @param {number} opts.width  - 画布宽度
 * @param {number} opts.height - 画布高度
 * @param {Array<{ name: string, buffer: Buffer, top?: number, left?: number }>} opts.layers
 *        图层列表（按自底向上顺序）
 * @param {Array<{ name: string, children: Array }>} [opts.groups] - 可选空组
 * @returns {Promise<Buffer>} PSD file buffer
 */
export async function buildPsd(opts) {
  const { width, height, layers = [], groups = [] } = opts;

  // 将所有图层 buffer 转为 imageData
  const children = [];

  for (const layer of layers) {
    const imageData = await bufferToImageData(layer.buffer);
    children.push({
      name: layer.name || 'Unnamed Layer',
      opacity: 1,
      blendMode: 'normal',
      top: layer.top ?? 0,
      left: layer.left ?? 0,
      imageData,
    });
  }

  // 添加空组
  for (const group of groups) {
    children.push({
      name: group.name,
      opacity: 1,
      blendMode: 'normal',
      children: group.children || [],
    });
  }

  const psd = {
    width,
    height,
    channels: 4,
    bitsPerChannel: 8,
    colorMode: 3, // RGB
    children,
  };

  return writePsdBuffer(psd);
}

/**
 * 从 manifest JSON 组装 PSD
 * manifest 格式：
 * {
 *   canvas: { width, height },
 *   layers: [
 *     { name: "背景纹理", file: "layer_bg.png", remove_background: "none" },
 *     ...
 *   ],
 *   groups: [
 *     { name: "组名", children: [] }
 *   ]
 * }
 *
 * @param {object} manifest
 * @param {object} layerBuffers - { fileName: Buffer } 映射
 * @returns {Promise<Buffer>}
 */
export async function buildPsdFromManifest(manifest, layerBuffers) {
  const { canvas, layers = [], groups = [] } = manifest;

  const psdLayers = layers.map((layer) => {
    const buffer = layerBuffers[layer.file];
    if (!buffer) throw new Error(`Layer file not found: ${layer.file}`);
    return {
      name: layer.name,
      buffer,
      top: layer.top ?? 0,
      left: layer.left ?? 0,
    };
  });

  return buildPsd({
    width: canvas.width,
    height: canvas.height,
    layers: psdLayers,
    groups,
  });
}
