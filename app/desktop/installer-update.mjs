import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export const repository = 'Ruoaowin/Canvas-Map-of-the-Universe'
const repositoryId = 1482268028
const api = `https://api.github.com/repositories/${repositoryId}/releases`
const site = 'https://walangx.cn'
export const latestEndpoint = `${site}/api/desktop-studio/update/latest`
export const manualDownload = `${site}/downloads/studio/windows-x64`
export const githubEndpoint = `${api}/latest`
const versionPattern = /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/
const allowedCdn = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com'])
const headers = { 'User-Agent': 'walangx-studio-updater', Accept: 'application/octet-stream', 'Accept-Encoding': 'identity' }
const maximumSize = 1024 * 1024 * 1024

export function newer(version, current) {
  if (!versionPattern.test(version) || !versionPattern.test(current)) return false
  const before = current.split('.').map(Number)
  const result = version.split('.').map((v, index) => Number(v) - before[index]).find(n => n !== 0)
  return result > 0
}

// Only the canonical API can supply a runnable artifact. IPC carries a version, never a URL or filename.
export function releaseInfo(release, current, installed) {
  const version = String(release?.tag_name || '').replace(/^v/, '')
  if (release?.draft || release?.prerelease || !versionPattern.test(version)) throw new Error('未取得有效的正式版本')
  const url = `https://github.com/${repository}/releases/tag/v${version}`
  const name = `WalangxStudio-Setup-${version}-x64.exe`
  const matches = Array.isArray(release.assets) ? release.assets.filter(a => a?.name === name) : []
  const asset = matches.length === 1 ? matches[0] : null
  const browserUrl = `https://github.com/${repository}/releases/download/v${version}/${name}`
  const valid = installed && newer(version, current) && release.tag_name === `v${version}` &&
    release.draft === false && release.prerelease === false && release.html_url === url &&
    asset?.state === 'uploaded' && Number.isSafeInteger(asset.id) && asset.id > 0 &&
    asset.browser_download_url === browserUrl && Number.isSafeInteger(asset.size) && asset.size > 0 &&
    asset.size <= maximumSize && /^sha256:[a-f0-9]{64}$/.test(asset.digest)
  const installer = valid ? { version, name, size: asset.size, hash: asset.digest.slice(7), url: `${api}/assets/${asset.id}`, browserUrl } : null
  return { installer, notice: {
    ok: true, version, url, title: String(release.name || `浪浪创意工作台 ${version}`).slice(0, 200),
    publishedAt: String(release.published_at || ''), notes: String(release.body || '').slice(0, 4000),
    installed: !!installed, size: installer?.size || 0,
  } }
}

// The web manifest describes a single stable Win64 release. Rebuild both
// destinations locally instead of following download URLs from arbitrary metadata.
export function websiteReleaseInfo(manifest, current, installed) {
  const { version, size, sha256, assetId, publishedAt } = manifest || {}
  const name = `WalangxStudio-Setup-${version}-x64.exe`
  const url = `${site}/downloads/studio/${name}`
  if (manifest?.schema !== 1 || manifest.repositoryId !== repositoryId || manifest.platform !== 'win32' || manifest.arch !== 'x64' ||
      manifest.draft !== false || manifest.prerelease !== false || typeof version !== 'string' || !versionPattern.test(version) ||
      manifest.fileName !== name || manifest.downloadUrl !== url || !Number.isSafeInteger(assetId) || assetId <= 0 ||
      !Number.isSafeInteger(size) || size < 1 || size > maximumSize || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
      typeof publishedAt !== 'string' || !Number.isFinite(Date.parse(publishedAt))) throw new Error('官网更新信息校验失败')
  const installer = installed && newer(version, current)
    ? { version, name, size, hash: sha256, url, browserUrl: `${api}/assets/${assetId}` } : null
  return { installer, notice: {
    ok: true, version, url: manualDownload, title: String(manifest.title || `浪浪创意工作台 ${version}`).slice(0, 200),
    notes: String(manifest.notes || '').slice(0, 4000), publishedAt, installed: !!installed, size: installer?.size || 0,
  } }
}

