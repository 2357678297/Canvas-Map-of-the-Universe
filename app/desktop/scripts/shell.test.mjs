import test from 'node:test'
import { deepStrictEqual, equal, ok, rejects } from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, rm, writeFile, symlink, statfs } from 'node:fs/promises'
import { createProgramSpaceReader } from '../program-space.mjs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDesktopUsage } from '../usage.mjs'
import { createStudioHandler, ONBOARDING_URL, SESSION_HEADER, STUDIO_ORIGIN, WORKBENCH_URL } from '../host.mjs'

test('program space counts the current installation only, without following linked directories', async t => {
  const parent = await mkdtemp(join(tmpdir(), 'studio-space-'))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const current = join(parent, 'current')
  const previous = join(parent, 'previous')
  await mkdir(join(current, 'resources'), { recursive: true })
  await mkdir(previous)
  const exe = join(current, 'Studio.exe')
  await writeFile(exe, Buffer.alloc(11))
  await writeFile(join(current, 'resources', 'app.asar'), Buffer.alloc(99))
  await writeFile(join(previous, 'Studio.exe'), Buffer.alloc(300))
  await symlink(previous, join(current, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
  const read = createProgramSpaceReader(exe)
  const pending = read()
  equal(pending, read())
  const result = await pending
  equal(result.programBytes, 110)
  const volume = await statfs(current)
  ok(Math.abs(result.availableBytes - volume.bavail * volume.bsize) < 128 * 1024 * 1024)
  await writeFile(join(current, 'new.dat'), Buffer.alloc(5))
  equal((await read()).programBytes, 115)
})

test('failed folder scan leaves a valid zero free-space reading intact', async () => {
  const read = createProgramSpaceReader(join(tmpdir(), 'current', 'app.exe'), {
    statfs: async () => ({ bavail: 0n, bsize: 4096n }),
    readdir: async () => { throw Error('offline') },
  })
  const result = await read()
  equal(result.availableBytes, 0)
  equal(result.programBytes, null)
})

test('activation and creative records are retried with the same batch and send only public counters', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'walangx-usage-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const databasePath = join(directory, 'usage.sqlite')
  const sent = []
  let failNext = true
  const open = termsVersion => createDesktopUsage({
    databasePath,
    termsVersion,
    endpoint: 'https://example.test/usage',
    fetchImpl: async (_url, init) => {
      sent.push(JSON.parse(init.body))
      if (failNext) {
        failNext = false
        throw new Error('offline')
      }
      return Response.json({ ok: true })
    },
  })
  let usage = open('1.0')
  equal(usage.hasAccepted(), false)
  equal(sent.length, 0)
  equal((await usage.accept()).ok, false)
  ok(usage.isPending())
  await usage.close()
  usage = open('1.0')
  deepStrictEqual(await usage.accept(), { ok: true })
  deepStrictEqual(sent[0], sent[1])
  equal(sent[1].kind, 'install')
  usage.recordCreativeTask('test-task-1')
  usage.recordCreativeTask('test-task-1')
  usage.recordCreativeTask('test-task-2')
  failNext = true
  await usage.flush()
  await usage.close()
  usage = open('1.0')
  await usage.flush()
  await usage.flush()
  deepStrictEqual(sent[2], sent[3])
  equal(sent.length, 4)
  equal(sent[3].kind, 'tasks')
  equal(sent[3].count, 2)
  deepStrictEqual(Object.keys(sent[3]).sort(), ['batchId', 'count', 'kind'])
  await usage.close()

  usage = open('2.0')
  equal(usage.hasAccepted(), false)
  equal((await usage.accept()).ok, true)
  equal(sent.length, 4)
  await usage.close()
})

test('the app origin serves only local terms before activation and protects the loopback session header', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'walangx-protocol-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'index.html'), 'local contents')
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/event-stream')
    response.end('data: ' + request.headers[SESSION_HEADER] + '\n\n')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  let service
  const handle = createStudioHandler({
    onboardingDir: directory,
    workbenchDir: directory,
    sessionToken: 'internal session',
    getService: () => service,
  })
  const terms = await handle(new Request(ONBOARDING_URL))
  equal(await terms.text(), 'local contents')
  ok(terms.headers.get('Content-Security-Policy').includes("default-src 'none'"))
  equal((await handle(new Request(WORKBENCH_URL))).status, 403)
  equal((await handle(new Request(STUDIO_ORIGIN + '/api/test'))).status, 403)
  service = { origin: 'http://127.0.0.1:' + server.address().port }
  equal(await (await handle(new Request(WORKBENCH_URL))).text(), 'local contents')
  const api = await handle(new Request(STUDIO_ORIGIN + '/api/test', {
    headers: { [SESSION_HEADER]: 'renderer override attempt' },
  }))
  equal(api.headers.get('Content-Type'), 'text/event-stream')
  equal(await api.text(), 'data: internal session\n\n')
  equal((await handle(new Request(STUDIO_ORIGIN + '/welcome/%2e%2e%2findex.html'))).status, 404)
})

test('desktop media sends raw bytes only to the local asset writer, without web credentials', async t => {
  const previousWindow = globalThis.window
  globalThis.window = { walangxDesktop: {} }
  const renderer = await import('../../src/utils/canvasImageCompression.js').finally(() => {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  })
  const options = { provider: 'desktop', mode: 'server-proxy', mime: 'image/jpeg' }
  const path = '/api/canvas/images/direct-upload/blob/00000000-0000-4000-8000-000000000000/original'
  const file = new File(['original bytes'], 'photo.jpg')
  const seen = []
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    seen.push([url, init.method, init.redirect, init.credentials, new Headers(init.headers).get('authorization'), new Headers(init.headers).get('content-type'), await init.body.text()])
    return Response.json({ ok: true })
  })
  await renderer.uploadCanvasFileToSignedUrl(file, path, options)
  deepStrictEqual(seen, [[path, 'PUT', 'error', 'omit', null, 'image/jpeg', 'original bytes']])
  await rejects(renderer.uploadCanvasFileToSignedUrl(file, `https://unused.invalid${path}`, options), /本地素材保存地址无效/)
  await rejects(renderer.uploadCanvasFileToSignedUrl(file, path, { ...options, provider: 'aliyun-oss' }), /本地素材保存地址无效/)
  equal(fetch.mock.callCount(), 1)
  fetch.mock.mockImplementation(async () => Response.json({ error: '磁盘空间不足' }, { status: 507 }))
  await rejects(renderer.uploadCanvasFileToSignedUrl(file, path, options), /磁盘空间不足/)
})
