import { describe, it, expect } from 'vitest'
import { buildGenerationRequestForModel } from '../utils/model-request-adapters.js'

describe('渠道模型 ID 是实际请求的模型 ID', () => {
  it('VelAPI 模型名称、大小写及显式后缀不随分辨率改变', () => {
    for (const model of ['Nano-Banana-2', 'Nano-Banana-pro', 'nano-banana-2-2k', 'Nano-Banana-pro-4k']) {
      for (const resolution of ['1K', '2K', '4K']) {
        const request = buildGenerationRequestForModel('velapi-images', { prompt: 'fixture', resolution, ratio: '1:1', count: 1 }, { endpoint: 'https://fixture.invalid', model, apiKey: 'fixture' })
        expect(request.body.model).toBe(model)
        expect(request.body.messages).toBeDefined()
      }
    }
  })
  it('普通 OpenAI 图片请求同样保留显式模型 ID', () => {
    const request = buildGenerationRequestForModel('openai.gpt-image', { prompt: 'fixture', resolution: '4K', ratio: '1:1' }, { endpoint: 'https://fixture.invalid', model: 'Custom-Image-Exact', apiKey: 'fixture' })
    expect(request.body.model).toBe('Custom-Image-Exact')
  })
  it('Gemini 原生使用配置模型路径，不继承旧 SKU', () => {
    const request = buildGenerationRequestForModel('google.gemini-image', { prompt: 'fixture', resolution: '2K', ratio: '1:1' }, { endpoint: 'https://fixture.invalid', model: 'Nano-Banana-2', apiKey: 'fixture' })
    expect(request.url).toContain('/models/Nano-Banana-2:generateContent')
    expect(request.body.generationConfig.imageConfig.imageSize).toBe('2K')
  })
})
