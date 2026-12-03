<template>
<section id="admin-membership" class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">✓</span>
          <h2 class="adm-card-title">用户权益与权益券</h2>
          <div class="adm-card-badge">{{ voucherCampaignTotal }} 批次</div>
        </div>
        <div class="adm-card-body adm-membership-body">
          <details class="adm-membership-disclosure">
            <summary>
              <span><strong>身份奖励与免费额度</strong><small>普通用户和会员的签到、工作流及模型通道额度</small></span>
              <span class="adm-disclosure-action">展开配置</span>
            </summary>
            <div class="adm-membership-config">
              <div class="adm-subcard-head"><strong class="adm-text-bright">基础权益配置</strong><button class="adm-btn-xs" @click.prevent="fetchMembershipBenefits">刷新</button></div>
              <div class="adm-identity-switch" style="margin-bottom:10px">
                <button v-for="tier in tierKeys" :key="'benefit-' + tier" type="button" :class="{ on: benefitTier === tier }" @click="benefitTier = tier">{{ tierLabel(tier) }}</button>
              </div>
              <div class="adm-tier-config">
                <div class="adm-label-title">每日免费额度</div>
                <div class="adm-mini-grid">
                  <label v-for="wf in dailyWorkflowKeys" :key="'daily-' + benefitTier + '-' + wf">{{ membershipBenefits.workflows[wf] }}<input v-model.number="membershipBenefits.tiers[benefitTier].dailyFree[wf]" type="number" min="0" class="adm-input" /></label>
                </div>
                <div class="adm-label-title">每月免费额度</div>
                <div class="adm-mini-grid">
                  <label v-for="wf in monthlyWorkflowKeys" :key="'monthly-' + benefitTier + '-' + wf">{{ membershipBenefits.workflows[wf] }}<input v-model.number="membershipBenefits.tiers[benefitTier].monthlyFree[wf]" type="number" min="0" class="adm-input" /></label>
                </div>
                <div class="adm-label-title">各模型通道每日免费生成次数</div>
                <div class="adm-mini-grid">
                  <label v-for="(model, id) in models" :key="'channel-' + benefitTier + '-' + id" v-show="model.role === 'generate' && model.visible !== false">{{ model.label || id }}<input v-model.number="membershipBenefits.channelDailyFree[benefitTier][id]" type="number" min="0" class="adm-input" /></label>
                </div>
              </div>
              <div class="adm-actions-bar">
                <button class="adm-btn-primary" @click="saveMembershipBenefits">保存权益配置</button>
                <span v-if="benefitsMsg" class="adm-text-faint">{{ benefitsMsg }}</span>
              </div>
            </div>
          </details>

          <div class="adm-voucher-console">
            <div class="adm-voucher-head">
              <div>
                <h3>权益券中心</h3>
                <p>按模板创建发放批次，并统一控制网站、RPA 与 Agent 兑换入口。</p>
              </div>
              <div class="adm-actions-bar">
                <button class="adm-btn-sm" @click="openVoucherTemplateDialog()">新建模板</button>
                <button class="adm-btn-primary" @click="openVoucherCampaignDialog()">新建批次</button>
              </div>
            </div>

            <div class="adm-voucher-metrics">
              <div><span>批次</span><strong>{{ voucherCampaignTotal }}</strong></div>
              <div><span>已发行</span><strong>{{ voucherCampaignStats.issued }}</strong></div>
              <div><span>已兑换</span><strong>{{ voucherCampaignStats.redeemed }}</strong></div>
              <div><span>兑换用户</span><strong>{{ voucherCampaignStats.users }}</strong></div>
            </div>

            <div class="adm-voucher-tabs" role="tablist">
              <button :class="{ on: voucherTab === 'campaigns' }" @click="voucherTab = 'campaigns'; fetchVoucherCampaigns()">发放批次</button>
              <button :class="{ on: voucherTab === 'templates' }" @click="voucherTab = 'templates'; fetchVoucherTemplates()">权益模板</button>
              <button :class="{ on: voucherTab === 'policy' }" @click="voucherTab = 'policy'; fetchBillingPolicy()">次数卡规则</button>
              <button :class="{ on: voucherTab === 'redemptions' }" @click="voucherTab = 'redemptions'; fetchVoucherRedemptions()">兑换流水</button>
            </div>

            <div v-if="lastGeneratedRedeemCodes.length" class="redeem-generated-batch adm-voucher-generated">
              <div>
                <strong>本批卡密原文</strong>
                <span>仅本次页面会话可见，请立即复制或导出</span>
              </div>
              <textarea class="adm-input redeem-generated-output" readonly :value="lastGeneratedRedeemCodes.map(item => item.code).join('\n')"></textarea>
              <div class="adm-actions-bar">
                <button class="adm-btn-sm" @click="copyGeneratedRedeemCodes">复制本批</button>
                <button class="adm-btn-sm" @click="exportRedeemCodes('txt')">导出 TXT</button>
                <button class="adm-btn-sm" @click="exportRedeemCodes('csv')">导出 CSV</button>
                <button class="adm-btn-xs" @click="lastGeneratedRedeemCodes = []">关闭</button>
              </div>
            </div>

            <template v-if="voucherTab === 'campaigns'">
              <div class="adm-voucher-toolbar">
                <input v-model.trim="voucherCampaignFilters.q" class="adm-input" placeholder="搜索批次名称、备注或 ID" @keyup.enter="fetchVoucherCampaigns(true)" />
                <select v-model="voucherCampaignFilters.status" class="adm-input" @change="fetchVoucherCampaigns(true)">
                  <option value="">全部状态</option><option value="active">启用中</option><option value="paused">已暂停</option><option value="disabled">已停用</option>
                </select>
                <select v-model="voucherCampaignFilters.entrypoint" class="adm-input" @change="fetchVoucherCampaigns(true)">
                  <option value="">全部入口</option><option v-for="entry in voucherEntrypoints" :key="entry" :value="entry">{{ voucherEntrypointLabel(entry) }}</option>
                </select>
                <button class="adm-btn-xs" @click="fetchVoucherCampaigns(true)">刷新</button>
              </div>
              <div class="adm-voucher-table adm-voucher-table-campaigns">
                <div class="adm-voucher-table-head"><span>批次</span><span>权益</span><span>入口</span><span>进度</span><span>有效期</span><span>操作</span></div>
                <div v-if="!voucherCampaigns.length" class="adm-empty">暂无匹配批次</div>
                <div v-for="campaign in voucherCampaigns" :key="campaign.id" class="adm-voucher-row">
                  <div class="adm-voucher-main"><strong>{{ campaign.name }}</strong><span>{{ campaign.note || campaign.description || campaign.id }}</span></div>
                  <span class="adm-voucher-grant">{{ formatRedeemGrant(campaign.grantSnapshot) }}</span>
                  <div class="adm-voucher-entrypoints"><span v-for="entry in campaign.allowedEntrypoints" :key="entry">{{ voucherEntrypointLabel(entry) }}</span></div>
                  <div class="adm-voucher-progress"><strong>{{ campaign.stats?.redeemed || 0 }}/{{ campaign.stats?.issued || 0 }}</strong><small>{{ campaign.stats?.users || 0 }} 位用户</small></div>
                  <div><span :class="['adm-voucher-status', 'is-' + campaign.status]">{{ voucherStatusLabel(campaign.status) }}</span><small class="adm-voucher-date">{{ campaign.expiresAt ? formatShortDate(campaign.expiresAt) : '长期有效' }}</small></div>
                  <div class="adm-voucher-actions">
                    <button class="adm-btn-xs" @click="openVoucherDetail(campaign)">详情</button>
                    <button class="adm-btn-xs" :disabled="campaign.status !== 'active'" @click="openAppendVoucherDialog(campaign)">追加</button>
                    <button class="adm-btn-xs" @click="toggleVoucherCampaignStatus(campaign)">{{ campaign.status === 'active' ? '暂停' : '启用' }}</button>
                    <button v-if="campaign.status !== 'disabled'" class="adm-btn-xs adm-btn-danger-soft" @click="setVoucherCampaignStatus(campaign, 'disabled')">停用</button>
                    <button class="adm-btn-xs adm-btn-danger-soft" @click="deleteVoucherCampaign(campaign)">删除</button>
                  </div>
                </div>
              </div>
              <div class="adm-pagination" v-if="voucherCampaignTotalPages > 1">
                <button class="adm-btn-xs" :disabled="voucherCampaignPage <= 1" @click="voucherCampaignPage--; fetchVoucherCampaigns()">‹</button>
                <span class="adm-page-info">{{ voucherCampaignPage }} / {{ voucherCampaignTotalPages }} · {{ voucherCampaignTotal }} 批</span>
                <button class="adm-btn-xs" :disabled="voucherCampaignPage >= voucherCampaignTotalPages" @click="voucherCampaignPage++; fetchVoucherCampaigns()">›</button>
              </div>
            </template>

            <template v-else-if="voucherTab === 'templates'">
              <div class="adm-voucher-table adm-voucher-table-templates">
                <div class="adm-voucher-table-head"><span>模板</span><span>权益内容</span><span>版本</span><span>状态</span><span>操作</span></div>
                <div v-if="!voucherTemplates.length" class="adm-empty">暂无权益模板</div>
                <div v-for="template in voucherTemplates" :key="template.id" class="adm-voucher-row">
                  <div class="adm-voucher-main"><strong>{{ template.name }}</strong><span>{{ template.description || '无说明' }}</span></div>
                  <span class="adm-voucher-grant">{{ formatRedeemGrant(template.grant) }}</span>
                  <span>v{{ template.version }}</span>
                  <span :class="['adm-voucher-status', template.status === 'active' ? 'is-active' : 'is-disabled']">{{ template.status === 'active' ? '可用' : '已归档' }}</span>
                  <button class="adm-btn-xs" @click="openVoucherTemplateDialog(template)">编辑</button>
                </div>
              </div>
            </template>

            <template v-else-if="voucherTab === 'policy'">
              <div class="adm-voucher-policy">
                <div class="adm-label-title">可抵扣的逻辑模型</div>
                <div class="adm-voucher-policy-options">
                  <label v-for="model in voucherSelectableModels" :key="'policy-'+model.id"><input v-model="billingPolicyForm.modelIds" type="checkbox" :value="model.id" />{{ model.label }}</label>
                </div>
                <div class="adm-label-title">允许分辨率</div>
                <div class="adm-voucher-policy-options"><label v-for="item in voucherModelResolutions" :key="item"><input v-model="billingPolicyForm.resolutionKeys" type="checkbox" :value="item" />{{ item }}</label></div>
                <div class="adm-label-title">GPT-Image2 允许质量</div>
                <div class="adm-voucher-policy-options"><label v-for="item in ['low','default','medium','high']" :key="item"><input v-model="billingPolicyForm.image2Qualities" type="checkbox" :value="item" />{{ item }}</label></div>
                <label class="adm-field">排除操作（逗号分隔）<textarea v-model="billingPolicyForm.excludedOperationsText" class="adm-input" rows="3"></textarea></label>
                <div class="adm-actions-bar"><button class="adm-btn-primary" :disabled="billingPolicySaving" @click="saveBillingPolicy">{{ billingPolicySaving ? '保存中...' : '保存次数卡规则' }}</button></div>
              </div>
            </template>

            <template v-else>
              <div class="adm-voucher-toolbar">
                <input v-model.trim="voucherRedemptionFilters.userId" class="adm-input" placeholder="用户 ID" @keyup.enter="fetchVoucherRedemptions(true)" />
                <select v-model="voucherRedemptionFilters.entrypoint" class="adm-input" @change="fetchVoucherRedemptions(true)">
                  <option value="">全部入口</option><option v-for="entry in voucherEntrypoints" :key="entry" :value="entry">{{ voucherEntrypointLabel(entry) }}</option>
                </select>
                <button class="adm-btn-xs" @click="fetchVoucherRedemptions(true)">刷新</button>
              </div>
              <div class="adm-voucher-table adm-voucher-table-redemptions">
                <div class="adm-voucher-table-head"><span>卡密</span><span>权益</span><span>用户</span><span>入口</span><span>时间</span></div>
                <div v-if="!voucherRedemptions.length" class="adm-empty">暂无兑换流水</div>
                <div v-for="record in voucherRedemptions" :key="record.id" class="adm-voucher-row">
                  <span class="adm-mono">{{ record.codePreview || '已保护' }}</span>
                  <span class="adm-voucher-grant">{{ formatRedeemGrant(record.grant) }}</span>
                  <span class="adm-mono">{{ record.userId }}</span>
                  <span>{{ voucherEntrypointLabel(record.entrypoint) }}</span>
                  <span>{{ formatChannelTime(record.createdAt) }}</span>
                </div>
              </div>
              <div class="adm-pagination" v-if="voucherRedemptionTotalPages > 1">
                <button class="adm-btn-xs" :disabled="voucherRedemptionPage <= 1" @click="voucherRedemptionPage--; fetchVoucherRedemptions()">‹</button>
                <span class="adm-page-info">{{ voucherRedemptionPage }} / {{ voucherRedemptionTotalPages }} · {{ voucherRedemptionTotal }} 条</span>
                <button class="adm-btn-xs" :disabled="voucherRedemptionPage >= voucherRedemptionTotalPages" @click="voucherRedemptionPage++; fetchVoucherRedemptions()">›</button>
              </div>
            </template>

            <p v-if="redeemMsg" class="adm-voucher-message">{{ redeemMsg }}</p>
          </div>
        </div>

        <teleport to="body">
          <div v-if="showVoucherCampaignDialog" class="adm-overlay" @click.self="showVoucherCampaignDialog = false">
            <div class="adm-dialog adm-voucher-dialog">
              <div class="adm-dialog-title">{{ voucherCampaignDialogMode === 'append' ? '追加卡密' : '新建发放批次' }}</div>
              <template v-if="voucherCampaignDialogMode === 'append'">
                <p class="adm-hint">向“{{ voucherCampaignForm.name }}”追加卡密，沿用原批次权益、入口和有效期。</p>
                <label class="adm-field">追加数量<input v-model.number="voucherCampaignForm.count" type="number" min="1" max="500" class="adm-input" /></label>
              </template>
              <template v-else>
                <div class="adm-voucher-form-grid">
                  <label class="adm-field adm-field-wide">批次名称<input v-model="voucherCampaignForm.name" class="adm-input" placeholder="例如：七月 RPA 新用户礼包" /></label>
                  <label class="adm-field">权益模板<select v-model="voucherCampaignForm.templateId" class="adm-input"><option value="">请选择模板</option><option v-for="template in activeVoucherTemplates" :key="template.id" :value="template.id">{{ template.name }} (v{{ template.version }})</option></select></label>
                  <label class="adm-field">生成数量<input v-model.number="voucherCampaignForm.count" type="number" min="1" max="500" class="adm-input" /></label>
                  <label class="adm-field">卡密前缀<input v-model="voucherCampaignForm.prefix" class="adm-input" maxlength="12" /></label>
                  <label class="adm-field">每卡总兑换人数<input v-model.number="voucherCampaignForm.maxRedemptions" type="number" min="1" class="adm-input" /></label>
                  <label class="adm-field">有效期<input v-model="voucherCampaignForm.expiresAt" type="date" class="adm-input" /></label>
                  <label class="adm-field">绑定用户 ID<input v-model="voucherCampaignForm.boundUserId" class="adm-input" placeholder="留空不绑定" /></label>
                  <label class="adm-field adm-field-wide">备注<input v-model="voucherCampaignForm.note" class="adm-input" placeholder="活动来源、渠道或内部说明" /></label>
                  <label class="adm-field">SKU 编码<input v-model="voucherCampaignForm.skuCode" class="adm-input" placeholder="例如 member_pro" /></label>
                  <label class="adm-field">商品类型<select v-model="voucherCampaignForm.skuType" class="adm-input"><option value="">不计分销</option><option value="trial_pass">体验票</option><option value="membership">会员</option><option value="points_pack">永久积分包</option><option value="times_card">次数卡</option></select></label>
                  <label class="adm-field">销售面额（元）<input v-model.number="voucherCampaignForm.salePriceYuan" type="number" min="0" step="0.01" class="adm-input" /></label>
                  <label class="adm-field"><span>允许代理分佣</span><input v-model="voucherCampaignForm.commissionable" type="checkbox" /></label>
                </div>
                <fieldset class="adm-voucher-entry-select">
                  <legend>允许兑换入口</legend>
                  <label v-for="entry in voucherEntrypoints" :key="entry"><input v-model="voucherCampaignForm.allowedEntrypoints[entry]" type="checkbox" />{{ voucherEntrypointLabel(entry) }}</label>
                </fieldset>
                <div class="adm-voucher-summary"><span>本批权益</span><strong>{{ formatRedeemGrant(selectedVoucherTemplate?.grant || {}) }}</strong></div>
              </template>
              <div class="adm-dialog-actions">
                <button class="adm-btn-sm" @click="showVoucherCampaignDialog = false">取消</button>
                <button class="adm-btn-primary" :disabled="voucherSaving" @click="saveVoucherCampaign">{{ voucherSaving ? '处理中...' : (voucherCampaignDialogMode === 'append' ? '确认追加' : '创建并生成') }}</button>
              </div>
            </div>
          </div>

          <div v-if="showVoucherTemplateDialog" class="adm-overlay" @click.self="showVoucherTemplateDialog = false">
            <div class="adm-dialog adm-voucher-dialog">
              <div class="adm-dialog-title">{{ voucherTemplateForm.id ? '编辑权益模板' : '新建权益模板' }}</div>
              <div class="adm-voucher-kind-switch" role="group" aria-label="权益卡类型">
                <button type="button" :class="{ on: voucherTemplateForm.kind === 'points' }" @click="setVoucherTemplateKind('points')"><strong>积分卡</strong><small>发放可消费积分</small></button>
                <button type="button" :class="{ on: voucherTemplateForm.kind === 'times' }" @click="setVoucherTemplateKind('times')"><strong>次数卡</strong><small>限定模型与参数</small></button>
                <button type="button" :class="{ on: voucherTemplateForm.kind === 'mixed' }" @click="setVoucherTemplateKind('mixed')"><strong>综合权益</strong><small>会员、积分与额度组合</small></button>
              </div>
              <div class="adm-voucher-form-grid">
                <label class="adm-field adm-field-wide">模板名称<input v-model="voucherTemplateForm.name" class="adm-input" placeholder="例如：会员月卡 + 生图次数" /></label>
                <label class="adm-field adm-field-wide">使用说明<input v-model="voucherTemplateForm.description" class="adm-input" placeholder="用于哪些运营场景" /></label>
                <label v-if="voucherTemplateForm.kind !== 'times'" class="adm-field">赠送积分<input v-model.number="voucherTemplateForm.credits" type="number" min="0" class="adm-input" /></label>
                <label v-if="voucherTemplateForm.kind === 'mixed'" class="adm-field">会员身份<select v-model="voucherTemplateForm.membershipTier" class="adm-input"><option value="">不赠送</option><option value="member">会员</option></select></label>
                <label v-if="voucherTemplateForm.kind === 'mixed' && voucherTemplateForm.membershipTier === 'member'" class="adm-field">会员天数<input v-model.number="voucherTemplateForm.membershipDays" type="number" min="0" class="adm-input" placeholder="0 为长期" /></label>
                <label class="adm-field">模板状态<select v-model="voucherTemplateForm.status" class="adm-input"><option value="active">可用</option><option value="archived">归档</option></select></label>
              </div>
              <div v-if="voucherTemplateForm.kind !== 'points'" class="adm-label-title adm-voucher-pool-title">
                <span>次数卡规则</span>
                <small>按所选模型、分辨率或视频时长抵扣</small>
              </div>
              <div v-if="voucherTemplateForm.kind !== 'points'" class="adm-voucher-form-grid">
                <label v-if="voucherTemplateForm.kind === 'mixed'" class="adm-field"><span>启用次数卡</span><input v-model="voucherTemplateForm.timesCardEnabled" type="checkbox" /></label>
                <label v-if="voucherTemplateForm.timesCardEnabled" class="adm-field">赠送次数<input v-model.number="voucherTemplateForm.timesCardCount" type="number" min="1" class="adm-input" /></label>
                <label v-if="voucherTemplateForm.timesCardEnabled" class="adm-field">有效天数<input v-model.number="voucherTemplateForm.timesCardValidDays" type="number" min="1" class="adm-input" /></label>
                <label v-if="voucherTemplateForm.timesCardEnabled" class="adm-field">SKU 标识<input v-model="voucherTemplateForm.timesCardSkuCode" class="adm-input" placeholder="times_50_1k" /></label>
                <label v-if="voucherTemplateForm.timesCardEnabled" class="adm-field">适用模型<select v-model="voucherTemplateForm.timesCardModelId" class="adm-input" @change="syncVoucherTimesCardCapabilities"><option v-for="model in voucherTimesCardModelOptions" :key="model.id" :value="model.id">{{ model.label }}</option></select></label>
                <label v-if="voucherTemplateForm.timesCardEnabled" class="adm-field">{{ voucherTimesCardIsVideo ? '视频清晰度' : '图片分辨率' }}<select v-model="voucherTemplateForm.timesCardResolution" class="adm-input"><option v-for="item in voucherTimesCardResolutionOptions" :key="item" :value="item">{{ item }}</option></select></label>
                <label v-if="voucherTemplateForm.timesCardEnabled && voucherTimesCardIsVideo" class="adm-field">最长视频时长<select v-model.number="voucherTemplateForm.timesCardMaxDurationSeconds" class="adm-input"><option v-for="seconds in voucherTimesCardDurationOptions" :key="seconds" :value="seconds">{{ seconds }} 秒</option></select></label>
              </div>
              <div v-if="voucherTemplateForm.kind === 'mixed'" class="adm-label-title">工具免费额度</div>
              <div v-if="voucherTemplateForm.kind === 'mixed'" class="adm-voucher-quota-grid">
                <label v-for="[workflow, label] in voucherToolWorkflows" :key="workflow">{{ label }}<input v-model.number="voucherTemplateForm.quotaBonus[workflow]" type="number" min="0" class="adm-input" /></label>
              </div>
              <div v-if="voucherTemplateForm.kind === 'mixed'" class="adm-label-title adm-voucher-pool-title">
                <span>额外模型免费额度</span>
                <small>独立于次数卡，按图片模型与分辨率赠送额度</small>
              </div>
              <div v-if="voucherTemplateForm.kind === 'mixed'" :class="['adm-voucher-model-picker', { 'is-open': voucherModelMenuOpen }]" @keydown.esc.stop="voucherModelMenuOpen = false">
                <div v-if="voucherModelMenuOpen" class="adm-voucher-model-menu-scrim" aria-hidden="true" @pointerdown="voucherModelMenuOpen = false"></div>
                <button
                  type="button"
                  class="adm-voucher-model-trigger"
                  :disabled="!voucherUnselectedModels.length"
                  :aria-expanded="voucherModelMenuOpen"
                  aria-haspopup="listbox"
                  @click="voucherModelMenuOpen = !voucherModelMenuOpen"
                >
                  <span class="adm-voucher-model-trigger-icon" aria-hidden="true">+</span>
                  <span class="adm-voucher-model-trigger-copy">
                    <strong>{{ voucherUnselectedModels.length ? '添加生图模型' : '公开模型已全部加入' }}</strong>
                    <small>{{ voucherUnselectedModels.length ? `还有 ${voucherUnselectedModels.length} 个模型可选` : '可在下方调整各分辨率次数' }}</small>
                  </span>
                  <span class="adm-voucher-model-chevron" aria-hidden="true"></span>
                </button>
                <div v-if="voucherModelMenuOpen" class="adm-voucher-model-menu" role="listbox" aria-label="选择要加入的生图模型">
                  <button
                    v-for="model in voucherUnselectedModels"
                    :key="model.id"
                    type="button"
                    class="adm-voucher-model-option"
                    role="option"
                    aria-selected="false"
                    @click="selectVoucherModelQuota(model.id)"
                  >
                    <img :src="adminModelIcon(model.id)" alt="" />
                    <span>
                      <strong>{{ model.label }}</strong>
                      <small>{{ model.id }}</small>
                    </span>
                    <span class="adm-voucher-model-option-action" aria-hidden="true">加入</span>
                  </button>
                </div>
              </div>
              <div v-if="voucherTemplateForm.kind === 'mixed' && voucherSelectedModelQuotas.length" class="adm-voucher-model-pool">
                <div v-for="model in voucherSelectedModelQuotas" :key="model.id" class="adm-voucher-model-quota">
                  <img :src="adminModelIcon(model.id)" alt="" />
                  <span><strong>{{ model.label }}</strong><small>{{ model.id }}<template v-if="voucherTemplateForm.legacyModelQuotaBonus[model.id]"> · 兼容通用 {{ voucherTemplateForm.legacyModelQuotaBonus[model.id] }} 次</template></small></span>
                  <div class="adm-voucher-resolution-quotas">
                    <label v-for="resolution in voucherModelResolutions" :key="resolution"><span>{{ resolution }}</span><input v-model.number="voucherTemplateForm.modelQuotaBonus[model.id][resolution]" type="number" min="0" class="adm-input" /></label>
                  </div>
                  <button type="button" class="adm-model-icon-btn" title="移出模型池" aria-label="移出模型池" @click="removeVoucherModelQuota(model.id)">×</button>
                </div>
              </div>
              <div v-else-if="voucherTemplateForm.kind === 'mixed'" class="adm-voucher-model-empty">尚未配置额外模型额度</div>
              <div class="adm-dialog-actions">
                <button class="adm-btn-sm" @click="showVoucherTemplateDialog = false">取消</button>
                <button class="adm-btn-primary" :disabled="voucherSaving" @click="saveVoucherTemplate">{{ voucherSaving ? '保存中...' : '保存模板' }}</button>
              </div>
            </div>
          </div>

          <div v-if="voucherDetailCampaign" class="adm-overlay" @click.self="voucherDetailCampaign = null">
            <div class="adm-dialog adm-voucher-dialog adm-voucher-detail-dialog">
              <div class="adm-dialog-title">{{ voucherDetailCampaign.name }}</div>
              <div class="adm-voucher-summary"><span>权益快照</span><strong>{{ formatRedeemGrant(voucherDetailCampaign.grantSnapshot) }}</strong></div>
              <div class="adm-voucher-detail-meta">
                <span>入口：{{ voucherDetailCampaign.allowedEntrypoints.map(voucherEntrypointLabel).join('、') }}</span>
                <span>发行：{{ voucherDetailCampaign.stats?.issued || 0 }}</span>
                <span>兑换：{{ voucherDetailCampaign.stats?.redeemed || 0 }}</span>
                <span v-if="voucherCampaignCodeTotal > voucherCampaignCodes.length">当前展示：{{ voucherCampaignCodes.length }}/{{ voucherCampaignCodeTotal }}</span>
              </div>
              <div class="adm-voucher-code-list">
                <div v-if="!voucherCampaignCodes.length" class="adm-empty">暂无卡密</div>
                <div v-for="code in voucherCampaignCodes" :key="code.id"><span class="adm-mono">{{ code.codePreview }}</span><span>{{ code.redeemedCount || 0 }}/{{ code.maxRedemptions }}</span><span :class="['adm-voucher-status', 'is-' + code.status]">{{ code.status === 'active' ? '可用' : '停用' }}</span></div>
              </div>
              <div class="adm-dialog-actions"><button class="adm-btn-primary" @click="voucherDetailCampaign = null">关闭</button></div>
            </div>
          </div>
        </teleport>
      </section>

