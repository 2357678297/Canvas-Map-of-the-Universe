<template>
<LotterySettings :api="api" />
<CustomApiSettings :api="api" />
<section class="adm-card adm-commerce-chat">
        <div class="adm-card-header">
          <span class="adm-card-icon">💬</span>
          <div>
            <h2 class="adm-card-title">AI 聊天权益</h2>
            <p class="adm-card-desc">设置每位用户每天可直接使用的免费对话轮次。</p>
          </div>
        </div>
        <div class="adm-card-body">
          <div class="adm-commerce-chat-grid">
            <div class="adm-commerce-setting">
              <div class="adm-commerce-setting-copy">
                <span class="adm-commerce-kicker">免费额度</span>
                <label class="adm-label" for="chat-daily-free-rounds">每日免费轮次</label>
                <small>每日零点自动刷新，设为 0 即不赠送。</small>
              </div>
              <div class="adm-commerce-number-field">
                <input id="chat-daily-free-rounds" v-model.number="chatCfg.dailyFreeRounds" type="number" min="0" class="adm-input" />
                <span>轮</span>
              </div>
            </div>
            <div class="adm-commerce-rule-note">
              <span class="adm-commerce-kicker">计费口径</span>
              <strong>字数阶梯由模型资源台统一维护</strong>
              <div class="adm-commerce-rule-steps" aria-label="聊天字数计费档位">
                <span>≤ 1500</span><i></i><span>1500 - 4000</span><i></i><span>4000 - 8000</span>
              </div>
              <small>此处仅配置免费轮次，不影响模型价格。</small>
            </div>
            <div class="adm-commerce-save">
              <button class="adm-btn-primary-sm" @click="saveChatConfig">保存聊天权益</button>
              <span v-if="chatMsg" :class="chatMsg.ok ? 'is-ok' : 'is-error'">{{ chatMsg.text }}</span>
            </div>
          </div>
        </div>
      </section>

