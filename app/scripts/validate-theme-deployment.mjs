import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const PRODUCTION_ROOT = '/www/wwwroot/walangx.cn'
export const RUNNER_PATH = '/usr/local/sbin/walangx-patch-runner'
export const RUNNER_SHA256 = 'e3c8fe1fe02c8d549f6d3c9d1f38382252f890bfac661b325ac308623ad5bf30'
export const THEME_TARGETS = ['server/server.js', 'server/routes/ui-theme.js', 'server/services/ui-theme-service.js', 'server/utils/ui-theme.js']
export const sha256 = value => crypto.createHash('sha256').update(value).digest('hex')
const hashPattern = /^[0-9a-f]{64}$/
const hashOrAbsentPattern = /^(?:[0-9a-f]{64}|ABSENT)$/
const fields = ['source-agent', 'change-scope', 'user-summary', 'internal-summary']

export function targetError(target) {
  if (typeof target !== 'string' || !/^[A-Za-z0-9_.\/-]+$/.test(target)
    || target.startsWith('/') || target.split('/').some(part => !part || part === '.' || part === '..')) return 'noncanonical relative path'
  if (['server/data', '.git', '.deploy-tmp', 'dist'].some(prefix => target === prefix || target.startsWith(`${prefix}/`))) return 'prohibited by authoritative runner'
  return null
}

export function parsePatch(text) {
  const errors = []
  const lines = text.split('\n')
  const values = name => lines.filter(line => line.startsWith(`# ${name}: `)).map(line => line.slice(name.length + 4))
  if (lines.filter(line => line === '# precision-patch: v1').length !== 1) errors.push('exactly one precision-patch: v1 marker required')
  for (const field of fields) {
    const rows = values(field)
    if (rows.length !== 1 || !rows[0].trim()) errors.push(`one nonempty ${field} declaration required`)
  }
  const targets = values('target')
  if (!targets.length || new Set(targets).size !== targets.length) errors.push('nonempty unique target declarations required')
  const expected = new Map()
  const hashes = values('expected-sha256')
  for (const row of hashes) {
    const match = /^([A-Za-z0-9_.\/-]+) (ABSENT|[0-9a-f]{64})$/.exec(row)
    if (!match) { errors.push(`malformed target-qualified expected-sha256: ${row}`); continue }
    if (expected.has(match[1])) errors.push(`duplicate expected-sha256: ${match[1]}`)
    expected.set(match[1], match[2])
    if (!targets.includes(match[1])) errors.push(`hash for undeclared target: ${match[1]}`)
  }
  if (targets.length !== hashes.length) errors.push('target/hash declaration count mismatch')
  for (const target of targets) {
    const problem = targetError(target)
    if (problem) errors.push(`${target}: ${problem}`)
    if (!expected.has(target)) errors.push(`missing expected-sha256 for ${target}`)
  }
  if (/(^|\s)(tar\s+-x|cp\s+(-a|-r)|mv\s+.*dist|rm\s+-rf\s+.*dist|server\/data|dataDir)/im.test(text)) errors.push('operation rejected by authoritative runner')
  return { targets, expected, errors }
}

export function validateManifest(manifest) {
  const errors = []
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return ['reviewed replacement manifest required']
  if (manifest.protocol !== 'precision-replacements-v1') errors.push('manifest protocol mismatch')
  for (const key of ['sourceAgent', 'changeScope', 'userSummary', 'internalSummary']) {
    if (typeof manifest[key] !== 'string' || !manifest[key].trim() || /[\r\n]/.test(manifest[key])) errors.push(`invalid manifest ${key}`)
  }
  if (manifest.rollback?.strategy !== 'runner-backup') errors.push('rollback.strategy must be runner-backup')
  const targets = Array.isArray(manifest.targets) ? manifest.targets : []
  if (!targets.length) errors.push('manifest targets required')
  const seen = new Set()
  for (const target of targets) {
    const targetPath = target?.path
    const problem = targetError(targetPath)
    if (problem) errors.push(`${targetPath}: ${problem}`)
    if (seen.has(targetPath)) errors.push(`duplicate manifest target: ${targetPath}`)
    seen.add(targetPath)
    const beforeAbsent = target?.beforeSha256 === 'ABSENT'
    if (!hashOrAbsentPattern.test(target?.beforeSha256 || '') || !hashPattern.test(target?.afterSha256 || '')
      || (!beforeAbsent && target.beforeSha256 === target.afterSha256)) {
      errors.push(`distinct before/after SHA-256 required: ${targetPath}`)
    }
    if (beforeAbsent) {
      if (typeof target.createContent !== 'string' || !target.createContent) errors.push(`createContent required for absent target: ${targetPath}`)
      else if (Buffer.from(target.createContent, 'utf8').toString('utf8') !== target.createContent) errors.push(`createContent must be UTF-8: ${targetPath}`)
      else if (sha256(target.createContent) !== target.afterSha256) errors.push(`createContent after SHA-256 mismatch: ${targetPath}`)
      if (target.replacements !== undefined && (!Array.isArray(target.replacements) || target.replacements.length)) errors.push(`absent target replacements must be empty: ${targetPath}`)
    } else {
      if (target.createContent !== undefined) errors.push(`createContent is only valid for absent targets: ${targetPath}`)
      if (!Array.isArray(target?.replacements) || !target.replacements.length) errors.push(`exact replacements required: ${targetPath}`)
      for (const replacement of target?.replacements || []) {
        if (typeof replacement.old !== 'string' || !replacement.old || typeof replacement.new !== 'string'
          || replacement.old === replacement.new || !Number.isSafeInteger(replacement.count) || replacement.count < 1) errors.push(`invalid exact replacement: ${targetPath}`)
      }
    }
  }
  const checks = manifest.workflow?.files
  if (!Array.isArray(checks) || !checks.length) errors.push('nonempty workflow file assertions required')
  for (const check of checks || []) {
    if (!seen.has(check?.path) || !Array.isArray(check?.includes) || !check.includes.length
      || check.includes.some(value => typeof value !== 'string' || !value)) errors.push('workflow assertions must address declared targets with nonempty fragments')
  }
  for (const target of targets) if (!checks?.some(check => check.path === target.path)) errors.push(`missing workflow assertions: ${target.path}`)
  return errors
}

