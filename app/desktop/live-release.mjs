import { createHash, randomUUID } from 'node:crypto'
import * as nodeFs from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'

// Electron's patched fs presents an app.asar as a directory. Release identity
// must use the actual archive bytes, both when checking a slot and hashing it.
const fs = process.versions.electron ? createRequire(import.meta.url)('original-fs') : nodeFs
const { closeSync, lstatSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, writeFileSync } = fs

const BUILD_ID = /^[a-f0-9]{64}$/
export const LIVE_UPDATE_DELAY = 2_000
export const LIVE_EDITOR_REASONS = new Set(['editing', 'draft', 'canvas-save', 'chat-save', 'unsaved-media', 'apply-error', 'busy'])
const WAIT_REASONS = new Set([...LIVE_EDITOR_REASONS, 'confirmation', 'restarting', 'generation', 'not-ready', 'invalid'])

function realEntry(path, directory = false) {
  try {
    const entry = lstatSync(path)
    return (directory ? entry.isDirectory() : entry.isFile()) && !entry.isSymbolicLink() &&
      (process.platform === 'win32'
        ? realpathSync.native(path).toLowerCase() === resolve(path).toLowerCase()
        : realpathSync.native(path) === resolve(path))
  } catch { return false }
}

export function liveReleaseFor(executable, { release, packaged, platform = process.platform } = {}) {
  if (!release || !packaged || platform !== 'win32' || basename(executable) !== 'Walangx Studio.exe') return null
  const version = dirname(executable)
  const id = basename(version)
  const versions = dirname(version)
  const root = dirname(versions)
  if (!BUILD_ID.test(id) || basename(versions) !== 'versions' || !realEntry(version, true) || !realEntry(executable)) return null
  const launcher = join(root, 'Launcher.exe')
  if (!realEntry(launcher) || !realEntry(root, true) || !realEntry(versions, true)) return null
  const current = join(root, 'current')
  const statusFile = join(root, 'running.json')
  let previous = ''

  function nextBuild() {
    try {
      if (!realEntry(current) || lstatSync(current).size !== 65) return ''
      const candidate = readFileSync(current, 'latin1')
      if (candidate.length !== 65 || candidate[64] !== '\n') return ''
      const build = candidate.slice(0, -1)
      if (!BUILD_ID.test(build) || id === build) return ''
      const directory = join(versions, build)
      if (!realEntry(directory, true) || !realEntry(join(directory, 'Walangx Studio.exe')) ||
          !realEntry(join(directory, 'resources', 'app.asar')) || !realEntry(launcher)) return ''
      return build
    } catch { return '' }
  }

  function verifyBuild(build) {
    if (!build || nextBuild() !== build) return false
    let fd
    try {
      fd = openSync(join(versions, build, 'resources', 'app.asar'), 'r')
      const hash = createHash('sha256')
      const bytes = Buffer.alloc(512 * 1024)
      for (let size; (size = readSync(fd, bytes, 0, bytes.length, null)) > 0;) hash.update(bytes.subarray(0, size))
      return hash.digest('hex') === build
    } catch { return false }
    finally { if (fd !== undefined) closeSync(fd) }
  }

  function report(state, targetBuildId, reason) {
    const record = { buildId: id, pid: process.pid, state }
    if (BUILD_ID.test(targetBuildId || '')) record.targetBuildId = targetBuildId
    if (WAIT_REASONS.has(reason)) record.reason = reason
    const key = JSON.stringify(record)
    if (previous === key && realEntry(statusFile)) return
    const scratch = join(root, `.running-${process.pid}-${randomUUID()}.tmp`)
    try {
      writeFileSync(scratch, JSON.stringify({ ...record, updatedAt: Date.now() }) + '\n', { flag: 'wx' })
      renameSync(scratch, statusFile)
      previous = key
    } catch {
      // A status-write failure never interrupts the running workbench.
      try { if (realEntry(scratch)) rmSync(scratch) } catch { /* Retry on the next pulse. */ }
    }
  }
  return { id, root, launcher, nextBuild, verifyBuild, report }
}
