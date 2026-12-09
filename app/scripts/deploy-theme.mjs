import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  PRODUCTION_ROOT,
  RUNNER_PATH,
  RUNNER_SHA256,
  baselineInventory,
  sha256,
  validateDeployment,
  validateThemeFiles,
} from './validate-theme-deployment.mjs'
import { capturePreservation, comparePreservation, VOLATILE_PRESERVATION_PATHS } from './production-preservation.mjs'

export const THEME_REPORT_ID = 'release_report_8f5a50d9-4a49-4b1d-9d6b-2c7f3f0db1d4'
export const REVIEWED_RUNNER_SHA256 = '31564380055D428B4B250BDEC023810D980825FE26A0D919DCFDA7B93AB2FEE2'.toLowerCase()
const REVIEWED_RUNNER_BASENAME = 'walangx-patch-runner-reviewed-v2.sh'
const RELEASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/
const REPORT_ID_PATTERN = /^release_report_[A-Za-z0-9-]+$/
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPORT_RELATIVE_PATH = 'server/data/release-reports.json'
const CURRENT_RELEASE_PATH = '.releases/current'
const PATCH_LOG = releaseId => `/tmp/walangx-precision-patch-${releaseId}.log`

const readJson = filename => JSON.parse(fs.readFileSync(filename, 'utf8'))
const readText = filename => fs.readFileSync(filename, 'utf8')
const writeAtomic = (filename, content) => {
  const temporary = `${filename}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`
  const mode = fs.existsSync(filename) ? fs.statSync(filename).mode & 0o777 : 0o600
  fs.writeFileSync(temporary, content, { encoding: 'utf8', mode, flag: 'wx' })
  fs.chmodSync(temporary, mode)
  fs.renameSync(temporary, filename)
}
const nowIso = () => new Date().toISOString()
function beijingDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value)
  return `${parts.find(part => part.type === 'year').value}-${parts.find(part => part.type === 'month').value}-${parts.find(part => part.type === 'day').value}`
}
function fileSha(filename) {
  return sha256(fs.readFileSync(filename))
}
function assertRegularFile(filename, label) {
  if (!fs.existsSync(filename) || !fs.statSync(filename).isFile()) throw new Error(`${label} missing or not a regular file: ${filename}`)
}

export function checkLaunch({ root, patchText, runnerText, manifest, snapshot, releaseId, report, allowMissingReport = false }) {
  const inventory = baselineInventory(snapshot)
  const result = validateDeployment({ patchText, runnerText, manifest, inventory })
  if (root !== PRODUCTION_ROOT || snapshot?.root !== PRODUCTION_ROOT) result.errors.push('fixed production root mismatch')
  if (!RELEASE_ID_PATTERN.test(releaseId || '')) result.errors.push('canonical unique release id required')
  if (!report && !allowMissingReport) result.errors.push('theme report missing')
  if (report && (report.id !== THEME_REPORT_ID || report.status !== 'draft' || report.deployment != null || report.productAnnouncement != null)) {
    result.errors.push('theme report must be an undeployed draft with no announcement')
  }
  result.pass = result.errors.length === 0
  return result
}

function reviewedRunnerPath(patch) {
  return process.env.WALANGX_REVIEWED_RUNNER_PATH || path.join(path.dirname(path.resolve(patch)), REVIEWED_RUNNER_BASENAME)
}

function assertReviewedRunner(filename) {
  assertRegularFile(filename, 'reviewed runner')
  const digest = fileSha(filename)
  if (digest !== REVIEWED_RUNNER_SHA256) throw new Error(`reviewed runner identity mismatch; required ${REVIEWED_RUNNER_SHA256}`)
  const text = readText(filename)
  if (!text.startsWith('#!/usr/bin/env bash\n') || !text.includes('Reviewed v2 runner')) throw new Error('reviewed runner provenance marker missing')
  return { filename, sha256: digest, text }
}

function swapRunner(reviewed) {
  assertRegularFile(RUNNER_PATH, 'authoritative runner')
  const original = fs.readFileSync(RUNNER_PATH)
  const originalHash = sha256(original)
  if (originalHash !== RUNNER_SHA256) throw new Error(`authoritative runner identity mismatch; required ${RUNNER_SHA256}`)
  const mode = fs.statSync(RUNNER_PATH).mode & 0o777
  const temporary = `${RUNNER_PATH}.reviewed-${process.pid}`
  fs.writeFileSync(temporary, reviewed.text, { encoding: 'utf8', mode: 0o755, flag: 'wx' })
  fs.chmodSync(temporary, mode | 0o111)
  fs.renameSync(temporary, RUNNER_PATH)
  if (fileSha(RUNNER_PATH) !== reviewed.sha256) throw new Error('reviewed runner installation hash mismatch')
  return { original, mode, swapped: true }
}

