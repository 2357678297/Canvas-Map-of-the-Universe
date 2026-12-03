// 模型显示名解析：由当前公开模型目录驱动，不再维护第二套硬编码 ID -> 名称映射。
// 旧版任意文本子串替换（image2 -> Lang-v2 等）已移除；模型名只能来自目录。
import { RETIRED_MODEL_LABEL } from '../../shared/model-catalog.js'

/**
 * 将交易描述中的模型 ID 精确替换为目录 label。
 * @param {string} text
 * @param {Array<{id:string,label?:string}>} models 当前 /api/models 目录
 */
export function mapModelName(text, models = []) {
  if (!text) return text || ''
  const list = Array.isArray(models) ? models : []
  if (!list.length) return String(text)
  let result = String(text)
  for (const item of list) {
    const id = String(item?.id || '')
    if (!id) continue
    const label = String(item?.label || '').trim() || id
    if (result.includes(id)) result = result.split(id).join(label)
  }
  return result
}

/** 单个模型 ID 的目录解析；未知/删除/隐藏返回"已下线模型"。 */
export function resolveModelLabel(modelId, models = []) {
  const key = String(modelId ?? '')
  if (!key) return ''
  const list = Array.isArray(models) ? models : []
  const entry = list.find(item => String(item?.id) === key)
  return entry?.label || entry?.name || RETIRED_MODEL_LABEL
}

/** Vue 模板 filter 兼容入口：{{ tx.description | modelDisplay }} */
export function modelDisplayFilter(value) {
  return value || ''
}
