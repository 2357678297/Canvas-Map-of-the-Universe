<template>
<section class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">🖥</span>
          <h2 class="adm-card-title">服务器控制</h2>
        </div>
        <div class="adm-card-body">
          <div class="adm-row">
            <button class="adm-btn-green" @click="restartServer">重启服务器</button>
            <button class="adm-btn-outline" @click="checkHealth">健康检查</button>
          </div>
          <p v-if="serverMsg" class="adm-text-green" style="margin-top:12px;font-size:13px">{{ serverMsg }}</p>
        </div>
      </section>

<section id="admin-system" class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">📜</span>
          <h2 class="adm-card-title">系统日志</h2>
        </div>
        <div class="adm-card-body">
          <div class="adm-actions-bar">
            <select v-model="logType" class="adm-input" style="padding:6px 12px;font-size:12px;width:auto">
              <option value="api">API 日志</option>
              <option value="prompts">提示词日志</option>
            </select>
            <button class="adm-btn-sm" @click="fetchLogs">刷新</button>
            <button class="adm-btn-sm" @click="copyLogs">{{ copyMsg || '复制' }}</button>
            <span v-if="logCount" style="font-size:11px;color:var(--text-faint)">{{ logCount }} 条</span>
          </div>
          <pre class="adm-log-box"><span v-for="(line, i) in logLines" :key="i" :class="['adm-log-line', logLineClass(line)]">{{ line }}</span><span v-if="!logLines.length" class="adm-log-line">暂无日志</span></pre>
        </div>
      </section>