<section id="admin-users" class="adm-card">
        <div class="adm-card-header">
          <span class="adm-card-icon">👥</span>
          <h2 class="adm-card-title">用户管理</h2>
          <div class="adm-card-badge">{{ adminUsers.length }}/{{ userTotal }}</div>
        </div>
        <div class="adm-card-body">

          <div class="adm-actions-bar" style="margin-bottom:12px">
            <button class="adm-btn-sm" @click="showCreateUser = true">+ 新建用户</button>
            <button class="adm-btn-sm" @click="exportUsers">导出</button>
            <input ref="importInput" type="file" accept=".json" style="display:none" @change="importUsers" />
            <button class="adm-btn-sm" @click="triggerImportInput()">导入</button>
          </div>

          <section class="adm-resource-dashboard" aria-labelledby="resource-dashboard-title">
            <div class="adm-resource-dashboard-head">
              <div>
                <div class="adm-resource-kicker">运营资源视窗</div>
                <h3 id="resource-dashboard-title">资源仪表盘</h3>
                <p>把活跃、生成、模型调用和积分流向放在同一条时间轴上。</p>
              </div>
              <div class="adm-resource-dashboard-tools">
                <div class="adm-resource-range" role="group" aria-label="统计范围">
                  <button v-for="option in resourceRangeOptions" :key="option.value" type="button" :class="{ active: resourceRange === option.value }" @click="resourceRange = option.value; fetchResourceDashboard()">{{ option.label }}</button>
                </div>
                <button type="button" class="adm-resource-refresh" :disabled="resourceDashboardLoading || desktopUsageStatus === 'loading'" @click="fetchResourceDashboard(); fetchDesktopUsage()"><span :class="{ spinning: resourceDashboardLoading }" aria-hidden="true">↻</span>{{ resourceDashboardLoading || desktopUsageStatus === 'loading' ? '同步中' : '刷新' }}</button>
              </div>
            </div>

            <div v-if="resourceDashboardError" class="adm-resource-error">{{ resourceDashboardError }}</div>
            <div v-else-if="resourceDashboardLoading && !resourceDashboard" class="adm-resource-loading">正在汇总用户、任务、账本与订单...</div>
            <template v-else-if="resourceDashboard">
              <div class="adm-resource-metrics">
                <article v-for="metric in resourceMetricCards" :key="metric.key" class="adm-resource-metric" :class="'is-' + metric.tone">
                  <div class="adm-resource-metric-label"><span class="adm-resource-metric-dot"></span>{{ metric.label }}</div>
                  <strong>{{ metric.value }}</strong>
                  <small>{{ metric.note }}</small>
                </article>
              </div>

              <div class="adm-resource-ledgers">
                <article class="adm-resource-ledger is-promo"><span>限时积分</span><strong>{{ formatResourceNumber(resourceDashboard.summary.remainingPromoCredits) }}</strong><small>当前可用 · 本期发放 {{ formatResourceNumber(resourceDashboard.summary.promoGranted) }}</small></article>
                <article class="adm-resource-ledger is-monthly"><span>月度积分</span><strong>{{ formatResourceNumber(resourceDashboard.summary.remainingMonthlyCredits) }}</strong><small>当前可用 · 本期发放 {{ formatResourceNumber(resourceDashboard.summary.monthlyGranted) }}</small></article>
                <article class="adm-resource-ledger is-permanent"><span>永久积分</span><strong>{{ formatResourceNumber(resourceDashboard.summary.permanentCredits) }}</strong><small>所有用户余额合计</small></article>
                <article class="adm-resource-ledger is-times"><span>次数卡</span><strong>{{ formatResourceNumber(resourceDashboard.summary.remainingTimesCards) }}</strong><small>剩余次数 · 本期发放 {{ formatResourceNumber(resourceDashboard.summary.timesCardGranted) }}</small></article>
              </div>

              <div class="adm-resource-main-grid">
                <article class="adm-resource-panel adm-resource-trend-panel">
                  <div class="adm-resource-panel-head"><div><span class="adm-resource-panel-kicker">ACTIVITY FLOW</span><h4>活跃与产出</h4></div><div class="adm-resource-legend"><span><i class="active"></i>活跃用户</span><span><i class="outputs"></i>生成输出</span></div></div>
                  <div class="adm-resource-trend-wrap">
                    <svg viewBox="0 0 860 210" preserveAspectRatio="none" role="img" aria-label="活跃用户与生成输出趋势">
                      <line v-for="line in [1,2,3,4]" :key="line" x1="0" :y1="line * 42" x2="860" :y2="line * 42" class="adm-resource-grid-line" />
                      <polyline :points="resourceTrendPoints('activeUsers')" class="adm-resource-line active" />
                      <polyline :points="resourceTrendPoints('generatedOutputs')" class="adm-resource-line outputs" />
                    </svg>
                    <div class="adm-resource-trend-labels"><span v-for="item in resourceDashboard.series.filter((_, index) => index === 0 || index === resourceDashboard.series.length - 1 || index === Math.floor(resourceDashboard.series.length / 2))" :key="item.key">{{ item.label }}</span></div>
                  </div>
                  <div class="adm-resource-trend-foot"><span>失败任务 {{ formatResourceNumber(resourceDashboard.summary.failedJobs) }}</span><span>新增用户 {{ formatResourceNumber(resourceDashboard.summary.newUsers) }}</span><span>积分消耗 {{ formatResourceNumber(resourceDashboard.summary.consumedCredits) }}</span></div>
                </article>

                <article class="adm-resource-panel adm-resource-model-panel">
                  <div class="adm-resource-panel-head"><div><span class="adm-resource-panel-kicker">MODEL MIX</span><h4>模型调用分布</h4></div><span class="adm-resource-panel-meta">按请求数</span></div>
                  <div v-if="!resourceDashboard.models.length" class="adm-resource-empty">暂无模型调用</div>
                  <div v-for="(model, index) in resourceDashboard.models" :key="model.id" class="adm-resource-model-row">
                    <div class="adm-resource-model-name"><b>{{ String(index + 1).padStart(2, '0') }}</b><span>{{ model.label }}</span><em>{{ model.successRate }}%</em></div>
                    <div class="adm-resource-progress"><i :style="{ width: Math.max(model.share || 0, model.requests ? 3 : 0) + '%' }"></i></div>
                    <div class="adm-resource-model-meta"><span>{{ formatResourceNumber(model.requests) }} 次 · {{ formatResourceNumber(model.outputs) }} 输出</span><span>{{ formatResourceNumber(model.consumedCredits) }} 积分</span></div>
                  </div>
                </article>
              </div>

              <div class="adm-resource-bottom-grid">
                <article class="adm-resource-panel adm-resource-rank-panel">
                  <div class="adm-resource-panel-head"><div><span class="adm-resource-panel-kicker">RESOURCE RANK</span><h4>用户资源消耗排行</h4></div><span class="adm-resource-panel-meta">前 10 名</span></div>
                  <div v-if="!resourceDashboard.users.length" class="adm-resource-empty">当前范围暂无用户活动</div>
                  <div v-for="(user, index) in resourceDashboard.users" :key="user.id" class="adm-resource-user-row"><span class="adm-resource-rank-no">{{ String(index + 1).padStart(2, '0') }}</span><span class="adm-resource-avatar">{{ (user.name || user.email || '?').slice(0, 1).toUpperCase() }}</span><div class="adm-resource-user-main"><strong>{{ user.name || '未命名用户' }}</strong><small>{{ user.email || user.id }}</small></div><span class="adm-resource-user-jobs">{{ formatResourceNumber(user.requests) }} 次调用</span><strong class="adm-resource-user-cost">{{ formatResourceNumber(user.consumedCredits) }} 积分</strong></div>
                </article>
                <article class="adm-resource-panel adm-resource-recharge-panel">
                  <div class="adm-resource-panel-head"><div><span class="adm-resource-panel-kicker">RECHARGE PULSE</span><h4>充值与新增</h4></div><span class="adm-resource-panel-meta">{{ resourceDashboard.range === '24h' ? '近 24 小时' : resourceDashboard.range === '7d' ? '近 7 天' : '近 30 天' }}</span></div>
                  <div class="adm-resource-recharge-total"><strong>{{ formatResourceMoney(resourceDashboard.summary.rechargeFen) }}</strong><span>{{ formatResourceNumber(resourceDashboard.summary.rechargeOrders) }} 笔已支付订单</span></div>
                  <div v-if="resourceDashboard.rechargeProducts?.length" class="adm-resource-product-list"><div v-for="product in resourceDashboard.rechargeProducts.slice(0, 3)" :key="product.id"><span>{{ product.name }}</span><b>{{ formatResourceMoney(product.rechargeFen) }} · {{ product.orders }} 笔</b></div></div>
                  <div class="adm-resource-mini-bars"><div v-for="item in resourceDashboard.series.slice(-7)" :key="item.key" class="adm-resource-mini-bar"><i :style="{ height: resourceBarHeight(item.rechargeFen, 'rechargeFen') + '%' }"></i><span>{{ item.label.slice(-5) }}</span></div></div>
                  <div class="adm-resource-recharge-foot"><span>新增用户 <b>{{ formatResourceNumber(resourceDashboard.summary.newUsers) }}</b></span><span>发放积分 <b>{{ formatResourceNumber(resourceDashboard.summary.promoGranted + resourceDashboard.summary.monthlyGranted + resourceDashboard.summary.timesCardGranted) }}</b></span></div>
                </article>
              </div>
              <div class="adm-resource-updated">数据范围 {{ formatResourceDate(resourceDashboard.from) }} - {{ formatResourceDate(resourceDashboard.to) }} · 更新于 {{ formatResourceDate(resourceDashboard.generatedAt) }}</div>
            </template>
            <section class="adm-desktop-usage" aria-labelledby="desktop-usage-title" :aria-busy="desktopUsageStatus === 'loading'">
              <h4 id="desktop-usage-title">Windows 桌面端累计用量</h4>
              <div v-if="desktopUsage" class="adm-resource-ledgers">
                <article class="adm-resource-ledger is-monthly">
                  <span>首次启用安装数</span>
                  <strong>{{ formatResourceNumber(desktopUsage.installs) }}</strong>
                </article>
                <article class="adm-resource-ledger is-times">
                  <span>创作任务总次数</span>
                  <strong>{{ formatResourceNumber(desktopUsage.tasks) }}</strong>
                </article>
              </div>
              <p v-else class="adm-resource-empty" role="status">{{ desktopUsageStatus === 'unavailable' ? '桌面端用量暂不可用' : '正在读取桌面端用量…' }}</p>
            </section>
          </section>

          <!-- Create User Modal -->
          <div v-if="showCreateUser" class="adm-overlay" @click.self="cancelCreateUser">
            <div class="adm-dialog">
              <div class="adm-dialog-title">新建用户</div>
              <input v-model="createForm.email" type="email" placeholder="邮箱 *" class="adm-input" />
              <input v-model="createForm.name" placeholder="昵称（选填）" class="adm-input" />
              <div class="adm-sensitive-row">
                <input v-model="createForm.password" :type="showCreatePwd ? 'text' : 'password'" placeholder="密码（默认 123456）" class="adm-input" />
                <button class="adm-btn-icon" @click="showCreatePwd = !showCreatePwd">{{ showCreatePwd ? '🙈' : '👁' }}</button>
              </div>
              <input v-model.number="createForm.credits" type="number" placeholder="积分（默认 0）" class="adm-input" />
              <label class="adm-check-label">
                <input type="checkbox" v-model="createForm.isAdmin" /> 设为管理员
              </label>
              <div v-if="createMsg" class="adm-msg" :class="createMsg.ok ? 'adm-msg-ok' : 'adm-msg-err'">{{ createMsg.text }}</div>
              <div class="adm-dialog-actions">
                <button class="adm-btn-ghost" @click="cancelCreateUser">取消</button>
                <button class="adm-btn-primary-sm" @click="submitCreateUser">创建</button>
              </div>
            </div>
          </div>

          <div v-if="!adminUsers.length && !loadingUsers" class="adm-empty">暂无用户数据</div>
          <div v-if="loadingUsers" class="adm-empty" style="color:var(--text-dim)">加载中...</div>

          <!-- 筛选栏 -->
          <div class="adm-filter-bar">
            <input v-model="userSearch" placeholder="搜索邮箱或昵称..." class="adm-input" style="flex:1;min-width:140px" />
            <div class="adm-flex-row" style="gap:6px">
              <span class="adm-text-faint" style="font-size:12px;white-space:nowrap">注册日期</span>
              <input v-model="userDateFrom" type="date" class="adm-input" style="width:140px;padding:8px 10px" />
              <span class="adm-text-faint">无</span>
              <input v-model="userDateTo" type="date" class="adm-input" style="width:140px;padding:8px 10px" />
            </div>
          </div>

          <!-- 分页 -->
          <div class="adm-pagination" v-if="userTotalPages > 1 && !userSearch.trim()">
            <button class="adm-btn-xs" :disabled="userPage <= 1" @click="userPage--; fetchUsers()">‹</button>
            <span class="adm-page-info">{{ userPage }} / {{ userTotalPages }}</span>
            <button class="adm-btn-xs" :disabled="userPage >= userTotalPages" @click="userPage++; fetchUsers()">›</button>
          </div>

          <div v-if="userMsg" class="adm-msg" :class="userMsg.ok ? 'adm-msg-ok' : 'adm-msg-err'">{{ userMsg.text }}</div>

          <div v-for="u in adminUsers" :key="u.id" class="adm-user-card">
            <div class="adm-user-head">
              <div class="adm-user-info">
                <div class="adm-user-title-row"><span class="adm-user-avatar-lg">{{ (u.name || u.email || '?').slice(0, 1).toUpperCase() }}</span><div><div class="adm-user-name">{{ u.name || '未知' }}</div><div class="adm-user-email">{{ u.email }}</div></div></div>
                <div class="adm-user-roles">
                  <span class="adm-role-badge" v-for="r in u.roles" :key="r">{{ r }}</span>
                </div>
                <div class="adm-user-membership-line">
                  <span>{{ (u.effectiveMembership?.tier || 'free') === 'member' ? '会员' : '普通用户' }}</span><i></i><span>统一价格</span>
                  <span v-if="u.effectiveMembership?.tier === 'member' && u.membership?.expiresAt"> · 至 {{ formatShortDate(u.membership.expiresAt) }}</span>
                </div>
              </div>
              <div class="adm-user-balance-block">
                <div class="adm-user-resource-grid" aria-label="用户积分和次数额度">
                  <div><span>限时积分</span><strong>{{ formatAdminCredits(u.billingOverview?.promoCredits || 0) }}</strong></div>
                  <div><span>月度积分</span><strong>{{ formatAdminCredits(u.billingOverview?.monthlyCredits || 0) }}</strong></div>
                  <div><span>标准次数</span><strong>{{ formatAdminCredits(u.billingOverview?.timesCardUses || 0) }}</strong></div>
                  <div><span>永久积分</span><strong>{{ formatAdminCredits(u.billingOverview?.permanentCredits ?? u.credits ?? 0) }}</strong></div>
                </div>
                <small>{{ u.emailVerified ? '邮箱已验证' : '邮箱未验证' }}</small>
              </div>
            </div>
            <div class="adm-user-meta-strip">
              <span><b>邀请码</b>{{ u.inviteCode || '无' }}</span><span v-if="u.inviteCount"><b>邀请</b>{{ u.inviteCount }} 人 · 奖励 {{ formatAdminCredits(u.inviteRewards || 0) }}</span><span v-if="u.inviterName"><b>邀请人</b>{{ u.inviterName }}</span>
            </div>
            <div class="adm-user-control-grid">
              <div class="adm-credit-adjust-panel">
                <div class="adm-control-head"><div><span class="adm-control-kicker">BALANCE CONTROL</span><strong>积分调整</strong></div><span class="adm-control-current">当前 {{ formatAdminCredits(u.credits) }}</span></div>
                <div class="adm-credit-adjust-row">
                  <div class="adm-credit-mode" role="group" aria-label="积分调整方向"><button type="button" :class="{ active: u._creditOperation === 'add' }" @click="setCreditOperation(u, 'add')">＋ 充值</button><button type="button" :class="{ active: u._creditOperation === 'subtract' }" @click="setCreditOperation(u, 'subtract')">− 扣减</button></div>
                  <div class="adm-credit-amount-wrap"><span>{{ u._creditOperation === 'subtract' ? '−' : '+' }}</span><input v-model.number="u._creditAmount" type="number" min="1" inputmode="numeric" placeholder="调整数量" :aria-label="`${u.name || u.email}积分调整数量`" /></div>
                  <button v-for="amount in creditAdjustPresets" :key="u.id + '-' + amount" type="button" class="adm-credit-preset" @click="setCreditAmount(u, amount)">{{ amount >= 1000 ? `${amount / 1000}k` : amount }}</button>
                  <button type="button" class="adm-credit-confirm" :class="u._creditOperation === 'subtract' ? 'is-subtract' : ''" :disabled="!isCreditAdjustmentValid(u)" @click="applyUserCreditAdjustment(u)">{{ u._creditOperation === 'subtract' ? '确认扣减' : '确认充值' }}</button>
                </div>
                <div class="adm-credit-preview"><span>调整后余额</span><strong>{{ formatAdminCredits(previewUserCredits(u)) }}</strong><small v-if="isCreditAdjustmentValid(u)">{{ u._creditOperation === 'subtract' ? '将从永久积分中扣除' : '将加入永久积分' }}</small><small v-else>输入数量后预览结果</small></div>
              </div>
              <div class="adm-account-actions-panel">
                <div class="adm-control-head"><div><span class="adm-control-kicker">ACCOUNT ACTIONS</span><strong>账号操作</strong></div><span class="adm-control-current">{{ u.roles.includes('admin') ? '管理员' : '普通账号' }}</span></div>
                <div class="adm-account-action-list">
                  <button v-if="u.roles.includes('admin')" class="adm-badge-danger" @click="removeAdmin(u)">移除管理员</button><button v-else class="adm-badge-indigo" @click="makeAdmin(u)">设管理员</button>
                  <button v-if="u.roles.includes('affiliate')" class="adm-badge-danger" @click="setAffiliateStatus(u, 'suspended')">暂停代理</button><button v-else class="adm-badge-indigo" @click="setAffiliateStatus(u, 'active')">设为代理</button>
                  <button :class="u.effectiveMembership?.tier === 'member' ? 'adm-badge-accent' : 'adm-badge-indigo'" @click="setUserTier(u, u.effectiveMembership?.tier === 'member' ? 'free' : 'member')">{{ u.effectiveMembership?.tier === 'member' ? '设为普通' : '设为会员' }}</button>
                  <button class="adm-badge-indigo" @click="expandedUserBenefits[u.id] = !expandedUserBenefits[u.id]">权益</button>
                  <button v-if="u.email !== 'admin@admin.com'" class="adm-badge-danger" @click="deleteUser(u)">删除</button>
                </div>
                <div class="adm-password-action"><div class="adm-sensitive-row"><input v-model="u._editPwd" :type="showUserPwd[u.id] ? 'text' : 'password'" placeholder="新密码" class="adm-input-tiny" /><button class="adm-btn-icon-xs" @click="toggleUserPwd(u.id)">{{ showUserPwd[u.id] ? '🙈' : '👁' }}</button></div><button class="adm-badge-accent" @click="updateUserPassword(u)">改密码</button></div>
              </div>
            </div>
            <div v-if="u._changed" class="adm-user-updated">已更新</div>
            <div v-if="expandedUserBenefits[u.id]" class="adm-form-block">
              <div v-if="u.effectiveMembership?.tier === 'member'" class="adm-field" style="max-width:220px;margin-bottom:10px">
                <label class="adm-label">会员到期日</label>
                <input v-model="u._membershipExpiresAt" type="date" class="adm-input" />
              </div>
              <div class="adm-label-title">免费额度加成</div>
              <div class="adm-mini-grid">
                <label v-for="(label, wf) in membershipBenefits.workflows" :key="u.id + '-quota-' + wf">{{ label }}<input v-model.number="u._quotaBonus[wf]" type="number" min="0" class="adm-input" /></label>
              </div>
              <div class="adm-actions-bar">
                <button class="adm-btn-primary-sm" @click="saveUserBenefits(u)">保存个人权益</button>
              </div>
            </div>
          </div>
        </div>
      </section>
</template>

<script>
import { inject } from 'vue'
import { useAdminUsersOperations } from '../../../composables/admin/useAdminUsersOperations.js'
import '../../../styles/admin/users.css'

export default {
  name: 'AdminUsersGroup',
  setup() {
    const shared = inject('admin-business-dependencies')
    if (!shared) throw new Error('Admin business dependencies are missing')
    const operations = shared.getAdminGroupOperations('users', () => useAdminUsersOperations(shared))
    shared.registerAdminSurface('users', [
      shared.ensureAdminModels,
      operations.fetchUsers,
      operations.fetchResourceDashboard,
      operations.fetchDesktopUsage,
      operations.fetchMembershipBenefits,
      operations.fetchVoucherTemplates,
      operations.fetchVoucherCampaigns,
      operations.fetchBillingPolicy,
    ])
    return { ...shared, ...operations }
  },
}
</script>
