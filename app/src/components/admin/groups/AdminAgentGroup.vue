<template>
<section id="admin-agent" class="adm-card adm-card--hero">
        <div class="adm-card-header">
          <span class="adm-card-icon">◈</span>
          <h2 class="adm-card-title">后台 Agent 助手</h2>
          <div class="adm-card-badge">{{ agentConfig.enabled ? '已启用' : '已关闭' }}</div>
        </div>
        <div class="adm-card-body agent-card-body">
          <div class="agent-top-layout">
            <div class="adm-subcard agent-chat-panel agent-chat-panel--wide">
              <div class="agent-chat-head">
                <div>
                  <strong class="adm-text-bright">Agent Chat</strong>
                  <p>只读诊断 · 操作需确认</p>
                </div>
                <button class="adm-btn-xs" @click="fetchAgentActions">刷新</button>
              </div>
              <div class="agent-health-strip">
                <span class="agent-health-chip" :class="agentTextStatusClass">
                  {{ agentTextStatusText }}
                </span>
                <span class="agent-health-chip" :class="agentConfig.enabled ? 'is-ok' : 'is-muted'">
                  {{ agentConfig.enabled ? 'Agent 已启用' : 'Agent 已关闭' }}
                </span>
                <span class="agent-health-chip" :class="agentConfig.visionEnabled ? 'is-ok' : 'is-muted'">
                  {{ agentConfig.visionEnabled ? '视觉已开' : '视觉未开' }}
                </span>
              </div>
              <div class="agent-chat-window">
                <div v-if="!agentReply" class="agent-chat-empty">
                  <strong>浪浪后台助手待命</strong>
                  <span>{{ !agentConfigLoaded ? '正在读取 Agent 配置。' : (agentConfig.hasTextApiKey ? '可以询问最近失败任务、模型状态、维护情况，或让它生成待确认操作。' : '当前缺少文本 API Key，所以只返回本地摘要；补上后会自动走模型回复。') }}</span>
                </div>
                <div v-else class="agent-msg agent-msg-assistant">{{ agentReply }}</div>
              </div>
              <div class="agent-chat-compose">
                <textarea v-model="agentChatInput" rows="3" placeholder="输入给后台 Agent 的问题..." @keydown.ctrl.enter.prevent="sendAgentChat"></textarea>
                <button class="adm-btn-primary-sm" @click="sendAgentChat" :disabled="agentChatLoading">{{ agentChatLoading ? '发送中...' : '发送' }}</button>
              </div>
              <div class="agent-chat-tools">
                <button class="adm-btn-ghost" @click="fetchAgentDiary">运维日记</button>
                <span>{{ pendingAgentActions.length ? pendingAgentActions.length + ' 条待确认' : '暂无待确认操作' }}</span>
              </div>
              <div v-if="visibleAgentActions.length" class="agent-action-list">
                <div v-for="item in visibleAgentActions" :key="item.id" class="agent-action-item">
                  <span class="agent-action-copy" :title="item.message || item.title || item.type">
                    {{ item.title || item.type }}
                    <small v-if="item.summary || item.message">{{ item.summary || item.message }}</small>
                    <small v-if="agentActionExecutionSummary(item)" class="agent-action-result">{{ agentActionExecutionSummary(item) }}</small>
                  </span>
                  <em :class="['agent-action-status', 'agent-action-status--' + item.status]">{{ agentActionStatusLabel(item.status) }}</em>
                  <button class="agent-action-confirm" :disabled="item.status !== 'pending'" @click="reviewAgentAction(item.id, 'confirm')">{{ item.executable ? '确认并执行' : '确认已知' }}</button>
                  <button class="agent-action-reject" :disabled="item.status !== 'pending'" @click="reviewAgentAction(item.id, 'reject')">拒绝</button>
                </div>
              </div>
            </div>
            <section class="agent-skill-manager agent-skill-manager--standalone" aria-labelledby="agent-skill-library-title">
              <div class="agent-skill-head">
                <div class="agent-skill-title">
                  <strong id="agent-skill-library-title">浪浪能力库</strong>
                  <span>分别配置前端展示、对话自动检索与生图前强制规则；内部 Skill 原文不会展示给用户</span>
                </div>
                <div class="agent-skill-tabs" role="tablist" aria-label="Skill 运行域">
                  <button type="button" :class="{ 'is-active': skillDomain === 'frontend' }" @click="skillDomain = 'frontend'">前端浪浪</button>
                  <button type="button" :class="{ 'is-active': skillDomain === 'maintenance' }" @click="skillDomain = 'maintenance'">后台维护</button>
                </div>
              </div>
              <div class="agent-skill-tools">
                <input ref="skillZipInput" type="file" accept=".zip,application/zip" hidden @change="uploadAgentSkill" />
                <button type="button" class="adm-btn-outline" :disabled="skillUploading" @click="skillZipInput?.click()">
                  {{ skillUploading ? '安装中...' : '上传 ZIP' }}
                </button>
                <span>{{ activeAgentSkills.length }} 项</span>
                <span v-if="skillDomain === 'frontend'" class="agent-skill-public-count">{{ publicFrontendSkillCount }} 项已开放给用户</span>
                <span v-if="skillDomain === 'frontend'" class="agent-skill-auto-count">
                  自动检索 {{ autoFrontendSkillCount }} 项 · 生图必检 {{ requiredImageSkillCount }} 项
                </span>
                <span v-if="skillMsg" :class="skillMsg.ok ? 'is-ok' : 'is-error'">{{ skillMsg.text }}</span>
              </div>
              <div v-if="activeAgentSkills.length" class="agent-skill-list">
                <div v-for="skill in activeAgentSkills" :key="skill.name" class="agent-skill-row">
                  <div class="agent-skill-row-head">
                    <div class="agent-skill-internal">
                      <strong>{{ skill.name }}</strong>
                      <span>{{ skill.description }}</span>
                    </div>
                    <em>{{ skill.uploaded ? '已上传' : '内置' }}</em>
                    <button v-if="skill.uploaded" class="agent-skill-delete" type="button" title="删除 Skill" @click="removeAgentSkill(skill)">×</button>
                  </div>
                  <div v-if="skillDomain === 'frontend'" class="agent-skill-public-config">
                    <div class="agent-skill-mode-switches">
                      <label class="agent-skill-public-switch">
                        <input v-model="skill.enabledForUsers" type="checkbox" />
                        <span>用户可见</span>
                      </label>
                      <label class="agent-skill-public-switch">
                        <input v-model="skill.autoTrigger" type="checkbox" />
                        <span>自动检索</span>
                      </label>
                      <label class="agent-skill-public-switch is-required">
                        <input v-model="skill.requiredForImageGeneration" type="checkbox" />
                        <span>生图前必检</span>
                      </label>
                    </div>
                    <label class="agent-skill-public-name">
                      <span>公开名称</span>
                      <input v-model.trim="skill.publicName" type="text" maxlength="40" placeholder="例如：电商视觉策划" />
                    </label>
                    <label class="agent-skill-public-summary">
                      <span>一句说明</span>
                      <input v-model.trim="skill.publicSummary" type="text" maxlength="120" placeholder="告诉用户这项能力适合做什么" />
                    </label>
                    <label class="agent-skill-public-order">
                      <span>排序</span>
                      <input v-model.number="skill.sortOrder" type="number" min="-9999" max="9999" />
                    </label>
                    <label class="agent-skill-trigger-keywords">
                      <span>自动触发词（逗号分隔；开启“生图前必检”后无需命中）</span>
                      <input v-model.trim="skill.triggerKeywords" type="text" maxlength="600" placeholder="例如：电商主图，详情页，Amazon，产品合成" />
                    </label>
                    <button
                      type="button"
                      class="adm-btn-xs agent-skill-save"
                      :disabled="skillPublicSaving === skill.name"
                      @click="saveAgentSkillPublicConfig(skill)"
                    >{{ skillPublicSaving === skill.name ? '保存中' : '保存' }}</button>
                  </div>
                </div>
              </div>
              <div v-else class="adm-empty">当前运行域暂无 Skill</div>
            </section>
            <details class="agent-config-collapse">
              <summary>
                <span>Agent API 与运行配置</span>
                <em>{{ agentConfig.textProvider }} · {{ agentConfig.textModel }}</em>
              </summary>
              <div class="agent-config-body">
                <label class="adm-check-label"><input type="checkbox" v-model="agentConfig.enabled" /> 启用后台 Agent</label>
                <div class="adm-form-grid">
                  <div class="adm-field">
                    <label class="adm-label">文本供应商</label>
                    <input v-model="agentConfig.textProvider" class="adm-input" placeholder="qwen / deepseek / openai-compatible" />
                  </div>
                  <div class="adm-field">
                    <label class="adm-label">文本模型</label>
                    <input v-model="agentConfig.textModel" class="adm-input" placeholder="qwen-3.7-plus" />
                  </div>
                  <div class="adm-field" style="grid-column:1/-1">
                    <label class="adm-label">文本 Base URL</label>
                    <input v-model="agentConfig.textBaseUrl" class="adm-input" placeholder="留空则使用供应商默认地址" />
                  </div>
                  <div class="adm-field" style="grid-column:1/-1">
                    <label class="adm-label">文本 API Key</label>
                    <input v-model="agentConfig.textApiKey" type="password" class="adm-input" :placeholder="agentConfig.hasTextApiKey ? '已保存，留空不覆盖' : '可选，第一阶段不会真实调用'" />
                  </div>
                </div>
                <div class="agent-config-switches">
                  <label class="adm-check-label"><input type="checkbox" v-model="agentConfig.visionEnabled" /> 启用视觉能力（按需）</label>
                  <label class="adm-check-label"><input type="checkbox" v-model="agentConfig.webSearch.enabled" /> 允许受控网络搜索</label>
                  <label class="adm-check-label"><input type="checkbox" v-model="agentConfig.rag.enabled" /> 启用 RAG 检索</label>
                  <label class="adm-check-label"><input type="checkbox" v-model="agentConfig.skills.allowConfirmedExecution" /> 允许确认后执行低风险操作</label>
                  <label class="adm-check-label"><input type="checkbox" v-model="agentConfig.openClaw.enabled" /> 启用 OpenClaw 外部桥接</label>
                </div>
                <p class="adm-hint agent-config-hint">
                  当前状态：
                  <strong>{{ agentConfig.hasTextApiKey ? '文本模型可用' : '文本模型将回退摘要' }}</strong>
                  ·
                  <strong>{{ agentConfig.textModel || '未填写文本模型' }}</strong>
                  ·
                  <strong>{{ agentConfig.textBaseUrl ? '已填 Base URL' : '使用供应商默认 Base URL' }}</strong>
                </p>
                <div class="adm-form-grid">
                  <label class="adm-tier-label">RAG TopK<input v-model.number="agentConfig.rag.topK" type="number" min="1" max="5" class="adm-input" /></label>
                  <label class="adm-tier-label">最近轮次<input v-model.number="agentConfig.rag.recentRounds" type="number" min="1" max="6" class="adm-input" /></label>
                  <label class="adm-tier-label">搜索结果数<input v-model.number="agentConfig.webSearch.maxResults" type="number" min="1" max="5" class="adm-input" /></label>
                  <label class="adm-tier-label">搜索缓存分钟<input v-model.number="agentConfig.webSearch.cacheMinutes" type="number" min="5" max="1440" class="adm-input" /></label>
                  <label class="adm-tier-label">巡检间隔<input v-model.number="agentConfig.ops.minInspectIntervalMinutes" type="number" min="210" class="adm-input" /></label>
                  <label class="adm-tier-label">日报时间<input v-model="agentConfig.ops.dailyReportAt" class="adm-input" /></label>
                </div>
                <div class="adm-form-grid">
                  <div class="adm-field" style="grid-column:1/-1">
                    <label class="adm-label">搜索 Endpoint</label>
                    <input v-model="agentConfig.webSearch.endpoint" class="adm-input" placeholder="https://example.com/search?q={query}" />
                  </div>
                  <div class="adm-field">
                    <label class="adm-label">搜索 API Key</label>
                    <input v-model="agentConfig.webSearch.apiKey" type="password" class="adm-input" :placeholder="agentConfig.webSearch.hasApiKey ? '已保存，留空不覆盖' : '可选'" />
                  </div>
                  <label class="adm-tier-label">单用户日上限<input v-model.number="agentConfig.webSearch.dailyLimitPerUser" type="number" min="0" max="200" class="adm-input" /></label>
                </div>
                <div v-if="agentConfig.openClaw.enabled" class="adm-form-grid">
                  <label class="adm-check-label" style="grid-column:1/-1"><input type="checkbox" v-model="agentConfig.openClaw.inboundEnabled" /> 允许 OpenClaw 发起诊断与创建待确认操作</label>
                  <div class="adm-field" style="grid-column:1/-1">
                    <label class="adm-label">OpenClaw 桥接密钥</label>
                    <input v-model="agentConfig.openClaw.sharedSecret" type="password" class="adm-input" :placeholder="agentConfig.openClaw.hasSharedSecret ? '已保存，留空不覆盖' : '为 OpenClaw 单独生成的随机密钥'" />
                  </div>
                  <label class="adm-tier-label">请求时差（秒）<input v-model.number="agentConfig.openClaw.maxClockSkewSeconds" type="number" min="30" max="900" class="adm-input" /></label>
                  <p class="adm-hint" style="grid-column:1/-1">外部 Agent 只能读取脱敏诊断并创建待确认操作，不能确认执行、部署、修改密钥或访问用户数据。</p>
                </div>
                <div class="adm-actions-bar">
                  <button class="adm-btn-primary" @click="saveAgentConfig">保存 Agent 配置</button>
                  <button class="adm-btn-outline" @click="pingAgentTextModel" :disabled="agentPingLoading || !agentConfig.hasTextApiKey">
                    {{ agentPingLoading ? '测试中...' : '测试文本模型' }}
                  </button>
                  <button class="adm-btn-outline" @click="pingAgentWebSearch" :disabled="agentPingLoading || !agentConfig.webSearch.endpoint">
                    测试搜索
                  </button>
                  <button class="adm-btn-outline" @click="fetchAgentConfig">刷新</button>
                  <span v-if="agentMsg" :style="{fontSize:'12px',color:agentMsg.ok?'var(--green)':'var(--red)',alignSelf:'center',marginLeft:'8px'}">{{ agentMsg.text }}</span>
                </div>
                <p class="adm-hint">只读检查可自动执行；维护模式、模型启停和显隐需管理员确认。退款、PM2、部署、删除、覆盖文件和密钥修改仍无执行权限。</p>
              </div>
            </details>
          </div>
        </div>
      </section>