<section class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">🛠</span>
          <h2 class="adm-card-title">维护模式</h2>
          <div class="adm-card-badge" :class="{ 'is-maint': maintenance.enabled }">{{ maintenance.enabled ? '维护中' : '正常' }}</div>
        </div>
        <div class="adm-card-body">
          <div class="adm-maint-form">
            <label class="adm-check-label adm-maint-switch"><input type="checkbox" v-model="maintenance.enabled" /><b>{{ maintenance.enabled ? '维护中' : '正常服务' }}</b></label>
            <input v-model="maintenance.message" class="adm-input adm-maint-grow" placeholder="维护文案（用户可见）" />
            <input v-model="maintenance.expectedResumeAt" class="adm-input adm-maint-resume" placeholder="预计恢复时间（可空）" />
            <label class="adm-check-label"><input type="checkbox" v-model="maintenance.allowAdmin" /> 管理员放行</label>
            <label class="adm-check-label"><input type="checkbox" v-model="maintenance.allowInternalTest" /> 内部测试放行</label>
            <button class="adm-btn-primary" @click="saveMaintenance">保存</button>
            <span v-if="maintenanceMsg" class="adm-text-faint">{{ maintenanceMsg }}</span>
          </div>
            <div class="adm-subcard-head adm-subcard-head-spaced"><strong class="adm-text-bright">排队 / 运行任务</strong><button class="adm-btn-xs" @click="fetchMaintenance">刷新</button></div>
            <div v-if="!maintenanceRunningJobs.length" class="adm-empty">当前没有排队或运行任务</div>
            <div v-else class="adm-task-list-scroll adm-task-scroll-sm">
              <button v-for="j in maintenanceRunningJobs.slice(0, 8)" :key="'running-' + j.jobId" type="button" class="adm-row-mini adm-job-row" @click="fetchJobDetail(j.jobId)">
                <span :class="['adm-job-status', 'is-' + j.status]"><i class="adm-status-dot"></i>{{ jobStatusLabel(j.status) }}</span>
                <span class="adm-mono">{{ j.workflowId }}</span>
                <span>{{ j.modelId || '-' }}</span>
                <span class="adm-text-faint">{{ (j.updatedAt || '').slice(5,16) }}</span>
              </button>
            </div>
        </div>
      </section>

      <section class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">📋</span>
          <h2 class="adm-card-title">任务日志</h2>
          <div class="adm-card-badge">{{ jobTotal }} 条</div>
        </div>
        <div class="adm-card-body">
            <div class="adm-subcard adm-task-log-console">
              <div class="adm-task-list-pane">
                <div class="adm-subcard-head"><strong class="adm-text-bright">任务日志</strong><button class="adm-btn-xs" @click="fetchJobs">刷新</button></div>
                <div class="adm-job-filters">
                  <select v-model="jobFilters.status" class="adm-input" @change="fetchJobs(true)"><option value="">全部状态</option><option v-for="s in jobStatuses" :key="s" :value="s">{{ jobStatusLabel(s) }}</option></select>
                  <input v-model.trim="jobFilters.workflowId" class="adm-input" placeholder="工作流" @keyup.enter="fetchJobs(true)" />
                  <input v-model.trim="jobFilters.modelId" class="adm-input" placeholder="模型" @keyup.enter="fetchJobs(true)" />
                  <input v-model.trim="jobFilters.search" class="adm-input" placeholder="任务/用户/错误" @keyup.enter="fetchJobs(true)" />
                  <button type="button" class="adm-btn-xs adm-filter-reset" @click="resetJobFilters">重置筛选</button>
                </div>
                <div v-if="!jobs.length" class="adm-empty">暂无匹配任务</div>
                <div v-else class="adm-task-list-scroll">
                  <button v-for="j in jobs" :key="j.jobId" type="button" class="adm-row-mini adm-job-row adm-job-row-5" :class="{'is-selected': selectedJob?.job?.jobId === j.jobId}" @click="fetchJobDetail(j.jobId)">
                    <span :class="['adm-job-status', 'is-' + j.status]"><i class="adm-status-dot"></i>{{ jobStatusLabel(j.status) }}</span>
                    <span class="adm-mono">{{ j.workflowId }}</span>
                    <span>{{ j.modelId || '-' }}</span>
                    <span>{{ j.cost || 0 }} 积</span>
                    <span class="adm-text-faint">{{ formatTaskTime(j.updatedAt) }}</span>
                  </button>
                </div>
                <div class="adm-pagination" v-if="jobTotalPages > 1">
                  <button class="adm-btn-xs" :disabled="jobPage <= 1" @click="jobPage--; fetchJobs()">‹</button>
                  <span class="adm-page-info">{{ jobPage }} / {{ jobTotalPages }} · {{ jobTotal }} 条</span>
                  <button class="adm-btn-xs" :disabled="jobPage >= jobTotalPages" @click="jobPage++; fetchJobs()">›</button>
                </div>
                <div class="adm-ledger-block">
                  <div class="adm-subcard-head"><strong class="adm-text-bright">最近积分流水</strong><button class="adm-btn-xs" @click="fetchCreditLedger">刷新</button></div>
                  <div v-if="!creditLedger.length" class="adm-empty">暂无流水</div>
                  <div v-else class="adm-task-scroll-sm">
                    <div v-for="row in creditLedger.slice(0, 8)" :key="row.id" class="adm-row-mini adm-row-mini-ledger">
                      <span>{{ row.reason || row.type }}</span>
                      <span :class="['adm-ledger-amount', row.type === 'debit' ? 'is-debit' : 'is-credit']">{{ formatLedgerAmount(row) }}</span>
                      <span class="adm-mono">{{ row.chargeType || '-' }}</span>
                      <span class="adm-text-faint">{{ formatTaskTime(row.createdAt) }}</span>
                    </div>
                  </div>
                </div>
              </div>
              <div class="adm-task-detail-pane">
                <div v-if="!selectedJob" class="adm-task-detail-empty">选择左侧任务查看模型、渠道链和积分</div>
                <template v-else>
                  <div class="adm-task-display-card">
                    <div class="adm-task-card-topline">
                      <div class="adm-task-card-fields">
                        <span><b>模型</b>{{ selectedJob.job.modelId || '-' }}</span>
                        <span><b>来源</b>{{ taskSourceLabel(selectedJob.job) }}</span>
                        <span><b>分辨率</b>{{ selectedJob.job.requestSummary?.resolution || '-' }}</span>
                        <span><b>比例</b>{{ selectedJob.job.requestSummary?.ratio || '-' }}</span>
                        <span><b>下单时间</b>{{ formatTaskDateTime(selectedJob.job.createdAt) }}</span>
                        <span><b>下单用户</b>{{ selectedJob.user.email || selectedJob.user.id || '-' }}</span>
                      </div>
                      <div class="adm-task-card-id"><b>任务ID</b>{{ maskTaskId(selectedJob.job.jobId) }}</div>
                    </div>
                    <div class="adm-task-card-bottomline">
                      <div class="adm-task-route">
                        <b>渠道链</b>
                        <template v-if="selectedJobRoute.length">
                          <template v-for="(route, index) in selectedJobRoute" :key="route.id">
                            <span class="adm-route-step"><i :class="['adm-route-dot', 'is-' + route.status]"></i>{{ route.label }}</span>
                            <span v-if="index < selectedJobRoute.length - 1" class="adm-route-arrow">→</span>
                          </template>
                        </template>
                        <span v-else class="adm-route-unavailable">历史任务未记录渠道链</span>
                      </div>
                      <div class="adm-task-card-cost"><span>扣除积分</span><strong>{{ selectedJob.summary.charged || 0 }}</strong></div>
                    </div>
                  </div>
                  <div class="adm-task-card-support">
                    <span :class="['adm-job-status', 'is-' + selectedJob.job.status]">{{ selectedJob.job.status }}</span>
                    <span>耗时 {{ formatDuration(selectedJob.summary.durationMs) }}</span>
                    <span>结果 {{ selectedJob.summary.outputCount }} 项</span>
                    <span v-if="selectedJob.job.upstreamTaskId">上游任务 {{ selectedJob.job.upstreamTaskId }}</span>
                    <span v-if="selectedJob.summary.refunded">已退 {{ selectedJob.summary.refunded }} 积分</span>
                  </div>
                   <section v-if="selectedJobRequestRows.length" class="adm-task-request-panel">
                    <div class="adm-task-request-head"><strong>本次实际请求</strong><span>{{ taskSourceLabel(selectedJob.job) }}</span></div>
                    <dl class="adm-task-request-grid">
                      <template v-for="row in selectedJobRequestRows" :key="row.label">
                        <dt>{{ row.label }}</dt>
                        <dd :class="{ 'is-mono': row.mono }">{{ row.value }}</dd>
                      </template>
                     </dl>
                   </section>
                   <section v-if="selectedJobAttemptRows.length" class="adm-task-request-panel">
                     <div class="adm-task-request-head"><strong>线路尝试</strong><span>实际调用记录</span></div>
                     <div v-for="attempt in selectedJobAttemptRows" :key="attempt.id" class="adm-row-mini adm-task-attempt-row">
                       <span><i :class="['adm-route-dot', 'is-' + attempt.status]"></i>{{ attempt.label }}</span>
                       <span>{{ attempt.status }}</span>
                       <span v-if="attempt.path" class="adm-mono">{{ attempt.path }}</span>
                       <span v-if="attempt.error" class="adm-text-faint">{{ attempt.error }}</span>
                     </div>
                   </section>
                   <section v-if="selectedJobOutputs.length" class="adm-task-output-panel">
                    <div class="adm-task-request-head"><strong>结果 URL</strong><span>与用户媒体同步</span></div>
                    <a
                      v-for="(output, outputIndex) in selectedJobOutputs"
                      :key="output.assetId || output.id || outputIndex"
                      :href="output.url"
                      target="_blank"
                      rel="noopener noreferrer"
                    ><b>结果 {{ outputIndex + 1 }}</b><span>{{ output.url }}</span></a>
                  </section>
                  <div v-if="selectedJob.job.error" class="adm-task-error"><strong>{{ selectedJob.job.error.code }}</strong><span>{{ selectedJob.job.error.message }}</span></div>
                  <details class="adm-task-more">
                    <summary>请求参数与积分流水</summary>
                    <pre class="adm-job-summary">{{ JSON.stringify(selectedJob.job.requestSummary || {}, null, 2) }}</pre>
                    <div v-for="row in selectedJob.ledger" :key="row.id" class="adm-row-mini adm-row-mini-ledger"><span>{{ row.reason }}</span><span>{{ formatLedgerAmount(row) }}</span><span>{{ row.type }}</span><span>{{ formatTaskTime(row.createdAt) }}</span></div>
                  </details>
                </template>
              </div>
            </div>
        </div>
      </section>
