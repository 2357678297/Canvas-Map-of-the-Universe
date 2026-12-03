import { createHash, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const MAX_BATCH = 100
const MAX_RETRY_AGE_MS = 6 * 24 * 60 * 60 * 1000

export function createDesktopUsage({ databasePath, endpoint, termsVersion, fetchImpl = fetch, now = Date.now }) {
  const db = new DatabaseSync(databasePath)
  db.exec(
    'PRAGMA journal_mode = DELETE;' +
    'PRAGMA synchronous = FULL;' +
    'CREATE TABLE IF NOT EXISTS activation (id INTEGER PRIMARY KEY CHECK(id = 1), nonce TEXT NOT NULL, ' +
      'version TEXT NOT NULL, first_attempt INTEGER NOT NULL, activated INTEGER NOT NULL CHECK(activated IN (0, 1)));' +
    'CREATE TABLE IF NOT EXISTS recorded_task (digest TEXT PRIMARY KEY, batch TEXT);' +
    'CREATE TABLE IF NOT EXISTS creative_batch (nonce TEXT PRIMARY KEY, quantity INTEGER NOT NULL, first_attempt INTEGER NOT NULL);'
  )
  let activeBatch
  let activeConsent
  let stopped = false
  const getActivation = db.prepare('SELECT nonce, version, first_attempt, activated FROM activation WHERE id = 1')
  const hasAccepted = () => {
    const current = getActivation.get()
    return current?.activated === 1 && current.version === termsVersion
  }
  const isPending = () => getActivation.get()?.version === termsVersion && !hasAccepted()

  function transaction(callback) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = callback()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  async function send(kind, count, batchId) {
    if (!endpoint) return { ok: false, error: '尚未配置桌面启用服务。' }
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind, count, batchId }),
      })
      if (!response.ok) return { ok: false, error: '启用服务暂不可用，请连接后重试。' }
      const result = await response.json()
      return result?.ok === true ? { ok: true } : { ok: false, error: '启用服务未确认，请连接后重试。' }
    } catch {
      return { ok: false, error: '连接启用服务失败，请检查网络后重试。' }
    }
  }

  async function activate() {
    const current = getActivation.get()
    if (current?.activated) {
      db.prepare('UPDATE activation SET version = ? WHERE id = 1').run(termsVersion)
      return { ok: true }
    }
    if (current && now() - current.first_attempt > MAX_RETRY_AGE_MS) {
      return { ok: false, error: '首次启用的确认窗口已结束，请联系工作台支持核对。' }
    }
    const nonce = current?.nonce || randomUUID()
    if (current) db.prepare('UPDATE activation SET version = ? WHERE id = 1').run(termsVersion)
    else db.prepare('INSERT INTO activation VALUES (1, ?, ?, ?, 0)').run(nonce, termsVersion, now())
    const result = await send('install', 1, nonce)
    if (result.ok) db.prepare('UPDATE activation SET activated = 1 WHERE id = 1').run()
    return result
  }

  function accept() {
    if (stopped) return Promise.resolve({ ok: false, error: '工作台正在关闭。' })
    activeConsent ??= activate().finally(() => { activeConsent = undefined })
    return activeConsent
  }

  function recordCreativeTask(taskId) {
    if (stopped || !hasAccepted() || typeof taskId !== 'string' || !taskId || taskId.length > 512) return
    const digest = createHash('sha256').update(taskId).digest('hex')
    db.prepare('INSERT OR IGNORE INTO recorded_task (digest) VALUES (?)').run(digest)
  }

  function getBatch() {
    return transaction(() => {
      let pending = db.prepare('SELECT * FROM creative_batch ORDER BY first_attempt LIMIT 1').get()
      while (pending && now() - pending.first_attempt > MAX_RETRY_AGE_MS) {
        // An old batch may already have been counted. Keep task digests so a later retry cannot recount it.
        db.prepare('DELETE FROM creative_batch WHERE nonce = ?').run(pending.nonce)
        pending = db.prepare('SELECT * FROM creative_batch ORDER BY first_attempt LIMIT 1').get()
      }
      if (pending) return pending
      const tasks = db.prepare('SELECT digest FROM recorded_task WHERE batch IS NULL ORDER BY rowid LIMIT ?').all(MAX_BATCH)
      if (!tasks.length) return undefined
      const nonce = randomUUID()
      db.prepare('INSERT INTO creative_batch VALUES (?, ?, ?)').run(nonce, tasks.length, now())
      const assign = db.prepare('UPDATE recorded_task SET batch = ? WHERE digest = ?')
      for (const { digest } of tasks) assign.run(nonce, digest)
      return { nonce, quantity: tasks.length }
    })
  }

  async function deliverBatch() {
    const batch = getBatch()
    if (!batch) return
    const result = await send('tasks', batch.quantity, batch.nonce)
    if (result.ok) db.prepare('DELETE FROM creative_batch WHERE nonce = ?').run(batch.nonce)
  }

  function flush() {
    if (stopped || !hasAccepted()) return Promise.resolve()
    activeBatch ??= deliverBatch().finally(() => { activeBatch = undefined })
    return activeBatch
  }

  async function close() {
    stopped = true
    await Promise.allSettled([activeConsent, activeBatch])
    db.close()
  }

  return { hasAccepted, isPending, accept, recordCreativeTask, flush, close }
}
