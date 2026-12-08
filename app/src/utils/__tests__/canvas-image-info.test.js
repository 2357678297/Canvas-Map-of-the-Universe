import { describe, expect, it } from 'vitest'
import { canvasImageInfo, imageInfoRows } from '../canvas-image-info.js'

const privateFields = {
  id: 'private-node-id',
  _imageId: 'private-image-id',
  _filename: 'private-client-name.png',
  _storagePath: 'C:/private/folder',
  url: 'https://example.invalid/private?signature=hidden',
  modelId: 'private-custom-model',
  prompt: 'private prompt',
  apiKey: 'private-key',
  exif: { author: 'private-artist' },
}

describe('canvas image information', () => {
  it('uses the original dimensions and exports only explicitly public image and generation fields', () => {
    const card = {
      ...privateFields,
      _pixelW: 800, _pixelH: 600, cw: 280, ch: 200,
      generationParams: { request: {
        ...privateFields, ratio: '4:3', resolution: '4K', quality: 'high',
        background: 'transparent', outputFormat: 'png', referenceImages: [privateFields],
      } },
    }
    const report = canvasImageInfo(card, {
      ...privateFields, width: 4096, height: 3072, mime: 'image/png', sizeBytes: 126789, source: 'generated',
    })
    expect(report).toEqual({
      image: { width: 4096, height: 3072, aspectRatio: '4:3', sizeBasis: 'original', mime: 'image/png', sizeBytes: 126789, source: 'generated' },
      generation: { ratio: '4:3', resolution: '4K', quality: 'high', background: 'transparent', outputFormat: 'png' },
    })
    expect(JSON.stringify(report)).not.toContain('private')
    expect(imageInfoRows(report).picture).toContainEqual(['原图尺寸', '4096 × 3072 px'])
    expect(imageInfoRows(report).parameters).toContainEqual(['画质', '高'])
  })

  it('rejects arbitrary strings in public slots and preserves only known fallback dimensions', () => {
    const report = canvasImageInfo({
      ...privateFields, _pixelW: 300, _pixelH: 200, _mime: 'image/webp', _source: privateFields.id,
      generationParams: { request: { ratio: privateFields.url, resolution: privateFields.id, quality: privateFields.apiKey, background: '__proto__', outputFormat: privateFields._filename } },
    }, { ...privateFields, width: '123', height: 999, mime: privateFields._filename, sizeBytes: -1, source: 'constructor' })
    expect(report).toEqual({ image: { width: 300, height: 200, aspectRatio: '3:2', sizeBasis: 'canvas', mime: 'image/webp', source: 'generated' } })
    expect(imageInfoRows(report).picture).toContainEqual(['画布图片尺寸', '300 × 200 px'])
    expect(canvasImageInfo({ cw: 400, ch: 300 })).toEqual({ image: {} })
  })

  it('reads legacy requests and avoids treating uploaded or tool images as generated settings', () => {
    expect(canvasImageInfo({ _req: { modelId: 'old-model', ratio: '16:9', resolution: '2K' } })).toEqual({ image: { source: 'generated' }, generation: { ratio: '16:9', resolution: '2K' } })
    expect(canvasImageInfo({ _source: 'upload', _req: { prompt: '', ratio: '1:1', imageUrl: privateFields.url } })).toEqual({ image: { source: 'upload' } })
    expect(canvasImageInfo({ _fromTool: true, _req: { modelId: 'old-model', ratio: '1:1' } })).toEqual({ image: { source: 'tool' } })
  })
})
