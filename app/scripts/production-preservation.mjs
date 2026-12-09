import fs from 'node:fs'
import path from 'node:path'
import { sha256 } from './validate-theme-deployment.mjs'

export const VOLATILE_PRESERVATION_PATHS = Object.freeze([
  'server/data/data-backups/current.enc.json',
  'server/data/local-data-backup-status.json',
  'server/data/provider-runtime-policy.json',
  'logs/api-calls.log',
])

function inventoryTree(directory, prefix, skip = () => false) {
  const output = {}
  if (!fs.existsSync(directory)) return output
  function visit(current, relative) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = relative ? `${relative}/${entry.name}` : entry.name
      if (skip(name)) continue
      const absolute = path.join(current, entry.name)
      if (entry.isSymbolicLink()) output[`${prefix}${name}`] = { type: 'symlink', sha256: sha256(fs.readlinkSync(absolute)) }
      else if (entry.isDirectory()) visit(absolute, name)
      else if (entry.isFile()) output[`${prefix}${name}`] = { type: 'file', bytes: fs.statSync(absolute).size, sha256: sha256(fs.readFileSync(absolute)) }
    }
  }
  visit(directory, '')
  return output
}

export function capturePreservation(root, { dataDir = path.join(root, 'server/data'), absentPaths = [] } = {}) {
  const excluded = ['.git', 'node_modules', '.deploy-tmp', 'backups', 'dist', '.releases', 'server/data', 'server/node_modules']
  const unrelated = inventoryTree(root, '', name => excluded.some(prefix => name === prefix || name.startsWith(`${prefix}/`)))
  const file = relative => {
    const absolute = path.join(root, relative)
    if (!fs.existsSync(absolute)) return null
    return { hash: sha256(fs.readFileSync(absolute)), bytes: fs.statSync(absolute).size }
  }
  const ledgerPath = path.join(dataDir, 'release-reports.json')
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'))
  if (!Array.isArray(ledger.records)) throw new Error('release ledger records missing')
  const records = ledger.records.map(record => ({ id: record.id, status: record.status, sha256: sha256(JSON.stringify(record)) }))
  if (new Set(records.map(record => record.id)).size !== records.length || records.some(record => !record.id)) throw new Error('release ledger identifiers invalid')
  const entry = file('dist/index.html')
  if (entry) entry.html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')
  return {
    generatedAt: new Date().toISOString(), root,
    pointers: { current: fs.readFileSync(path.join(root, '.releases/current'), 'utf8').trim() },
    files: {
      server: file('server/server.js'), entry, unrelated,
      runtimeData: inventoryTree(dataDir, 'server/data/'), dist: inventoryTree(path.join(root, 'dist'), 'dist/'),
      releases: inventoryTree(path.join(root, '.releases'), '.releases/'),
    },
    releaseRecords: records,
    absentPaths: absentPaths.filter(relative => !fs.existsSync(path.join(root, relative))),
  }
}

function diffInventory(before, after, allowed = new Set(), { allowAdded = false } = {}) {
  const missing = [], changed = [], added = []
  for (const [name, value] of Object.entries(before || {})) {
    if (!after?.[name]) missing.push(name)
    else if (!allowed.has(name) && ((value.sha256 || value.hash) !== (after[name].sha256 || after[name].hash)
      || (value.type || 'file') !== (after[name].type || 'file'))) changed.push(name)
  }
  for (const name of Object.keys(after || {})) {
    if (!before?.[name] && !(allowAdded && allowed.has(name))) added.push(name)
  }
  return { missing, changed, added, pass: !missing.length && !changed.length }
}

export function comparePreservation(before, after, {
  allowedPaths = [],
  allowedReportId,
  allowNewRelease = false,
  releaseId,
  expectedReleasePaths = [],
  allowedCreatedPaths = [],
} = {}) {
  const errors = []
  if (!before || !after || before.root !== after.root) errors.push('preservation root mismatch')
  const allowed = new Set(allowedPaths)
  const volatile = new Set(VOLATILE_PRESERVATION_PATHS)
  const allowedCreated = new Set(allowedCreatedPaths)
  if (allowedPaths.some(name => name.startsWith('server/data/') && name !== 'server/data/release-reports.json' && !volatile.has(name))) errors.push('runtime data mutation is outside the deployment contract')
  const releaseAllowed = new Set([
    ...(allowNewRelease ? expectedReleasePaths : []),
    ...allowed,
  ].filter(name => name.startsWith('.releases/')))
  const checks = {
    runtimeData: diffInventory(before?.files?.runtimeData, after?.files?.runtimeData, allowed),
    dist: diffInventory(before?.files?.dist, after?.files?.dist, allowed),
    unrelated: diffInventory(before?.files?.unrelated, after?.files?.unrelated, allowed, { allowAdded: true }),
    releases: diffInventory(before?.files?.releases, after?.files?.releases, releaseAllowed),
  }
  for (const required of ['runtimeData', 'dist', 'unrelated', 'releases']) {
    if (!before?.files?.[required] || !after?.files?.[required]) errors.push(`baseline coverage missing: ${required}`)
    if (!checks[required].pass) errors.push(`preservation drift: ${required}`)
  }
  for (const key of ['runtimeData', 'unrelated']) {
    if (checks[key].added.length) errors.push(`unexpected new files: ${key}`)
  }
  if (!allowNewRelease && (checks.releases.added.length || before?.pointers?.current !== after?.pointers?.current)) errors.push('release history or current pointer changed')
  if (allowNewRelease) {
    if (!releaseId || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(releaseId)) errors.push('releaseId required for release allowance')
    const expected = new Set(expectedReleasePaths)
    const unexpected = checks.releases.added.filter(relative => !expected.has(relative))
    if (unexpected.length) errors.push(`unexpected release artifacts: ${unexpected.join(', ')}`)
    if (before?.pointers?.current !== after?.pointers?.current && after?.pointers?.current !== releaseId) errors.push('current pointer changed to undeclared release')
  }
  if (checks.dist.added.length) errors.push('static files added during deployment')
  const beforeReports = new Map((before?.releaseRecords || []).map(record => [record.id, record]))
  const afterReports = new Map((after?.releaseRecords || []).map(record => [record.id, record]))
  if (!Array.isArray(before?.releaseRecords) || !Array.isArray(after?.releaseRecords)) errors.push('release record hashes absent; recapture a full baseline')
  const releaseDrift = []
  for (const [id, record] of beforeReports) {
    if (!afterReports.has(id) || (id !== allowedReportId && record.sha256 !== afterReports.get(id).sha256)) releaseDrift.push(id)
  }
  if (releaseDrift.length) errors.push('historical release records changed or removed')
  const resurrected = (before?.absentPaths || []).filter(relative => !(after?.absentPaths || []).includes(relative) && !allowedCreated.has(relative))
  if (resurrected.length) errors.push('previously absent paths were created')
  // HTML may change, but production-only style links must survive an entry edit.
  const styles = html => [...(html || '').matchAll(/href=["']([^"']+\.css(?:\?[^"']*)?)["']/g)].map(match => match[1])
  const afterStyles = new Set(styles(after?.files?.entry?.html))
  const oldStyles = styles(before?.files?.entry?.html).filter(url => !/\/assets\/index-[^/]+\.css(?:\?|$)/.test(url))
  const removedStyles = oldStyles.filter(url => !afterStyles.has(url))
  if (removedStyles.length) errors.push('production-only stylesheet link removed')
  return { pass: errors.length === 0, checks, releaseDrift, resurrected, removedStyles, errors }
}
