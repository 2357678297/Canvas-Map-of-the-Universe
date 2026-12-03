export function applyChatErrorMessage(messages, error, fallback = 'AI 服务暂不可用，请稍后重试') {
  const text = String(error?.message || error || fallback).trim() || fallback
  const list = Array.isArray(messages) ? messages : []
  const current = list.at(-1)
  if (current?.role === 'assistant') {
    current.c = `出错：${text}`
    current.expr = 'worry'
    current.status = 'error'
    return current
  }
  const message = { role: 'assistant', c: `出错：${text}`, expr: 'worry', status: 'error' }
  list.push(message)
  return message
}
