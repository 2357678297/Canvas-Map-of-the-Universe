export const VIDEO_ANALYSIS_TERMINAL_STATES = Object.freeze(['completed', 'failed', 'cancelled'])
export const VIDEO_ANALYSIS_WAIT_TIMEOUT_MS = 12 * 60 * 1000

export const VIDEO_ANALYSIS_STAGE_LABELS = Object.freeze({
  queued: '等待分析',
  probing: '校验视频',
  extracting: '提取关键画面',
  transcribing: '读取声音与台词',
  reading_text: '读取屏幕文字',
  understanding: '理解镜头内容',
  merging: '整理证据与脚本',
  composing: '生成结构化报告',
  completed: '分析完成',
  failed: '分析失败',
  cancelled: '已取消',
})

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(Object.assign(new Error('已停止等待视频分析'), { code: 'ABORTED' }))
    }, { once: true })
  })
}

export function useChatVideoAnalysis({ request, pollIntervalMs = 900 } = {}) {
  if (typeof request !== 'function') throw new Error('video analysis request client is required')

  async function submit(input) {
    const response = await request('POST', '/api/chat/video-analysis/jobs', input)
    return response.job
  }

  async function get(jobId) {
    const response = await request('GET', `/api/chat/video-analysis/jobs/${encodeURIComponent(jobId)}`)
    return response.job
  }

  async function cancel(jobId) {
    const response = await request('DELETE', `/api/chat/video-analysis/jobs/${encodeURIComponent(jobId)}`)
    return response.job
  }

  async function retry(jobId) {
    const response = await request('POST', `/api/chat/video-analysis/jobs/${encodeURIComponent(jobId)}/retry`, {})
    return response.job
  }

  async function wait(jobId, { signal, onProgress, timeoutMs = VIDEO_ANALYSIS_WAIT_TIMEOUT_MS } = {}) {
    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      if (signal?.aborted) throw Object.assign(new Error('已停止等待视频分析'), { code: 'ABORTED' })
      const job = await get(jobId)
      onProgress?.(job)
      if (VIDEO_ANALYSIS_TERMINAL_STATES.includes(job?.status)) {
        if (job.status === 'completed') return job
        const error = new Error(job.error || (job.status === 'cancelled' ? '视频分析已取消' : '视频分析失败'))
        error.code = job.errorCode || job.status
        error.job = job
        throw error
      }
      await delay(pollIntervalMs, signal)
    }
    throw Object.assign(new Error('视频分析等待超时，可稍后从任务卡继续查看'), { code: 'TIMEOUT' })
  }

  return { submit, get, cancel, retry, wait }
}