<section class="adm-card adm-subscription-products">
        <div class="adm-card-header">
          <span class="adm-card-icon">¥</span>
          <div><h2 class="adm-card-title">订阅套餐</h2><p class="adm-card-desc">售价、权益与上架状态由服务端保存。订单创建后会固化当时的价格和权益快照。</p></div>
          <label class="adm-subscription-finance-toggle"><input v-model="subscriptionFinancialsVisible" type="checkbox" @change="fetchSubscriptionProducts" /><span>显示经营数据</span></label>
          <button class="adm-btn-sm" type="button" @click="addSubscriptionProductTemplate('points')">新增积分卡模板</button>
          <button class="adm-btn-sm" type="button" @click="addSubscriptionProductTemplate('times')">新增次数卡模板</button>
          <button class="adm-btn-sm" @click="fetchSubscriptionProducts">刷新</button>
        </div>
        <div class="adm-card-body">
          <p class="adm-hint">成本与公式默认隐藏为 ***；打开后才从后端获取明文。下架只禁止新订单，不改变历史订单、已发卡密或已到账权益。</p>
          <div v-if="subscriptionProductsLoading" class="adm-subscription-state">正在读取套餐配置...</div>
          <div v-else class="adm-subscription-list">
            <article v-for="product in subscriptionProducts" :key="product.id" class="adm-subscription-product" :class="{ 'is-disabled': product.enabled === false }">
              <div class="adm-subscription-product-head"><div class="adm-subscription-identity"><strong>{{ product.nameEn }}</strong><span>{{ product.name }}</span><code>{{ product.id }}</code></div><label><input v-model="product.enabled" type="checkbox" /> 上架</label></div>
              <div class="adm-subscription-grid">
                <label>英文名称<input v-model.trim="product.nameEn" class="adm-input" maxlength="48" /></label>
                <label>中文标签<input v-model.trim="product.name" class="adm-input" maxlength="40" /></label>
                <label>标签<input v-model.trim="product.tag" class="adm-input" maxlength="30" /></label>
                <label>售价（分）<input v-model.number="product.priceFen" type="number" min="1" class="adm-input" /></label>
                <label>说明<input v-model.trim="product.description" class="adm-input" maxlength="180" /></label>
                <template v-if="product.type === 'membership'">
                  <label>会员天数<input v-model.number="product.grant.membershipDays" type="number" min="0" class="adm-input" /></label>
                  <label>月度积分<input v-model.number="product.grant.monthlyCredits" type="number" min="0" class="adm-input" /></label>
                  <label>限时积分<input v-model.number="product.grant.promoCredits" type="number" min="0" class="adm-input" /></label>
                  <label>并发数<input v-model.number="product.grant.maxConcurrentJobs" type="number" min="1" class="adm-input" /></label>
                </template>
                <template v-else-if="product.type === 'points'">
                  <label>永久积分<input v-model.number="product.grant.permanentCredits" type="number" min="0" class="adm-input" /></label>
                  <label>会员到账<input v-model.number="product.grant.memberPermanentCredits" type="number" min="0" class="adm-input" placeholder="与普通到账相同" /></label>
                </template>
                <template v-else-if="product.type === 'custom_api'"><p class="adm-hint">周卡价格、有效期和上架开关由上方「用户自定义 API」统一管理。</p></template>
                <template v-else>
                  <label>次数<input v-model.number="product.grant.times" type="number" min="1" class="adm-input" /></label>
                  <label>有效天数<input v-model.number="product.grant.validDays" type="number" min="1" class="adm-input" /></label>
                  <label>适用模型
                    <select v-model="product.grant.modelIdsText" class="adm-input" @change="syncSubscriptionTimesResolution(product)">
                      <option v-for="model in subscriptionTimesModelOptions" :key="model.id" :value="model.id">{{ model.label }}</option>
                    </select>
                  </label>
                  <label>适用分辨率
                    <select v-model="product.grant.resolutionKeysText" class="adm-input">
                      <option v-for="item in subscriptionTimesResolutionOptions(product)" :key="item" :value="item">{{ item }}</option>
                    </select>
                  </label>
                  <label v-if="subscriptionTimesUsesVideo(product)">视频时长档位
                    <select v-model.number="product.grant.maxDurationSeconds" class="adm-input">
                      <option v-for="seconds in subscriptionVideoDurationOptions(product)" :key="seconds" :value="seconds">最长 {{ seconds }} 秒</option>
                    </select>
                  </label>
                </template>
              </div>
              <div class="adm-subscription-financial" :class="{ masked: !subscriptionFinancialsVisible }">
                <template v-if="subscriptionFinancialsVisible">
                  <span class="adm-subscription-financial-head">预估成本（分）</span><span class="adm-subscription-financial-head">成本口径</span><span class="adm-subscription-financial-head">利润公式</span>
                  <input v-model.number="product.financial.unitCostFen" type="number" min="0" class="adm-input" />
                  <input v-model.trim="product.financial.costUnit" class="adm-input" maxlength="80" />
                  <input v-model.trim="product.financial.formula" class="adm-input" maxlength="500" placeholder="售后净额 - 预估成本" />
                </template>
                <template v-else><span>成本：***</span><span>公式：***</span></template>
              </div>
            </article>
          </div>
          <div class="adm-actions-bar"><button class="adm-btn-primary" :disabled="subscriptionProductsSaving || subscriptionProductsLoading" @click="saveSubscriptionProducts">{{ subscriptionProductsSaving ? '保存中...' : '保存套餐配置' }}</button><span v-if="subscriptionProductsMsg" :class="subscriptionProductsMsg.ok ? 'is-ok' : 'is-error'">{{ subscriptionProductsMsg.text }}</span></div>
        </div>
      </section>

