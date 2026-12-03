// 前端模型目录展示解析器。
// 唯一数据源是当前 /api/models 返回的公开模型目录（models 数组）。
// 当前目录中的模型显示 catalog label；未知/删除/隐藏模型统一显示"已下线模型"，
// 禁止在普通用户 UI 直接回退显示 raw modelId。

import { RETIRED_MODEL_LABEL } from '../../shared/model-catalog.js'

function findModel(modelId, models = []) {
  const key = String(modelId ?? '')
  if (!key) return null
  return (models || []).find(item => String(item?.id) === key) || null
}

export function resolveModelLabel(modelId, models = []) {
  const entry = findModel(modelId, models)
  if (!entry) return modelId ? RETIRED_MODEL_LABEL : ''
  return entry.label || entry.id || RETIRED_MODEL_LABEL
}

export function resolveModelShortLabel(modelId, models = []) {
  const entry = findModel(modelId, models)
  if (!entry) return modelId ? RETIRED_MODEL_LABEL : ''
  return entry.shortLabel || entry.label || entry.id || RETIRED_MODEL_LABEL
}

// 构建 id -> label 目录映射（供需要 O(1) 查表的场景使用）。
export function buildModelCatalogMap(models = []) {
  return Object.fromEntries((models || [])
    .filter(item => item && item.id)
    .map(item => [String(item.id), item]))
}
