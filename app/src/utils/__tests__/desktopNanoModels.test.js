import { describe, expect, it } from 'vitest'
import { isNanoImageModel } from '../../../shared/desktop-model-config.js'

describe('Nano 生图模型默认协议识别', () => {
  it('识别 Nano Banana 系列、分辨率变体和原生 Gemini 生图名称', () => {
    for (const id of ['nano-banana', 'Nano-Banana-2', 'nano-banana-pro-4k-vip', 'poyo-nano-banana-2', 'Nano Banana Pro', 'nanobanana3', 'nano_banana_2.1', 'nano2', 'gemini-2.5-flash-image', 'gemini-3-pro-image-preview', 'gemini-3.1-flash-image-preview']) {
      expect(isNanoImageModel(id), id).toBe(true)
    }
  })
  it('不影响 GPT Nano、普通 Gemini 文本和其他图片模型', () => {
    for (const id of ['gpt-5-nano', 'gpt-4.1-nano', 'gemini-2.5-flash', 'gemini-3-pro', 'gpt-image-1', 'flux', 'nanochat', null]) {
      expect(isNanoImageModel(id), id).toBe(false)
    }
  })
})
