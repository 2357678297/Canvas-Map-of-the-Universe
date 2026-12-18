/**
 * 首页创作台参数偏好：让「桌面设置 → 创作参数」能隐藏某个参数组、
 * 隐藏个别选项、或补充自定义选项。只存与默认值的差异，模型能力仍然说了算。
 *
 * 存储形状：
 * {
 *   image: { ratio: { hidden: true, hiddenOptions: ['3:1'], extraOptions: ['5:3'] } },
 *   video: { duration: { hidden: false } }
 * }
 */
import { reactive } from 'vue'

const STORAGE_KEY = 'studio.creation.params.v1'

function readStored() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch { return {} }
}

export const creationParamPrefs = reactive(readStored())

function persist() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(creationParamPrefs)) } catch { /* 仅影响本机偏好 */ }
}

function ensureGroup(mode, group) {
  if (!creationParamPrefs[mode] || typeof creationParamPrefs[mode] !== 'object') creationParamPrefs[mode] = {}
  if (!creationParamPrefs[mode][group] || typeof creationParamPrefs[mode][group] !== 'object') creationParamPrefs[mode][group] = {}
  return creationParamPrefs[mode][group]
}

export function readGroupPref(mode, group) {
  const row = creationParamPrefs?.[mode]?.[group] || {}
  return {
    hidden: row.hidden === true,
    hiddenOptions: Array.isArray(row.hiddenOptions) ? row.hiddenOptions.map(String) : [],
    extraOptions: Array.isArray(row.extraOptions) ? row.extraOptions.map(String) : [],
  }
}

export function setGroupHidden(mode, group, hidden) {
  const row = ensureGroup(mode, group)
  if (hidden) row.hidden = true
  else delete row.hidden
  persist()
}

export function hideOption(mode, group, value) {
  const row = ensureGroup(mode, group)
  const text = String(value)
  row.hiddenOptions = [...new Set([...(row.hiddenOptions || []), text])]
  row.extraOptions = (row.extraOptions || []).filter(item => item !== text)
  persist()
}

export function restoreOption(mode, group, value, { custom = false } = {}) {
  const row = ensureGroup(mode, group)
  const text = String(value)
  row.hiddenOptions = (row.hiddenOptions || []).filter(item => item !== text)
  if (custom) row.extraOptions = [...new Set([...(row.extraOptions || []), text])]
  persist()
}

export function addOption(mode, group, value, { max = 24 } = {}) {
  const text = String(value || '').trim()
  if (!text || text.length > 32) return { ok: false, error: '选项需为 1–32 个字符' }
  const row = ensureGroup(mode, group)
  const existing = [...(row.extraOptions || []), ...(row.hiddenOptions || [])]
  if (existing.includes(text)) return { ok: false, error: '这个选项已经有了' }
  if ((row.extraOptions || []).length >= max) return { ok: false, error: `最多 ${max} 个自定义选项` }
  row.extraOptions = [...(row.extraOptions || []), text]
  row.hiddenOptions = (row.hiddenOptions || []).filter(item => item !== text)
  persist()
  return { ok: true }
}

export function removeOption(mode, group, value) {
  const row = ensureGroup(mode, group)
  const text = String(value)
  row.extraOptions = (row.extraOptions || []).filter(item => item !== text)
  row.hiddenOptions = (row.hiddenOptions || []).filter(item => item !== text)
  persist()
}

export function resetMode(mode) {
  if (creationParamPrefs[mode]) delete creationParamPrefs[mode]
  persist()
}

/** 把偏好套到一组选项上：先去掉被隐藏的，再补上自定义的。 */
export function applyOptionPrefs(mode, group, options) {
  const pref = readGroupPref(mode, group)
  const values = options
    .map(option => (typeof option === 'string' ? { value: option, label: option } : option))
    .filter(option => !pref.hiddenOptions.includes(String(option.value)))
  for (const value of pref.extraOptions) {
    if (!values.some(option => String(option.value) === value)) values.push({ value, label: value })
  }
  return values
}

export function isGroupHidden(mode, group) {
  return readGroupPref(mode, group).hidden
}
