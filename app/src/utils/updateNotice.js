/**
 * 桌面更新提醒：只比较版本号，不下载、不安装。
 * 由主进程读取 GitHub 最新正式版（可被 WALANGX_UPDATE_ENDPOINT 覆盖，便于离线验收），
 * 渲染层只负责「比当前新就提醒」。
 */

const SNOOZE_KEY = 'studio.update.snoozed'
const REMIND_INTERVAL_MS = 45 * 60 * 1000

export function parseVersion(value) {
  const text = String(value || '').trim().replace(/^v/i, '')
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/** latest 比 current 新才返回 true；任一无法解析时按「不提醒」处理。 */
export function isNewerVersion(latest, current) {
  const a = parseVersion(latest)
  const b = parseVersion(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return false
}

export function readSnooze() {
  try { return sessionStorage.getItem(SNOOZE_KEY) || '' } catch { return '' }
}

export function writeSnooze(version) {
  try { sessionStorage.setItem(SNOOZE_KEY, String(version || '')) } catch { /* 仅影响本次提醒 */ }
}

export function clearSnooze() {
  try { sessionStorage.removeItem(SNOOZE_KEY) } catch { /* 忽略 */ }
}

export const updateRemindIntervalMs = REMIND_INTERVAL_MS

/**
 * 询问主进程最新版本。
 * @returns {Promise<{ok:true, latest:string, url:string, title:string, notes:string, newer:boolean} | {ok:false, error:string}>}
 */
export async function fetchLatestRelease(currentVersion, { force = false } = {}) {
  const bridge = typeof window === 'undefined' ? null : window.walangxDesktop
  if (!bridge?.checkUpdate) return { ok: false, error: '当前环境不支持检查更新' }
  try {
    const result = await bridge.checkUpdate(force === true)
    if (!result?.ok) return { ok: false, error: String(result?.error || '检查更新失败') }
    return {
      ok: true,
      latest: String(result.version || ''),
      url: String(result.url || ''),
      title: String(result.title || ''),
      notes: String(result.notes || ''),
      newer: isNewerVersion(result.version, currentVersion),
    }
  } catch (error) {
    return { ok: false, error: error?.message || '检查更新失败' }
  }
}
