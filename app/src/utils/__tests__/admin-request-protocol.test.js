import { expect, it } from 'vitest'
import { selectRequestProtocol } from '../admin-request-protocol.js'

it('switches protocol atomically without carrying an old adapter, endpoint or template', () => {
  const existing = { upstreamModel: 'fixture-image', capabilityProfileId: 'image-generation', protocolPresetId: 'gemini-images', adapterId: 'google.gemini-image', requestPath: '/v1beta/models/$model:generateContent', requestTemplate: { body: { contents: '$contents' } }, responseTemplate: { path: 'candidates' }, capabilitySpec: { operations: ['text-to-image'] } }
  const next = selectRequestProtocol(existing, 'openai-images')
  expect(next).toEqual({ ...existing, protocolPresetId: 'openai-images', adapterId: '', requestPath: '', requestTemplate: null, responseTemplate: null })
  expect(existing.requestPath).toContain('generateContent')
})

it('can restore inherited protocol defaults while keeping model and capability fields', () => {
  expect(selectRequestProtocol({ upstreamModel: 'fixture', requestPath: '/old/path', adapterId: 'legacy' }, '')).toEqual({ upstreamModel: 'fixture', protocolPresetId: '', adapterId: '', requestPath: '', requestTemplate: null, responseTemplate: null })
})