function restoreRunner(state) {
  if (!state?.swapped) return
  const temporary = `${RUNNER_PATH}.restore-${process.pid}`
  fs.writeFileSync(temporary, state.original, { mode: state.mode, flag: 'wx' })
  fs.chmodSync(temporary, state.mode)
  fs.renameSync(temporary, RUNNER_PATH)
  if (fileSha(RUNNER_PATH) !== RUNNER_SHA256) throw new Error('authoritative runner restoration hash mismatch')
}

function withReviewedRunner(reviewed, action) {
  const state = swapRunner(reviewed)
  try {
    return action()
  } finally {
    restoreRunner(state)
  }
}

export function invokeCheckedRunner(result, { root, patch, releaseId, spawn = spawnSync, runnerPath = RUNNER_PATH, reviewed } = {}) {
  if (!result?.pass) throw new Error('deployment blocked before runner invocation')
  const run = () => {
    const execution = spawn(runnerPath, [root, path.resolve(patch), releaseId, THEME_REPORT_ID], { stdio: 'inherit', shell: false })
    if (execution.error) throw execution.error
    if (execution.status !== 0) throw new Error(`authoritative runner exited ${execution.status}`)
    return execution
  }
  return reviewed ? withReviewedRunner(reviewed, run) : run()
}

function invokeRollbackRunner({ root, releaseId, spawn = spawnSync, reviewed }) {
  const run = () => {
    const execution = spawn(RUNNER_PATH, ['--rollback', root, releaseId], { stdio: 'inherit', shell: false })
    if (execution.error) throw execution.error
    if (execution.status !== 0) throw new Error(`authoritative runner rollback exited ${execution.status}`)
    return execution
  }
  return reviewed ? withReviewedRunner(reviewed, run) : run()
}

function ledgerPath(root) {
  return path.join(root, REPORT_RELATIVE_PATH)
}

function createDraftRecord(releaseId, parentReleaseId, summary = {}) {
  const current = nowIso()
  return {
    id: THEME_REPORT_ID,
    status: 'draft',
    dateKey: beijingDate(new Date(current)),
    sourceAgent: 'deploy-theme-wrapper',
    changeScope: summary.changeScope || '生产 UI 主题系统精确替换',
    releaseId: '',
    parentReleaseId: parentReleaseId || '',
    userSummary: summary.userSummary || '部署 UI 主题系统并验证公开与管理员主题流程。',
    internalSummary: summary.internalSummary || `release=${releaseId}; runner=reviewed-v2; announcements=manual`,
    failureNote: '',
    deployment: null,
    productAnnouncement: null,
    createdAt: current,
    updatedAt: current,
  }
}

function bootstrapDraft(root, releaseId, summary = {}) {
  const filename = ledgerPath(root)
  assertRegularFile(filename, 'release ledger')
  const originalText = readText(filename)
  const state = JSON.parse(originalText)
  if (!Array.isArray(state.records)) throw new Error('release ledger records missing')
  const index = state.records.findIndex(record => record.id === THEME_REPORT_ID)
  let created = false
  if (index < 0) {
    if (!REPORT_ID_PATTERN.test(THEME_REPORT_ID)) throw new Error('theme report id is invalid')
    state.records.push(createDraftRecord(releaseId, state.records.find(record => record.status === 'verified')?.releaseId || '', summary))
    created = true
    writeAtomic(filename, JSON.stringify(state, null, 2) + '\n')
  } else {
    const record = state.records[index]
    if (record.status !== 'draft' || record.deployment != null || record.productAnnouncement != null) {
      throw new Error('theme report must be an undeployed draft with no announcement')
    }
    if (!record.userSummary || !record.internalSummary) throw new Error('theme report draft summaries are incomplete')
  }
  const current = JSON.parse(readText(filename))
  const report = current.records.find(record => record.id === THEME_REPORT_ID)
  return { filename, originalText, created, report }
}

