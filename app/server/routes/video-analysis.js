import { Router } from 'express'

export function createVideoAnalysisRoutes({ service, authenticate } = {}) {
  if (!service) throw new Error('video analysis service is required')
  if (typeof authenticate !== 'function') throw new Error('video analysis authenticate middleware is required')
  const router = Router()

  router.post('/jobs', authenticate, async (req, res) => {
    try {
      const result = await service.submit(req.user.id, req.body || {})
      res.status(result.reused ? 200 : 202).json({ ok: true, reused: result.reused, job: service.get(req.user.id, result.job.id) })
    } catch (error) {
      res.status(error.statusCode || (/积分|次数/.test(error.message || '') ? 402 : 400)).json({ error: error.message || '视频分析任务创建失败', code: error.code || '' })
    }
  })

  router.get('/jobs/:jobId', authenticate, (req, res) => {
    try {
      const job = service.get(req.user.id, req.params.jobId)
      if (!job) return res.status(404).json({ error: '视频分析任务不存在' })
      res.json({ ok: true, job })
    } catch (error) {
      res.status(error.statusCode || 404).json({ error: error.message || '视频分析任务不存在' })
    }
  })

  router.post('/jobs/:jobId/retry', authenticate, async (req, res) => {
    try { res.status(202).json({ ok: true, job: await service.retry(req.user.id, req.params.jobId) }) }
    catch (error) { res.status(error.statusCode || 400).json({ error: error.message || '视频分析重试失败' }) }
  })

  router.delete('/jobs/:jobId', authenticate, async (req, res) => {
    try { res.json({ ok: true, job: await service.cancel(req.user.id, req.params.jobId) }) }
    catch (error) { res.status(error.statusCode || 404).json({ error: error.message || '视频分析取消失败' }) }
  })

  return router
}
