export const isDesktopStudio = typeof window !== 'undefined' && Boolean(window.walangxDesktop)

export async function studioRequest(path, method = 'GET', body) {
  const response = await fetch('/api/desktop/' + path, {
    method,
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) {
    throw Object.assign(new Error(result?.error || '桌面服务暂不可用，请重试'), { code: result?.code, status: response.status })
  }
  return result
}
