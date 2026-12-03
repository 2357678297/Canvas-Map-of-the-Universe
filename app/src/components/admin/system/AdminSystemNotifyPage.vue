<template>
<section id="admin-ops" class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">🔔</span>
          <h2 class="adm-card-title">通知与巡检</h2>
          <div class="adm-card-badge">{{ notifyConfig.enabled ? '已启用' : '已关闭' }}</div>
        </div>
        <div class="adm-card-body">
          <div class="adm-grid-2">
            <div class="adm-subcard">
              <div class="adm-subcard-head">
                <strong class="adm-text-bright">通知配置</strong>
                <button class="adm-btn-xs" @click="fetchNotifyConfig">刷新</button>
              </div>
              <label class="adm-check-label"><input type="checkbox" v-model="notifyConfig.enabled" /> 启用通知</label>
              <label class="adm-check-label"><input type="checkbox" v-model="notifyConfig.autoInspect" /> 自动巡检</label>
              <label class="adm-check-label"><input type="checkbox" v-model="notifyConfig.autoDailyReport" /> 每日摘要</label>
              <div class="adm-form-grid">
                <div class="adm-field">
                  <label class="adm-label">渠道</label>
                  <select v-model="notifyConfig.channel" class="adm-input">
                    <option value="clawbot">ClawBot 个人微信</option>
                    <option value="webhook">自定义 Webhook</option>
                    <option value="wechat">旧微信 Webhook</option>
                  </select>
                </div>
                <div class="adm-field">
                  <label class="adm-label">绑定名称</label>
                  <input v-model="notifyConfig.contactName" class="adm-input" placeholder="可选" />
                </div>
                <div v-if="notifyConfig.channel !== 'clawbot'" class="adm-field">
                  <label class="adm-label">绑定标识</label>
                  <input v-model="notifyConfig.targetId" class="adm-input" placeholder="个人微信或通道标识" />
                </div>
                <div v-if="notifyConfig.channel !== 'clawbot'" class="adm-field" style="grid-column:1/-1">
                  <label class="adm-label">Webhook URL</label>
                  <input v-model="notifyConfig.webhookUrl" class="adm-input" :placeholder="notifyConfig.webhookUrlSet ? '已保存，留空不覆盖' : '输入通知回调地址'" />
                </div>
                <template v-else>
                  <div class="adm-field" style="grid-column:1/-1">
                    <label class="adm-label">ClawBot Agent 链路</label>
                    <div class="adm-clawbot-steps">
                      <span :class="['adm-clawbot-step', { 'is-on': wechatStatus?.clawbot?.autoDiscovered }]">容器</span>
                      <span :class="['adm-clawbot-step', { 'is-on': wechatStatus?.clawbot?.loggedIn }]">微信登录</span>
                      <span :class="['adm-clawbot-step', { 'is-on': wechatStatus?.clawbot?.contextReady }]">发信上下文</span>
                      <span :class="['adm-clawbot-step', { 'is-on': wechatStatus?.clawbot?.canSend !== false && wechatStatus?.clawbot?.sendReady !== false }]">可回发</span>
                      <span :class="['adm-clawbot-step', { 'is-on': wechatStatus?.clawbot?.listening }]">Agent 监听</span>
                    </div>
                    <div class="adm-clawbot-qr" v-if="!wechatStatus?.clawbot?.loggedIn">
                      <div class="adm-clawbot-qr-head">
                        <strong>微信登录二维码</strong>
                        <button type="button" class="adm-btn-xs" :disabled="clawbotQrLoading" @click="refreshClawBotLoginQr">{{ clawbotQrLoading ? '刷新中…' : '刷新二维码' }}</button>
                      </div>
                      <div class="adm-clawbot-qr-body">
                        <img v-if="clawbotQr?.imageDataUrl" :src="clawbotQr.imageDataUrl" alt="ClawBot 登录二维码" class="adm-clawbot-qr-img" />
                        <div v-else class="adm-empty" style="padding:18px 8px">{{ clawbotQr?.message || '点击刷新获取登录二维码' }}</div>
                      </div>
                      <div class="adm-clawbot-qr-meta">
                        <span>{{ clawbotQr?.expired ? '可能已过期' : (clawbotQr?.available ? '请使用绑定微信扫码' : '等待刷新') }}</span>
                        <span v-if="clawbotQr?.updatedAt">{{ formatChannelTime(clawbotQr.updatedAt) }}</span>
                      </div>
                      <div v-if="clawbotQrMsg" class="adm-clawbot-qr-msg" :class="{ 'is-err': !clawbotQrMsg.ok }">{{ clawbotQrMsg.text }}</div>
                    </div>
                  </div>
                </template>
                <label class="adm-tier-label">静默开始<input v-model="notifyConfig.quietStart" class="adm-input" placeholder="20:00" /></label>
                <label class="adm-tier-label">静默结束<input v-model="notifyConfig.quietEnd" class="adm-input" placeholder="07:00" /></label>
                <label class="adm-tier-label">巡检间隔<input v-model.number="notifyConfig.minInspectIntervalMinutes" type="number" min="60" class="adm-input" /></label>
                <label class="adm-tier-label">去重分钟<input v-model.number="notifyConfig.dedupeMinutes" type="number" min="1" class="adm-input" /></label>
              </div>
              <div class="adm-field" style="margin-top:8px">
                <label class="adm-label">日报时间（逗号分隔）</label>
                <input v-model="notifyConfig.dailyReportTimesText" class="adm-input" placeholder="07:00,10:30,14:00,17:30,19:30" />
              </div>
              <div class="adm-field" style="margin-top:8px">
                <label class="adm-label">备注</label>
                <textarea v-model="notifyConfig.note" rows="2" class="adm-textarea" placeholder="通知说明或巡检备注"></textarea>
              </div>
              <div class="adm-actions-bar">
                <button class="adm-btn-primary" @click="saveNotifyConfig">保存通知配置</button>
                <button class="adm-btn-outline" @click="sendInspectReport">发巡检</button>
                <button class="adm-btn-outline" @click="sendDailyReport">发日报</button>
                <button class="adm-btn-outline" @click="sendNotifyTest">测试消息</button>
                <span v-if="notifyMsg" :style="{fontSize:'12px',color:notifyMsg.ok?'var(--green)':'var(--red)',alignSelf:'center',marginLeft:'8px'}">{{ notifyMsg.text }}</span>
              </div>
            </div>
            <div class="adm-subcard">
              <div class="adm-subcard-head">
                <strong class="adm-text-bright">最近通知</strong>
                <button class="adm-btn-xs" @click="fetchNotifyRecords">刷新</button>
              </div>
              <div class="adm-empty" v-if="!notifyRecords.length">暂无通知记录</div>
              <div v-for="row in notifyRecords" :key="row.id" class="adm-row-mini adm-row-mini-notify">
                <span class="adm-notify-summary">
                  <strong>{{ row.title || notifyTypeLabel(row.type) }}</strong>
                  <small v-if="row.status === 'failed'">{{ notifyErrorLabel(row.error) }}</small>
                </span>
                <span :class="['adm-notify-status', `is-${row.status || 'unknown'}`]">{{ notifyStatusLabel(row.status) }}</span>
                <span class="adm-notify-type">{{ notifyTypeLabel(row.type) }}</span>
                <span class="adm-text-faint">{{ (row.createdAt || '').slice(5,16) }}</span>
              </div>
              <div class="adm-subcard-head adm-subcard-head-spaced" style="margin-top:8px">
                <strong class="adm-text-bright">通知通道状态</strong>
                <button class="adm-btn-xs" @click="fetchWechatStatus">刷新</button>
              </div>
              <div class="adm-empty" v-if="!wechatStatus">暂无状态</div>
              <div v-else-if="wechatStatus.channel === 'clawbot'" class="adm-clawbot-status">
                <div><span>通道</span><strong>{{ wechatStatus.bound ? '可用' : '未就绪' }}</strong></div>
                <div><span>会话</span><strong>{{ wechatStatus.clawbot?.loggedIn ? '在线' : (wechatStatus.clawbot?.sessionState === 'offline' ? '已掉线' : '未知') }}</strong></div>
                <div><span>最近入站</span><strong>{{ formatChannelTime(wechatStatus.clawbot?.lastIncomingAt) }}</strong></div>
                <div><span>最近回发</span><strong>{{ formatChannelTime(wechatStatus.clawbot?.lastSentAt) }}</strong></div>
                <div><span>回发状态</span><strong>{{ wechatStatus.clawbot?.sendReady === false ? '异常' : (wechatStatus.clawbot?.canSend ? '正常' : '未知') }}</strong></div>
                <div><span>已处理</span><strong>{{ wechatStatus.clawbot?.incomingCount || 0 }}</strong></div>
                <div><span>已拦截</span><strong>{{ wechatStatus.clawbot?.blockedCount || 0 }}</strong></div>
                <div v-if="wechatStatus.clawbot?.message" style="grid-column:1/-1"><span>提示</span><strong style="color:#c62828">{{ wechatStatus.clawbot.message }}</strong></div>
              </div>
              <div v-else class="adm-text-preview">
                {{ wechatStatus.bound ? '已绑定' : '未绑定' }} · {{ wechatStatus.channel || '-' }} · {{ wechatStatus.contactName || '未命名' }}
              </div>
              <div class="adm-actions-bar" style="margin-top:10px">
                <button v-if="notifyConfig.channel !== 'clawbot'" class="adm-btn-sm" @click="saveWechatBinding">保存微信绑定</button>
                <button v-if="notifyConfig.channel === 'clawbot' && !wechatStatus?.clawbot?.loggedIn" class="adm-btn-sm" :disabled="clawbotQrLoading" @click="refreshClawBotLoginQr">{{ clawbotQrLoading ? '刷新中…' : '刷新登录二维码' }}</button>
                <button class="adm-btn-sm" @click="resetWechatBinding">清除绑定</button>
                <span v-if="wechatMsg" :style="{fontSize:'12px',color:wechatMsg.ok?'var(--green)':'var(--red)',alignSelf:'center',marginLeft:'8px'}">{{ wechatMsg.text }}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

