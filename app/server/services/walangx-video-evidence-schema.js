import crypto from 'node:crypto'

export const VIDEO_EVIDENCE_SCHEMA_VERSION = 1
export const VIDEO_ANALYSIS_MAX_SECONDS = 15
export const VIDEO_ANALYSIS_DURATION_TOLERANCE_SECONDS = 0.5
export const VIDEO_ANALYSIS_MAX_BYTES = 24 * 1024 * 1024

export const VIDEO_ANALYSIS_STAGES = Object.freeze([
  'queued',
  'probing',
  'extracting',
  'transcribing',
  'reading_text',
  'understanding',
  'merging',
  'composing',
  'completed',
  'failed',
  'cancelled',
])

export const VIDEO_ANALYSIS_TERMINAL_STATUSES = Object.freeze(['completed', 'failed', 'cancelled'])

function finiteNumber(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function boundedText(value, max = 4000) {
  return String(value || '').replace(/\u0000/g, '').trim().slice(0, max)
}

function stableId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString('base64url')}`
}

export function normalizeVideoAnalysisRange(input = {}, verifiedDuration = 0) {
  const analyzedDuration = Math.max(0, finiteNumber(input.analyzedDuration || input.duration, verifiedDuration))
  const sourceStart = Math.max(0, finiteNumber(input.sourceStart, 0))
  const sourceEnd = Math.max(sourceStart, finiteNumber(input.sourceEnd, sourceStart + analyzedDuration))
  const originalDuration = Math.max(sourceEnd, finiteNumber(input.originalDuration, sourceEnd))
  return {
    originalDuration,
    sourceStart,
    sourceEnd,
    analyzedDuration: Math.min(analyzedDuration || Math.max(0, sourceEnd - sourceStart), Math.max(0, sourceEnd - sourceStart) || analyzedDuration),
  }
}

export function validateVideoAnalysisRequest(input = {}) {
  const assetId = boundedText(input.assetId, 160)
  const requestId = boundedText(input.requestId, 160)
  const modelId = boundedText(input.modelId, 160)
  if (!assetId || !/^[a-zA-Z0-9_-]+$/.test(assetId)) throw new Error('视频资产引用无效')
  if (!requestId || !/^[a-zA-Z0-9:_-]+$/.test(requestId)) throw new Error('视频分析请求缺少有效 requestId')
  if (!modelId) throw new Error('视频分析模型未配置')
  return { assetId, requestId, modelId }
}

function normalizeEvidenceList(value, prefix, duration, mapper) {
  return (Array.isArray(value) ? value : []).slice(0, 240).map((item, index) => {
    const start = Math.max(0, finiteNumber(item?.start, 0))
    const end = Math.min(duration, Math.max(start, finiteNumber(item?.end, start)))
    return mapper(item || {}, { id: boundedText(item?.id, 80) || `${prefix}${String(index + 1).padStart(2, '0')}`, start, end })
  })
}

export function normalizeVideoEvidencePack(input = {}) {
  const source = normalizeVideoAnalysisRange(input.source || {}, finiteNumber(input.source?.analyzedDuration, 0))
  const duration = source.analyzedDuration
  if (!(duration > 0) || duration > VIDEO_ANALYSIS_MAX_SECONDS + VIDEO_ANALYSIS_DURATION_TOLERANCE_SECONDS) {
    throw new Error(`实际分析片段必须在 0-${VIDEO_ANALYSIS_MAX_SECONDS} 秒内`)
  }
  const shots = normalizeEvidenceList(input.shots, 'S', duration, (item, base) => ({
    ...base,
    visualFacts: boundedText(item.visualFacts || item.description, 2000),
    composition: boundedText(item.composition, 800),
    camera: boundedText(item.camera, 800),
    action: boundedText(item.action, 1000),
    lighting: boundedText(item.lighting, 800),
    confidence: ['high', 'medium', 'low'].includes(item.confidence) ? item.confidence : 'medium',
    evidenceIds: [...new Set((Array.isArray(item.evidenceIds) ? item.evidenceIds : []).map(value => boundedText(value, 80)).filter(Boolean))].slice(0, 20),
  }))
  if (!shots.length) throw new Error('视频证据必须包含至少一个有效镜头')
  let previousEnd = 0
  for (const shot of shots) {
    if (shot.end <= shot.start || shot.start < previousEnd - 0.001) throw new Error('视频证据时间线存在重叠或无效镜头')
    if (shot.start - previousEnd > 0.25) throw new Error('视频证据时间线存在未覆盖区间')
    previousEnd = shot.end
  }
  if (shots[0].start > 0.25 || duration - previousEnd > 0.25) throw new Error('视频证据时间线未覆盖完整分析片段')
  const transcript = normalizeEvidenceList(input.transcript, 'T', duration, (item, base) => ({
    ...base,
    text: boundedText(item.text, 2000),
    confidence: ['high', 'medium', 'low'].includes(item.confidence) ? item.confidence : 'low',
  })).filter(item => item.text)
  const ocr = normalizeEvidenceList(input.ocr, 'O', duration, (item, base) => ({
    ...base,
    text: boundedText(item.text, 1000),
    confidence: ['high', 'medium', 'low'].includes(item.confidence) ? item.confidence : 'low',
  })).filter(item => item.text)
  const audioFacts = normalizeEvidenceList(input.audioFacts, 'A', duration, (item, base) => ({
    ...base,
    fact: boundedText(item.fact || item.description, 1000),
    confidence: ['high', 'medium', 'low'].includes(item.confidence) ? item.confidence : 'low',
  })).filter(item => item.fact)
  const qualityWarnings = [...new Set((Array.isArray(input.qualityWarnings) ? input.qualityWarnings : []).map(value => boundedText(value, 300)).filter(Boolean))].slice(0, 30)
  const pack = {
    id: boundedText(input.id, 160) || stableId('vep'),
    schemaVersion: VIDEO_EVIDENCE_SCHEMA_VERSION,
    jobId: boundedText(input.jobId, 160),
    userId: boundedText(input.userId, 160),
    assetId: boundedText(input.assetId, 160),
    sourceHash: boundedText(input.sourceHash, 128),
    source,
    shots,
    transcript,
    ocr,
    audioFacts,
    qualityWarnings,
    dimensionsRead: {
      video: input.dimensionsRead?.video === true,
      audio: input.dimensionsRead?.audio === true,
      transcript: input.dimensionsRead?.transcript === true,
      ocr: input.dimensionsRead?.ocr === true,
    },
    createdAt: input.createdAt || new Date().toISOString(),
  }
  if (!pack.dimensionsRead.video) throw new Error('视频证据未确认读取画面')
  return pack
}

export function assertVideoEvidenceBinding(pack, { userId, assetId, jobId, evidencePackId } = {}) {
  if (!pack || pack.schemaVersion !== VIDEO_EVIDENCE_SCHEMA_VERSION) throw new Error('视频分析证据版本不可用')
  if (String(pack.userId) !== String(userId)) throw new Error('视频分析证据不属于当前用户')
  if (String(pack.assetId) !== String(assetId)) throw new Error('视频分析证据与当前视频不匹配')
  if (jobId && String(pack.jobId) !== String(jobId)) throw new Error('视频分析任务与证据不匹配')
  if (evidencePackId && String(pack.id) !== String(evidencePackId)) throw new Error('视频分析证据引用不匹配')
  return pack
}

export function publicVideoEvidence(pack) {
  if (!pack) return null
  const { userId, sourceHash, ...safe } = pack
  return safe
}
