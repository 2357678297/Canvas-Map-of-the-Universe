<template>
<section class="adm-card adm-release-reports-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">▤</span>
          <div>
            <h2 class="adm-card-title">维护摘要与更新公告</h2>
            <p class="adm-card-subtitle">按北京时间归档。只有已验证摘要可手动同步到产品公告。</p>
          </div>
          <div class="adm-actions-bar">
            <button class="adm-btn-xs" @click="fetchReleaseReports">刷新</button>
            <span v-if="releaseReportMsg" class="adm-text-faint">{{ releaseReportMsg }}</span>
          </div>
        </div>
        <div class="adm-card-body">
          <div class="adm-release-draft-grid">
            <label class="adm-field"><span class="adm-label">来源 Agent / 操作人</span><input v-model.trim="releaseReportForm.sourceAgent" class="adm-input" placeholder="例如 codex / wukbueey / 管理员" /></label>
            <label class="adm-field"><span class="adm-label">修改范围</span><input v-model.trim="releaseReportForm.changeScope" class="adm-input" placeholder="仅供内部交接，不向用户展示" /></label>
            <label class="adm-field adm-release-wide"><span class="adm-label">用户向摘要</span><textarea v-model="releaseReportForm.userSummary" class="adm-input adm-release-textarea" placeholder="只写用户能感知的更新，不写代码和内部细节。"></textarea></label>
            <label class="adm-field adm-release-wide"><span class="adm-label">完整内部摘要</span><textarea v-model="releaseReportForm.internalSummary" class="adm-input adm-release-textarea" placeholder="记录完整变更、验证计划与交接信息，仅后台和 Agent 可见。"></textarea></label>
            <div class="adm-actions-bar adm-release-wide"><button class="adm-btn-primary" @click="createReleaseReport">创建发布摘要草稿</button><span class="adm-text-faint">部署脚本会核对并写入验证状态。</span></div>
          </div>

          <section v-if="releaseReportDigests.length" class="adm-release-digests">
            <header class="adm-release-digest-head"><div><strong>每日用户向摘要</strong><span>近 24 小时明细自动归并；摘要可人工删减，删除不影响部署审计。</span></div><span>{{ releaseReportDigests.length }} 天</span></header>
            <article v-for="digest in releaseReportDigests" :key="digest.id" class="adm-release-digest">
              <div class="adm-release-digest-title"><strong>{{ formatReleaseDay(digest.dateKey) }}</strong><span>{{ digest.reportCount }} 条更新</span></div>
              <textarea v-model="digest.userSummary" class="adm-input adm-release-textarea" aria-label="每日用户向摘要"></textarea>
              <div class="adm-actions-bar"><button class="adm-btn-xs" @click="copyReleaseDigest(digest)">复制摘要</button><button class="adm-btn-xs" @click="saveReleaseDigest(digest)">保存摘要</button><button class="adm-btn-danger-soft" @click="deleteReleaseDigest(digest)">删除当天摘要</button></div>
            </article>
          </section>
          <div v-if="!releaseReportDays.length && !releaseReportDigests.length" class="adm-empty">暂无发布摘要。修改后先创建草稿，验证成功后才可发布产品公告。</div>
          <details v-if="releaseReportDays.length" class="adm-release-details">
            <summary>展开近 24 小时部署明细（{{ releaseReportDays.reduce((total, day) => total + day.items.length, 0) }} 条）</summary>
          <section v-for="day in releaseReportDays" :key="day.dateKey" class="adm-release-day">
            <header class="adm-release-day-head"><strong>{{ formatReleaseDay(day.dateKey) }}</strong><span>{{ day.items.length }} 条部署记录</span></header>
            <article v-for="report in day.items" :key="report.id" class="adm-release-record">
              <header class="adm-release-record-head">
                <div><strong>{{ formatReleaseTime(report.updatedAt) }}</strong><span>{{ report.sourceAgent || '未记录来源' }}</span><span v-if="report.releaseId" class="adm-mono">{{ report.releaseId }}</span></div>
                <span :class="['adm-release-status', 'is-' + report.status]">{{ releaseReportStatusLabel(report.status) }}</span>
              </header>
              <label class="adm-field"><span class="adm-label">用户向摘要</span><textarea v-model="report.userSummary" class="adm-input adm-release-textarea" :disabled="!releaseReportEditable(report)" placeholder="验证失败时自动清空，不会对用户发布。"></textarea></label>
              <label class="adm-field"><span class="adm-label">完整内部摘要</span><textarea v-model="report.internalSummary" class="adm-input adm-release-textarea" :disabled="!releaseReportEditable(report)"></textarea></label>
              <label v-if="report.status === 'failed'" class="adm-field"><span class="adm-label">修改失败说明</span><textarea v-model="report.failureNote" class="adm-input adm-release-textarea" placeholder="仅后台可见，可补充失败与回滚原因。"></textarea></label>
              <div class="adm-release-meta">
                <span v-if="report.changeScope">范围：{{ report.changeScope }}</span>
                <span v-if="report.deployment?.verifiedAt">核验：{{ formatReleaseTime(report.deployment.verifiedAt) }}</span>
                <span v-if="report.deployment">健康 {{ report.deployment.health ? '通过' : '失败' }} · 入口 {{ report.deployment.entryVerified ? '通过' : '失败' }}</span>
              </div>
              <div class="adm-actions-bar">
                <button v-if="releaseReportEditable(report)" class="adm-btn-xs" @click="saveReleaseReport(report)">保存摘要</button>
                <button v-if="report.status === 'failed'" class="adm-btn-xs" @click="saveReleaseFailureNote(report)">保存失败说明</button>
                <button v-if="report.status === 'verified'" class="adm-btn-primary" @click="publishReleaseReport(report)">手动发布到产品公告</button>
                <button v-if="report.status === 'published'" class="adm-btn-danger-soft" @click="withdrawReleaseReport(report)">撤回产品公告</button>
              </div>
            </article>
          </section>
          </details>
        </div>
      </section>
</template>

<script>
import { inject } from 'vue'

export default {
  name: 'AdminSystemReleasePage',
  setup() {
    const context = inject('admin-system-context')
    if (!context) throw new Error('AdminSystemReleasePage context is missing')
    return context
  },
}
</script>
