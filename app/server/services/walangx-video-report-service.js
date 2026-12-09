import crypto from 'node:crypto'
import fs from 'node:fs'
import { join } from 'node:path'
import { createWalangxVideoAnalysisStore } from './walangx-video-analysis-store.js'
import { normalizeVideoReportPack } from './walangx-video-report-schema.js'

function sha(value) {
  return crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')
}

function parseJson(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  const source = String(value || '').trim()
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] || source
  const start = fenced.indexOf('{')
  const end = fenced.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('报告模型未返回有效 JSON')
  try { return JSON.parse(fenced.slice(start, end + 1)) } catch { throw new Error('报告模型返回的 JSON 无法解析') }
}

export function createWalangxVideoReportService({ dataDir, skillRoot, generate, store = null } = {}) {
  if (!dataDir) throw new Error('video report dataDir is required')
  if (!skillRoot) throw new Error('video report skillRoot is required')
  if (typeof generate !== 'function') throw new Error('video report generator is required')
  const analysisStore = store || createWalangxVideoAnalysisStore({ dataDir })
  const skillFiles = ['SKILL.md', 'references/report-schema.md', 'references/cinematic-prompting.md', 'references/runtime-contract.md']

  function readSkill() {
    const documents = skillFiles.map(relative => ({ relative, content: fs.readFileSync(join(skillRoot, relative), 'utf8') }))
    return { documents, version: `sha256:${sha(documents.map(item => `${item.relative}\n${item.content}`).join('\n\n'))}` }
  }

  async function compose({ job, evidence, signal, language = 'zh-CN', mode = 'default' } = {}) {
    if (!job?.id || !evidence?.id) throw new Error('报告生成缺少任务或证据')
    const skill = readSkill()
    const evidenceHash = sha(evidence)
    const cacheKey = sha([evidence.id, evidenceHash, skill.version, language, mode].join('|'))
    const cached = analysisStore.getReportByCacheKey(cacheKey)
    if (cached) return { report: cached, reused: true }
    const prompt = [
      '你是 walangx-video-pp 的报告组合器。只输出一个 JSON 对象，不要 Markdown 代码围栏。',
      '事实只能来自 evidence pack；重建和创作必须分层。所有文本使用简体中文。',
      '必须输出 overview、reconstructedScript、performanceAnalysis、optimizedScript、visualBible、generationPackages、uncertainties；uncertainties 必须是数组，没有不确定项时输出空数组。',
      'reconstructedScript、optimizedScript、generationPackages 必须按 evidence.shots 顺序一一对应，统一使用 shotId。',
      'reconstructedScript 每项必须包含 shotId、start、end；optimizedScript 每项必须包含 shotId、duration。所有 start、end、duration 都必须输出秒数 number，不得输出 00:04、4s 或自然语言时间码。',
      'generationPackages 每项必须包含 shotId、role、method、duration、aspectRatio、firstFramePrompt、dynamicPrompt、cameraDirection、sound、negativePrompt、modelParams、continuity、acceptanceCriteria、readiness。',
      '未确认具体模型参数时 readiness 必须为“母版完成，待选模型”，不得标记可直接生成。未读取可靠转录时 dialogue 只能写“无法确认/部分可辨/待确认”。',
      ...skill.documents.map(item => `--- ${item.relative} ---\n${item.content}`),
      `--- evidence-pack-v1 ---\n${JSON.stringify(evidence)}`,
    ].join('\n\n')
    const generated = parseJson(await generate({ prompt, job, evidence, signal, skillVersion: skill.version }))
    const report = normalizeVideoReportPack(generated, {
      jobId: job.id, userId: job.userId, assetId: job.assetId, evidence, evidenceHash, skillVersion: skill.version, language, mode,
    })
    return { report: analysisStore.saveReport(report, cacheKey), reused: false }
  }

  return { compose, readSkill, store: analysisStore }
}
