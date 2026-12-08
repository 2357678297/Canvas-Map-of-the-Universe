import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Router } from 'express'
import { MAX_ASSET_BYTES, desktopError } from '../service/store.js'
import { mapProjectAssets } from './conversations.mjs'
import { exportConversations, importConversations } from '../../shared/project-conversations.js'

const projectsPath = '/api/canvas/projects'
const assetsPath = '/api/desktop-studio/assets'
const safeId = /^[A-Za-z0-9_-]{1,120}$/
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const projectPath = id => projectsPath + '/' + encodeURIComponent(id)

export function createSyncRouter({ store, assets, platform, projects }) {
  const router = Router()
  const inflight = new Map()
  let stopped = false
  let retrying

  function retryable(error) {
    return [408, 429, 500, 502, 503, 504].includes(error.status || (error instanceof TypeError || ['TimeoutError', 'AbortError'].includes(error.name) ? 503 : 0))
  }

  async function owner() {
    const { connected, account } = await platform.status()
    if (!connected || !account?.id) throw desktopError('请先登录哇浪平台', 'PLATFORM_LOGIN_REQUIRED', 401)
    return account.id
  }

  async function cloud(path, { method = 'GET', data, accountId } = {}) {
    if (accountId !== await owner()) throw desktopError('平台账号已切换', 'PLATFORM_ACCOUNT_CHANGED', 409)
    const response = await platform.request(path, {
      method,
      expectedAccountId: accountId,
      ...(data === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
    })
    if (!response.ok) {
      const result = await response.json().catch(() => ({}))
      throw desktopError(result.error || '云项目服务暂不可用', result.code || 'DESKTOP_SYNC_FAILED', response.status)
    }
    return response
  }

  async function translate(document, direction, accountId) {
    const ids = new Set()
    mapProjectAssets(document, id => { ids.add(id); return id })
    const mapped = new Map()
    for (const id of ids) {
      const key = accountId + ':' + direction + ':' + id
      let destination = store.read('syncAsset', key)?.id
      if (destination && direction === 'pull' && !assets.get(destination)) destination = null
      if (!destination && direction === 'push') {
        const asset = assets.get(id)
        if (!asset) throw desktopError('项目引用的本机素材已丢失', 'DESKTOP_SYNC_ASSET_MISSING', 409)
        const base64 = (await readFile(assets.locate(asset).path)).toString('base64')
        const response = await cloud(assetsPath, { method: 'POST', data: { base64, mime: asset.mime, name: asset.name }, accountId })
        const uploaded = (await response.json()).item
        destination = uploaded?.assetId || uploaded?.id
        if (!safeId.test(destination || '')) throw desktopError('云端返回无效的素材标识', 'DESKTOP_SYNC_ASSET_MISSING', 502)
      }
      if (!destination) {
        const response = await cloud(assetsPath + '/' + id, { accountId })
        const chunks = []
        let size = 0
        for await (const chunk of response.body) {
          size += chunk.length
          if (size > MAX_ASSET_BYTES) throw desktopError('同步素材超过本机大小限制', 'DESKTOP_SYNC_ASSET_TOO_LARGE', 413)
          chunks.push(chunk)
        }
        const record = await assets.save({ bytes: Buffer.concat(chunks), mime: response.headers.get('content-type'), source: 'cloud-sync' })
        destination = record.id
      }
      store.write('syncAsset', key, { id: destination })
      store.write('syncAsset', accountId + ':' + (direction === 'push' ? 'pull' : 'push') + ':' + destination, { id })
      mapped.set(id, destination)
    }
    return mapProjectAssets(document, id => mapped.get(id))
  }

  async function localState(id) {
    const project = await projects.get(id)
    if (!project) throw desktopError('本机项目不存在', 'DESKTOP_SYNC_PROJECT_MISSING', 404)
    const chat = store.chat(id)
    const document = { ...project.document, desktopConversations: exportConversations(chat, id) }
    return { project, chat, document, fingerprint: digest({ name: project.name, document }) }
  }

  async function fetchProject(id, accountId) {
    return (await (await cloud(projectPath(id), { accountId })).json()).project
  }

  function syncRecord(id, accountId) {
    const record = store.read('syncProject', accountId + ':' + id) || store.read('syncProject', id)
    return record?.accountId === accountId ? record : null
  }

  function mark(localId, remote, accountId, fingerprint) {
    return store.write('syncProject', accountId + ':' + localId, {
      cloudId: remote.id, cloudRevision: remote.revision, cloudUpdatedAt: remote.updatedAt, accountId, fingerprint, enabled: true, updatedAt: Date.now(),
    })
  }

  async function applyCloud(local, remote, accountId, conflict) {
    const { desktopConversations, ...document } = await translate(remote.document, 'pull', accountId)
    if (await owner() !== accountId) throw desktopError('平台账号已切换', 'PLATFORM_ACCOUNT_CHANGED', 409)
    const current = local && await localState(local.project.id)
    if (current && current.fingerprint !== local.fingerprint) conflict = true
    let conflictId
    if (conflict && current) {
      const copy = await projects.create({ name: (current.project.name.slice(0, 86) + '（本机冲突副本）'), document: current.project.document })
      store.saveChat(copy.id, current.chat)
      conflictId = copy.id
    }
    const project = current
      ? await projects.replace(current.project.id, { name: remote.name, revision: current.project.revision, updatedAt: current.project.updatedAt, document })
      : await projects.create({ name: remote.name, document })
    const existingChat = current && store.chat(project.id)
    if (existingChat && digest(existingChat) !== digest(current.chat) && !conflictId) {
      const copy = await projects.create({ name: current.project.name.slice(0, 86) + '（本机冲突副本）', document: current.project.document })
      store.saveChat(copy.id, existingChat)
      conflictId = copy.id
    }
    const remoteChat = desktopConversations === undefined && current ? existingChat : importConversations(desktopConversations, assets.get)
    store.saveChat(project.id, remoteChat)
    mark(project.id, remote, accountId, (await localState(project.id)).fingerprint)
    return { projectId: project.id, status: conflictId ? 'conflict' : 'synced', conflictId }
  }

  async function run(id, mode, accountId, { background = false } = {}) {
    const saved = syncRecord(id, accountId)
    const queueKey = accountId + ':' + id
    if (mode === 'disable') {
      if (saved) store.write('syncProject', queueKey, { ...saved, enabled: false })
      store.remove('syncQueue', queueKey)
      return { projectId: id, status: 'disabled' }
    }
    const local = await localState(id)
    if (!saved) {
      if (mode !== 'enable') throw desktopError('请先开启此项目的同步', 'DESKTOP_SYNC_DISABLED', 409)
      const document = await translate(local.document, 'push', accountId)
      let syncKey = store.read('syncCreateKey', accountId + ':' + id)?.key
      if (!syncKey) {
        syncKey = randomUUID()
        store.write('syncCreateKey', accountId + ':' + id, { key: syncKey })
      }
      const response = await cloud(projectsPath, { method: 'POST', data: { name: local.project.name, document, recoveryKey: syncKey }, accountId })
      const { project } = await response.json()
      mark(id, project, accountId, local.fingerprint)
      return { projectId: id, status: 'synced' }
    }
    if (!saved.enabled && mode !== 'enable') throw desktopError('此项目的同步已关闭', 'DESKTOP_SYNC_DISABLED', 409)
    const remote = await fetchProject(saved.cloudId, accountId)
    const localChanged = local.fingerprint !== saved.fingerprint
    const remoteChanged = remote.revision !== saved.cloudRevision || remote.updatedAt !== saved.cloudUpdatedAt
    if (remoteChanged) return background ? { status: 'needs-pull' } : applyCloud(local, remote, accountId, localChanged)
    if (!localChanged) {
      mark(id, remote, accountId, local.fingerprint)
      return { projectId: id, status: 'synced' }
    }
    const document = await translate(local.document, 'push', accountId)
    try {
      const updated = await cloud(projectPath(saved.cloudId) + '/document', {
        method: 'PUT', data: { name: local.project.name, revision: remote.revision, updatedAt: remote.updatedAt, document }, accountId,
      })
      mark(id, (await updated.json()).project, accountId, local.fingerprint)
      return { projectId: id, status: 'synced' }
    } catch (error) {
      if (error.code !== 'REVISION_CONFLICT') throw error
      return background ? { status: 'needs-pull' } : applyCloud(local, await fetchProject(saved.cloudId, accountId), accountId, true)
    }
  }

  function enqueue(key, operation) {
    const result = (inflight.get(key) || Promise.resolve()).catch(() => {}).then(operation)
    inflight.set(key, result)
    return result.finally(() => { if (inflight.get(key) === result) inflight.delete(key) })
  }

  async function retryQueued() {
    const accountId = await owner().catch(() => '')
    if (!accountId || stopped) return
    for (const item of store.list('syncQueue')) {
      if (stopped || !item.id || item.accountId !== accountId || item.attention) continue
      const key = accountId + ':' + item.id
      await enqueue(key, async () => {
        if (stopped || store.read('syncQueue', key)?.queuedAt !== item.queuedAt) return
        try {
          const result = await run(item.id, item.mode, accountId, { background: true })
          if (result.status === 'needs-pull') store.write('syncQueue', key, { ...item, attention: true })
          else store.remove('syncQueue', key)
        } catch (error) {
          if (error.code === 'DESKTOP_SYNC_PROJECT_MISSING') store.remove('syncQueue', key)
          else if (!retryable(error)) store.write('syncQueue', key, { ...item, attention: true })
        }
      })
    }
  }
  function retry() {
    if (!stopped && !retrying) retrying = retryQueued().catch(() => {}).finally(() => { retrying = undefined })
    return retrying
  }
  const timer = setInterval(retry, 30_000)
  timer.unref()

  router.get('/projects', async (_req, res) => {
    res.json(await (await cloud(projectsPath, { accountId: await owner() })).json())
  })
  router.post('/open', async (req, res) => {
    const cloudId = req.body?.cloudId
    if (!safeId.test(cloudId || '')) throw desktopError('云项目标识无效')
    const accountId = await owner()
    res.json(await enqueue(accountId + ':' + cloudId, async () => {
      const existing = (await projects.list()).find(project => syncRecord(project.id, accountId)?.cloudId === cloudId)
      if (existing) return enqueue(accountId + ':' + existing.id, () => run(existing.id, 'enable', accountId))
      let remote = await fetchProject(cloudId, accountId)
      if (!Array.isArray(remote.document?.desktopConversations)) {
        try {
          const response = await cloud(projectPath(cloudId) + '/document', {
            method: 'PUT', accountId, data: { revision: remote.revision, updatedAt: remote.updatedAt, document: { ...remote.document, desktopConversations: [] } },
          })
          remote = (await response.json()).project
        } catch (error) {
          if (error.code !== 'REVISION_CONFLICT') throw error
          remote = await fetchProject(cloudId, accountId)
        }
      }
      return applyCloud(null, remote, accountId, false)
    }))
  })
  router.get('/:id', async (req, res) => {
    const accountId = await owner()
    const record = syncRecord(req.params.id, accountId)
    const queued = store.read('syncQueue', accountId + ':' + req.params.id)
    res.json({ enabled: record?.enabled || false, cloudId: record?.cloudId, updatedAt: record?.updatedAt, pending: queued?.mode || null, attention: queued?.attention || false })
  })
  router.post('/:id', async (req, res) => {
    const { mode } = req.body || {}
    if (!['enable', 'sync', 'disable'].includes(mode)) throw desktopError('同步操作无效')
    const accountId = await owner()
    res.json(await enqueue(accountId + ':' + req.params.id, async () => {
      const key = accountId + ':' + req.params.id
      try {
        const result = await run(req.params.id, mode, accountId)
        store.remove('syncQueue', key)
        return result
      } catch (error) {
        if (mode === 'disable' || !retryable(error)) throw error
        store.write('syncQueue', key, { mode, accountId, id: req.params.id, queuedAt: Date.now() })
        return { projectId: req.params.id, status: 'queued' }
      }
    }))
  })
  return { router, retry, async close() { stopped = true; clearInterval(timer); await retrying } }
}
