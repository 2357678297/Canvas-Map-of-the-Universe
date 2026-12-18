// This budget is for sending image references, independent of the requested output size.
export const REFERENCE_TARGETS = Object.freeze([2, 4, 8, 16])
export const REFERENCE_LINK_MINUTES = 15
export function defaultReferencePreferences() {
  return { compress: true, targetMB: 8, hostEnabled: false, port: 39281, publicBase: '' }
}

export function referencePreferenceError(value) {
  if (typeof value?.compress !== 'boolean' || typeof value.hostEnabled !== 'boolean') return '请选择是否启用压缩和本地图床。'
  if (!REFERENCE_TARGETS.includes(value.targetMB)) return '请重新选择参考图发送目标。'
  if (!Number.isInteger(value.port) || value.port < 1024 || value.port > 65535) return '图床端口须为 1024 至 65535 之间的整数。'
  const base = value.publicBase
  if (base === '') return ''
  const issue = '填写指向本地图床的公网 HTTPS 地址，不含账号、查询参数或片段。仅本机使用时留空。'
  if (typeof base !== 'string' || base.length > 512 || !/^https:\/\//i.test(base) || /[\s\\?#@]/.test(base)) return issue
  try {
    const url = new URL(base)
    const host = url.hostname.toLowerCase().replace(/\.$/, '')
    if (url.username || url.password || !host.includes('.') || /(^|\.)(localhost|local|internal|lan)$/.test(host)) return issue
    if (/^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) && /^\d+(\.\d+){3}$/.test(host)) return issue
    if (!/^\/[a-zA-Z0-9._~/-]*$/.test(url.pathname)) return issue
  } catch { return issue }
  return ''
}

export function referencePreferences(value) {
  if (referencePreferenceError(value)) return defaultReferencePreferences()
  const { compress, targetMB, hostEnabled, port, publicBase } = value
  return { compress, targetMB, hostEnabled, port, publicBase: publicBase ? new URL(publicBase).href.replace(/\/+$/, '') : '' }
}
