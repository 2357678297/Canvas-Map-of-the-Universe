import { computed, reactive, ref, watch } from 'vue'

export function useAdminReleaseOperations({ api }) {
  const releaseReportDays = ref([])
  const releaseReportDigests = ref([])
  const releaseReportForm = reactive({ sourceAgent: 'manual', changeScope: '', userSummary: '', internalSummary: '' })
  const releaseReportMsg = ref('')

  const releaseReportStatusLabel = status => ({ draft: '草稿', deployed: '已部署', verified: '已验证', published: '已发布', withdrawn: '已撤回', failed: '验证失败' }[status] || status || '未知')
  const releaseReportEditable = report => ['draft', 'deployed', 'verified'].includes(report?.status)
  const formatReleaseDay = dateKey => {
    if (!dateKey) return '未归档日期'
    const [year, month, day] = String(dateKey).split('-')
    return `${year} 年 ${Number(month)} 月 ${Number(day)} 日`
  }
  const formatReleaseTime = value => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '未记录'

  const showReleaseReportMessage = text => {
    releaseReportMsg.value = text
    setTimeout(() => { if (releaseReportMsg.value === text) releaseReportMsg.value = '' }, 3200)
  }
  const fetchReleaseReports = async () => {
    try {
      const result = await api.request('GET', '/api/admin/release-reports')
      releaseReportDays.value = result.days || []
      releaseReportDigests.value = result.digests || []
    } catch (error) {
      showReleaseReportMessage('发布摘要加载失败：' + (error.message || '未知'))
    }
  }
  const saveReleaseDigest = async digest => {
    try {
      const result = await api.request('PUT', '/api/admin/release-digests/' + encodeURIComponent(digest.dateKey), { userSummary: digest.userSummary })
      if (!result.ok) throw new Error(result.error || '保存失败')
      await fetchReleaseReports()
      showReleaseReportMessage('每日摘要已保存')
    } catch (error) {
      showReleaseReportMessage('保存失败：' + (error.error || error.message || '未知'))
    }
  }
  const copyReleaseDigest = async digest => {
    try {
      await navigator.clipboard.writeText(String(digest.userSummary || ''))
      showReleaseReportMessage('每日摘要已复制')
    } catch {
      showReleaseReportMessage('复制失败，请手动选择文本')
    }
  }
  const deleteReleaseDigest = async digest => {
    if (!window.confirm(`确认删除 ${formatReleaseDay(digest.dateKey)} 的用户向摘要？部署明细不会受影响。`)) return
    try {
      const result = await api.request('DELETE', '/api/admin/release-digests/' + encodeURIComponent(digest.dateKey))
      if (!result.ok) throw new Error(result.error || '删除失败')
      await fetchReleaseReports()
      showReleaseReportMessage('每日摘要已删除')
    } catch (error) {
      showReleaseReportMessage('删除失败：' + (error.error || error.message || '未知'))
    }
  }
  const createReleaseReport = async () => {
    try {
      const result = await api.request('POST', '/api/admin/release-reports/draft', { ...releaseReportForm })
      if (!result.ok) throw new Error(result.error || '保存失败')
      Object.assign(releaseReportForm, { sourceAgent: releaseReportForm.sourceAgent || 'manual', changeScope: '', userSummary: '', internalSummary: '' })
      await fetchReleaseReports()
      showReleaseReportMessage('发布摘要草稿已创建')
    } catch (error) {
      showReleaseReportMessage('创建失败：' + (error.error || error.message || '未知'))
    }
  }
  const saveReleaseReport = async report => {
    try {
      const result = await api.request('PUT', '/api/admin/release-reports/' + report.id, {
        sourceAgent: report.sourceAgent,
        changeScope: report.changeScope,
        userSummary: report.userSummary,
        internalSummary: report.internalSummary,
      })
      if (!result.ok) throw new Error(result.error || '保存失败')
      await fetchReleaseReports()
      showReleaseReportMessage('摘要已保存')
    } catch (error) {
      showReleaseReportMessage('保存失败：' + (error.error || error.message || '未知'))
    }
  }
  const saveReleaseFailureNote = async report => {
    try {
      const result = await api.request('PUT', '/api/admin/release-reports/' + report.id + '/failure-note', { failureNote: report.failureNote })
      if (!result.ok) throw new Error(result.error || '保存失败')
      await fetchReleaseReports()
      showReleaseReportMessage('失败说明已保存')
    } catch (error) {
      showReleaseReportMessage('保存失败：' + (error.error || error.message || '未知'))
    }
  }
  const publishReleaseReport = async report => {
    if (!window.confirm('确认将这条已验证摘要发布为当前产品公告？现有产品公告会被替换。')) return
    try {
      const result = await api.request('POST', '/api/admin/release-reports/' + report.id + '/publish-product-announcement')
      if (!result.ok) throw new Error(result.error || '发布失败')
      await fetchReleaseReports()
      showReleaseReportMessage('已发布到产品公告')
    } catch (error) {
      showReleaseReportMessage('发布失败：' + (error.error || error.message || '未知'))
    }
  }
  const withdrawReleaseReport = async report => {
    if (!window.confirm('确认撤回当前产品公告？如果公告已被其他内容修改，将不会自动覆盖。')) return
    try {
      const result = await api.request('POST', '/api/admin/release-reports/' + report.id + '/withdraw')
      if (!result.ok) throw new Error(result.error || '撤回失败')
      await fetchReleaseReports()
      showReleaseReportMessage('产品公告已撤回')
    } catch (error) {
      showReleaseReportMessage('撤回失败：' + (error.error || error.message || '未知'))
    }
  }

  return {
    copyReleaseDigest,
    createReleaseReport,
    deleteReleaseDigest,
    fetchReleaseReports,
    formatReleaseDay,
    formatReleaseTime,
    publishReleaseReport,
    releaseReportDays,
    releaseReportDigests,
    releaseReportEditable,
    releaseReportForm,
    releaseReportMsg,
    releaseReportStatusLabel,
    saveReleaseDigest,
    saveReleaseFailureNote,
    saveReleaseReport,
    withdrawReleaseReport,
  }
}
