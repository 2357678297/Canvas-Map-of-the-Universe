import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { buildLegacyPricingMigrationReport, isImagePricingMigrationCandidate, quoteLegacyPricing } from "../server/services/model-pricing-migration-service.js"
import { quotePricingRule, validatePricingRule } from "../server/services/admin-resource-workspace-service.js"

const args = new Set(process.argv.slice(2))
const valueFor = name => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : ""
}
const dataDir = valueFor("--data-dir") || process.env.DATA_DIR || path.resolve("server/data")
const snapshotFile = valueFor("--snapshot-file")
const modelFilter = valueFor("--model-id")
const apply = args.has("--apply")
const allowPartial = args.has("--allow-partial")
const confirmation = valueFor("--confirmation")
const requiredConfirmation = "LEGACY-RESOURCE-PRICING-2026-08-19"
const protectedDataFiles = ["route-groups.json", "provider-connections.json", "provider-presets.json", "pricing.json"]

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")) } catch { return fallback }
}

function sha256File(file) {
  if (!fs.existsSync(file)) return null
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")
}

function protectedFileHashes() {
  return Object.fromEntries(protectedDataFiles.map(name => [name, sha256File(path.join(dataDir, name))]))
}

function assertProtectedFilesUnchanged(before, after) {
  const changed = protectedDataFiles.filter(name => before[name] !== after[name])
  if (changed.length) throw new Error(`写入被阻止：非图片迁移数据文件发生变化：${changed.join(", ")}`)
}

function samplesFor(item) {
  if (item.category === "image") return [
    ...["1K", "2K", "3K", "4K"].flatMap(resolution => ["low", "medium", "high"].map(quality => ({ resolution, quality }))),
  ]
  if (item.category === "video") return [
    ...["480p", "720p", "1080p"].flatMap(resolution => [1, 5, 10, 30].flatMap(duration => [
      { resolution, duration, referenceVideoCount: 0, referenceVideoSeconds: 0 },
      { resolution, duration, referenceVideoCount: 1, referenceVideoSeconds: 7 },
    ])),
  ]
  if (item.category === "multimodal") return [
    { mediaType: "image", imageCount: 1 },
    ...[1, 5, 10, 15, 30, 31, 61].map(videoSeconds => ({ mediaType: "video", imageCount: 0, videoSeconds, duration: videoSeconds })),
  ]
  return []
}

function closeEnough(left, right) {
  return left === null || right === null ? left === right : Math.abs(Number(left) - Number(right)) < 0.000001
}

function buildItem(modelId, model, pricing) {
  const item = { modelId, ...buildLegacyPricingMigrationReport({ [modelId]: model }, pricing).items[0] }
  if (item.status !== "ready") return item
  try { validatePricingRule(item.rule) } catch (error) { return { ...item, status: "manual", reason: `迁移规则未通过校验：${error.message}` } }
  const matrix = samplesFor(item)
    .map(parameters => {
      const legacy = quoteLegacyPricing(modelId, model, pricing, parameters)
      const migrated = quotePricingRule(item.rule, parameters).amount
      return { parameters, legacy, migrated, equal: closeEnough(legacy, migrated) }
    })
  const mismatchCount = matrix.filter(row => !row.equal).length
  return { ...item, equivalence: { sampleCount: matrix.length, mismatchCount, matrix }, ...(mismatchCount ? { status: "manual", reason: `报价等价检查发现 ${mismatchCount} 个差异，已阻止自动迁移` } : {}) }
}

const modelsFile = path.join(dataDir, "models.json")
const pricingFile = path.join(dataDir, "pricing.json")
const snapshot = snapshotFile ? readJson(snapshotFile, {}) : null
const models = snapshot?.models || readJson(modelsFile, {})
const pricing = snapshot?.pricing || readJson(pricingFile, {})
const allEntries = Object.entries(models)
  .filter(([id, model]) => !id.startsWith("_") && model && typeof model === "object" && (!modelFilter || id === modelFilter))
if (modelFilter && allEntries.length && !isImagePricingMigrationCandidate(allEntries[0][1])) {
  throw new Error("--model-id 仅允许选择图片生成模型；其他类型保留旧兼容逻辑")
}
const entries = allEntries.filter(([, model]) => isImagePricingMigrationCandidate(model))
const items = entries.map(([id, model]) => buildItem(id, model, pricing))
const protectedBefore = protectedFileHashes()
const report = {
  dataDir,
  mode: apply ? "apply" : "dry-run",
  migrationScope: "image-only",
  allowPartial,
  confirmationRequired: requiredConfirmation,
  totals: {
    selected: items.length,
    ready: items.filter(item => item.status === "ready").length,
    manual: items.filter(item => item.status === "manual").length,
    alreadyTemplate: items.filter(item => item.status === "already_template").length,
  },
  items,
  protectedFiles: { before: protectedBefore },
}

if (apply) {
  if (snapshotFile) throw new Error("写入被阻止：--snapshot-file 只允许预演")
  if (confirmation !== requiredConfirmation) {
    throw new Error(`写入被阻止：必须提供 --confirmation ${requiredConfirmation}`)
  }
  const blocked = items.filter(item => item.status === "manual")
  if (blocked.length && !allowPartial) throw new Error(`写入被阻止：${blocked.length} 个模型未通过自动迁移或等价检查；如需只写入已通过项，必须显式增加 --allow-partial`)
  const backupDir = valueFor("--backup-dir") || path.join(dataDir, "migration-backups")
  fs.mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14)
  const backupFile = path.join(backupDir, `models-before-legacy-pricing-${stamp}.json`)
  fs.copyFileSync(modelsFile, backupFile)
  const nextModels = { ...models }
  for (const item of items.filter(candidate => candidate.status === "ready")) {
    const migrated = { ...nextModels[item.modelId], resourcePricing: item.rule, pricingAuthority: "model", pricingMode: "formula" }
    delete migrated.cost
    delete migrated.costPerImage
    delete migrated.costTiers
    delete migrated.resolutionSurcharges
    delete migrated.qualityResolutionSurcharges
    nextModels[item.modelId] = migrated
  }
  const tempFile = `${modelsFile}.${process.pid}.migration.tmp`
  fs.writeFileSync(tempFile, JSON.stringify(nextModels, null, 2), "utf8")
  fs.renameSync(tempFile, modelsFile)
  const protectedAfter = protectedFileHashes()
  assertProtectedFilesUnchanged(protectedBefore, protectedAfter)
  report.applied = items.filter(item => item.status === "ready").map(item => item.modelId)
  report.skippedManual = items.filter(item => item.status === "manual").map(item => item.modelId)
  report.backupFile = backupFile
  report.protectedFiles.after = protectedAfter
  report.protectedFiles.unchanged = true
}

if (args.has("--summary")) {
  process.stdout.write(`${JSON.stringify({
    ...report,
    items: items.map(item => ({
      modelId: item.modelId,
      category: item.category,
      status: item.status,
      reason: item.reason,
      mismatchCount: item.equivalence?.mismatchCount ?? null,
      sampleCount: item.equivalence?.sampleCount ?? 0,
    })),
  }, null, 2)}\n`)
} else {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
}