async function readMetadata(endpoint, fetchImpl, timeout) {
  const reply = await fetchImpl(endpoint, { headers: { Accept: 'application/json', 'User-Agent': 'walangx-studio-update-check' },
    redirect: 'error', signal: AbortSignal.timeout(timeout) })
  if (!reply.ok) {
    await reply.body?.cancel()
    throw new Error(`HTTP ${reply.status}`)
  }
  const chunks = []
  let size = 0
  for await (const chunk of reply.body) {
    size += chunk.length
    if (size > 512 * 1024) throw new Error('更新信息过大')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function checkRelease(current, installed, { endpoint = latestEndpoint, fetchImpl = fetch } = {}) {
  // Developer fixtures can display notices, never offer an executable or contact production.
  if (endpoint !== latestEndpoint) return releaseInfo(await readMetadata(endpoint, fetchImpl, 8000), current, false)
  const [web, github] = await Promise.all([
    readMetadata(latestEndpoint, fetchImpl, 4500).then(m => websiteReleaseInfo(m, current, installed)).catch(() => null),
    readMetadata(githubEndpoint, fetchImpl, 6000).then(release => {
      // Validate the complete asset even for a manual-download client.
      if (!releaseInfo(release, '0.0.0', true).installer) return null
      return releaseInfo(release, current, installed)
    }).catch(() => null),
  ])
  if (!web && !github) throw new Error('官网和备用更新源暂时不可用，请稍后重试或访问 walangx.cn/downloads/studio/windows-x64')
  if (!web) return github
  if (!github) return web
  if (newer(github.notice.version, web.notice.version)) return github
  if (web.installer && github.installer && web.notice.version === github.notice.version &&
      (web.installer.hash !== github.installer.hash || web.installer.size !== github.installer.size)) {
    throw new Error('官网与 GitHub 的同版本安装包校验信息不一致，已暂停更新，请稍后重试。')
  }
  return web
}

class UpdateError extends Error {}

async function inspect(path, directory = false) {
  const info = await lstat(path).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!info) return null
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) ||
      (await realpath(path)).toLowerCase() !== resolve(path).toLowerCase()) throw new UpdateError('更新目录异常，请检查本机存储。')
  return info
}

async function verified(path, asset) {
  if ((await inspect(path))?.size !== asset.size) return false
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex') === asset.hash
}

async function requestAsset(fetchImpl, asset, offset, signal, fallback, method = 'GET') {
  const options = { method, headers: { ...headers, ...(offset ? { Range: `bytes=${offset}-` } : {}) }, redirect: 'manual', signal }
  let url = fallback ? asset.browserUrl : asset.url
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetchImpl(url, options)
    if (![301, 302, 303, 307, 308].includes(response.status)) return response
    await response.body?.cancel()
    const next = new URL(response.headers.get('location') || '', url)
    if (next.protocol !== 'https:' || next.port || next.username || next.password ||
        (!allowedCdn.has(next.hostname) && next.href !== asset.browserUrl)) throw new UpdateError('下载来源异常，已停止更新。')
    url = next.href
  }
  throw new UpdateError('下载地址重定向过多，请稍后重试。')
}

