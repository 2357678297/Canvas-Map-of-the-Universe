import crypto from 'node:crypto'
import { z } from 'zod'

export const VIDEO_REPORT_SCHEMA_VERSION = 1

const recordInputSchema = z.preprocess(
  value => typeof value === 'string' ? { 内容: value } : value,
  z.record(z.string(), z.unknown()),
)

const reportInputSchema = z.object({
  overview: recordInputSchema,
  reconstructedScript: z.array(z.record(z.string(), z.unknown())).min(1).max(240),
  performanceAnalysis: recordInputSchema,
  optimizedScript: z.array(z.record(z.string(), z.unknown())).min(1).max(240),
  visualBible: recordInputSchema,
  generationPackages: z.array(z.record(z.string(), z.unknown())).min(1).max(240),
  uncertainties: z.preprocess(
    value => value == null || value === '' ? [] : Array.isArray(value) ? value : [value],
    z.array(z.union([z.string(), z.record(z.string(), z.unknown())])).max(120),
  ).default([]),
})

function text(value, max = 12000) {
  return String(value || '').replace(/\u0000/g, '').trim().slice(0, max)
}

function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function seconds(value, fallback = 0) {
  const direct = Number(value)
  if (Number.isFinite(direct)) return direct
  const source = String(value || '').trim().toLowerCase()
  if (!source) return fallback
  const suffixed = source.match(/^(-?\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds|秒)$/)
  if (suffixed) return Number(suffixed[1])
  if (!/^-?\d+(?:\.\d+)?(?::-?\d+(?:\.\d+)?){1,2}$/.test(source)) return fallback
  const parts = source.split(':').map(Number)
  if (parts.some(part => !Number.isFinite(part))) return fallback
  return parts.reduce((total, part) => total * 60 + part, 0)
}

