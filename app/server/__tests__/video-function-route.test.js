import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createFunctionRouteService } from '../services/function-route-service.js'
import { availableVideoGenerateModels } from '../../src/utils/canvas-video-workflow.js'

const directories = []
afterEach(() => directories.splice(0).forEach(directory => fs.rmSync(directory, { recursive: true, force: true })))

function fixture() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-function-route-'))
  directories.push(dataDir)
  const models = {
    'text-video': { role: 'video-generate', active: true },
    'image-video': { role: 'video-generate', active: true },
    'dead-video': { role: 'video-generate', active: true },
    'image-model': { role: 'generate', active: true },
  }
  const previewRoute = (modelId, request = {}) => {
    const ready = modelId === 'text-video' && request.operation === 'text-to-video'
      || modelId === 'image-video' && request.operation === 'image-to-video' && request.referenceImageCount === 1
    return { candidates: ready ? [{ model: modelId, endpoint: 'https://video.fixture.test' }] : [], skipped: ready ? [] : [{ reason: 'request_constraints_mismatch' }] }
  }
  return { models, service: createFunctionRouteService({ dataDir, getModelStore: () => models, previewRoute }) }
}

function captureError(action) {
  try { action() } catch (error) { return error }
  throw new Error('Expected action to fail')
}

describe('video function routing', () => {
  it('lists every routed video mode, persists the selected pool and validates the real request mode', () => {
    const { models, service } = fixture()
    const route = service.describe('video-generate')
    expect(route.options.filter(option => option.eligible && option.routeReady).map(option => option.id).sort()).toEqual(['image-video', 'text-video'])
    expect(route.options.find(option => option.id === 'image-model')).toMatchObject({ eligible: false })

    service.set('video-generate', { modelIds: ['text-video', 'image-video'], defaultModelId: 'text-video' }, 'admin')
    expect(service.resolveRequest('video-generate', 'text-video', 0, { operation: 'text-to-video' })).toBe('text-video')
    expect(service.resolveRequest('video-generate', 'image-video', 1, { operation: 'image-to-video' })).toBe('image-video')
    expect(captureError(() => service.resolveRequest('video-generate', 'image-video', 0, { operation: 'text-to-video' }))).toMatchObject({ code: 'VIDEO_REQUEST_UNSUPPORTED' })

    service.set('video-generate', { modelIds: ['image-video'], defaultModelId: 'image-video' }, 'admin')
    expect(captureError(() => service.resolveRequest('video-generate', 'text-video', 0, { operation: 'text-to-video' }))).toMatchObject({ code: 'VIDEO_MODEL_NOT_SELECTED' })
    expect(availableVideoGenerateModels(Object.entries(models).map(([id, model]) => ({ id, ...model })), { options: [{ id: 'image-video' }] }).map(model => model.id)).toEqual(['image-video'])
  })
})
