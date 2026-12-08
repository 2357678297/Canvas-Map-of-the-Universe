import { IMAGE_QUALITY_LABELS, QUALITY_KEY_ORDER } from '../../shared/image-quality-pricing.js'
import { IMAGE_RESOLUTION_TIERS } from '../../shared/image-resolution-tier.js'
import { ratioLabelFromPixels } from './canvasAspectRatio.js'

const mimeTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp', 'image/heif', 'image/heic', 'image/svg+xml']
const sources = { upload: '上传图片', import: '导入素材', generated: '生成结果', tool: '画布工具' }
const backgrounds = { auto: '自动', opaque: '不透明', transparent: '透明' }
const positiveInteger = value => Number.isSafeInteger(value) && value > 0
const isSource = value => typeof value === 'string' && Object.hasOwn(sources, value)

/** Build a shareable report from known values, without copying the node or request. */
export function canvasImageInfo(card, original) {
  const image = {}
  const hasOriginalDimensions = positiveInteger(original?.width) && positiveInteger(original?.height)
  const width = hasOriginalDimensions ? original.width : card?._pixelW
  const height = hasOriginalDimensions ? original.height : card?._pixelH
  if (positiveInteger(width) && positiveInteger(height)) {
    image.width = width
    image.height = height
    image.aspectRatio = ratioLabelFromPixels(width, height)
    image.sizeBasis = hasOriginalDimensions ? 'original' : 'canvas'
  }
  const mime = mimeTypes.includes(original?.mime) ? original.mime : card?._mime
  if (mimeTypes.includes(mime)) image.mime = mime
  if (positiveInteger(original?.sizeBytes)) image.sizeBytes = original.sizeBytes

  const snapshot = card?.generationParams?.request
  const legacyRequest = card?._req?.modelId || card?.provenance?.modelId ? card?._req || card?.provenance?.params : null
  const request = snapshot || legacyRequest
  const source = isSource(original?.source) ? original.source : card?._source
  if (card?._fromTool) image.source = 'tool'
  else if (isSource(source)) image.source = source
  else if (request) image.source = 'generated'

  const generation = {}
  if (request && !card?._fromTool) {
    if (typeof request.ratio === 'string' && /^(?:auto|[1-9]\d{0,2}:[1-9]\d{0,2})$/.test(request.ratio)) generation.ratio = request.ratio
    if (IMAGE_RESOLUTION_TIERS.includes(request.resolution)) generation.resolution = request.resolution
    if (QUALITY_KEY_ORDER.includes(request.quality)) generation.quality = request.quality
    if (typeof request.background === 'string' && Object.hasOwn(backgrounds, request.background)) generation.background = request.background
    if (['png', 'jpeg', 'jpg', 'webp'].includes(request.outputFormat)) generation.outputFormat = request.outputFormat
  }
  return Object.keys(generation).length ? { image, generation } : { image }
}

export function imageInfoRows({ image, generation }) {
  const picture = [
    [image.sizeBasis === 'canvas' ? '画布图片尺寸' : '原图尺寸', image.width && `${image.width} × ${image.height} px`],
    ['宽高比', image.aspectRatio],
    ['格式', image.mime?.slice(6).replace('+xml', '').toUpperCase()],
    ['文件大小', image.sizeBytes && `${image.sizeBytes.toLocaleString('zh-CN')} 字节`],
    ['来源', sources[image.source]],
  ]
  const parameters = generation ? [
    ['设置比例', generation.ratio === 'auto' ? '自动' : generation.ratio],
    ['分辨率档位', generation.resolution],
    ['画质', IMAGE_QUALITY_LABELS[generation.quality]],
    ['背景', backgrounds[generation.background]],
    ['输出格式', generation.outputFormat?.toUpperCase()],
  ] : []
  return { picture: picture.filter(([, value]) => value), parameters: parameters.filter(([, value]) => value) }
}
