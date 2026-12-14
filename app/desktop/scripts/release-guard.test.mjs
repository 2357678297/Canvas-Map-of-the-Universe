import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { taggedCommit } from './release-tag.mjs'

const scripts = dirname(fileURLToPath(import.meta.url))
const desktop = join(scripts, '..')
const guard = join(scripts, 'release-guard.mjs')

async function scaffold(t) {
  const root = await mkdtemp(join(tmpdir(), 'walangx-guard-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'app', 'desktop', 'scripts'), { recursive: true })
  await cp(guard, join(root, 'app', 'desktop', 'scripts', 'release-guard.mjs'))
  await cp(join(scripts, 'release-tag.mjs'), join(root, 'app', 'desktop', 'scripts', 'release-tag.mjs'))
  const pkg = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'))
  const lock = JSON.parse(await readFile(join(desktop, 'package-lock.json'), 'utf8'))
  const write = async (name, value) => writeFile(join(root, 'app', 'desktop', name), JSON.stringify(value, null, 2))
  await write('package.json', pkg)
  await write('package-lock.json', lock)
  return { root, pkg, lock, write }
}

const runGuard = (root, extra = []) => spawnSync(process.execPath, [join(root, 'app', 'desktop', 'scripts', 'release-guard.mjs'), '--offline', ...extra], {
  cwd: root, encoding: 'utf8', windowsHide: true, timeout: 20_000,
})

test('守卫在版本一致时通过，离线模式不访问网络', async t => {
  const { root, pkg } = await scaffold(t)
  const result = runGuard(root)
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, new RegExp(`守卫通过：v${pkg.version.replace(/\./g, '\\.')}`))
  assert.match(result.stdout, /PASS {2}package-lock\.version/)
})

test('版本进了一位却没有对应发布时，离线守卫只核对本地一致性', async t => {
  const { root, pkg, lock, write } = await scaffold(t)
  const bumped = pkg.version.replace(/(\d+)$/, (_, patch) => String(Number(patch) + 1))
  await write('package.json', { ...pkg, version: bumped })
  await write('package-lock.json', { ...lock, version: bumped, packages: { ...lock.packages, '': { ...lock.packages[''], version: bumped } } })
  const result = runGuard(root)
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, new RegExp(`v${bumped.replace(/\./g, '\\.')}`))
})

test('package-lock 与 package.json 版本不一致时守卫报红', async t => {
  const { root, pkg, lock, write } = await scaffold(t)
  await write('package.json', { ...pkg, version: '9.9.9' })
  const bumpedLock = { ...lock, version: '9.9.9', packages: { ...lock.packages, '': { ...lock.packages[''], version: '9.9.8' } } }
  await write('package-lock.json', bumpedLock)
  const result = runGuard(root)
  assert.equal(result.status, 1)
  assert.match(result.stdout, /FAIL {2}package-lock\.version/)
})

test('release tag resolves both lightweight and annotated refs to the pushed commit', async () => {
  const repo = '2357678297/Canvas-Map-of-the-Universe', commit = 'a'.repeat(40)
  const tag = 'b'.repeat(40), repoUrl = `https://api.github.com/repos/${repo}`
  const calls = []
  const fetchImpl = async url => {
    calls.push(url)
    return Response.json(url.endsWith('/git/ref/tags/v2.1.42')
      ? { object: { type: 'tag', sha: tag, url: `${repoUrl}/git/tags/${tag}` } }
      : { object: { type: 'commit', sha: commit } })
  }
  assert.equal(await taggedCommit(repo, 'v2.1.42', fetchImpl), commit)
  assert.deepEqual(calls, [`${repoUrl}/git/ref/tags/v2.1.42`, `${repoUrl}/git/tags/${tag}`])
  calls.length = 0
  assert.equal(await taggedCommit(repo, 'v2.1.42', async url => {
    calls.push(url)
    return Response.json({ object: { type: 'commit', sha: commit } })
  }), commit)
  assert.equal(calls.length, 1)
  await assert.rejects(taggedCommit(repo, 'v2.1.42', async () => Response.json({ object: { type: 'blob', sha: tag } })), /标签未指向提交/)
  await assert.rejects(taggedCommit(repo, 'v2.1.42', async () => new Response(null, { status: 404 })), /GitHub API 404/)
})

test('守卫的 JSON 输出可被 CI 直接消费', async t => {
  const { root, pkg } = await scaffold(t)
  const result = runGuard(root, ['--json'])
  assert.equal(result.status, 0, result.stderr)
  const payload = JSON.parse(result.stdout)
  assert.equal(payload.ok, true)
  assert.equal(payload.version, pkg.version)
  assert.ok(payload.results.every(row => typeof row.ok === 'boolean' && typeof row.id === 'string'))
})