function stableId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString('base64url')}`
}

function uniqueShotIds(items, label) {
  const ids = items.map(item => text(item.shotId || item.id, 80)).filter(Boolean)
  if (ids.length !== items.length || new Set(ids).size !== ids.length) throw new Error(`${label}镜头 ID 缺失或重复`)
  return ids
}

function assertSameShotIds(expected, actual, label) {
  if (expected.length !== actual.length || expected.some((id, index) => id !== actual[index])) {
    throw new Error(`${label}镜头 ID 必须与证据镜头一一对应`)
  }
}

function assertClosedTimeline(items, duration, label) {
  let previousEnd = 0
  for (const item of items) {
    if (!(item.end > item.start) || Math.abs(item.start - previousEnd) > 0.05) throw new Error(`${label}时间线存在空洞、重叠或无效镜头`)
    previousEnd = item.end
  }
  if (Math.abs(previousEnd - duration) > 0.05) throw new Error(`${label}总时长必须等于实际分析时长`)
}

function assertAlignedDurations(optimized, packages, duration) {
  const optimizedTotal = optimized.reduce((sum, item) => sum + item.duration, 0)
  const packageTotal = packages.reduce((sum, item) => sum + item.duration, 0)
  if (optimized.some(item => !(item.duration > 0)) || Math.abs(optimizedTotal - duration) > 0.05) throw new Error('优化脚本总时长必须等于实际分析时长')
  if (packages.some(item => !(item.duration > 0)) || Math.abs(packageTotal - duration) > 0.05) throw new Error('生成包总时长必须等于实际分析时长')
  if (optimized.some((item, index) => Math.abs(item.duration - packages[index].duration) > 0.05)) throw new Error('优化脚本与生成包逐镜时长必须一一对应')
}

function normalizeRecord(value = {}) {
  return Object.fromEntries(Object.entries(value || {}).map(([key, item]) => [text(key, 80), typeof item === 'string' ? text(item) : item]))
}

function reportRangeLine(range) {
  return `分析范围：原视频 ${finite(range.sourceStart).toFixed(2)}-${finite(range.sourceEnd).toFixed(2)} 秒，实际分析 ${finite(range.analyzedDuration).toFixed(2)} 秒。`
}

function markdownTable(headers, rows) {
  const clean = value => text(value, 4000).replaceAll('|', '\\|').replace(/\r?\n/g, '<br>') || '待确认'
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map(row => `| ${row.map(clean).join(' | ')} |`),
  ].join('\n')
}

export function formatVideoReportMarkdown(pack) {
  const overview = Object.entries(pack.overview).map(([key, value]) => `- **${key}**：${text(value, 3000) || '待确认'}`).join('\n') || '- 待确认'
  const evidenceRows = pack.evidenceTimeline.map(item => [item.shotId, `${item.start.toFixed(2)}-${item.end.toFixed(2)}s`, item.visualFacts, item.confidence])
  const transcriptRows = pack.verbatimTranscript.map(item => [`${item.start.toFixed(2)}-${item.end.toFixed(2)}s`, item.text, item.confidence])
  const reconstructedRows = pack.reconstructedScript.map(item => [item.shotId, `${item.start.toFixed(2)}-${item.end.toFixed(2)}s`, item.scene, item.action, item.dialogue, item.screenText, item.sound, item.narrativeRole, item.confidence])
  const optimizedRows = pack.optimizedScript.map(item => [item.shotId, `${item.duration.toFixed(2)}s`, item.visual, item.dialogue, item.screenText, item.sound, item.transition, item.reason])
  const packages = pack.generationPackages.map(item => [
    `### ${item.shotId} · ${item.role || '镜头'}`,
    `- 就绪状态：${item.readiness}`,
    `- 生成方式：${item.method}`,
    `- 时长 / 画幅：${item.duration.toFixed(2)} 秒 / ${item.aspectRatio || '待确认'}`,
    `- 首帧提示词：${item.firstFramePrompt || '待确认'}`,
    `- 动态视频提示词：${item.dynamicPrompt}`,
    `- 镜头与表演：${item.cameraDirection || '待确认'}`,
    `- 声音建议：${item.sound || '待确认'}`,
    `- 负面约束：${item.negativePrompt || '待确认'}`,
    `- 连续性：${item.continuity || '待确认'}`,
    `- 验收标准：${item.acceptanceCriteria || '待确认'}`,
  ].join('\n')).join('\n\n')
  return [
    reportRangeLine(pack.analysisRange),
    '',
    '# 视频分析报告',
    '',
    '## 1. 项目概览', overview,
    '',
    '## 2. 事实层：逐镜头证据表', markdownTable(['镜头', '时间码', '画面事实', '置信度'], evidenceRows),
    '',
    '## 3. 原片口播与字幕全文', markdownTable(['时间码', '原文', '置信度'], transcriptRows),
    '',
    '## 4. 重建层：原片结构化脚本', markdownTable(['镜头', '时间码', '场景', '动作', '对白', '屏幕文字', '声音', '作用', '置信度'], reconstructedRows),
    '',
    '## 5. 结构与表现分析', '```json', JSON.stringify(pack.performanceAnalysis, null, 2), '```',
    '',
    '## 6. 创作层：优化版完整脚本', markdownTable(['镜头', '时长', '画面', '台词', '屏幕文字', '声音', '转场', '理由'], optimizedRows),
    '',
    '## 7. 视觉圣经与连续性', '```json', JSON.stringify(pack.visualBible, null, 2), '```',
    '',
    '## 8. 逐镜头 AI 生成制作包', packages,
    '',
    '## 9. 不确定项与人工确认', ...(pack.uncertainties.length ? pack.uncertainties.map(item => `- ${typeof item === 'string' ? item : JSON.stringify(item)}`) : ['- 无']),
    '',
    '## 10. 全片闭合验收', `- 镜头闭合：${pack.validation.timelineClosed ? '通过' : '失败'}`, `- ID 一一对应：${pack.validation.shotIdsAligned ? '通过' : '失败'}`,
  ].join('\n')
}

