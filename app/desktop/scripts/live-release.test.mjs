import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { liveReleaseFor } from '../live-release.mjs'
import { publishLive, readCurrent } from './publish-live.mjs'

const a = 'a'.repeat(64)
const b = 'b'.repeat(64)
const pointer = id => id + '\n'

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'studio-live-test-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  await writeFile(join(root, 'Launcher.exe'), 'fixture')
  const versions = join(root, 'versions')
  await mkdir(versions)
  const exe = async id => {
    const slot = join(versions, id)
    await mkdir(join(slot, 'resources'), { recursive: true })
    await writeFile(join(slot, 'resources', 'app.asar'), 'fixture')
    const binary = join(slot, 'Walangx Studio.exe')
    await writeFile(binary, 'fixture')
    return binary
  }
  const initial = await exe(a)
  await writeFile(join(root, 'current'), pointer(a))
  return { root, versions, initial, exe }
}
const packaged = { packaged: true, release: true, platform: 'win32' }

test('only a complete different build is recognized; version paths never come from IPC', async t => {
  const { root, initial, exe } = await fixture(t)
  const release = liveReleaseFor(initial, packaged)
  assert.equal(release.id, a)
  assert.equal(liveReleaseFor(initial, { ...packaged, release: false }), null)
  assert.equal(release.nextBuild(), '')
  await writeFile(join(root, 'current'), pointer(b))
  assert.equal(release.nextBuild(), '')
  await exe(b)
  assert.equal(release.nextBuild(), b)
  await writeFile(join(root, 'current'), '../old-build')
  assert.equal(release.nextBuild(), '')
  await assert.rejects(readCurrent(root), /索引无效/)
})

test('consumers reject linked release directories and non-ASCII build IDs', async t => {
  const { root, versions, initial } = await fixture(t)
  const release = liveReleaseFor(initial, packaged)
  await symlink(join(versions, a), join(versions, b), process.platform === 'win32' ? 'junction' : 'dir')
  await writeFile(join(root, 'current'), pointer(b))
  assert.equal(release.nextBuild(), '')
  assert.equal(liveReleaseFor(join(versions, b, 'Walangx Studio.exe'), packaged), null)
  await writeFile(join(root, 'current'), Buffer.from([...Buffer.alloc(64, 0xe2), 10]))
  await assert.rejects(readCurrent(root), /索引无效/)
  assert.equal(release.nextBuild(), '')
})

test('report includes only the active build and supported wait state', async t => {
  const { root, initial } = await fixture(t)
  const release = liveReleaseFor(initial, packaged)
  release.report('ready')
  let state = JSON.parse(await readFile(join(root, 'running.json'), 'utf8'))
  assert.equal(state.buildId, a)
  assert.equal(state.pid, process.pid)
  assert.equal(state.state, 'ready')
  release.report('waiting', b, 'generation')
  state = JSON.parse(await readFile(join(root, 'running.json'), 'utf8'))
  assert.equal(state.state, 'waiting')
  assert.equal(state.targetBuildId, b)
  assert.equal(state.reason, 'generation')
})

test('installed Electron verifies raw application archive bytes before switching', { skip: process.platform !== 'win32' }, async t => {
  const { root, initial, exe } = await fixture(t)
  const source = join(root, 'source')
  const archive = join(root, 'new-build.asar')
  await mkdir(source)
  await writeFile(join(source, 'build.txt'), 'second release')
  const { createPackage } = createRequire(import.meta.url)('@electron/asar')
  await createPackage(source, archive)
  const id = createHash('sha256').update(await readFile(archive)).digest('hex')
  const slot = dirname(await exe(id))
  await rename(archive, join(slot, 'resources', 'app.asar'))
  await writeFile(join(root, 'current'), pointer(id))
  const binary = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  delete env.NODE_OPTIONS
  const script = `import { liveReleaseFor } from ${JSON.stringify(new URL('../live-release.mjs', import.meta.url).href)};
    const live = liveReleaseFor(process.argv[1], { packaged: true, release: true });
    if (live?.nextBuild() !== process.argv[2] || !live.verifyBuild(process.argv[2])) process.exitCode = 1;`
  const probe = spawnSync(binary, ['--input-type=module', '-e', script, initial, id], { env, encoding: 'utf8', timeout: 10000, windowsHide: true })
  assert.equal(probe.status, 0, String(probe.error || probe.stderr || 'Electron did not recognize the archive'))
  await writeFile(join(slot, 'resources', 'app.asar'), 'incomplete output')
  assert.equal(liveReleaseFor(initial, packaged).verifyBuild(id), false)
})

test('failed or overlapping build does not change the live pointer', { skip: process.platform !== 'win32' }, async t => {
  const { root } = await fixture(t)
  const broken = join(root, 'broken')
  await mkdir(broken)
  await assert.rejects(publishLive({ root, from: broken, wait: 0 }))
  assert.equal(await readCurrent(root), a)
  await writeFile(join(root, 'publishing.lock'), 'fixture')
  await assert.rejects(publishLive({ root, from: broken, wait: 0 }), /另一次本机发布/)
  assert.equal(await readCurrent(root), a)
})
