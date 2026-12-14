import sax from 'sax';
import { desktopError, MAX_IMAGE_BYTES } from './store.js';

const tags = new Set(('svg g title desc defs path circle ellipse rect line polygon polyline text tspan ' +
  'linearGradient radialGradient stop clipPath mask pattern marker symbol use image').split(' '));
const drawing = new Set('path circle ellipse rect line polygon polyline text image'.split(' '));
const filterTags = new Set(('filter feImage feColorMatrix feBlend feComposite feOffset feGaussianBlur ' +
  'feFlood feMerge feMergeNode').split(' '));
const scene = new Set([...drawing, 'g', 'svg', 'use']);
const styleProperties = new Set(('display visibility color fill fill-opacity fill-rule opacity stroke stroke-width ' +
  'stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-dasharray stroke-dashoffset ' +
  'clip-path clip-rule mask filter transform transform-origin transform-box vector-effect paint-order ' +
  'font-size font-family font-weight font-style text-anchor dominant-baseline stop-color stop-opacity ' +
  'isolation mix-blend-mode image-rendering').split(' '));
const svgNamespace = 'http://www.w3.org/2000/svg';
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const invalid = () => desktopError('渠道返回的 SVG 不是受支持的静态矢量图，或包含外链、脚本或无效位图层。', 'DESKTOP_SVG_INVALID', 415);

function jpegDimensions(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw invalid();
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset++] !== 0xff) break;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) break;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
      return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)];
    }
    offset += length;
  }
  throw invalid();
}

function rasterPixels(uri) {
  const match = /^data:image\/(png|jpeg);base64,([0-9A-Za-z+/=\r\n ]+)$/i.exec(uri);
  if (!match) throw invalid();
  const bytes = Buffer.from(match[2], 'base64');
  let width, height;
  if (match[1].toLowerCase() === 'png') {
    if (bytes.length < 33 || !bytes.subarray(0, 8).equals(pngSignature) || bytes.readUInt32BE(8) !== 13 ||
        bytes.toString('ascii', 12, 16) !== 'IHDR') throw invalid();
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
  } else {
    [width, height] = jpegDimensions(bytes);
  }
  if (!width || !height || width > 16384 || height > 16384 || width * height > 68_000_000) throw invalid();
  return width * height;
}

function safeAttribute(value) {
  const local = value.replace(/url\(\s*(['"]?)#[\w.-]+\1\s*\)/gi, '');
  return !/url\s*\(|(?:image|image-set|src|attr)\s*\(|@|\\|\/\*|(?:https?|file|javascript|data):/i.test(local);
}

function safeStyle(value) {
  return value.split(';').every(declaration => {
    if (!declaration.trim()) return true;
    const colon = declaration.indexOf(':');
    return colon > 0 && styleProperties.has(declaration.slice(0, colon).trim().toLowerCase()) &&
      safeAttribute(declaration.slice(colon + 1));
  });
}

// Use SAX only for validation and layer boundaries. Original exports are byte-for-byte intact.
export function validateSvg(bytes, { layerIndex, layered = false } = {}) {
  if (bytes.length > (layered ? MAX_IMAGE_BYTES : 8 * 1024 * 1024)) {
    throw desktopError(`SVG 超过 ${layered ? 48 : 8} MB。`, 'DESKTOP_SVG_SIZE', 413);
  }
  const parser = sax.parser(true, { strictEntities: true });
  const stack = [];
  let root, count = 0, shapes = 0, embeddedImages = 0, embeddedPixels = 0, filterElements = 0;
  let xml;
  const reject = () => { throw invalid(); };
  parser.ondoctype = parser.onsgmldeclaration = parser.onscript = parser.onerror = reject;
  parser.onprocessinginstruction = ({ name, body }) => {
    if (name !== 'xml' || count || (/encoding/i.test(body) && !/encoding\s*=\s*['"]utf-8['"]/i.test(body))) reject();
  };
  parser.onopentag = ({ name, attributes }) => {
    const parent = stack.at(-1);
    if (!parent && (name !== 'svg' || count || attributes.xmlns !== svgNamespace)) reject();
    if (!tags.has(name) && !(layered && filterTags.has(name))) reject();
    if (stack.length >= 64 || ++count > 100000 || (filterTags.has(name) && ++filterElements > 256)) reject();
    if (drawing.has(name)) shapes++;
    const raster = name === 'image' || name === 'feImage';
    if (raster && (!layered || (!attributes.href && !attributes['xlink:href']) || ++embeddedImages > 32)) reject();
    for (const [key, value] of Object.entries(attributes)) {
      if (key === 'xmlns' && value === svgNamespace) continue;
      if (key === 'xmlns:xlink' && value === 'http://www.w3.org/1999/xlink') continue;
      if (key === 'href' || key === 'xlink:href') {
        if (raster) {
          embeddedPixels += rasterPixels(value);
          if (embeddedPixels > 160_000_000) reject();
        } else if (!/^#[\w.-]+$/.test(value)) reject();
        continue;
      }
      if (/^(?:on|xmlns|src$)/i.test(key) || (key.includes(':') && key !== 'xml:space')) reject();
      if (key === 'style' ? !safeStyle(value) : !safeAttribute(value)) reject();
    }
    const current = { name, start: parser.startTagPosition - 1, label: String(attributes.id || '').slice(0, 80), children: [] };
    if (!parent) root = current;
    else if (scene.has(name) && (parent.name === 'svg' || parent.name === 'g')) parent.children.push(current);
    stack.push(current);
  };
  parser.onclosetag = () => { stack.pop().end = parser.position; };
  try {
    xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    parser.write(xml).close();
  } catch { throw invalid(); }
  if (stack.length || !shapes || !root) throw invalid();

  // Descend through a single wrapper so its transform, defs and canvas remain in each view.
  let layers = root.children;
  while (layers.length === 1 && layers[0].children.length) layers = layers[0].children;
  if (layers.length < 2 || layers.length > 64) layers = [];
  const labels = layers.map((item, index) => item.label || `图层 ${index + 1}`);
  if (layerIndex === undefined) return { layers: labels, embeddedImages };
  if (!Number.isInteger(layerIndex) || !layers[layerIndex]) throw desktopError('SVG 图层不存在。', 'DESKTOP_SVG_LAYER', 404);
  let end = 0;
  const parts = [];
  for (const [index, item] of layers.entries()) {
    if (index !== layerIndex) {
      parts.push(xml.slice(end, item.start));
      end = item.end;
    }
  }
  parts.push(xml.slice(end));
  return { layers: labels, embeddedImages, bytes: Buffer.from(parts.join('')) };
}