// This function is embedded verbatim; only reviewed JSON supplies variable inputs.
function applyReplacements(manifest) {
  const fs = require('node:fs')
  const path = require('node:path')
  const crypto = require('node:crypto')
  const { execFileSync } = require('node:child_process')
  const root = process.env.WALANGX_PRECISION_ROOT
  if (root !== '/www/wwwroot/walangx.cn' || fs.realpathSync(root) !== root) throw new Error('production root mismatch')
  const hash = value => crypto.createHash('sha256').update(value).digest('hex')
  const safePath = relative => {
    let current = root
    for (const segment of relative.split('/')) {
      current = path.join(current, segment)
      if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error(`symlink target: ${relative}`)
    }
    return current
  }
  let total = 0
  const pending = manifest.targets.map(target => {
    const file = safePath(target.path)
    const exists = fs.existsSync(file)
    if (target.beforeSha256 === 'ABSENT') {
      if (exists) throw new Error(`absent target already exists: ${target.path}`)
      const parent = path.dirname(file)
      if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) throw new Error(`target parent missing: ${target.path}`)
      const text = target.createContent
      const bytes = Buffer.from(text, 'utf8')
      if (bytes.toString('utf8') !== text) throw new Error(`non-UTF8 createContent: ${target.path}`)
      if (hash(bytes) !== target.afterSha256) throw new Error(`after hash mismatch: ${target.path}`)
      return { target, file, text, absent: true }
    }
    if (!exists || !fs.statSync(file).isFile()) throw new Error(`non-file target: ${target.path}`)
    const before = fs.readFileSync(file)
    if (hash(before) !== target.beforeSha256) throw new Error(`before hash mismatch: ${target.path}`)
    const textBefore = before.toString('utf8')
    if (!Buffer.from(textBefore).equals(before)) throw new Error(`non-UTF8 target: ${target.path}`)
    let text = textBefore
    for (const replacement of target.replacements) {
      const count = text.split(replacement.old).length - 1
      if (count !== replacement.count) throw new Error(`replacement count mismatch: ${target.path}`)
      text = text.split(replacement.old).join(replacement.new)
      total += count
    }
    if (hash(text) !== target.afterSha256) throw new Error(`after hash mismatch: ${target.path}`)
    return { target, file, text, absent: false }
  })
  // Validate every precondition before the first write; the runner owns rollback.
  for (const entry of pending) {
    if (entry.absent) {
      if (fs.existsSync(entry.file)) throw new Error(`target appeared before write: ${entry.target.path}`)
      fs.writeFileSync(entry.file, entry.text, { encoding: 'utf8', flag: 'wx' })
    } else {
      if (hash(fs.readFileSync(entry.file)) !== entry.target.beforeSha256) throw new Error(`target changed before write: ${entry.target.path}`)
      fs.writeFileSync(entry.file, entry.text)
    }
    if (hash(fs.readFileSync(entry.file)) !== entry.target.afterSha256) throw new Error(`written hash mismatch: ${entry.target.path}`)
    if (/\.[cm]?js$/.test(entry.file)) execFileSync(process.execPath, ['--check', entry.file], { stdio: 'inherit' })
    console.log(`target=${entry.target.path}\nbefore_sha256=${entry.target.beforeSha256}\nafter_sha256=${entry.target.afterSha256}`)
  }
  for (const check of manifest.workflow.files) {
    const text = fs.readFileSync(path.join(root, check.path), 'utf8')
    for (const fragment of check.includes) if (!text.includes(fragment)) throw new Error(`workflow assertion failed: ${check.path}`)
  }
  console.log(`replacement_total=${total}`)
  console.log('workflow_check=' + 'passed')
}