export function normalizeVideoReportPack(input = {}, context = {}) {
  const parsed = reportInputSchema.parse(input)
  const evidence = context.evidence
  if (!evidence?.id || !Array.isArray(evidence.shots) || !evidence.shots.length) throw new Error('报告缺少有效视频证据')
  const evidenceTimeline = evidence.shots.map(item => ({
    shotId: text(item.id, 80), start: finite(item.start), end: finite(item.end), visualFacts: text(item.visualFacts, 4000), confidence: text(item.confidence, 20) || 'medium', evidenceIds: Array.isArray(item.evidenceIds) ? item.evidenceIds.map(value => text(value, 80)).filter(Boolean) : [],
  }))
  const expectedIds = uniqueShotIds(evidenceTimeline, '证据')
  const reconstructedScript = parsed.reconstructedScript.map(item => ({
    shotId: text(item.shotId || item.id, 80), start: seconds(item.start), end: seconds(item.end), scene: text(item.scene), action: text(item.action), dialogue: text(item.dialogue || item.voiceover), screenText: text(item.screenText), sound: text(item.sound), transition: text(item.transition), narrativeRole: text(item.narrativeRole || item.role), confidence: text(item.confidence, 20) || 'medium',
  }))
  const optimizedScript = parsed.optimizedScript.map(item => ({
    shotId: text(item.shotId || item.id, 80), duration: seconds(item.duration), visual: text(item.visual || item.scene), dialogue: text(item.dialogue || item.voiceover), screenText: text(item.screenText), sound: text(item.sound), transition: text(item.transition), reason: text(item.reason),
  }))
  const generationPackages = parsed.generationPackages.map(item => ({
    shotId: text(item.shotId || item.id, 80), role: text(item.role || item.narrativeRole, 200), method: text(item.method || item.generationMethod, 80) || '文生视频', duration: seconds(item.duration), aspectRatio: text(item.aspectRatio, 40), anchorRefs: Array.isArray(item.anchorRefs) ? item.anchorRefs.map(value => text(value, 80)).filter(Boolean) : [], referenceAssets: Array.isArray(item.referenceAssets) ? item.referenceAssets.map(value => text(value, 160)).filter(Boolean) : [], firstFramePrompt: text(item.firstFramePrompt), dynamicPrompt: text(item.dynamicPrompt), cameraDirection: text(item.cameraDirection), sound: text(item.sound), negativePrompt: text(item.negativePrompt), modelParams: normalizeRecord(item.modelParams), continuity: text(item.continuity), acceptanceCriteria: text(item.acceptanceCriteria), readiness: ['母版完成，待选模型', '已适配，待参考资产', '可直接生成'].includes(item.readiness) ? item.readiness : '母版完成，待选模型',
  }))
  assertSameShotIds(expectedIds, uniqueShotIds(reconstructedScript, '重建脚本'), '重建脚本')
  assertSameShotIds(expectedIds, uniqueShotIds(optimizedScript, '优化脚本'), '优化脚本')
  assertSameShotIds(expectedIds, uniqueShotIds(generationPackages, '生成包'), '生成包')
  assertClosedTimeline(reconstructedScript, finite(evidence.source.analyzedDuration), '重建脚本')
  assertAlignedDurations(optimizedScript, generationPackages, finite(evidence.source.analyzedDuration))
  for (const item of generationPackages) {
    if (!item.dynamicPrompt) throw new Error(`${item.shotId} 缺少动态视频提示词`)
    if (item.readiness === '可直接生成' && (!Object.keys(item.modelParams).length || !item.aspectRatio)) throw new Error(`${item.shotId} 未确认模型参数，不得标记可直接生成`)
  }
  if (evidence.dimensionsRead?.transcript !== true && reconstructedScript.some(item => item.dialogue && !/无法确认|部分可辨|待确认/.test(item.dialogue))) {
    throw new Error('未读取可靠转录时不得生成确定的原片台词')
  }
  const verbatimTranscript = evidence.dimensionsRead?.transcript === true && evidence.transcript.length
    ? evidence.transcript.map(item => ({ start: finite(item.start), end: finite(item.end), text: text(item.text), confidence: text(item.confidence, 20) || 'low' }))
    : [{ start: 0, end: finite(evidence.source.analyzedDuration), text: '无法确认：当前证据未包含可靠原片转录。', confidence: 'low' }]
  const pack = {
    id: text(context.id, 160) || stableId('vrp'), schemaVersion: VIDEO_REPORT_SCHEMA_VERSION,
    jobId: text(context.jobId, 160), userId: text(context.userId, 160), assetId: text(context.assetId, 160), evidencePackId: evidence.id,
    evidenceHash: text(context.evidenceHash, 128), skillName: 'walangx-video-pp', skillVersion: text(context.skillVersion, 160), language: 'zh-CN', mode: text(context.mode, 40) || 'default',
    analysisRange: evidence.source, overview: normalizeRecord(parsed.overview), evidenceTimeline, verbatimTranscript, reconstructedScript,
    performanceAnalysis: normalizeRecord(parsed.performanceAnalysis), optimizedScript, visualBible: normalizeRecord(parsed.visualBible), generationPackages,
    uncertainties: parsed.uncertainties.map(item => typeof item === 'string' ? text(item, 2000) : normalizeRecord(item)),
    validation: { timelineClosed: true, shotIdsAligned: true, durationsAligned: true, generationPackageCount: generationPackages.length }, createdAt: context.createdAt || new Date().toISOString(),
  }
  pack.markdown = formatVideoReportMarkdown(pack)
  return pack
}