<section id="admin-affiliate" class="adm-card adm-card--focus">
        <div class="adm-card-header">
          <span class="adm-card-icon">↗</span>
          <div><h2 class="adm-card-title">代理分销</h2><p class="adm-card-desc">认证代理、一级佣金与提现审核。普通邀请仍单独计算积分。</p></div>
          <button class="adm-btn-sm" @click="fetchAffiliateAdmin">刷新</button>
        </div>
        <div class="adm-affiliate-body">
          <section class="adm-affiliate-rules" aria-label="代理佣金规则">
            <div class="adm-affiliate-section-head">
              <div><span class="adm-commerce-kicker">佣金规则</span><strong>按成交商品设置一级佣金</strong></div>
              <small>按实付金额结算</small>
            </div>
            <div class="adm-affiliate-rate-grid">
              <label class="adm-affiliate-rate-field"><span>体验票</span><small>短期体验权益</small><div><input v-model.number="affiliateForm.trialPassRate" type="number" min="0" max="100" step="0.1" class="adm-input" /><b>%</b></div></label>
              <label class="adm-affiliate-rate-field"><span>会员</span><small>订阅与续费</small><div><input v-model.number="affiliateForm.membershipRate" type="number" min="0" max="100" step="0.1" class="adm-input" /><b>%</b></div></label>
              <label class="adm-affiliate-rate-field"><span>积分包</span><small>永久积分充值</small><div><input v-model.number="affiliateForm.pointsPackRate" type="number" min="0" max="100" step="0.1" class="adm-input" /><b>%</b></div></label>
              <label class="adm-affiliate-rate-field"><span>次数卡</span><small>标准出图次数</small><div><input v-model.number="affiliateForm.timesCardRate" type="number" min="0" max="100" step="0.1" class="adm-input" /><b>%</b></div></label>
            </div>
            <div class="adm-affiliate-policy-grid">
              <label class="adm-affiliate-policy-field"><span>冻结期</span><small>订单完成后，佣金进入可提现余额前的等待天数。</small><div><input v-model.number="affiliateForm.freezeDays" type="number" min="0" max="180" class="adm-input" /><b>天</b></div></label>
              <label class="adm-affiliate-policy-field"><span>最低提现金额</span><small>低于该金额时，代理端不显示提现申请入口。</small><div><b>¥</b><input v-model.number="affiliateForm.minWithdrawalYuan" type="number" min="0.01" step="0.01" class="adm-input" /></div></label>
            </div>
            <div class="adm-affiliate-actions">
              <div><button class="adm-btn-primary" :disabled="affiliateSaving" @click="saveAffiliateRules">{{ affiliateSaving ? '保存中...' : '保存代理规则' }}</button><span v-if="affiliateMsg" :class="affiliateMsg.ok ? 'is-ok' : 'is-error'">{{ affiliateMsg.text }}</span></div>
              <small>固定一级分佣 · 自购无佣金 · 二级关闭</small>
            </div>
          </section>
          <div class="adm-affiliate-queues">
            <section class="adm-affiliate-queue" aria-label="代理申请与账号">
              <div class="adm-affiliate-queue-head"><div><span class="adm-commerce-kicker">账号审核</span><strong>代理申请</strong></div><span>{{ affiliateProfiles.length }} 条</span></div>
              <div v-if="!affiliateProfiles.length" class="adm-affiliate-empty"><strong>暂无代理申请</strong><span>新的认证申请会在这里出现。</span></div>
            <div v-for="profile in affiliateProfiles" :key="profile.id" class="adm-list-row">
              <div><strong>{{ profile.user?.name || profile.user?.email || profile.userId }}</strong><small>{{ profile.user?.email }} · {{ affiliateStatusLabel(profile.status) }}</small></div>
              <div class="adm-flex-row" style="gap:5px"><button v-if="profile.status !== 'active'" class="adm-badge-indigo" @click="setAffiliateStatus(profile.user, 'active')">认证</button><button v-if="profile.status === 'active'" class="adm-badge-danger" @click="setAffiliateStatus(profile.user, 'suspended')">暂停</button><button v-if="profile.status === 'pending'" class="adm-btn-xs" @click="setAffiliateStatus(profile.user, 'rejected')">驳回</button></div>
            </div>
            </section>
            <section class="adm-affiliate-queue" aria-label="提现审核">
              <div class="adm-affiliate-queue-head"><div><span class="adm-commerce-kicker">资金审核</span><strong>提现申请</strong></div><span>{{ affiliateWithdrawals.length }} 条</span></div>
              <div v-if="!affiliateWithdrawals.length" class="adm-affiliate-empty"><strong>暂无提现申请</strong><span>符合条件的代理提现会在这里等待处理。</span></div>
            <div v-for="item in affiliateWithdrawals" :key="item.id" class="adm-list-row">
              <div><strong>{{ item.affiliate?.name || item.affiliate?.email }} · ¥{{ (item.amountFen / 100).toFixed(2) }}</strong><small>{{ affiliateWithdrawalLabel(item.status) }} · {{ formatShortDate(item.createdAt) }}</small></div>
              <div class="adm-flex-row" style="gap:5px"><button v-if="item.status === 'pending'" class="adm-badge-indigo" @click="reviewAffiliateWithdrawal(item, 'approved')">通过</button><button v-if="item.status === 'approved'" class="adm-badge-accent" @click="reviewAffiliateWithdrawal(item, 'paid')">已打款</button><button v-if="['pending','approved'].includes(item.status)" class="adm-badge-danger" @click="reviewAffiliateWithdrawal(item, 'rejected')">驳回</button></div>
            </div>
            </section>
          </div>
        </div>
      </section>

      <details class="adm-commerce-collapse">
        <summary>积分 · 签到 · 公告 <small>邀请奖励 · 签到积分 · 公告弹窗</small></summary>