function updateReport(root, releaseId, parentReleaseId, checks, details, passed) {
  const filename = ledgerPath(root)
  const state = readJson(filename)
  const index = state.records.findIndex(record => record.id === THEME_REPORT_ID)
  if (index < 0) throw new Error('theme report missing during finalization')
  const record = state.records[index]
  if (!['draft', 'deployed'].includes(record.status) || record.productAnnouncement) throw new Error('theme report is not available for verification')
  const verifiedAt = nowIso()
  record.dateKey = beijingDate(new Date(verifiedAt))
  record.releaseId = releaseId
  record.parentReleaseId = parentReleaseId || record.parentReleaseId || ''
  record.deployment = {
    deployedAt: record.deployment?.deployedAt || verifiedAt,
    verifiedAt,
    health: checks.health === true,
    entryVerified: checks.entryVerified === true,
    themeVerified: checks.themeVerified === true,
    preservationVerified: checks.preservationVerified === true,
    details: String(details || '').slice(0, 12000),
  }
  if (passed) {
    record.status = 'verified'
    record.failureNote = ''
  } else {
    record.status = 'failed'
    record.userSummary = ''
    record.failureNote = String(details || '部署或验证未通过，用户摘要已撤销。').slice(0, 12000)
    record.productAnnouncement = null
  }
  record.updatedAt = verifiedAt
  state.records[index] = record
  writeAtomic(filename, JSON.stringify(state, null, 2) + '\n')
  return record
}

function restoreBootstrappedDraft(bootstrap) {
  if (bootstrap?.created) writeAtomic(bootstrap.filename, bootstrap.originalText)
}

async function request(baseUrl, relative, headers = {}) {
  const url = new URL(relative, baseUrl).toString()
  const response = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(10000) })
  const body = await response.text()
  return { url, status: response.status, headers: response.headers, body }
}

function jsonBody(response, label) {
  try {
    return JSON.parse(response.body)
  } catch {
    throw new Error(`${label} returned invalid JSON (status ${response.status})`)
  }
}

function assetPaths(html) {
  const found = []
  for (const match of html.matchAll(/(?:src|href)=["'](\/[^"']+\.(?:js|css)(?:\?[^"']*)?)["']/g)) {
    const value = match[1].split('?')[0]
    if (!found.includes(value) && !value.startsWith('/api/')) found.push(value)
  }
  return found
}

async function verifyRuntime(baseUrl, adminToken) {
  const checks = { health: false, entryVerified: false, themeVerified: false, authenticatedThemeVerified: false, details: [] }
  const health = await request(baseUrl, '/health')
  const healthJson = health.status === 200 ? jsonBody(health, '/health') : null
  checks.health = health.status === 200 && healthJson?.ok === true
  checks.details.push(`health=${health.status}`)

  const entries = ['/', '/login', '/arch-preview']
  const assets = new Set()
  for (const entry of entries) {
    const response = await request(baseUrl, entry)
    const isHtml = response.status === 200 && /<html[\s>]/i.test(response.body) && /<script/i.test(response.body)
    if (!isHtml) checks.details.push(`entry=${entry}:${response.status}`)
    for (const asset of assetPaths(response.body)) assets.add(asset)
  }
  for (const asset of assets) {
    const response = await request(baseUrl, asset)
    if (response.status !== 200) checks.details.push(`asset=${asset}:${response.status}`)
  }
  checks.entryVerified = checks.details.every(item => !item.startsWith('entry=') && !item.startsWith('asset='))

  const theme = await request(baseUrl, '/api/ui-theme')
  const themeJson = theme.status === 200 ? jsonBody(theme, '/api/ui-theme') : null
  const css = await request(baseUrl, '/api/ui-theme.css')
  const publicTheme = theme.status === 200 && themeJson?.ok === true && themeJson.theme && css.status === 200
    && /:root|\[data-theme="light"\]/.test(css.body)
  checks.themeVerified = publicTheme
  checks.details.push(`theme=${theme.status};css=${css.status}`)

  if (!adminToken) {
    checks.details.push('admin-theme=token-missing')
  } else {
    const auth = { authorization: `Bearer ${adminToken}` }
    const admin = await request(baseUrl, '/api/admin/ui-theme', auth)
    const adminCss = await request(baseUrl, '/api/admin/ui-theme.css', auth)
    const adminJson = admin.status === 200 ? jsonBody(admin, '/api/admin/ui-theme') : null
    checks.authenticatedThemeVerified = admin.status === 200 && adminJson?.ok === true && adminCss.status === 200
      && /:root|\[data-theme="light"\]/.test(adminCss.body)
    checks.details.push(`admin-theme=${admin.status};admin-css=${adminCss.status}`)
  }
  checks.details = checks.details.join(',')
  return checks
}

function resolveAdminToken() {
  return process.env.WALANGX_THEME_ADMIN_TOKEN || process.env.WALANGX_ADMIN_TOKEN || ''
}

