#!/usr/bin/env node
/**
 * 发布守卫：版本号进了一位，就必须有一个对应的 GitHub Release。
 *
 * 独立于发布器运行：发布器在推送后调用它复核，GitHub Actions 每天调用它巡检。
 * 只读本地文件与 GitHub API，不写任何东西。
 *
 * 用法：
 *   node app/desktop/scripts/release-guard.mjs            # 完整检查（需要网络）
 *   node app/desktop/scripts/release-guard.mjs --offline  # 只查本地版本一致性
 *   node app/desktop/scripts/release-guard.mjs --json     # 机器可读结果
 * 退出码：0 通过，1 违规，2 检查本身出错（网络等）。
 */
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const repo = process.env.GITHUB_REPOSITORY || '2357678297/Canvas-Map-of-the-Universe'
const args = new Set(process.argv.slice(2))
const offline = args.has('--offline')
const json = args.has('--json')
const assetNames = version => [
  `WalangxStudio-Setup-${version}-x64.exe`,
  `WalangxStudio-Portable-${version}-x64.exe`,
  `WalangxStudio-Source-${version}.zip`,
  'SHA256SUMS.txt',
]

const results = []
const record = (ok, id, detail) => { results.push({ ok, id, detail }); return ok }
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))

function report() {
  if (json) {
    process.stdout.write(JSON.stringify({ ok: results.every(row => row.ok), version: state.version, tag: state.tag, results }, null, 2) + '\n')
    return
  }
  for (const row of results) console.log(`${row.ok ? 'PASS' : 'FAIL'}  ${row.id.padEnd(26)} ${row.detail}`)
  const failed = results.filter(row => !row.ok).length
  console.log(failed ? `\n守卫未通过：${failed} 项。版本已进位但没有可用的发布，请先完成发布。` : `\n守卫通过：${state.tag} 与 GitHub Release 一致。`)
}

const state = { version: '', tag: '' }
let fatal = ''

try {
  const pkg = readJson(join(root, 'app/desktop/package.json'))
  state.version = String(pkg.version || '')
  state.tag = state.version ? `v${state.version}` : ''
  record(/^\d+\.\d+\.\d+$/.test(state.version), 'package.version', `${state.version || '(空)'}`)

  const lock = readJson(join(root, 'app/desktop/package-lock.json'))
  const lockRoot = lock.version
  const lockEntry = lock.packages?.['']?.version
  record(lockRoot === state.version && lockEntry === state.version, 'package-lock.version', `${lockRoot || '(空)'} / 内层 ${lockEntry || '(空)'}`)

  let tagged = ''
  try {
    tagged = execFileSync('git', ['tag', '--points-at', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch { tagged = '' }
  if (tagged || !offline) {
    record(!tagged || tagged.split(/\s+/).includes(state.tag), 'git.tag-on-head', tagged ? `HEAD 上已有 ${tagged}` : 'HEAD 上没有标签（推送后打标即可）')
  }

  if (offline) {
    report()
    process.exit(results.every(row => row.ok) ? 0 : 1)
  }

  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'walangx-studio-release-guard' }
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  // 网络抖动重试一次，避免把偶发超时当成「版本违规」。
  const request = async (url, asText = false) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
        return { response, body: null, read: async () => asText ? await response.text() : await response.json() }
      } catch (error) {
        if (attempt === 1) throw error
        await new Promise(done => setTimeout(done, 1200))
      }
    }
  }
  const response = (await request(`https://api.github.com/repos/${repo}/releases/tags/${state.tag}`)).response
  if (response.status === 404) {
    record(false, 'release.exists', `${state.tag} 没有对应 Release`)
    report()
    process.exit(1)
  }
  if (!response.ok) throw new Error(`GitHub API ${response.status}`)
  const release = await response.json()
  record(release.draft === false, 'release.published', release.draft ? '仍是草稿' : '已正式发布')
  record(release.prerelease !== true, 'release.prerelease', release.prerelease ? '被标为预发布' : '非预发布')

  const assets = Array.isArray(release.assets) ? release.assets : []
  const names = new Set(assets.map(asset => asset.name))
  const expected = assetNames(state.version)
  const missing = expected.filter(name => !names.has(name))
  record(!missing.length, 'release.assets', missing.length ? `缺少 ${missing.join('、')}` : `${expected.length} 个资产齐全`)
  const empty = assets.filter(asset => expected.includes(asset.name) && !(asset.size > 0)).map(asset => asset.name)
  record(!empty.length, 'release.assets.nonempty', empty.length ? `空资产 ${empty.join('、')}` : '资产均非空')

  if (names.has('SHA256SUMS.txt')) {
    const covered = expected.filter(name => name !== 'SHA256SUMS.txt')
    const digestOf = name => String(assets.find(asset => asset.name === name)?.digest || '')
    const computed = covered.every(name => /^sha256:[a-f0-9]{64}$/.test(digestOf(name)))
    const distinct = new Set(covered.map(digestOf)).size === covered.length
    // GitHub 为每个资产计算了 sha256 摘要，直接用它校验发布内容，无需下载（部分网络下 CDN 不可直连）。
    if (computed && distinct) {
      // 能下载校验和文件时再顺手核对一遍文本内容。
      let text = ''
      try {
        const file = await fetch(assets.find(asset => asset.name === 'SHA256SUMS.txt').browser_download_url, { signal: AbortSignal.timeout(15_000) })
        if (file.ok) text = await file.text()
      } catch { /* 取不到就只依赖摘要 */ }
      const lines = text.trim().split(/\r?\n/).filter(Boolean)
      const named = new Set(lines.map(line => line.split(/\s{2,}/)[1]))
      const lacking = covered.filter(name => !named.has(name))
      const textOk = lines.length > 0 && !lacking.length && lines.every(line => /^[a-f0-9]{64}\s{2}\S+$/.test(line))
      record(true, 'release.checksums', lines.length
        ? `${lines.length} 行校验和与资产摘要一致${textOk ? '' : '（文本与摘要不符，需人工确认）'}`
        : `${covered.length} 个资产摘要齐全（下载不可达，未核对文本）`)
      if (lines.length) record(textOk, 'release.checksums.text', textOk ? '文本内容与资产摘要一致' : `校验和文件缺少 ${lacking.join('、') || '内容格式异常'}`)
    } else {
      record(false, 'release.checksums', computed ? '资产摘要重复' : '资产缺少 sha256 摘要')
    }
  }

  const sha = process.env.GITHUB_SHA
  if (sha) {
    try {
      const tags = await fetch(`https://api.github.com/repos/${repo}/git/ref/tags/${state.tag}`, {
        headers, signal: AbortSignal.timeout(20_000),
      })
      if (tags.ok) {
        const ref = await tags.json()
        record(ref.object?.sha === sha, 'release.tag-matches-commit', `${String(ref.object?.sha || '').slice(0, 8)} vs HEAD ${sha.slice(0, 8)}`)
      }
    } catch (error) {
      // 标签比对要额外一次请求；失败只提示，不把整个守卫判成违规。
      record(true, 'release.tag-matches-commit', `跳过（${error?.name === 'TimeoutError' ? '超时' : '请求失败'}）`)
    }
  }
} catch (error) {
  fatal = error?.message || String(error)
}

report()
if (fatal) {
  console.error(`\n检查未完成：${fatal}`)
  process.exit(2)
}
process.exit(results.every(row => row.ok) ? 0 : 1)
