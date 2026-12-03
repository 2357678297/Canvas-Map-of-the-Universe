/**
 * 协议显示口径：以真实请求端口作为主标识，管理员按端点识别协议。
 * 端口来源优先级：后端标注的真实端口（endpointPath）→ 协议自带请求模板 → 该协议首个能力分类的默认协议端口。
 * 通常显示端口；自定义协议和共用端点的 Gemini 预设追加名称。
 */

import { defaultProtocolForCapability } from '../../shared/capability-protocol-defaults.js'

export function protocolPath(protocol) {
  const endpoint = String(protocol?.endpointPath || '').trim()
  if (endpoint) return endpoint
  const template = String(protocol?.requestTemplate?.path || '').trim()
  if (template) return template
  const profileIds = Array.isArray(protocol?.capabilityProfileIds) ? protocol.capabilityProfileIds : []
  const profileId = String(profileIds[0] || '').trim()
  if (profileId) return String(defaultProtocolForCapability(profileId).requestTemplate?.path || '').trim()
  return ''
}

export function protocolName(protocol) {
  return String(protocol?.label || protocol?.id || '未命名协议').trim() || '未命名协议'
}

/** 列表与下拉文案：同路径的 Gemini 预设按用途区分。 */
export function protocolDisplayLabel(protocol = {}) {
  const path = protocolPath(protocol)
  const name = protocolName(protocol)
  if (!path) return name
  const sharesGeminiPath = ['gemini-images', 'gemini-generate-content'].includes(protocol?.id)
  return protocol?.system === false || sharesGeminiPath ? `${path} · ${name}` : path
}

/** 主标识：优先端口，只有在拿不到端口时才退回名称 */
export function protocolDisplayPrimary(protocol = {}) {
  return protocolPath(protocol) || protocolName(protocol)
}

/** 悬浮说明：名称、端口、协议 ID（名称缺省时会回退为 id，这里去重避免重复） */
export function protocolDisplayTitle(protocol = {}) {
  const id = String(protocol?.id || '').trim()
  const parts = [protocolName(protocol), protocolPath(protocol), id].filter(Boolean)
  return [...new Set(parts)].join(' · ')
}