async function transfer(fetchImpl, asset, part, signal, report, attempt, timeoutMs) {
  let offset = (await inspect(part))?.size || 0
  if (offset >= asset.size) return
  report(offset, true)
  const timeout = new AbortController()
  const combined = AbortSignal.any([timeout.signal, signal])
  // The deadline is for a stalled connection, not for the whole download.
  const timer = setTimeout(() => timeout.abort(), timeoutMs)
  let response
  let file
  try {
    response = await requestAsset(fetchImpl, asset, offset, combined, attempt % 2 === 1)
    if (response.status === 200) offset = 0
    else if (response.status === 206) {
      if (response.headers.get('content-range') !== `bytes ${offset}-${asset.size - 1}/${asset.size}`) {
        if (offset) await unlink(part)
        throw new UpdateError('服务器返回的续传位置不符。')
      }
    } else {
      if (response.status === 416 && offset) await unlink(part)
      throw new Error(`HTTP ${response.status}`)
    }
    const length = response.headers.get('content-length')
    if (!response.body || (length !== null && Number(length) !== asset.size - offset)) throw new Error('安装包长度异常')
    combined.throwIfAborted()
    file = await open(part, offset ? 'r+' : 'w', 0o600)
    if ((await file.stat()).size !== offset) throw new UpdateError('下载缓存已变化，请重试。')
    report(offset, true)
    for await (const chunk of response.body) {
      combined.throwIfAborted()
      timer.refresh()
      if (offset + chunk.length > asset.size) throw new UpdateError('安装包超出预期大小。')
      let written = 0
      while (written < chunk.length) {
        const { bytesWritten } = await file.write(chunk, written, chunk.length - written, offset)
        if (!bytesWritten) throw new UpdateError('写入更新缓存失败，请检查磁盘。')
        offset += bytesWritten
        written += bytesWritten
      }
      report(offset, false)
    }
    if (offset !== asset.size) throw new Error('下载中断')
    await file.sync()
  } finally {
    clearTimeout(timer)
    await response?.body?.cancel().catch(() => {})
    await file?.close()
  }
}

// The hash recorded by NSIS when this version was installed is the trust anchor.
// Never infer the rollback version from the latest release or replace the NSIS cache.
async function rollbackFile(installation, directory, fetchImpl, signal, report, retryMs, timeoutMs) {
  const { version, hash, previous } = installation
  if (!versionPattern.test(version) || !/^[a-f0-9]{64}$/.test(hash)) throw new UpdateError('当前安装记录异常，请手动覆盖安装。')
  const name = `WalangxStudio-Setup-${version}-x64.exe`
  const cached = join(directory, name)
  for (const path of [previous, cached]) {
    signal.throwIfAborted()
    const size = (await inspect(path).catch(() => null))?.size
    if (size && size <= maximumSize && await verified(path, { size, hash }).catch(() => false)) return path
  }
  const url = `${site}/downloads/studio/${name}`
  const browserUrl = `https://github.com/${repository}/releases/download/v${version}/${name}`
  report('connecting', { received: 0, total: 0 })
  for (const source of [url, browserUrl]) {
    signal.throwIfAborted()
    try {
      const head = await requestAsset(fetchImpl, {url:source,browserUrl}, 0, AbortSignal.any([signal,AbortSignal.timeout(10000)]), false, 'HEAD')
      await head.body?.cancel()
      const size = Number(head.headers.get('content-length'))
      if (head.status !== 200 || !Number.isSafeInteger(size) || size <= 0 || size > maximumSize) continue
      const part = `${cached}.${hash}.part`
      const asset = {size, hash, name, url:source, browserUrl, version}
      const prior = await inspect(part)
      if (prior && prior.size > size) await unlink(part)
      for (let attempt=0; attempt<2; attempt++) {
        signal.throwIfAborted()
        try {
          await transfer(fetchImpl, asset, part, signal, received => report('downloading', {received, total:size}), 0, timeoutMs)
          report('verifying', {received:size, total:size})
          if (!await verified(part,asset)) {
            await unlink(part)
            continue
          }
          signal.throwIfAborted()
          await inspect(cached)
          await rename(part,cached)
          return cached
        } catch (error) {
          if (signal.aborted || error instanceof UpdateError || error.code === 'ENOSPC' || attempt) throw error
          await delay(retryMs, undefined, {signal})
        }
      }
    } catch (error) {
      signal.throwIfAborted()
      if (error.code === 'ENOSPC' || error.code === 'EACCES' || error.code === 'EPERM') throw error
    }
  }
  throw new UpdateError(`未能取得与 v${version} 安装记录一致的回滚包。已保留当前版本和新版下载，请重试或手动安装。`)
}

