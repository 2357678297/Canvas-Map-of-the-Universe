import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { selectRelease, synchronize } from './update-feed/sync.mjs'
import { websiteReleaseInfo } from '../installer-update.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')
function release(version = '2.1.48', bytes = Buffer.from('sample installation file')) {
  const url = `https://github.com/Example/NewName/releases`
  const installer = `WalangxStudio-Setup-${version}-x64.exe`
  const checksums = `${hash(bytes)}  ${installer}\n`
  const asset = (id, name, contents) => ({ id, state: 'uploaded', size: contents.length, name, digest: 'sha256:' + hash(contents),
    browser_download_url: `${url}/download/v${version}/${name}` })
  const data = { html_url: `${url}/tag/v${version}`, tag_name: 'v'+version, draft: false, prerelease: false,
    assets: [asset(11, installer, bytes), asset(22, 'SHA256SUMS.txt', checksums)], published_at: '2026-12-18T05:00:00Z' }
  const ranges = []
  const request = async (endpoint, opts) => {
    assert.match(endpoint, /^https:\/\/api.github.com\/repositories\/1482268028\/releases\//)
    if (endpoint.endsWith('/latest')) return Response.json(data)
    if (endpoint.endsWith('/22')) return new Response(checksums)
    const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec(opts.headers.Range)
    ranges.push([+a,+b])
    return new Response(bytes.subarray(+a,+b+1), {status:206, headers:{'content-range':`bytes ${a}-${b}/${bytes.length}`}})
  }
  return { data, request, bytes, ranges, installer }
}

test('镜像只接受一份正式 x64 安装包及配套校验表，兼容仓库改名', () => {
  const {data,bytes}=release()
  const {manifest}=selectRelease(data)
  const {installer}=websiteReleaseInfo(manifest,'2.1.42',true)
  assert.equal(installer.hash, hash(bytes))
  assert.equal(installer.url, 'https://walangx.cn/downloads/studio/WalangxStudio-Setup-2.1.48-x64.exe')
  const [file, sums]=data.assets
  for (const bad of [{draft:true},{prerelease:true},{tag_name:'v../test'}, {assets:[file]}, {assets:[file,file,sums]},
    {assets:[sums,{...file,digest:'wrong'}]}, {assets:[sums,{...file,browser_download_url:'https://example.com/file'}]}]) {
    assert.throws(()=>selectRelease({...data,...bad}))
  }
})

// The publication layout uses atomic POSIX symlink replacement on Linux.
test('同步可续传，损坏或降级时仍保留上一版，重复检查不重复下载', { skip: process.platform==='win32' }, async t=>{
  const parent=await realpath(tmpdir()),dir=await mkdtemp(join(parent,'wx-mirror-test-'))
  assert.equal(dirname(dir),parent);assert.match(basename(dir),/^wx-mirror-test-\w+$/)
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const old=release('2.1.47')
  assert.equal((await synchronize(dir,old.request)).changed,true)
  assert.equal((await synchronize(dir,old.request)).changed,false)
  assert.equal(old.ranges.length,1)
  const next=release('2.1.48',Buffer.alloc(5*1024*1024,77))
  const output=join(dir,'current','setup.exe')
  const partial=join(dir,hash(next.bytes)+'.part')
  await writeFile(partial, Buffer.alloc(next.bytes.length,78))
  await assert.rejects(synchronize(dir,next.request),/SHA-256/)
  assert.deepEqual(await readFile(output),old.bytes)
  await writeFile(partial,next.bytes.subarray(0,1000))
  assert.equal((await synchronize(dir,next.request)).changed,true)
  assert.equal(next.ranges[0][0],1000);assert.equal(next.ranges.length,3)
  assert.deepEqual(await readFile(output),next.bytes)
  await assert.rejects(synchronize(dir,old.request),/previous release/)
  assert.equal(JSON.parse(await readFile(join(dir,'current','latest.json'))).version,'2.1.48')
  assert.deepEqual(await readFile(join(dir,'releases','2.1.47',old.installer)),old.bytes)
})