function expectedReleasePaths(releaseId) {
  return [
    `.releases/${releaseId}/release-id`,
    `.releases/${releaseId}/parent-id`,
    `.releases/${releaseId}/started-at`,
    `.releases/${releaseId}/report-id`,
    `.releases/${releaseId}/patch-path`,
    `.releases/${releaseId}/targets.tsv`,
    `.releases/${releaseId}/applied-at`,
    `.releases/${releaseId}/repository-verification.json`,
  ]
}

function writeEvidence(root, releaseId, evidence) {
  const filename = path.join(root, '.releases', releaseId, 'repository-verification.json')
  writeAtomic(filename, JSON.stringify(evidence, null, 2) + '\n')
  return filename
}

function setCurrentRelease(root, releaseId) {
  const filename = path.join(root, '.releases', 'current')
  writeAtomic(filename, `${releaseId}\n`)
  if (readText(filename).trim() !== releaseId) throw new Error('current release pointer verification failed')
}

function rollbackAndVerify({ root, releaseId, reviewed, before, absentPaths, reason }) {
  const backup = path.join(root, 'backups', `precision-patch-${releaseId}`)
  const release = path.join(root, '.releases', releaseId)
  if (fs.existsSync(backup)) invokeRollbackRunner({ root, releaseId, reviewed })
  else if (fs.existsSync(release)) throw new Error(`runner left an incomplete release without rollback backup: ${reason}`)
  const rollbackAfter = capturePreservation(root, { absentPaths })
  const rollbackCheck = comparePreservation(before, rollbackAfter, {
    allowedPaths: [...VOLATILE_PRESERVATION_PATHS, REPORT_RELATIVE_PATH],
    allowedReportId: THEME_REPORT_ID,
    allowNewRelease: false,
    allowedCreatedPaths: [],
  })
  if (!rollbackCheck.pass) throw new Error(`rollback preservation failed: ${reason}; ${rollbackCheck.errors.join('; ')}`)
  return rollbackCheck
}

