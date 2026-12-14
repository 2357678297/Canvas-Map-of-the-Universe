import { createRequire } from 'node:module'
import { dirname, join, parse } from 'node:path'

// Electron's regular fs treats app.asar as a virtual directory. Count the archive once on disk.
const disk = createRequire(import.meta.url)(process.versions.electron ? 'original-fs' : 'node:fs').promises

async function programBytes(directory, fs) {
  const pending = [directory]
  let bytes = 0
  while (pending.length) {
    const dir = pending.pop()
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) pending.push(path)
      else if (entry.isFile()) {
        const info = await fs.lstat(path)
        if (info.isFile()) bytes += info.size
      }
    }
  }
  return bytes
}

export function createProgramSpaceReader(executable, fs = disk) {
  const directory = dirname(executable)
  const root = parse(directory).root
  let inFlight
  return function readSpace() {
    if (inFlight) return inFlight
    // Each visit refreshes both measurements. A failed measurement leaves the other available.
    inFlight = Promise.allSettled([
      fs.statfs(directory, { bigint: true }).then(({ bavail, bsize }) => Number(bavail * bsize)),
      directory === root ? Promise.resolve(null) : programBytes(directory, fs),
    ]).then(([available, program]) => ({
      drive: root.replace(/[\\/]$/, '') || root,
      availableBytes: available.status === 'fulfilled' ? available.value : null,
      programBytes: program.status === 'fulfilled' ? program.value : null,
    })).finally(() => { inFlight = undefined })
    return inFlight
  }
}