<section class="adm-card adm-lalang-presets" aria-labelledby="lalang-preset-title">
        <div class="adm-card-header">
          <span class="adm-card-icon">✦</span>
          <div><h2 id="lalang-preset-title" class="adm-card-title">浪浪输入预设</h2><p class="adm-card-subtitle">管理新会话首屏显示的任务入口</p></div>
          <div class="adm-card-badge">{{ lalangPresets.length }} 项</div>
        </div>
        <div class="adm-card-body">
          <div class="adm-actions-bar">
            <button type="button" class="adm-btn-primary-sm" @click="openLalangPresetCreate">新增预设</button>
            <button type="button" class="adm-btn-outline" :disabled="lalangPresetsLoading" @click="fetchLalangPresets">{{ lalangPresetsLoading ? '读取中...' : '刷新' }}</button>
            <span v-if="lalangPresetMsg" :class="lalangPresetMsg.ok ? 'is-ok' : 'is-error'">{{ lalangPresetMsg.text }}</span>
          </div>
          <div class="lalang-chat-model-panel">
            <div class="lalang-chat-model-copy">
              <strong>浪浪对话模型</strong>
              <small>控制用户与浪浪对话时实际使用的文本或视觉理解模型；后台运维 Agent 的文本模型不受影响。</small>
            </div>
            <div class="lalang-chat-model-controls">
              <select v-model="lalangChatModelId" class="adm-input" :disabled="lalangChatModelLoading || lalangChatModelSaving || !lalangChatModels.length" aria-label="浪浪对话模型">
                <option value="" disabled>暂无可用对话模型</option>
                <option v-for="model in lalangChatModels" :key="model.id" :value="model.id" :disabled="!model.routeReady">
                  {{ model.label }} · {{ model.capabilityLabel }} · {{ model.routeReady ? `${model.providerCount} 条可用线路` : '未配置可用线路' }}
                </option>
              </select>
              <button type="button" class="adm-btn-outline" :disabled="lalangChatModelLoading || lalangChatModelSaving" @click="fetchLalangChatConfig">{{ lalangChatModelLoading ? '读取中...' : '刷新模型' }}</button>
              <button type="button" class="adm-btn-primary-sm" :disabled="lalangChatModelLoading || lalangChatModelSaving || !lalangChatModelId" @click="saveLalangChatConfig">{{ lalangChatModelSaving ? '保存中...' : '保存模型' }}</button>
            </div>
            <div class="lalang-chat-model-status">
              <span v-if="lalangChatModelEffectiveId">当前生效：{{ lalangChatModelEffectiveLabel || lalangChatModelEffectiveId }}</span>
              <span v-if="lalangChatModelFallback" class="is-error">配置模型不可用，当前使用兼容回退模型</span>
              <span v-if="lalangChatModelMsg" :class="lalangChatModelMsg.ok ? 'is-ok' : 'is-error'">{{ lalangChatModelMsg.text }}</span>
            </div>
          </div>
          <div class="lalang-preset-list">
            <article v-for="preset in lalangPresets" :key="preset.id" class="lalang-preset-row">
              <img v-if="preset.imageUrl" :src="preset.imageUrl" alt="" />
              <div class="lalang-preset-row-copy"><strong>{{ preset.title }}</strong><small>{{ preset.description || '无说明' }}</small><em>{{ preset.value }} · {{ preset.platform === 'all' ? '全部平台' : preset.platform }} · 排序 {{ preset.sortOrder }}</em></div>
              <span class="lalang-preset-state" :class="{ off: !preset.enabled }">{{ preset.enabled ? '启用' : '停用' }}</span>
              <button type="button" class="adm-btn-xs" @click="editLalangPreset(preset)">编辑</button>
              <button type="button" class="adm-btn-xs adm-btn-danger" @click="deleteLalangPreset(preset)">删除</button>
            </article>
            <div v-if="!lalangPresets.length && !lalangPresetsLoading" class="adm-empty">暂无预设</div>
          </div>

          <!-- 预设来源：三张卡的抽调优先级与四类权重（40/30/20/10 默认） -->
          <div class="adm-subcard">
            <div class="adm-subcard-head">
              <strong>预设来源 · 三张卡的抽调规则</strong>
              <small>浪浪「从一个想法开始」每次展示的卡片，可按类型百分比从提示词库随机抽调；后台预设不完善时优先显示抽调内容</small>
            </div>
            <div class="adm-form-grid">
              <div class="adm-field">
                <label class="adm-label" for="presetSourceMode">优先级</label>
                <select id="presetSourceMode" v-model="presetSourceConfig.mode" class="adm-input">
                  <option v-for="mode in PRESET_SOURCE_MODES" :key="mode.value" :value="mode.value">{{ mode.label }}</option>
                </select>
                <p class="adm-hint">{{ presetSourceModeHint }}</p>
              </div>
              <div class="adm-field">
                <label class="adm-label" for="presetSourceThreshold">后台预设少于几条算「不完善」</label>
                <input id="presetSourceThreshold" v-model.number="presetSourceConfig.minAdminPresets" class="adm-input" type="number" min="0" max="200" />
                <p class="adm-hint">仅在「后台完善就用后台 / 后台预设优先」两档下参与判断</p>
              </div>
              <div class="adm-field">
                <label class="adm-label" for="presetSourceCount">一次展示几张卡</label>
                <input id="presetSourceCount" v-model.number="presetSourceConfig.count" class="adm-input" type="number" min="1" max="12" />
              </div>
              <div class="adm-field" style="grid-column:1/-1">
                <label class="adm-label" for="presetCoverExcludeHosts">排除的封面域名</label>
                <textarea
                  id="presetCoverExcludeHosts"
                  class="adm-input"
                  rows="2"
                  :value="presetSourceConfig.coverExcludeHosts.join('\n')"
                  placeholder="每行一个域名，例如：camo.githubusercontent.com"
                  @input="setPresetSourceCoverHosts($event.target.value)"
                ></textarea>
                <p class="adm-hint">只填浏览器实测无法加载的完整域名；保存后抽调会跳过这些封面，类型池被排空时系统会自动保底。</p>
              </div>
            </div>
            <div class="lalang-preset-list">
              <article v-for="(item, index) in presetSourceConfig.mix" :key="item.key" class="lalang-preset-row">
                <div class="lalang-preset-row-copy">
                  <strong>{{ item.label }} · 权重</strong>
                  <div style="display:flex;align-items:center;gap:6px">
                    <input v-model.number="item.weight" class="adm-input" type="number" min="0" max="100" style="width:96px" />
                    <span>%</span>
                  </div>
                </div>
                <input
                  class="adm-input"
                  style="min-width:260px"
                  :value="presetSourceTagDrafts[index]"
                  placeholder="提示词库标签，用「、」或「,」分隔"
                  @input="setPresetSourceTags(index, $event.target.value)"
                />
              </article>
              <div v-if="!presetSourceConfig.mix.length && !presetSourceLoading" class="adm-empty">无类型配置</div>
            </div>
            <div class="lalang-chat-model-status">
              <span>{{ presetSourceWeightHint }}</span>
              <span v-if="presetSourceMsg" :class="presetSourceMsg.ok ? 'is-ok' : 'is-error'">{{ presetSourceMsg.text }}</span>
            </div>
            <div class="adm-dialog-actions">
              <button type="button" class="adm-btn-outline" :disabled="presetSourceLoading || presetSourceSaving" @click="fetchPresetSourceConfig">{{ presetSourceLoading ? '读取中...' : '刷新' }}</button>
              <button type="button" class="adm-btn-ghost" :disabled="presetSourceSaving" @click="resetPresetSourceConfig">恢复默认</button>
              <button type="button" class="adm-btn-primary-sm" :disabled="presetSourceSaving || presetSourceLoading" @click="savePresetSourceConfig">{{ presetSourceSaving ? '保存中...' : '保存来源配置' }}</button>
            </div>
          </div>
          <div v-if="lalangPresetFormOpen" class="adm-subcard lalang-preset-editor">
            <div class="adm-subcard-head"><strong>{{ lalangPresetForm.id ? '编辑浪浪预设' : '新增浪浪预设' }}</strong><button type="button" class="adm-btn-xs" @click="lalangPresetFormOpen = false">关闭</button></div>
            <div class="adm-form-grid">
              <label class="adm-field"><span>标识</span><input v-model.trim="lalangPresetForm.value" class="adm-input" maxlength="80" placeholder="main-image" /></label>
              <label class="adm-field"><span>标题</span><input v-model.trim="lalangPresetForm.title" class="adm-input" maxlength="60" /></label>
              <label class="adm-field"><span>说明</span><input v-model.trim="lalangPresetForm.description" class="adm-input" maxlength="180" /></label>
              <label class="adm-field"><span>适用平台</span><input v-model.trim="lalangPresetForm.platform" class="adm-input" maxlength="40" placeholder="all 或 Amazon" /></label>
              <label class="adm-field"><span>排序</span><input v-model.number="lalangPresetForm.sortOrder" class="adm-input" type="number" min="-9999" max="9999" /></label>
              <label class="adm-check-label"><input v-model="lalangPresetForm.enabled" type="checkbox" /> 启用</label>
              <div class="adm-field lalang-media-field" style="grid-column:1/-1">
                <span>预设封面</span>
                <div class="lalang-media-drop" :class="{ busy: lalangPresetMediaBusy === 'cover' }" @dragover.prevent @drop.prevent="uploadLalangPresetMedia($event.dataTransfer?.files?.[0], 'cover')" @click="lalangCoverInput?.click()">
                  <img v-if="lalangPresetForm.imageUrl" :src="lalangPresetForm.imageUrl" alt="预设封面" />
                  <div><strong>{{ lalangPresetMediaBusy === 'cover' ? '上传中...' : (lalangPresetForm.imageUrl ? '替换封面' : '拖入或点击上传封面') }}</strong><small>JPG / PNG / WebP，写入 OSS</small></div>
                </div>
                <input ref="lalangCoverInput" class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" @change="uploadLalangPresetMedia($event.target.files?.[0], 'cover'); $event.target.value = ''" />
                <button v-if="lalangPresetForm.imageUrl" type="button" class="adm-btn-xs" @click="lalangPresetForm.imageUrl = ''">移除封面</button>
              </div>
              <div class="lalang-slot-editor" style="grid-column:1/-1">
                <div class="lalang-slot-head"><div><strong>预设参考图</strong><small>上传后会随预设自动填入图一、图二并参与请求；最多 5 张</small></div><span>{{ lalangPresetForm.referenceSlots.length }}/5</span></div>
                <div class="lalang-reference-drop" :class="{ busy: lalangPresetMediaBusy === 'references' }" @dragover.prevent @drop.prevent="uploadLalangReferenceFiles($event.dataTransfer?.files)" @click="lalangReferenceInput?.click()">
                  <strong>{{ lalangPresetMediaBusy === 'references' ? '正在上传参考图...' : '拖入参考图' }}</strong>
                  <small>也可点击选择多张图片，系统自动建立图一、图二等位置</small>
                </div>
                <input ref="lalangReferenceInput" class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" multiple @change="uploadLalangReferenceFiles($event.target.files); $event.target.value = ''" />
                <article v-for="(slot,index) in lalangPresetForm.referenceSlots" :key="slot.id" class="lalang-slot-row">
                  <button type="button" class="lalang-slot-media" :class="{ empty: !slot.referenceImageUrl }" @dragover.prevent @drop.prevent.stop="replaceLalangReferenceFile($event.dataTransfer?.files?.[0], index)" @click="openLalangReferenceReplace(index)">
                    <img v-if="slot.referenceImageUrl" :src="slot.referenceImageUrl" :alt="`${slot.label}预设参考图`" />
                    <span v-else>{{ lalangPresetMediaBusy === `slot-${index}` ? '上传中...' : '拖入或点击添加' }}</span>
                    <em>{{ slot.label }}</em>
                  </button>
                  <div class="lalang-slot-fields">
                    <strong>{{ slot.label }}</strong>
                    <input v-model.trim="slot.role" class="adm-input" maxlength="80" placeholder="这张图的用途，如：待编辑场景图" />
                    <label class="adm-check-label"><input v-model="slot.required" type="checkbox" /> 必填</label>
                    <button type="button" class="adm-btn-xs adm-btn-danger" @click="removeLalangPresetSlot(index)">删除</button>
                  </div>
                </article>
                <input ref="lalangReferenceReplaceInput" class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" @change="handleLalangReferenceReplace" />
              </div>
              <div class="adm-field" style="grid-column:1/-1"><span>点击后同步到浪浪聊天框的内容</span><LalangPresetEditor v-model="lalangPresetForm.promptDoc" v-model:prompt="lalangPresetForm.prompt" :slots="lalangPresetForm.referenceSlots" /></div>
            </div>
            <div class="adm-dialog-actions"><button type="button" class="adm-btn-ghost" @click="lalangPresetFormOpen = false">取消</button><button type="button" class="adm-btn-primary" :disabled="lalangPresetSaving" @click="saveLalangPreset">{{ lalangPresetSaving ? '保存中...' : '保存预设' }}</button></div>
          </div>
        </div>
      </section>
</template>

<script>
import { inject } from 'vue'
import { useAdminAgentOperations } from '../../../composables/admin/useAdminAgentOperations.js'
import '../../../styles/admin/agent.css'

export default {
  name: 'AdminAgentGroup',
  setup() {
    const shared = inject('admin-business-dependencies')
    if (!shared) throw new Error('Admin business dependencies are missing')
    const operations = shared.getAdminGroupOperations('agent', () => useAdminAgentOperations(shared))
    shared.registerAdminSurface('agent', [
      shared.ensureAdminModels,
      operations.fetchAgentConfig,
      operations.fetchAgentActions,
      () => shared.fetchAgentSkills('frontend'),
      () => shared.fetchAgentSkills('maintenance'),
      operations.fetchLalangPresets,
      operations.fetchLalangChatConfig,
      operations.fetchPresetSourceConfig,
    ])
    return { ...shared, ...operations }
  },
}
</script>