<section class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">🎁</span>
          <h2 class="adm-card-title">邀请奖励配置</h2>
        </div>
        <div class="adm-card-body">
          <p class="adm-hint" style="margin-bottom:12px">设置用户邀请注册时双方获得的积分奖励</p>
          <div class="adm-flex-row" style="gap:16px;flex-wrap:wrap;margin-bottom:12px">
            <div class="adm-field" style="flex:1;min-width:140px">
              <label class="adm-label">邀请人奖励（积分）</label>
              <input v-model.number="inviteCfg.baseReward" type="number" min="0" max="1000" class="adm-input" />
            </div>
            <div class="adm-field" style="flex:1;min-width:140px">
              <label class="adm-label">被邀请人奖励（积分）</label>
              <input v-model.number="inviteCfg.inviteeReward" type="number" min="0" max="1000" class="adm-input" />
            </div>
            <div class="adm-field" style="flex:1;min-width:140px">
              <label class="adm-label">每月邀请上限</label>
              <input v-model.number="inviteCfg.monthlyLimit" type="number" min="0" max="500" class="adm-input" />
            </div>
          </div>
          <div class="adm-actions-bar">
            <button class="adm-btn-primary" @click="saveInviteCfg">保存邀请配置</button>
            <span v-if="inviteCfgMsg" :style="{fontSize:'12px',color:inviteCfgMsg.ok?'var(--green)':'var(--red)',alignSelf:'center',marginLeft:'8px'}">{{ inviteCfgMsg.text }}</span>
          </div>
        </div>
      </section>