export function createInstallerUpdate({ directory, notify, installation = null, fetchImpl = fetch, retryMs = 1200, timeoutMs = 30000 }) {
  let state = { phase: 'idle', version: '' }
  let candidate = null
  let active = null
  let controller = null
  function publish(phase, metrics = {}) {
    state = { ...state, phase, speed: 0, eta: null, error: '', ...metrics }
    notify(state)
  }
  const pathFor = asset => join(directory, asset.name)
  let rollbackPath
  async function ready(asset,signal) {
    if (installation) {
      if (!newer(asset.version, installation.version)) throw new UpdateError('目标版本必须高于当前安装版本。')
      rollbackPath = await rollbackFile(installation,directory,fetchImpl,signal,
        (phase,metrics)=>publish(phase,{...metrics,rollback:installation.version}),retryMs,timeoutMs)
    }
    signal.throwIfAborted()
    candidate = asset
    publish('ready', { received: asset.size, total: asset.size, rollback: '' })
  }
  async function download(asset, signal) {
    const target = pathFor(asset)
    const part = `${target}.${asset.hash}.part`
    let last = 0, lastBytes = 0, speed = 0
    function progress(received, reset) {
      const now = performance.now()
      if (!reset && now - last < 320 && received < asset.size) return
      const rate = (received - lastBytes) * 1000 / Math.max(1, now - last)
      speed = reset ? 0 : speed ? speed * .7 + rate * .3 : rate
      last = now
      lastBytes = received
      publish('downloading', { received, speed: Math.round(speed), eta: speed > 0 ? Math.ceil((asset.size - received) / speed) : null })
    }
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      await inspect(directory, true)
      if (await inspect(target)) {
        publish('verifying')
        if (await verified(target, asset)) {
          await ready(asset,signal)
          return
        }
        await unlink(target)
      }
      for (let i = 0; i < 4; i++) {
        signal.throwIfAborted()
        try {
          await transfer(fetchImpl, asset, part, signal, progress, i, timeoutMs)
          break
        } catch (error) {
          if (signal.aborted || i === 3 || error instanceof UpdateError || ['ENOSPC', 'EACCES', 'EPERM'].includes(error.code)) throw error
          publish('retrying', { attempt: i + 1 })
          await delay(retryMs * 2 ** i, undefined, { signal })
        }
      }
      signal.throwIfAborted()
      publish('verifying')
      if (!await verified(part, asset)) {
        await unlink(part)
        publish('failed', { received: 0, error: '安装包校验失败，已清除损坏的下载。请重新下载。' })
        return
      }
      await rename(part, target)
      await ready(asset,signal)
    } catch (error) {
      const received = state.rollback ? state.received : (await inspect(part).catch(() => null))?.size || 0
      if (signal.aborted) publish('paused', { received })
      else publish('failed', { received, error: error instanceof UpdateError ? error.message :
        error.code === 'ENOSPC' ? '磁盘空间不足，请清理后继续。' : ['EACCES', 'EPERM'].includes(error.code) ? '请检查更新目录和磁盘空间后重试。' : '下载中断，请检查网络后重试。' })
    }
  }
  return {
    get state() { return state },
    get rollbackPath() { return rollbackPath },
    start(asset) {
      if (active || state.phase === 'installing') return false
      candidate = null
      rollbackPath = undefined
      controller = new AbortController()
      state = { version: asset.version, total: asset.size, received: 0 }
      publish('connecting')
      active = download(asset, controller.signal).finally(() => { active = null; controller = null })
      return true
    },
    pause() {
      if (['connecting', 'downloading', 'retrying'].includes(state.phase)) controller?.abort()
      return active
    },
    async settled() { await active; return state },
    async prepare(asset) {
      if (state.phase !== 'ready' || !candidate || candidate.hash !== asset?.hash || candidate.version !== asset.version) return null
      publish('installing')
      try {
        const path = pathFor(candidate)
        if (await verified(path, candidate)) {
          if (installation) {
            const size=(await inspect(rollbackPath).catch(()=>null))?.size
            if (!size || size>maximumSize || !await verified(rollbackPath,{size,hash:installation.hash}).catch(()=>false)) {
              // Leave the restart flow before re-downloading so the UI remains usable.
              candidate=null
              state = { phase:'idle', version:asset.version }
              this.start(asset)
              return null
            }
          }
          return path
        }
      } catch { /* Re-download on any read error. */ }
      candidate = null
      publish('failed', { error: '安装前校验失败，请重新下载。', received: 0 })
      return null
    },
    restore() { if (state.phase === 'installing') publish('ready') },
  }
}