</template>

<script>
import { inject, computed, ref } from 'vue'

const JOB_STATUS_LABELS = {
  queued: '排队',
  running: '运行中',
  model_call: '调用模型',
  completed: '已完成',
  failed: '失败',
  failed_recoverable: '失败 · 可恢复',
  recovering: '恢复中',
  cancelled: '已取消',
  paused: '已暂停',
}

export default {
  name: 'AdminSystemRuntimePage',
  setup() {
    const context = inject('admin-system-context')
    if (!context) throw new Error('AdminSystemRuntimePage context is missing')
    const copyMsg = ref('')
    const logLines = computed(() => String(context.logs.value || '').split('\n').filter(line => line.trim()))
    function logLineClass(line) {
      if (/\/ON\]|ERROR|error|失败|failed/i.test(line)) return 'is-warn'
      if (/\/OFF\]|completed|成功/.test(line)) return 'is-ok'
      return ''
    }
    async function copyLogs() {
      try {
        await navigator.clipboard.writeText(String(context.logs.value || ''))
        copyMsg.value = '已复制'
      } catch {
        copyMsg.value = '复制失败'
      }
      setTimeout(() => { copyMsg.value = '' }, 1600)
    }
    function jobStatusLabel(status) { return JOB_STATUS_LABELS[status] || String(status || '') }
    function resetJobFilters() {
      context.jobFilters.status = ''
      context.jobFilters.workflowId = ''
      context.jobFilters.modelId = ''
      context.jobFilters.search = ''
      context.fetchJobs(true)
    }
    return { ...context, logLines, logLineClass, copyLogs, copyMsg, jobStatusLabel, resetJobFilters }
  },
}
</script>