<section class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">📧</span>
          <h2 class="adm-card-title">SMTP 邮箱配置</h2>
        </div>
        <div class="adm-card-body">
          <div class="adm-smtp-grid">
            <div class="adm-field">
              <label class="adm-label">SMTP 服务器</label>
              <input v-model="smtp.host" placeholder="smtp.example.com" class="adm-input" />
            </div>
            <div class="adm-field">
              <label class="adm-label">端口</label>
              <input v-model="smtp.port" placeholder="587" class="adm-input" />
            </div>
            <div class="adm-field">
              <label class="adm-label">邮箱账号</label>
              <input v-model="smtp.user" placeholder="noreply@example.com" class="adm-input" />
            </div>
            <div class="adm-field">
              <label class="adm-label">密码</label>
              <div class="adm-sensitive-row">
                <input
                  :type="showSmtpPass ? 'text' : 'password'"
                  v-model="smtp.pass"
                  placeholder="SMTP 密码"
                  class="adm-input"
                />
                <button class="adm-btn-icon" @click="showSmtpPass = !showSmtpPass" :title="showSmtpPass ? '隐藏' : '显示'">
                  {{ showSmtpPass ? '🙈' : '👁' }}
                </button>
              </div>
            </div>
            <div class="adm-field" style="grid-column:1/-1">
              <label class="adm-label">发件人名称</label>
              <input v-model="smtp.from" placeholder="AI 电商设计 <noreply@example.com>" class="adm-input" />
            </div>
          </div>
          <div class="adm-actions-bar">
            <button class="adm-btn-primary" @click="saveSmtpConfig">保存配置</button>
            <button class="adm-btn-outline" @click="testSmtp">测试连接</button>
            <span v-if="smtpMsg" :style="{fontSize:'12px',color:smtpMsg.ok?'var(--green)':'var(--red)',alignSelf:'center',marginLeft:'8px'}">{{ smtpMsg.text }}</span>
          </div>
          <p class="adm-hint" style="margin-top:12px">当前环境变量：SMTP_HOST={{ envHost ? envHost : '(空)' }} · SMTP_PORT={{ envPort ? envPort : '587' }}</p>
        </div>
      </section>
</template>

<script>
import { inject } from 'vue'

export default {
  name: 'AdminSystemNotifyPage',
  setup() {
    const context = inject('admin-system-context')
    if (!context) throw new Error('AdminSystemNotifyPage context is missing')
    return context
  },
}
</script>