<div class="adm-grid-2">

        <section class="adm-card">
          <div class="adm-card-header">
            <span class="adm-card-icon">📅</span>
            <h2 class="adm-card-title">签到积分配置</h2>
          </div>
          <div class="adm-card-body">
            <div class="adm-identity-switch" style="margin-bottom:12px">
              <button v-for="tier in tierKeys" :key="'checkin-' + tier" type="button" :class="{ on: checkinTier === tier }" @click="checkinTier = tier">{{ tierLabel(tier) }}</button>
            </div>
            <p class="adm-hint" style="margin-bottom:12px">当前编辑：{{ tierLabel(checkinTier) }}，保存后实时生效</p>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:12px">
              <label v-for="(v,i) in checkinConfig[checkinTier].base" :key="i" class="adm-tier-label">第{{i+1}}天<input v-model.number="checkinConfig[checkinTier].base[i]" type="number" min="0" class="adm-input" /></label>
            </div>
            <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">
              <label class="adm-tier-label">首次签到<input v-model.number="checkinConfig[checkinTier].firstReward" type="number" min="0" class="adm-input" style="width:80px" /></label>
              <label class="adm-tier-label">第7天基础<input v-model.number="checkinConfig[checkinTier].day7" type="number" min="0" class="adm-input" style="width:80px" /></label>
              <label class="adm-tier-label">第7天额外<input v-model.number="checkinConfig[checkinTier].day7Bonus" type="number" min="0" class="adm-input" style="width:80px" /></label>
              <label class="adm-tier-label">重置周期<input v-model.number="checkinConfig[checkinTier].resetAfter" type="number" min="1" class="adm-input" style="width:80px" /></label>
            </div>
            <div class="adm-actions-bar">
              <button class="adm-btn-primary" @click="saveCheckinConfig">保存</button>
              <button class="adm-btn-outline" @click="fetchCheckinConfig">刷新</button>
              <span v-if="checkinMsg" :style="{fontSize:'12px',color:checkinMsg.ok?'var(--green)':'var(--red)',alignSelf:'center',marginLeft:'8px'}">{{ checkinMsg.text }}</span>
            </div>
          </div>
        </section>

        <section class="adm-card">
          <div class="adm-card-header">
            <span class="adm-card-icon">📢</span>
            <h2 class="adm-card-title">公告配置</h2>
          </div>
          <div class="adm-card-body">
            <div style="margin-bottom:12px">
              <label class="adm-label">公告内容</label>
              <RichEditor v-model="announcement.text" placeholder="输入公告内容..." />
            </div>
            <div style="margin-bottom:12px">
              <label class="adm-label">弹窗参数</label>
              <div class="adm-flex-row" style="gap:16px">
                <label class="adm-inline-label">
                  对齐
                  <select v-model="announcement.align" class="adm-input" style="padding:6px 10px;width:auto">
                    <option value="center">居中</option>
                    <option value="left">左对齐</option>
                    <option value="right">右对齐</option>
                  </select>
                </label>
                <label class="adm-inline-label">
                  高度
                  <input v-model="announcement.height" class="adm-input" style="width:100px;padding:6px 10px" placeholder="auto" />
                </label>
                <span class="adm-text-faint" style="font-size:11px;align-self:center">如: 300px / auto</span>
              </div>
            </div>
            <div class="adm-actions-bar">
              <button class="adm-btn-primary" @click="saveAnnouncement">保存公告</button>
              <span v-if="announcementMsg" :style="{fontSize:'12px',color:announcementMsg.ok?'var(--green)':'var(--red)',alignSelf:'center',marginLeft:'8px'}">{{ announcementMsg.text }}</span>
            </div>
          </div>
        </section>

	      </div>
      </details>
</template>

<script>
import { inject } from 'vue'
import LotterySettings from '../LotterySettings.vue'
import CustomApiSettings from '../CustomApiSettings.vue'
import { useAdminCommerceOperations } from '../../../composables/admin/useAdminCommerceOperations.js'
import '../../../styles/admin/commerce.css'

export default {
  name: 'AdminCommerceGroup',
  components: { LotterySettings, CustomApiSettings },
  setup() {
    const shared = inject('admin-business-dependencies')
    if (!shared) throw new Error('Admin business dependencies are missing')
    const operations = shared.getAdminGroupOperations('commerce', () => useAdminCommerceOperations(shared))
    shared.registerAdminSurface('commerce', [
      shared.ensureAdminModels,
      shared.loadChatConfig,
      operations.fetchCheckinConfig,
      shared.fetchInviteCfg,
      shared.fetchAffiliateAdmin,
      operations.fetchSubscriptionProducts,
      operations.fetchAnnouncement,
    ])
    return { ...shared, ...operations }
  },
}
</script>
