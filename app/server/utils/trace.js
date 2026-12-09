/**
 * 请求链路追踪 —— 环形缓冲区
 * 每 5 秒轮询 /api/logs/requests 获取最新请求链路
 */
const MAX_TRACES = 200
const traces = []
let seq = 0

export function startTrace(taskId, req) {
  const trace = {
    id: taskId || ('trace_' + Date.now() + '_' + (seq++)),
    ts: Date.now(),
    stages: [],
    meta: {
      modelId: req?.body?.modelId || '',
      referenceMode: !!req?.body?.referenceMode,
      promptLen: (req?.body?.prompt || '').length,
      count: req?.body?.count || 1,
      resolution: req?.body?.resolution || '',
      userId: req?.user?.id || req?.keyData?.userId || '',
    },
    result: null,
    totalMs: 0,
  }
  traces.unshift(trace)
  if (traces.length > MAX_TRACES) traces.length = MAX_TRACES
  return trace
}

export function addStage(trace, name, durMs, status, meta) {
  if (!trace) return
  trace.stages.push({
    name,
    ts: Date.now(),
    dur: Math.round(durMs),
    status: status || 'ok',
    ...(meta ? { meta } : {}),
  })
}

export function finishTrace(trace, status) {
  if (!trace) return
  trace.result = status || 'ok'
  trace.totalMs = Date.now() - trace.ts
}

export function getTraces(limit = 50) {
  return traces.slice(0, Math.min(limit, 100))
}
