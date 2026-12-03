<template>
<section id="admin-oss-storage" class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">◫</span>
          <div>
            <h2 class="adm-card-title">OSS 媒体存储</h2>
            <span class="adm-text-faint">新生成和新上传的图片、视频使用阿里云 OSS；不读取受限的历史媒体</span>
          </div>
          <div class="adm-card-badge" :class="ossStorageConfig.enabled && ossStorageValidation.ok ? 'is-ok' : 'is-muted'">
            {{ ossStorageConfig.enabled && ossStorageValidation.ok ? '配置完整' : '未就绪' }}
          </div>
        </div>
        <div class="adm-card-body">
          <div class="adm-oss-notice"><strong>媒体与业务数据分层保存</strong><span>媒体使用 OSS；用户、积分、订单和画布项目使用服务器本地数据，并由下方加密快照备份。</span></div>
          <div class="adm-form-grid adm-oss-grid">
            <label class="adm-field">
              <span class="adm-label">地域 Region</span>
              <input v-model.trim="ossStorageConfig.region" class="adm-input" placeholder="例如 cn-hangzhou" />
            </label>
            <label class="adm-field">
              <span class="adm-label">Endpoint</span>
              <input v-model.trim="ossStorageConfig.endpoint" class="adm-input" placeholder="oss-cn-hangzhou.aliyuncs.com" />
            </label>
            <label class="adm-field">
              <span class="adm-label">Bucket</span>
              <input v-model.trim="ossStorageConfig.bucket" class="adm-input" placeholder="walangx-media" />
            </label>
            <label class="adm-field">
              <span class="adm-label">公开访问基址（可选）</span>
              <input v-model.trim="ossStorageConfig.publicBaseUrl" class="adm-input" placeholder="https://cdn.example.com" />
            </label>
            <label class="adm-field">
              <span class="adm-label">对象前缀</span>
              <input v-model.trim="ossStorageConfig.prefix" class="adm-input" placeholder="walangx" />
            </label>
            <label class="adm-field adm-oss-secret-field">
              <span class="adm-label">AccessKey ID</span>
              <input v-model.trim="ossStorageConfig.accessKeyId" class="adm-input" :placeholder="ossStorageConfig.accessKeyIdSet ? ossStorageConfig.accessKeyIdMasked : '填写后加密保存'" autocomplete="off" />
            </label>
            <label class="adm-field adm-oss-secret-field">
              <span class="adm-label">AccessKey Secret</span>
              <input v-model.trim="ossStorageConfig.accessKeySecret" class="adm-input" type="password" :placeholder="ossStorageConfig.accessKeySecretSet ? '已保存，留空不覆盖' : '填写后加密保存'" autocomplete="new-password" />
            </label>
            <label class="adm-check-label adm-oss-enable">
              <input v-model="ossStorageConfig.enabled" type="checkbox" /> 启用 OSS 媒体存储
            </label>
          </div>
          <div class="adm-oss-status-grid">
            <div><span>当前状态</span><strong>{{ ossStorageValidation.message }}</strong></div>
            <div><span>历史媒体</span><strong>不读取、不迁移</strong></div>
            <div><span>删除策略</span><strong>由媒体生命周期单独处理</strong></div>
          </div>
          <div class="adm-actions-bar">
            <button class="adm-btn-primary" :disabled="ossStorageSaving" @click="saveOssStorage">{{ ossStorageSaving ? '保存中...' : '保存 OSS 配置' }}</button>
            <button class="adm-btn-outline" :disabled="ossStorageLoading" @click="validateOssStorage">检查配置</button>
            <button class="adm-btn-ghost" :disabled="ossStorageSaving" @click="clearOssStorage">清除配置</button>
            <span v-if="ossStorageMsg" :class="ossStorageMsg.ok ? 'is-ok' : 'is-error'">{{ ossStorageMsg.text }}</span>
          </div>
        </div>
      </section>

