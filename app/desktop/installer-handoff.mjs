import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readFile, statfs, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export function installedApp({ packaged, release, live, executable, version, localAppData }) {
  if (!packaged || !release || live || !localAppData) return null
  try {
    const marker = readFileSync(join(dirname(executable), 'resources', 'studio-install.txt'), 'utf8').trim()
    const [installed, scope, cache, hash] = marker.split('|')
    if (installed !== version || !['CurrentUser', 'all'].includes(scope) || !/^[a-z0-9_-]+-updater\\installer\.exe$/i.test(cache) ||
        !/^[a-f0-9]{64}$/i.test(hash)) return null
    return { executable, version, scope, previous: join(localAppData, cache), hash: hash.toLowerCase() }
  } catch { return null }
}

async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

export async function prepareHandoff({ installation, helper, installer, asset, directory }) {
  const disk = await statfs(directory)
  if (disk.bavail * disk.bsize < asset.size + 64 * 1024 ** 2) throw new Error('更新缓存空间不足，请清理磁盘后重试。')
  const work = await mkdtemp(join(directory, 'handoff-'))
  const previous = join(work, 'previous.exe')
  const executable = join(work, 'StudioUpdate.exe')
  try {
    if (!(await lstat(installation.previous)).isFile()) throw new Error()
    await copyFile(installation.previous, previous)
    if (await digest(previous) !== installation.hash) throw new Error()
  } catch { throw new Error('旧安装包缺失或校验失败。已保留现有版本，请手动安装。') }
  // The helper must live outside the directory the NSIS uninstaller replaces.
  await writeFile(executable, await readFile(helper), { flag: 'wx' })
  return async () => {
    const args = [String(process.pid), installation.executable, installation.version, installation.scope,
      installation.hash, installer, asset.version, asset.hash]
    const child = spawn(executable, args, { cwd: work, detached: true, stdio: 'ignore', windowsHide: true })
    let failed = false
    child.once('error', () => { failed = true })
    child.unref()
    // The parent grants permission only after both stores have shut down cleanly.
    for (let i = 0; i < 100 && !failed && child.exitCode === null; i++) {
      if ((await readFile(join(work, 'ready'), 'utf8').catch(() => '')) === String(child.pid)) {
        return () => writeFile(join(work, 'apply'), 'ok', { flag: 'wx' })
      }
      await delay(80)
    }
    throw new Error('更新程序启动失败，请重试或手动安装。')
  }
}
