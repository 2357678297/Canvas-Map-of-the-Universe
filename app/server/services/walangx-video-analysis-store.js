import fs from 'node:fs'
import { dirname, join } from 'node:path'
import { normalizeVideoEvidencePack, VIDEO_ANALYSIS_TERMINAL_STATUSES } from './walangx-video-evidence-schema.js'

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(temporary, file)
}

function safeFileId(value) {
  const id = String(value || '').trim()
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('视频分析记录 ID 无效')
  return id
}

export function createWalangxVideoAnalysisStore({ dataDir } = {}) {
  if (!dataDir) throw new Error('video analysis store dataDir is required')
  const root = join(dataDir, 'video-analysis')
  const jobsDir = join(root, 'jobs')
  const evidenceDir = join(root, 'evidence')
  const reportsDir = join(root, 'reports')
  const indexFile = join(root, 'idempotency.json')
  const reportIndexFile = join(root, 'report-idempotency.json')

  function jobFile(id) { return join(jobsDir, `${safeFileId(id)}.json`) }
  function evidenceFile(id) { return join(evidenceDir, `${safeFileId(id)}.json`) }
  function reportFile(id) { return join(reportsDir, `${safeFileId(id)}.json`) }
  function getJob(id) { return readJson(jobFile(id), null) }
  function getEvidence(id) { return readJson(evidenceFile(id), null) }
  function getReport(id) { return readJson(reportFile(id), null) }
  function getReportByCacheKey(key) {
    const id = (readJson(reportIndexFile, {}) || {})[String(key || '').trim()]
    return id ? getReport(id) : null
  }
  function getJobByIdempotencyKey(key) {
    const id = (readJson(indexFile, {}) || {})[String(key || '').trim()]
    return id ? getJob(id) : null
  }

  function saveJob(job) {
    const now = new Date().toISOString()
    const next = { ...job, id: safeFileId(job.id), updatedAt: now }
    writeJsonAtomic(jobFile(next.id), next)
    return structuredClone(next)
  }

  function createJob(job, idempotencyKey) {
    const key = String(idempotencyKey || '').trim()
    const index = readJson(indexFile, {}) || {}
    const existingId = key ? index[key] : ''
    if (existingId) {
      const existing = getJob(existingId)
      if (existing) return { job: existing, reused: true }
    }
    if (getJob(job.id)) return { job: getJob(job.id), reused: true }
    const saved = saveJob({ ...job, createdAt: job.createdAt || new Date().toISOString() })
    if (key) {
      index[key] = saved.id
      writeJsonAtomic(indexFile, index)
    }
    return { job: saved, reused: false }
  }

  function updateJob(id, patch = {}) {
    const current = getJob(id)
    if (!current) return null
    return saveJob({ ...current, ...patch, id: current.id, userId: current.userId, assetId: current.assetId })
  }

  function saveEvidence(input) {
    const pack = normalizeVideoEvidencePack(input)
    writeJsonAtomic(evidenceFile(pack.id), pack)
    return structuredClone(pack)
  }

  function saveReport(pack, cacheKey = '') {
    const id = safeFileId(pack?.id)
    const saved = { ...pack, id }
    writeJsonAtomic(reportFile(id), saved)
    const key = String(cacheKey || '').trim()
    if (key) {
      const index = readJson(reportIndexFile, {}) || {}
      index[key] = id
      writeJsonAtomic(reportIndexFile, index)
    }
    return structuredClone(saved)
  }

  function listRecoverableJobs() {
    let files = []
    try { files = fs.readdirSync(jobsDir).filter(name => name.endsWith('.json')) } catch { return [] }
    return files.map(name => readJson(join(jobsDir, name), null)).filter(job => job && !VIDEO_ANALYSIS_TERMINAL_STATUSES.includes(job.status))
  }

  return { getJob, getJobByIdempotencyKey, getEvidence, getReport, getReportByCacheKey, saveJob, createJob, updateJob, saveEvidence, saveReport, listRecoverableJobs }
}