export function publicVideoReport(pack) {
  if (!pack) return null
  const { userId, evidenceHash, ...safe } = pack
  return safe
}

function overviewValue(overview, keys = []) {
  for (const key of keys) {
    const value = text(overview?.[key], 240)
    if (value) return value
  }
  return ''
}

export function publicVideoScriptResult(pack) {
  if (!pack) return null
  let cursor = 0
  const shots = (Array.isArray(pack.optimizedScript) ? pack.optimizedScript : []).slice(0, 40).map((item, index) => {
    const duration = Math.max(0, finite(item?.duration))
    const start = cursor
    cursor += duration
    return {
      shotId: text(item?.shotId, 80) || `S${String(index + 1).padStart(2, '0')}`,
      order: index + 1,
      start,
      end: cursor,
      duration,
      // Keep the skill-authored descriptions intact; the chat contract removes
      // report-only fields, but does not turn the script into a short summary.
      visual: text(item?.visual, 6000),
      dialogue: text(item?.dialogue, 5000),
      screenText: text(item?.screenText, 3000),
      sound: text(item?.sound, 3000),
      transition: text(item?.transition, 2000),
    }
  })
  if (!shots.length) return null
  const title = overviewValue(pack.overview, ['标题', '项目名称', '内容类型']) || '优化视频脚本'
  const theme = overviewValue(pack.overview, ['核心主题', '主题', '核心信息'])
  return {
    schemaVersion: VIDEO_REPORT_SCHEMA_VERSION,
    kind: 'video-script',
    title,
    theme,
    totalDuration: finite(pack.analysisRange?.analyzedDuration, cursor),
    shots,
  }
}

export function formatVideoScriptForPrompt(pack) {
  const script = publicVideoScriptResult(pack)
  if (!script) return ''
  return [
    '以下是当前视频已经验证的结构化优化脚本。回答只能围绕这份脚本进行修改、精简或适配，不要复述分析报告、证据表或生成包。',
    JSON.stringify(script).slice(0, 24000),
  ].join('\n')
}

export function assertVideoReportBinding(pack, { userId, assetId, jobId, evidencePackId, reportPackId } = {}) {
  if (!pack || pack.schemaVersion !== VIDEO_REPORT_SCHEMA_VERSION) throw new Error('视频分析报告版本不可用')
  if (String(pack.userId) !== String(userId)) throw new Error('视频分析报告不属于当前用户')
  if (String(pack.assetId) !== String(assetId)) throw new Error('视频分析报告与当前视频不匹配')
  if (jobId && String(pack.jobId) !== String(jobId)) throw new Error('视频分析任务与报告不匹配')
  if (evidencePackId && String(pack.evidencePackId) !== String(evidencePackId)) throw new Error('视频证据与报告不匹配')
  if (reportPackId && String(pack.id) !== String(reportPackId)) throw new Error('视频分析报告引用不匹配')
  return pack
}
