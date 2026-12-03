import { computed, reactive, ref, watch } from 'vue'

export function useAdminStorageOperations({ api, formatReleaseTime }) {
  const ossStorageConfig = reactive({
    enabled: false,
    region: '',
    endpoint: '',
    bucket: '',
    publicBaseUrl: '',
    prefix: 'walangx',
    accessKeyId: '',
    accessKeySecret: '',
    accessKeyIdMasked: '',
    accessKeyIdSet: false,
    accessKeySecretSet: false,
  })
  const ossStorageValidation = reactive({ ok: false, enabled: false, missing: [], message: '正在读取 OSS 配置' })
  const ossStorageMsg = ref(null)
  const ossStorageSaving = ref(false)
  const ossStorageLoading = ref(false)
  const ossMigrationPreview = ref(null)
  const localDataBackup = reactive({ localReady: false, ossEnabled: false, ossConfigured: false, lastError: '', lastAttemptAt: null, lastSuccessAt: null, current: null, snapshots: [], retention: { localDailySnapshots: null, localHistory: 'all' } })
  const localDataBackupBusy = ref(false)
  const localDataBackupMsg = ref(null)
  const supabaseRecoveryInput = ref(null)
  const supabaseRecoveryFile = ref(null)

  function applyOssStorageResponse(response = {}) {
    const config = response.config || {}
    Object.assign(ossStorageConfig, config, { accessKeyId: '', accessKeySecret: '' })
    Object.assign(ossStorageValidation, response.validation || {})
  }

  async function fetchOssStorageConfig() {
    ossStorageLoading.value = true
    try {
      const response = await api.request('GET', '/api/admin/oss-storage/config')
      applyOssStorageResponse(response)
    } catch (error) {
      ossStorageMsg.value = { ok: false, text: `OSS 配置读取失败：${error.message || '未知错误'}` }
    } finally {
      ossStorageLoading.value = false
    }
  }

  async function saveOssStorage() {
    ossStorageSaving.value = true
    ossStorageMsg.value = null
    try {
      const response = await api.request('PUT', '/api/admin/oss-storage/config', {
        enabled: Boolean(ossStorageConfig.enabled),
        region: ossStorageConfig.region,
        endpoint: ossStorageConfig.endpoint,
        bucket: ossStorageConfig.bucket,
        publicBaseUrl: ossStorageConfig.publicBaseUrl,
        prefix: ossStorageConfig.prefix,
        ...(ossStorageConfig.accessKeyId ? { accessKeyId: ossStorageConfig.accessKeyId } : {}),
        ...(ossStorageConfig.accessKeySecret ? { accessKeySecret: ossStorageConfig.accessKeySecret } : {}),
      })
      applyOssStorageResponse(response)
      ossStorageMsg.value = { ok: true, text: 'OSS 配置已加密保存' }
    } catch (error) {
      ossStorageMsg.value = { ok: false, text: `保存失败：${error.message || '未知错误'}` }
    } finally {
      ossStorageSaving.value = false
    }
  }

  async function validateOssStorage() {
    ossStorageLoading.value = true
    try {
      const response = await api.request('POST', '/api/admin/oss-storage/validate')
      Object.assign(ossStorageValidation, response.validation || {})
      ossStorageMsg.value = { ok: Boolean(response.ok), text: response.connection?.message || response.validation?.message || (response.ok ? '配置字段完整' : '配置不完整') }
    } catch (error) {
      if (error?.validation) Object.assign(ossStorageValidation, error.validation)
      ossStorageMsg.value = { ok: false, text: error.message || 'OSS 配置不完整' }
    } finally {
      ossStorageLoading.value = false
    }
  }

  async function previewOssMigration() {
    ossStorageLoading.value = true
    try {
      const response = await api.request('GET', '/api/admin/oss-storage/migration-preview')
      applyOssStorageResponse(response)
      ossMigrationPreview.value = Number(response.source?.assetCount || 0)
      ossStorageMsg.value = { ok: true, text: `已读取 ${ossMigrationPreview.value} 个历史媒体资源，尚未执行迁移` }
    } catch (error) {
      ossStorageMsg.value = { ok: false, text: `读取失败：${error.message || '历史资源不可用'}` }
    } finally {
      ossStorageLoading.value = false
    }
  }

  async function fetchLocalDataBackup() {
    try {
      const response = await api.request('GET', '/api/admin/local-data-backups')
      Object.assign(localDataBackup, response.backup || {})
    } catch (error) {
      localDataBackupMsg.value = { ok: false, text: `备份状态读取失败：${error.message || '未知错误'}` }
    }
  }

  async function createLocalDataBackup() {
    localDataBackupBusy.value = true
    localDataBackupMsg.value = null
    try {
      const response = await api.request('POST', '/api/admin/local-data-backups')
      Object.assign(localDataBackup, response.backup || {})
      localDataBackupMsg.value = { ok: true, text: response.snapshot?.ossVerifiedAt ? '本地与 OSS 加密备份已校验' : '本地加密备份已完成，OSS 未就绪' }
    } catch (error) {
      localDataBackupMsg.value = { ok: false, text: `备份失败：${error.message || '未知错误'}` }
    } finally {
      localDataBackupBusy.value = false
    }
  }

  async function previewLocalDataBackup(snapshot) {
    localDataBackupBusy.value = true
    try {
      const response = await api.request('GET', `/api/admin/local-data-backups/${encodeURIComponent(snapshot.id)}/preview`)
      const preview = response.preview || {}
      localDataBackupMsg.value = { ok: true, text: `校验通过：${preview.userCount || 0} 个用户，${preview.fileCount || 0} 项数据` }
    } catch (error) {
      localDataBackupMsg.value = { ok: false, text: `校验失败：${error.message || '备份不可用'}` }
    } finally {
      localDataBackupBusy.value = false
    }
  }

  async function restoreLocalDataBackup(snapshot) {
    const accepted = await window.$dialog?.({ title: '恢复本地业务数据', message: `将恢复 ${formatReleaseTime(snapshot.createdAt)} 的用户、积分、订单和画布数据。系统会先创建当前数据的恢复前快照。此操作不可撤销，确定继续吗？`, type: 'confirm', confirmText: '恢复数据' })
    if (!accepted) return
    localDataBackupBusy.value = true
    try {
      const response = await api.request('POST', `/api/admin/local-data-backups/${encodeURIComponent(snapshot.id)}/restore`, { confirmation: 'RESTORE_LOCAL_DATA' })
      Object.assign(localDataBackup, response.backup || {})
      localDataBackupMsg.value = { ok: true, text: `恢复完成：${response.result?.userCount || 0} 个用户数据已恢复` }
    } catch (error) {
      localDataBackupMsg.value = { ok: false, text: `恢复失败：${error.message || '未知错误'}` }
    } finally {
      localDataBackupBusy.value = false
    }
  }

  function selectSupabaseRecoveryFile(event) {
    supabaseRecoveryFile.value = event?.target?.files?.[0] || null
  }

  async function importSupabaseRecovery() {
    const file = supabaseRecoveryFile.value
    if (!file) return
    const accepted = await window.$dialog?.({ title: '导入历史用户资料', message: '将合并恢复有邮箱的用户资料、积分余额和积分流水。没有原密码的账户会首次要求邮箱重置密码；旧图片、视频和案例不会导入。系统会在导入前后各创建一次加密备份。确定继续吗？', type: 'confirm', confirmText: '导入恢复' })
    if (!accepted) return
    localDataBackupBusy.value = true
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('confirmation', 'IMPORT_SUPABASE_USER_DATA')
      const response = await api.requestForm('/api/admin/local-data-backups/import-supabase-users', form)
      Object.assign(localDataBackup, response.backup || {})
      supabaseRecoveryFile.value = null
      if (supabaseRecoveryInput.value) supabaseRecoveryInput.value.value = ''
      localDataBackupMsg.value = { ok: true, text: `导入完成：新增 ${response.report?.createdUsers || 0} 个账户，更新 ${response.report?.updatedUsers || 0} 个账户，${response.report?.passwordResetRequired || 0} 个账户需重置密码` }
    } catch (error) {
      localDataBackupMsg.value = { ok: false, text: `导入失败：${error.message || error.error || '未知错误'}` }
    } finally {
      localDataBackupBusy.value = false
    }
  }

  async function clearOssStorage() {
    const ok = await window.$dialog?.({ title: '清除 OSS 配置', message: '只清除 OSS 连接配置，不删除任何 Supabase 或 OSS 文件。确定继续吗？', type: 'confirm', confirmText: '清除' })
    if (!ok) return
    ossStorageSaving.value = true
    try {
      const response = await api.request('DELETE', '/api/admin/oss-storage/config')
      applyOssStorageResponse(response)
      ossStorageMsg.value = { ok: true, text: 'OSS 配置已清除，文件未删除' }
    } catch (error) {
      ossStorageMsg.value = { ok: false, text: `清除失败：${error.message || '未知错误'}` }
    } finally {
      ossStorageSaving.value = false
    }
  }

  return {
    clearOssStorage,
    createLocalDataBackup,
    fetchLocalDataBackup,
    fetchOssStorageConfig,
    importSupabaseRecovery,
    localDataBackup,
    localDataBackupBusy,
    localDataBackupMsg,
    ossStorageConfig,
    ossStorageLoading,
    ossStorageMsg,
    ossStorageSaving,
    ossStorageValidation,
    previewLocalDataBackup,
    restoreLocalDataBackup,
    saveOssStorage,
    selectSupabaseRecoveryFile,
    supabaseRecoveryFile,
    supabaseRecoveryInput,
    validateOssStorage,
  }
}