export function renderPrecisionPatch(manifest) {
  const errors = validateManifest(manifest)
  if (errors.length) throw new Error(errors.join('\n'))
  const json = JSON.stringify(manifest)
  const total = manifest.targets.reduce((sum, target) => sum + (target.replacements || []).reduce((count, replacement) => count + replacement.count, 0), 0)
  return ['#!/usr/bin/env bash', '# precision-patch: v1',
    ...fields.map((field, index) => `# ${field}: ${manifest[['sourceAgent', 'changeScope', 'userSummary', 'internalSummary'][index]]}`),
    ...manifest.targets.flatMap(target => [`# target: ${target.path}`, `# expected-sha256: ${target.path} ${target.beforeSha256}`]),
    `# expected-replacements: ${total}`, '# rollback: runner-backup', `# manifest-sha256: ${sha256(json)}`,
    'set -euo pipefail', "node <<'WALANGX_PRECISION_NODE'", `const manifest = JSON.parse(Buffer.from('${Buffer.from(json).toString('base64')}', 'base64').toString('utf8'));`,
    `(${applyReplacements.toString()})(manifest)`, 'WALANGX_PRECISION_NODE', ''].join('\n')
}

export function baselineInventory(baseline) {
  const inventory = { ...(baseline?.files?.unrelated || {}), ...(baseline?.files?.dist || {}),
    ...(baseline?.files?.server ? { 'server/server.js': baseline.files.server } : {}) }
  for (const relative of baseline?.absentPaths || []) inventory[relative] = { absent: true }
  for (const [relative, value] of Object.entries(baseline?.files?.missing || {})) inventory[relative] = { ...value, absent: true }
  return inventory
}

export function validateDeployment({ patchText, runnerText, inventory, manifest, requiredTargets = THEME_TARGETS }) {
  const parsed = parsePatch(patchText)
  const errors = [...parsed.errors]
  if (typeof runnerText !== 'string' || sha256(runnerText) !== RUNNER_SHA256) errors.push(`authoritative runner identity mismatch; required ${RUNNER_SHA256}`)
  for (const target of requiredTargets) if (!parsed.targets.includes(target)) errors.push(`required theme target undeclared: ${target}`)
  if (!inventory) errors.push('production target inventory required')
  for (const target of parsed.targets) {
    const observed = inventory?.[target]
    const expected = parsed.expected.get(target)
    if (!observed) errors.push(`production target absent or unobserved: ${target}`)
    else if (expected === 'ABSENT') {
      if (!observed.absent) errors.push(`production target expected ABSENT but observed present: ${target}`)
    } else if (observed.absent) errors.push(`production target expected file but observed ABSENT: ${target}`)
    else if (observed.type && observed.type !== 'file') errors.push(`production target is not a regular file: ${target}`)
    else if ((observed.sha256 || observed.hash) !== expected) errors.push(`production before hash mismatch: ${target}`)
  }
  const manifestErrors = validateManifest(manifest)
  errors.push(...manifestErrors)
  if (!manifestErrors.length) {
    const manifestTargets = manifest.targets.map(target => target.path).sort()
    const patchTargets = parsed.targets.slice().sort()
    if (JSON.stringify(manifestTargets) !== JSON.stringify(patchTargets)) errors.push('patch and manifest targets differ')
    if (renderPrecisionPatch(manifest) !== patchText) errors.push('patch differs from reviewed exact-replacement manifest')
  }
  const total = !manifestErrors.length ? manifest.targets.reduce((sum, target) => sum + (target.replacements || []).reduce((count, replacement) => count + replacement.count, 0), 0) : null
  return { pass: errors.length === 0, runner: RUNNER_PATH, runnerSha256: RUNNER_SHA256, targets: parsed.targets, replacementTotal: total, rollback: 'runner-backup', errors }
}

export function validateThemeFiles(root, options = {}) {
  const load = (relative, json = false) => {
    const filename = path.resolve(root, relative)
    if (!fs.existsSync(filename)) return undefined
    const text = fs.readFileSync(filename, 'utf8')
    return json ? JSON.parse(text) : text
  }
  const baseline = load(options.baseline || '.tmp/production-readonly-baseline.json', true)
  return validateDeployment({
    patchText: load(options.patch || '.tmp/ui-theme-patch.sh') || '',
    runnerText: load(options.runner || '.tmp/live-runner-baseline'),
    inventory: baseline ? baselineInventory(baseline) : undefined,
    manifest: load(options.manifest || '.tmp/ui-theme-patch.manifest.json', true),
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
    const result = validateThemeFiles(root)
    console.log(JSON.stringify(result, null, 2))
    if (!result.pass) process.exitCode = 1
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