<section class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">▣</span>
          <div><h2 class="adm-card-title">本地业务数据备份</h2><span class="adm-text-faint">用户、积分、订单、权益和画布项目以服务器本地数据为准；备份使用加密快照与完整性校验。</span></div>
          <div class="adm-card-badge" :class="localDataBackup.localReady ? 'is-ok' : 'is-muted'">{{ localDataBackup.localReady ? '本地快照就绪' : '等待首个快照' }}</div>
        </div>
        <div class="adm-card-body">
          <div class="adm-oss-status-grid">
            <div><span>异地备份</span><strong>{{ localDataBackup.ossEnabled ? 'OSS 已启用' : 'OSS 未就绪，本地快照仍会保留' }}</strong></div>
            <div><span>最近成功</span><strong>{{ localDataBackup.lastSuccessAt ? formatReleaseTime(localDataBackup.lastSuccessAt) : '尚无' }}</strong></div>
            <div><span>本地留存</span><strong>{{ localDataBackup.retention?.localHistory === 'all' ? '全部保留（不自动删除）' : `最近 ${localDataBackup.retention?.localDailySnapshots || 14} 个日快照` }}</strong></div>
          </div>
          <p v-if="localDataBackup.lastError" class="adm-text-faint" style="margin:10px 0;color:var(--red)">最近异地备份提示：{{ localDataBackup.lastError }}</p>
          <div class="adm-actions-bar">
            <button class="adm-btn-primary" :disabled="localDataBackupBusy" @click="createLocalDataBackup">{{ localDataBackupBusy ? '备份中...' : '立即创建加密备份' }}</button>
            <button class="adm-btn-outline" :disabled="localDataBackupBusy" @click="fetchLocalDataBackup">刷新状态</button>
            <span v-if="localDataBackupMsg" :class="localDataBackupMsg.ok ? 'is-ok' : 'is-error'">{{ localDataBackupMsg.text }}</span>
          </div>
          <div class="adm-local-recovery-import">
            <div><strong>历史用户资料恢复</strong><span>只导入离线导出的用户资料与积分流水；旧案例、图片和视频不会读取或导入。</span></div>
            <input ref="supabaseRecoveryInput" type="file" accept="application/json,.json" @change="selectSupabaseRecoveryFile" />
            <button class="adm-btn-outline" :disabled="localDataBackupBusy || !supabaseRecoveryFile" @click="importSupabaseRecovery">导入用户资料</button>
            <span v-if="supabaseRecoveryFile" class="adm-text-faint">{{ supabaseRecoveryFile.name }}</span>
          </div>
          <div v-if="localDataBackup.snapshots?.length" class="adm-local-backup-list">
            <div v-for="snapshot in localDataBackup.snapshots" :key="snapshot.id" class="adm-local-backup-row">
              <div><strong>{{ formatReleaseTime(snapshot.createdAt) }}</strong><span>{{ snapshot.userCount }} 个用户 · {{ snapshot.fileCount }} 项数据 · {{ snapshot.ossVerifiedAt ? 'OSS 已校验' : '仅本地' }}</span></div>
              <div class="adm-actions-bar"><button class="adm-btn-xs" :disabled="localDataBackupBusy" @click="previewLocalDataBackup(snapshot)">校验预览</button><button class="adm-btn-danger-soft" :disabled="localDataBackupBusy" @click="restoreLocalDataBackup(snapshot)">恢复此快照</button></div>
            </div>
          </div>
          <p v-else class="adm-empty">尚无归档快照。首次备份后，此处会显示可校验、可恢复的历史版本。</p>
        </div>
      </section>
</template>

<script>
import { inject } from 'vue'

export default {
  name: 'AdminSystemStoragePage',
  setup() {
    const context = inject('admin-system-context')
    if (!context) throw new Error('AdminSystemStoragePage context is missing')
    return context
  },
}
</script>
