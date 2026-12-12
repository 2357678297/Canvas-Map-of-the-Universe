import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, readFile, writeFile, mkdir, stat, readdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createInstallerUpdate, releaseInfo, repository, newer } from '../installer-update.mjs'
import { installedApp, prepareHandoff } from '../installer-handoff.mjs'

const data = Buffer.from('first-second')
const hash = createHash('sha256').update(data).digest('hex')
const name = 'WalangxStudio-Setup-2.1.31-x64.exe'
const url = `https://github.com/${repository}/releases`
const asset = { name, size: data.length, id: 17, state: 'uploaded', digest: `sha256:${hash}`, browser_download_url: `${url}/download/v2.1.31/${name}` }
const release = { tag_name: 'v2.1.31', html_url: `${url}/tag/v2.1.31`, draft: false, prerelease: false, assets: [asset] }
const candidate = releaseInfo(release, '2.1.30', true).installer
const part = `${name}.${hash}.part`
async function temp(t) {
  const parent = await realpath(tmpdir())
  const directory = await mkdtemp(join(parent, 'studio-update-test-'))
  assert.equal(dirname(directory), parent)
  assert.match(basename(directory), /^studio-update-test-[a-z0-9]+$/i)
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}
function client(directory, fetchImpl, events = []) {
  return createInstallerUpdate({ directory, fetchImpl, retryMs: 1, timeoutMs: 1000, notify: s => events.push(s) })
}
const tail = () => new Response(data.subarray(6), { status: 206, headers: { 'content-range': 'bytes 6-11/12' } })

test('只接受同仓库、更新的正式 x64 Setup，排除歧义、降级、预发布及非安装版', () => {
  assert.equal(candidate.name, name)
  assert.equal(newer('2.10.1', '2.9.10'), true)
  for (const current of ['2.1.31', '2.1.32', 'invalid']) assert.equal(releaseInfo(release, current, true).installer, null)
  assert.equal(releaseInfo(release, '2.1.30', false).installer, null)
  for (const patch of [{ prerelease: true }, { draft: true }, { tag_name: 'v2.1.31-alpha' }]) {
    assert.throws(() => releaseInfo({ ...release, ...patch }, '2.1.30', true))
  }
  for (const assets of [[], [asset, asset], ...[{ digest: '' }, { id: 0 }, { state: 'new' }, { name: name.replace('Setup', 'Portable') },
    { name: name.replace('x64', 'arm64') }, { size: 0 }, { browser_download_url: 'https://example.test/setup.exe' }].map(p => [{...asset,...p}])]) {
    assert.equal(releaseInfo({ ...release, assets }, '2.1.30', true).installer, null)
  }
})

test('断线后从已落盘的字节续传，重复点击只产生一项任务', async t => {
  const directory = await temp(t), requests = [], events = []
  const update = client(directory, async (address, { headers }) => {
    requests.push([address, headers.Range])
    return requests.length === 1 ? new Response(data.subarray(0, 6)) : tail()
  }, events)
  assert(update.start(candidate))
  assert.equal(update.start(candidate), false)
  assert.equal((await update.settled()).phase, 'ready')
  assert.deepEqual(requests, [[candidate.url, undefined], [candidate.browserUrl, 'bytes=6-']])
  assert(events.some(s => s.phase === 'retrying'))
  assert(events.some(s => s.phase === 'verifying'))
  assert.deepEqual(await readFile(join(directory, name)), data)
  assert.equal(await update.prepare({ ...candidate, hash: '0'.repeat(64) }), null)
  assert.equal(await update.prepare(candidate), join(directory, name))
  update.restore()
  await writeFile(join(directory, name), Buffer.alloc(data.length))
  assert.equal(await update.prepare(candidate), null)
  assert.equal(update.state.phase, 'failed')
})

test('用户暂停，重开后继续；服务端忽略 Range 时从头写入', async t => {
  const directory = await temp(t)
  const update = client(directory, async (_, { signal }) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(data.subarray(0, 6))
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
    },
  })))
  update.start(candidate)
  for (let i = 0; i < 100 && (await stat(join(directory, part)).catch(() => null))?.size !== 6; i++) await delay(5)
  await update.pause()
  assert.equal(update.state.phase, 'paused')
  assert.equal(update.state.received, 6)
  const second = client(directory, async (_, { headers }) => { assert.equal(headers.Range, 'bytes=6-'); return new Response(data) })
  second.start(candidate)
  assert.equal((await second.settled()).phase, 'ready')
  const third = client(directory, () => { throw new Error('不应重新下载') })
  third.start(candidate)
  assert.equal((await third.settled()).phase, 'ready')
})

test('损坏、续传错位、异常下载来源都不进入安装阶段', async t => {
  const directory = await temp(t)
  for (const response of [new Response(Buffer.alloc(data.length)), tail(), Response.redirect('https://example.org/setup.exe')]) {
    const update = client(directory, () => response)
    update.start(candidate)
    assert.equal((await update.settled()).phase, 'failed')
    assert.equal(await update.prepare(candidate), null)
    assert.deepEqual(await readdir(directory), [])
  }
})

test('网络持续中断时有界重试，之后可手动重试', async t => {
  let count = 0
  const update = client(await temp(t), async () => ++count < 5 ? Response.error() : new Response(data))
  update.start(candidate)
  assert.equal((await update.settled()).phase, 'failed')
  assert.equal(count, 4)
  update.start(candidate)
  assert.equal((await update.settled()).phase, 'ready')
})

test('安装回执与版本及渠道绑定，回退文件损坏不退出', async t => {
  const directory = await temp(t)
  const info = { executable: join(directory, 'Walangx Studio.exe'), version: '2.1.30', localAppData: directory, packaged: true, release: true }
  assert.equal(installedApp(info), null)
  await mkdir(join(directory, 'resources'))
  const marker = join(directory, 'resources', 'studio-install.txt')
  await writeFile(marker, `2.1.30|CurrentUser|walangx-studio-updater\\installer.exe|${hash}`)
  const installation = installedApp(info)
  assert.equal(installation.hash, hash)
  assert.equal(installedApp({ ...info, live: true }), null)
  assert.equal(installedApp({ ...info, version: '2.0.0' }), null)
  await mkdir(dirname(installation.previous), { recursive: true })
  await writeFile(installation.previous, 'broken')
  await assert.rejects(prepareHandoff({ directory, installation, asset: candidate }), /校验失败/)
})