export async function main(args = process.argv.slice(2)) {
  if (!args.length || (args.length === 1 && args[0] === '--check')) {
    const result = validateThemeFiles(REPO_ROOT, { baseline: '.tmp/theme-deployment-baseline.json' })
    console.log(JSON.stringify({ mode: 'check-only', ...result }, null, 2))
    return result.pass ? 0 : 1
  }
  if (args.length !== 5 || args[0] !== '--execute') throw new Error('usage: --check OR --execute PATCH MANIFEST BASELINE RELEASE_ID (on production host)')
  if (process.platform !== 'linux') throw new Error('execute requires the existing production Linux host; local mode is check-only')

  const [, patch, manifestPath, baselinePath, releaseId] = args
  const root = PRODUCTION_ROOT
  if (fs.realpathSync(root) !== root || !fs.statSync(RUNNER_PATH).isFile()) throw new Error('production root or runner is not canonical')
  if (!RELEASE_ID_PATTERN.test(releaseId)) throw new Error('invalid release id')
  const manifest = readJson(manifestPath)
  const baseline = readJson(baselinePath)
  const reviewed = assertReviewedRunner(reviewedRunnerPath(patch))
  const patchText = readText(patch)
  const parentReleaseId = readText(path.join(root, '.releases/current')).trim()
  const absentPaths = [...new Set([...(baseline.absentPaths || []), ...manifest.targets.filter(target => target.beforeSha256 === 'ABSENT').map(target => target.path)])]
  const bootstrap = bootstrapDraft(root, releaseId, {
    changeScope: manifest.changeScope,
    userSummary: manifest.userSummary,
    internalSummary: manifest.internalSummary,
  })
  let before
  let launch
  let runnerInvoked = false
  try {
    before = capturePreservation(root, { absentPaths })
    launch = checkLaunch({
      root,
      patchText,
      runnerText: readText(RUNNER_PATH),
      manifest,
      snapshot: before,
      releaseId,
      report: bootstrap.report,
    })
    if (fileSha(reviewed.filename) !== REVIEWED_RUNNER_SHA256) launch.errors.push('reviewed runner changed after precheck')
    if (fileSha(RUNNER_PATH) !== RUNNER_SHA256) launch.errors.push('authoritative runner changed before invocation')
    for (const relative of [`.releases/${releaseId}`, `backups/precision-patch-${releaseId}`]) {
      if (fs.existsSync(path.join(root, relative))) launch.errors.push(`release or backup already exists: ${relative}`)
    }
    launch.pass = launch.errors.length === 0
    console.log(JSON.stringify({ mode: 'execute-precheck', ...launch, reviewedRunnerSha256: reviewed.sha256 }, null, 2))
    if (!launch.pass) {
      restoreBootstrappedDraft(bootstrap)
      return 1
    }

    runnerInvoked = true
    invokeCheckedRunner(launch, { root, patch, releaseId, reviewed })
    const afterRunner = capturePreservation(root, { absentPaths })
    const expected = expectedReleasePaths(releaseId)
    const prePointer = comparePreservation(before, afterRunner, {
      allowedPaths: [...launch.targets, REPORT_RELATIVE_PATH, ...VOLATILE_PRESERVATION_PATHS],
      allowedReportId: THEME_REPORT_ID,
      allowNewRelease: true,
      releaseId,
      expectedReleasePaths: expected.filter(relative => relative !== `.releases/${releaseId}/repository-verification.json`),
      allowedCreatedPaths: launch.targets.filter(target => manifest.targets.find(item => item.path === target)?.beforeSha256 === 'ABSENT'),
    })
    if (!prePointer.pass) throw new Error(`preservation gate failed: ${prePointer.errors.join('; ')}`)

    const runtime = await verifyRuntime(process.env.WALANGX_THEME_BASE_URL || 'http://127.0.0.1:3001', resolveAdminToken())
    const allRuntime = runtime.health && runtime.entryVerified && runtime.themeVerified && runtime.authenticatedThemeVerified
    if (!allRuntime) throw new Error(`runtime verification failed: ${runtime.details}`)

    const evidence = {
      releaseId,
      reportId: THEME_REPORT_ID,
      parentReleaseId,
      runner: RUNNER_PATH,
      runnerSha256: launch.runnerSha256,
      reviewedRunnerSha256: reviewed.sha256,
      targets: launch.targets,
      replacementTotal: launch.replacementTotal,
      runtime,
      preservation: prePointer,
      runnerLog: PATCH_LOG(releaseId),
      generatedAt: nowIso(),
    }
    writeEvidence(root, releaseId, evidence)
    setCurrentRelease(root, releaseId)
    const finalBeforeReport = capturePreservation(root, { absentPaths })
    const finalPreservation = comparePreservation(before, finalBeforeReport, {
      allowedPaths: [...launch.targets, REPORT_RELATIVE_PATH, CURRENT_RELEASE_PATH, ...VOLATILE_PRESERVATION_PATHS],
      allowedReportId: THEME_REPORT_ID,
      allowNewRelease: true,
      releaseId,
      expectedReleasePaths: expected,
      allowedCreatedPaths: launch.targets.filter(target => manifest.targets.find(item => item.path === target)?.beforeSha256 === 'ABSENT'),
    })
    if (!finalPreservation.pass) throw new Error(`final preservation gate failed: ${finalPreservation.errors.join('; ')}`)

    const checks = { health: runtime.health, entryVerified: runtime.entryVerified, themeVerified: runtime.themeVerified, preservationVerified: finalPreservation.pass }
    const details = `${runtime.details}; release=${releaseId}; runner=reviewed-v2`
    evidence.preservation = finalPreservation
    evidence.reportStatus = 'verified'
    evidence.closedAt = nowIso()
    writeEvidence(root, releaseId, evidence)
    updateReport(root, releaseId, parentReleaseId, checks, details, true)
    console.log(JSON.stringify(evidence, null, 2))
    return finalPreservation.pass ? 0 : 1
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    let rollback = null
    if (runnerInvoked && before) {
      try {
        rollback = rollbackAndVerify({ root, releaseId, reviewed, before, absentPaths, reason })
      } catch (rollbackError) {
        throw new Error(`${reason}; ${rollbackError instanceof Error ? rollbackError.message : rollbackError}`)
      }
      try {
        updateReport(root, releaseId, parentReleaseId, {
          health: false,
          entryVerified: false,
          themeVerified: false,
          preservationVerified: rollback.pass,
        }, `${reason}; rollback=${rollback.pass ? 'passed' : 'failed'}`, false)
      } catch (reportError) {
        throw new Error(`${reason}; rollback=${rollback.pass ? 'passed' : 'failed'}; report finalization failed: ${reportError.message}`)
      }
      console.error(JSON.stringify({ mode: 'execute-failed', releaseId, reportId: THEME_REPORT_ID, reason, rollback }, null, 2))
      return 1
    }
    restoreBootstrappedDraft(bootstrap)
    throw error
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code }).catch(error => { console.error(error.message); process.exitCode = 1 })
}
