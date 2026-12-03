<template>
  <section class="wb" aria-label="资源联动工作台">
    <!-- 进度条：当前渠道走到哪一步 -->
    <ol class="wb-flow" aria-label="当前渠道进度">
      <li v-for="(step, index) in flowSteps" :key="step.title" :class="step.state">
        <span class="wb-flow-n">{{ step.state === 'done' ? '✓' : index + 1 }}</span>
        <span><b>{{ step.title }}</b> · {{ step.detail }}</span>
      </li>
    </ol>

    <div class="wb-grid">
      <!-- ═══ 左：供应商 · 渠道（纯选择器） ═══ -->
      <aside class="wb-card wb-tree" aria-label="供应商与渠道">
        <header class="wb-card-head">
          <div><h3>供应商 · 渠道</h3><small>一卡一 key · 完整密钥永不下发</small></div>
          <button type="button" class="wb-btn primary sm" @click="openDrawer('channel', null, 'create', '新增密钥（渠道）')">＋ 新增密钥</button>
        </header>
        <div class="wb-card-body">
          <div v-for="supplier in suppliers" :key="supplier.id" class="wb-sup">
            <div class="wb-sup-head"><b>{{ supplier.name }}</b><span>{{ supplier.enabledChannels }}/{{ supplier.channelIds.length }} 启用</span></div>
            <button
              v-for="channel in channelsOf(supplier)"
              :key="channel.id"
              type="button"
              class="wb-ch"
              :class="{ on: channel.id === selectedChannel?.id }"
              :aria-pressed="channel.id === selectedChannel?.id"
              @click="selectChannel(channel)"
            >
              <span class="wb-ch-top"><b>{{ channel.label }}</b><span class="wb-dot" :class="credentialOf(channel).tone" :title="credentialOf(channel).label"></span></span>
              <span class="wb-ch-ep mono">{{ channel.endpoint || '未配置 Endpoint' }}</span>
              <span class="wb-ch-kv">
                <code class="mono">{{ channel.apiKeyMasked || '未配密钥' }}</code>
                <span>模型 {{ persistedCount(channel) }} · 已发布 {{ publishedCount(channel) }}</span>
              </span>
            </button>
          </div>
          <div v-if="!suppliers.length" class="wb-empty">尚未配置供应商 · 点击「新增密钥」</div>
        </div>
        <footer class="wb-legend">
          <span><i class="wb-dot ok"></i>凭证有效</span><span><i class="wb-dot idle"></i>未验证</span><span><i class="wb-dot warn"></i>未配凭证</span><span><i class="wb-dot bad"></i>凭证失效</span>
        </footer>
      </aside>

      <!-- ═══ 中：当前渠道 + 模型流水线 ═══ -->
      <section class="wb-card wb-list" aria-label="模型流水线">
        <template v-if="selectedChannel">
          <header class="wb-ch-head">
            <div class="wb-ch-title">
              <div class="wb-ch-name">
                <b>{{ selectedChannel.label }}</b>
                <span class="wb-tag" :class="credentialOf(selectedChannel).tone">● {{ credentialOf(selectedChannel).label }}</span>
                <span class="wb-tag" :class="selectedChannel.enabled ? 'ok' : ''">{{ selectedChannel.enabled ? '已启用' : '已停用' }}</span>
              </div>
              <small class="mono">{{ selectedChannel.endpoint || '未配置 Endpoint' }} · {{ protocolLabel(selectedChannel.presetId) }}</small>
              <small>密钥 <code class="mono">{{ selectedChannel.apiKeyMasked || '未配置 · 点「配置」填写 API Key' }}</code></small>
            </div>
            <div class="wb-ch-actions">
              <button type="button" class="wb-btn sm" :disabled="credentialState(selectedChannel).status === 'testing'" @click="verifyChannel(selectedChannel)">
                {{ credentialState(selectedChannel).status === 'testing' ? '验证中…' : '验证凭证' }}
              </button>
              <button type="button" class="wb-btn primary sm" :disabled="discovery?.loading" @click="pullCandidates(selectedChannel)">
                {{ discoveryBusy ? '拉取中…' : '拉取候选模型' }}
              </button>
              <button type="button" class="wb-btn sm" @click="openDrawer('channel', selectedChannel, 'edit', '编辑渠道')">配置</button>
              <button type="button" class="wb-btn sm danger" @click="removeChannel(selectedChannel)">删除</button>
            </div>
          </header>
          <div v-if="credentialState(selectedChannel).status === 'error'" class="wb-banner danger" role="alert">凭证验证失败：{{ credentialState(selectedChannel).error }}</div>
          <div v-else-if="credentialState(selectedChannel).status === 'ok'" class="wb-banner ok" role="status">凭证有效 · 上游返回 {{ credentialState(selectedChannel).modelCount }} 个模型</div>
          <div v-if="discoveryError && credentialState(selectedChannel).status !== 'error'" class="wb-banner danger" role="alert">拉取失败：{{ discoveryError }}</div>

          <div class="wb-toolbar">
            <div class="wb-seg" role="tablist" aria-label="按阶段筛选">
              <button
                v-for="filter in FILTERS"
                :key="filter.id"
                type="button"
                role="tab"
                :aria-selected="activeFilter === filter.id"
                :class="{ on: activeFilter === filter.id }"
                @click="activeFilter = filter.id"
              >{{ filter.label }}<span>{{ filterCount(filter.id) }}</span></button>
            </div>
            <div class="wb-bulk">
              <template v-if="discoveredRows.length">
                <button type="button" class="wb-btn sm" @click="toggleAllDiscovered">{{ allDiscoveredChecked ? '取消全选' : '全选候选' }}</button>
                <button type="button" class="wb-btn primary sm" :disabled="!checkedDiscovered.length" @click="importChecked">导入所选 ({{ checkedDiscovered.length }})</button>
              </template>
              <button v-if="readyNotQueued.length" type="button" class="wb-btn primary sm" @click="queueAllReady">可发布全部加入队列 ({{ readyNotQueued.length }})</button>
            </div>
          </div>

          <div class="wb-table-scroll">
            <table class="wb-table">
              <thead><tr><th class="wb-col-check"></th><th>模型</th><th>类型</th><th>协议</th><th>进度</th><th>状态</th><th class="wb-col-next">下一步</th></tr></thead>
              <tbody>
                <tr
                  v-for="row in visibleRows"
                  :key="row.id"
                  tabindex="0"
                  :class="{ on: selectedRowId === row.id }"
                  @click="selectRow(row)"
                  @keydown.enter.self="selectRow(row)"
                >
                  <td class="wb-col-check" @click.stop>
                    <input v-if="row.__kind === 'discovered'" v-model="checkedIds" type="checkbox" :value="row.id" :aria-label="`选择 ${row.upstreamModel}`" />
                  </td>
                  <td>
                    <b class="wb-model">{{ shortAdminModelName(row) }}</b>
                    <small class="mono">{{ row.upstreamModel || row.id }}</small>
                  </td>
                  <td><span class="wb-tag" :class="typeTone(row)">{{ modelTypeLabel(row.capabilityProfileId) }}</span></td>
                  <td class="wb-muted" :title="protocolTitleOf(row)">{{ protocolFamilyOf(row) }}</td>
                  <td>
                    <span class="wb-pipe" title="能力 → 定价 → 探测 → 发布">
                      <i v-for="(state, index) in pipeOf(row)" :key="index" :class="state"></i>
                    </span>
                  </td>
                  <td><span class="wb-tag" :class="STAGES[stageOf(row)].tone">{{ STAGES[stageOf(row)].label }}</span></td>
                  <td class="wb-col-next">
                    <button
                      type="button"
                      class="wb-btn sm"
                      :class="{ primary: ['cand', 'ready'].includes(stageOf(row)) && !isQueued(row) }"
                      :disabled="isQueued(row)"
                      @click.stop="runNext(row)"
                    >{{ isQueued(row) ? '已在队列' : STAGES[stageOf(row)].action }}</button>
                  </td>
                </tr>
                <tr v-if="!visibleRows.length" class="wb-empty-row">
                  <td colspan="7">
                    <div class="wb-empty">{{ activeFilter === 'fetched' ? (discovery?.candidates ? '上游本次未返回模型' : '点击上方「拉取候选模型」查看全部返回结果') : activeFilter === 'cand' ? '暂无新候选模型 · 已导入或已发布模型请查看「本次拉取」或「全部」' : '当前筛选下没有模型' }}</div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
        <div v-else class="wb-empty wb-empty-tall">请在左侧选择或新增一个渠道</div>
      </section>

      <!-- ═══ 右：模型详情（能力 / 定价 / 探测 + 发布闸门） ═══ -->
      <aside class="wb-card wb-detail" aria-label="模型详情">
        <template v-if="selectedRow">
          <header class="wb-card-head">
            <div class="wb-detail-title">
              <h3>{{ shortAdminModelName(selectedRow) }}</h3>
              <small>{{ selectedChannel?.label }} · {{ protocolFamilyOf(selectedRow) }} · {{ modelTypeLabel(selectedRow.capabilityProfileId) }}</small>
            </div>
            <span class="wb-tag" :class="STAGES[stageOf(selectedRow)].tone">{{ STAGES[stageOf(selectedRow)].label }}</span>
          </header>

          <!-- 候选：先导入 -->
          <div v-if="selectedRow.__kind === 'discovered'" class="wb-card-body">
            <p class="wb-note-text">这是从上游拉取的候选模型。导入后进入配置流程；能力会按模型名推断模板，并标记为「需复核」。</p>
            <dl class="wb-facts">
              <div><dt>能力提示</dt><dd>{{ selectedRow.capabilityTemplateId || selectedRow.capabilityProfileId || '待确认' }}</dd></div>
              <div><dt>所有者</dt><dd>{{ selectedRow.ownedBy || '未提供' }}</dd></div>
            </dl>
            <button type="button" class="wb-btn primary block" @click="importRows([selectedRow])">导入到模型池</button>
          </div>

          <!-- 已发布：只读摘要 -->
          <div v-else-if="stageOf(selectedRow) === 'pub'" class="wb-card-body">
            <dl class="wb-facts">
              <div><dt>上游模型</dt><dd class="mono">{{ selectedRow.upstreamModel }}</dd></div>
              <div><dt>逻辑模型</dt><dd class="mono">{{ boundLogicalByChannelModel.get(selectedRow.id) || '—' }}</dd></div>
              <div><dt>用户收费</dt><dd>{{ publishedPricingOf(selectedRow) }}</dd></div>
              <div><dt>能力</dt><dd>{{ capabilitySummaryOf(selectedRow) }}</dd></div>
            </dl>
            <div class="wb-tag ok block">已发布 · 当前版本生效中</div>
            <div class="wb-row-actions">
              <button type="button" class="wb-btn primary" @click="reopenRow(selectedRow)">修改并重新发布</button>
              <button type="button" class="wb-btn danger" @click="removeModel(selectedRow)">删除模型</button>
            </div>
          </div>

          <!-- 流程中：能力 / 定价 / 探测 -->
          <template v-else-if="editor">
            <div class="wb-dtabs" role="tablist">
              <button
                v-for="tab in detailTabs"
                :key="tab.id"
                type="button"
                role="tab"
                :aria-selected="detailTab === tab.id"
                :class="{ on: detailTab === tab.id }"
                @click="detailTab = tab.id"
              >{{ tab.label }}<span v-if="tab.done" class="wb-ok">✓</span></button>
            </div>

            <!-- 能力 -->
            <div v-if="detailTab === 'cap'" class="wb-card-body">
              <div v-if="publishedPricingSummary" class="wb-banner ok">已发布定价：{{ publishedPricingSummary }}</div>
              <div class="wb-fields">
                <label class="wb-field"><span>显示名称</span><input v-model="editor.label" /></label>
                <label class="wb-field"><span>上游模型 ID</span><input v-model="editor.upstreamModel" /></label>
                <label class="wb-field"><span>模型类型</span>
                  <select v-model="editor.capabilityProfileId" @change="applyEditorModelType">
                    <option v-for="item in modelTypeOptions" :key="item.value" :value="item.value">{{ item.label }}</option>
                  </select>
                </label>
                <label class="wb-field wide"><span>请求协议</span>
                  <select :value="editor.protocolPresetId" @change="applyEditorProtocol($event.target.value)">
                    <option value="" :disabled="!supportsModelProfile(channelPreset(editor.channelId), editor.capabilityProfileId)">继承渠道协议（{{ protocolLabel(selectedChannel?.presetId) }}）</option>
                    <option v-for="item in modelProtocolOptions" :key="item.id" :value="item.id">{{ item.label }} · {{ item.endpointPath || item.requestTemplate?.path || item.id }}</option>
                  </select>
                </label>
                <small v-if="modelTypeHint" class="wb-field-note wide" :class="{ warn: modelTypeIncompatible }">{{ modelTypeHint }}</small>
                <label v-if="editor.__flowCandidate" class="wb-field wide"><span>逻辑模型 ID</span><input v-model.trim="editor.logicalModelId" placeholder="例如 nano-banana-pro" /></label>
                <div v-else class="wb-field wide"><span>逻辑模型</span><strong class="wb-static" :class="{ empty: !editor.logicalModelId }">{{ editor.logicalModelId || '未关联 · 发布时按上游模型名自动创建' }}</strong></div>
                <label v-if="!editor.__flowCandidate" class="wb-field wb-check"><input v-model="editor.enabled" type="checkbox" /><span>运行状态（启用）</span></label>
              </div>
              <details class="wb-details" :open="Boolean(editor.requestPath || editor.adapterId || hasTemplates)">
                <summary>自定义请求 <small>特殊端口与模板覆盖</small></summary>
                <div class="wb-fields">
                  <label v-if="!editor.requestTemplate" class="wb-field wide"><span>自定义端口（留空跟随协议）</span>
                    <input v-model.trim="editor.requestPath" class="mono" :placeholder="editorProtocolPath || '/自定义请求路径'" spellcheck="false" />
                  </label>
                  <small v-if="editor.adapterId" class="wb-field-note wide warn">已有适配器覆盖：{{ editor.adapterId }}。恢复协议默认可清除旧配置。</small>
                  <button type="button" class="wb-btn" @click="applyEditorProtocol(editor.protocolPresetId)">恢复协议默认</button>
                </div>
              </details>
              <details class="wb-details" open>
                <summary>能力声明 <small>决定探测项与前台可用功能</small></summary>
                <CapabilityEditor v-model="editor.capabilitySpec" :capability-profile-id="editor.capabilityProfileId" @update:model-value="capabilityTouched = true" />
              </details>
              <details class="wb-details" :open="hasTemplates">
                <summary>协议模板表达式 <small>{{ editor.requestTemplate ? '协议覆盖（完整自定义）' : '继承模型协议' }}</small></summary>
                <ProtocolTemplateEditor
                  :request-template="editor.requestTemplate"
                  :response-template="editor.responseTemplate"
                  :base-request-template="editorBaseTemplates.requestTemplate"
                  :base-response-template="editorBaseTemplates.responseTemplate"
                  :inherit="!editor.requestTemplate"
                  @update:request-template="editor.requestTemplate = $event"
                  @update:response-template="editor.responseTemplate = $event"
                />
              </details>
              <button type="button" class="wb-btn block" :class="{ primary: !isConfirmed(selectedRow) || editorUpdated }" :disabled="saving || modelTypeIncompatible || (isConfirmed(selectedRow) && !editorUpdated)" @click="saveEditor">
                {{ saving ? '保存中…' : isConfirmed(selectedRow) && !editorUpdated ? '✓ 能力已确认' : '确认能力配置' }}
              </button>
              <p class="wb-note-text">确认后修改任一字段都需要重新确认；能力或端口变化会让探测结果失效。</p>
            </div>

            <!-- 定价 -->
            <div v-else-if="detailTab === 'price'" class="wb-card-body">
              <DirectModelPricingEditor :key="rowKeyOf(selectedRow)" v-model="directPricing" :category="categoryForProfile(selectedRow.capabilityProfileId)" @validity="pricingInputValidity[rowKeyOf(selectedRow)] = $event" />

              <div class="wb-margin" :class="marginView(selectedRow).tone">
                <div>
                  <div class="wb-margin-label">{{ marginView(selectedRow).label }}</div>
                  <div class="wb-margin-sub">{{ marginView(selectedRow).sub }}</div>
                </div>
                <b>{{ marginView(selectedRow).value }}</b>
              </div>
              <div class="wb-rate">
                <template v-if="!rateEditing">
                  <span>积分折算 <b>{{ creditYuan ? `¥${formatYuan(creditYuan)} / 积分` : '未设置' }}</b></span>
                  <small>{{ creditRateSource }}</small>
                  <button type="button" class="wb-link" @click="startRateEdit">修改</button>
                </template>
                <template v-else>
                  <label class="wb-field inline"><span>每积分收入（元）</span><input v-model.number="rateDraft" type="number" step="0.0001" min="0" /></label>
                  <button type="button" class="wb-btn sm primary" @click="saveRateOverride">保存</button>
                  <button type="button" class="wb-btn sm" @click="clearRateOverride">恢复按套餐计算</button>
                </template>
              </div>

              <div v-if="pricingStateOf(selectedRow)?.error" class="wb-banner danger" role="alert">{{ pricingStateOf(selectedRow).error }}</div>
              <div class="wb-row-actions">
                <button type="button" class="wb-btn primary grow" :disabled="pricingBusy" @click="savePricingFor([selectedRow])">{{ pricingBusy ? '校验中…' : pricingOk(selectedRow) ? '✓ 定价已保存' : '校验并保存定价' }}</button>
                <button type="button" class="wb-btn" :disabled="pricingBusy" @click="applyPricingToSiblings(selectedRow)">应用到同类…</button>
              </div>
            </div>

            <!-- 探测 -->
            <div v-else class="wb-card-body">
              <template v-if="probeSupported(selectedRow)">
                <p v-if="selectedRow.capabilityProfileId !== 'image-generation'" class="wb-note-text">按已声明的能力向上游发送最小真实请求。</p>
                <template v-if="selectedRow.capabilityProfileId === 'image-generation'">
                  <p class="wb-note-text">每次探测 1 张，可能计费；已声明的预设中任意一项通过即可发布。</p>
                  <fieldset class="wb-image-probe-presets" :disabled="probeStateOf(selectedRow)?.running">
                    <legend>图片探测预设</legend>
                    <label v-for="preset in imageProbePresets" :key="preset.operation">
                      <input v-model="selectedImageProbe" type="radio" :value="preset.operation" :disabled="!imageProbeOperations(selectedRow).includes(preset.operation)" />
                      <span>{{ preset.label }}</span>
                    </label>
                  </fieldset>
                </template>
                <div v-if="probeStateOf(selectedRow)?.stale" class="wb-banner warn">能力或端口在上次探测后有变化，需要重新探测。</div>
                <div v-else-if="probeRetrySummary(selectedRow)" class="wb-banner warn">{{ probeRetrySummary(selectedRow) }}</div>
                <ul v-if="probeStateOf(selectedRow)?.result?.items?.length" class="wb-probe">
                  <li v-for="item in probeStateOf(selectedRow).result.items" :key="item.operation" class="wb-probe-item">
                    <div class="wb-probe-body">
                      <div class="wb-probe-heading"><strong>{{ item.label }}</strong><small class="mono">{{ item.status ? `HTTP ${item.status}` : '' }}{{ item.latencyMs ? ` · ${item.latencyMs}ms` : '' }}</small></div>
                      <div v-if="item.expected" class="wb-probe-statuses">
                        <span :class="probeRequestOk(item) ? 'success' : 'failure'">请求：{{ probeRequestOk(item) ? '成功返回图片' : '失败' }}</span>
                        <span :class="probeRequestOk(item) && !(item.effectOk ?? item.ok) ? 'warning' : probeRequestOk(item) ? 'success' : ''">效果：{{ !probeRequestOk(item) ? '未完成检查' : (item.effectOk ?? item.ok) ? '符合预期' : item.ok ? '构图偏差（可发布）' : '存在偏差' }}</span>
                      </div>
                      <small v-if="!probeRequestOk(item) || !item.expected" class="wb-probe-error">{{ item.detail }}</small>
                      <details v-if="item.expected" class="wb-probe-details">
                        <summary>详情<span v-if="item.checks?.length"> · {{ item.checks.filter(check => check.ok).length }}/{{ item.checks.length }} 项通过</span></summary>
                        <small>预期：{{ item.expected }}</small>
                        <ul v-if="item.checks?.length" class="wb-probe-checks"><li v-for="check in item.checks" :key="check.label">{{ check.ok ? '✓' : check.advisory ? '△' : '✕' }} {{ check.label }} · {{ check.actual }}</li></ul>
                        <img v-if="item.previewUrl" class="wb-probe-preview" :src="item.previewUrl" :alt="item.label + '探测结果'" loading="lazy" />
                      </details>
                    </div>
                  </li>
                </ul>
                <div v-if="probeStateOf(selectedRow)?.error" class="wb-banner danger" role="alert">探测失败：{{ probeStateOf(selectedRow).error }}</div>
                <button type="button" class="wb-btn primary block" :disabled="!isConfirmed(selectedRow) || probeStateOf(selectedRow)?.running || (selectedRow.capabilityProfileId === 'image-generation' && !imageProbeOperations(selectedRow).includes(selectedImageProbe))" @click="runProbe(selectedRow)">
                  {{ probeButtonLabel(selectedRow) }}
                </button>
              </template>
              <div v-else class="wb-banner">「{{ modelTypeLabel(selectedRow.capabilityProfileId) }}」暂不支持自动探测：只有对话与理解类能力可以发最小真实请求。该闸门对此类型不适用，请发布后在前台用小额请求人工确认。</div>
            </div>

            <!-- 发布闸门 -->
            <div class="wb-card-body wb-gates">
              <div class="wb-gates-title">发布闸门</div>
              <ul>
                <li v-for="gate in gatesOf(selectedRow)" :key="gate.label">
                  <span class="wb-gi" :class="gate.ok ? 'y' : 'n'">{{ gate.ok ? '✓' : '·' }}</span>
                  {{ gate.label }}<small>{{ gate.source }}</small>
                </li>
              </ul>
              <button type="button" class="wb-btn primary block" :disabled="stageOf(selectedRow) !== 'ready' || isQueued(selectedRow)" @click="queueRow(selectedRow)">
                {{ isQueued(selectedRow) ? '已在发布队列' : stageOf(selectedRow) === 'ready' ? '加入发布队列' : '通过全部闸门后可加入队列' }}
              </button>
              <button type="button" class="wb-btn danger block" @click="removeModel(selectedRow)">{{ selectedRow.__flowCandidate ? '从模型池移除' : '删除模型' }}</button>
            </div>
          </template>
        </template>
        <div v-else class="wb-empty wb-empty-tall">在中间列表选择一个模型<br />在这里完成 能力 → 定价 → 探测</div>
      </aside>
    </div>

    <!-- ═══ 底：发布队列 ═══ -->
    <footer class="wb-pub" :class="{ empty: !queuedRows.length }">
      <template v-if="queuedRows.length">
        <b>发布队列 <span>{{ queuedRows.length }}</span></b>
        <div class="wb-qchips">
          <span v-for="row in queuedRows" :key="rowKeyOf(row)" class="wb-qchip">{{ shortAdminModelName(row) }}<button type="button" :aria-label="`移出 ${row.upstreamModel}`" @click="unqueue(row)">✕</button></span>
        </div>
        <label class="wb-ack"><input v-model="publishAck" type="checkbox" /><span>已确认成本与收费，发布即生效</span></label>
        <button type="button" class="wb-btn primary" :disabled="!publishAck || publishing" @click="publishQueue">{{ publishing ? '发布中…' : `确认并发布 ${queuedRows.length} 个模型` }}</button>
        <div v-if="publishError" class="wb-banner danger wide" role="alert">发布未成功：{{ publishError }}。模型仍在队列中，修正后可重新发布。</div>
      </template>
      <template v-else>
        <span class="wb-muted">发布队列为空 · 模型通过全部闸门后点「加入队列」，在这里统一确认发布。供应商成本、用户收费、能力、逻辑模型与路由绑定按渠道一次性原子生效。</span>
        <code v-if="workspace?.version?.id" class="mono">工作区版本 {{ workspace.version.id }}</code>
      </template>
    </footer>
  </section>
</template>

<script setup>
import { computed, inject, reactive, ref, watch } from 'vue'
import ProtocolTemplateEditor from './ProtocolTemplateEditor.vue'
import DirectModelPricingEditor from './DirectModelPricingEditor.vue'
import { defaultDirectPricingRule } from '../../../../shared/direct-model-pricing.js'
import CapabilityEditor from './CapabilityEditor.vue'
import { useApi } from '../../../composables/useApi.js'
import { shortAdminModelName } from '../../../utils/admin-resource-model-label.js'
import { capabilityFamilyForProfile } from '../../../../shared/model-capability-schema.js'
import { protocolDisplayLabel } from '../../../utils/protocol-label.js'
import { imageProbeAllowsPublication } from '../../../utils/image-probe-publication.js'
import { mergeConnectionProbeResults, retryFailedProbeOperations } from '../../../utils/connection-probe-results.js'
import { selectRequestProtocol } from '../../../utils/admin-request-protocol.js'
import { supportsModelProfile, suggestModelProtocolId } from '../../../../shared/model-protocol-selection.js'

const { api } = useApi()

const {
  workspace, suppliers, channels, upstreamModels, selectedSupplierId, logicalModels,
  capabilityProfiles, bindings, protocols,
  discovery, flowModels, flowChannelId, flowConfirmed, openDrawer, discoverSupplierModels, importDiscoveredModels,
  testChannel, testChannelModelConnection, deleteChannel, deleteChannelModel, saveChannelModel, publishSupplierFlow,
  validatePricing, quotePricing, confirm,
} = inject('admin-resource-workspace')

// ── 阶段定义：每个模型只给一个「下一步」 ──
const STAGES = {
  cand: { label: '候选', tone: '', action: '导入' },
  cap: { label: '待确认能力', tone: 'warn', action: '确认能力' },
  price: { label: '待定价', tone: 'warn', action: '去定价' },
  probe: { label: '待探测', tone: 'warn', action: '运行探测' },
  ready: { label: '可发布', tone: 'accent', action: '加入队列' },
  pub: { label: '已发布', tone: 'ok', action: '查看' },
}
const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'fetched', label: '本次拉取' },
  { id: 'cand', label: '候选' },
  { id: 'todo', label: '待处理' },
  { id: 'ready', label: '可发布' },
  { id: 'pub', label: '已发布' },
]

// ── 渠道选择 ──
const selectedChannelId = ref('')
const selectedChannel = computed(() => channels.value.find(item => item.id === selectedChannelId.value) || channels.value[0] || null)
watch(selectedChannel, channel => {
  if (channel && selectedSupplierId.value !== channel.supplierId) selectedSupplierId.value = channel.supplierId
}, { immediate: true })

function channelsOf(supplier) {
  return channels.value.filter(item => item.supplierId === supplier.id)
}

function selectChannel(channel) {
  selectedChannelId.value = channel.id
  activeFilter.value = 'all'
  checkedIds.value = []
  const rows = rowsForChannel(channel)
  selectRow(rows.find(row => !['pub', 'cand'].includes(stageOf(row))) || rows[0] || null)
}

function persistedCount(channel) {
  return upstreamModels.value.filter(model => model.channelId === channel.id).length
}

function publishedCount(channel) {
  return upstreamModels.value.filter(model => model.channelId === channel.id && boundLogicalByChannelModel.value.has(model.id)).length
}

// ── 渠道凭证：验证结果只在本次会话内有效 ──
const credentialStates = reactive({})

function credentialState(channel) {
  return credentialStates[channel?.id] || { status: 'idle' }
}

function credentialOf(channel) {
  const state = credentialState(channel)
  if (state.status === 'error') return { tone: 'bad', label: '凭证失效' }
  if (state.status === 'ok') return { tone: 'ok', label: '凭证有效' }
  if (!channel?.credentialConfigured && channel?.authMode !== 'none') return { tone: 'warn', label: '未配凭证' }
  return { tone: 'idle', label: '凭证未验证' }
}

async function verifyChannel(channel) {
  credentialStates[channel.id] = { status: 'testing' }
  try {
    const result = await testChannel(channel)
    credentialStates[channel.id] = { status: 'ok', modelCount: result?.modelCount ?? 0 }
  } catch (error) {
    credentialStates[channel.id] = { status: 'error', error: error?.error || error?.message || '连接测试失败' }
  }
}

// ── 拉取候选（上游 /v1/models） ──
const discoveryBusy = computed(() => Boolean(discovery.value?.loading && discovery.value?.channelId === selectedChannel.value?.id))
const discoveryError = computed(() => (discovery.value?.channelId === selectedChannel.value?.id ? discovery.value?.error || '' : ''))

async function pullCandidates(channel) {
  const supplier = suppliers.value.find(item => item.id === channel.supplierId)
  if (!supplier) return
  try {
    await discoverSupplierModels(supplier, channel)
    // 拉取到候选说明凭证可用；失败原因由 discoveryError 展示
    credentialStates[channel.id] = { status: 'ok', modelCount: discovery.value?.candidates?.count ?? 0 }
    if (discovery.value?.candidates) activeFilter.value = 'fetched'
  } catch (error) {
    if (/凭证|401|403/.test(String(error?.error || error?.message || ''))) {
      credentialStates[channel.id] = { status: 'error', error: error?.error || error?.message }
    }
  }
}

// ── 协议展示 ──
// 协议列只区分两类标准形态：标准 OpenAI 端口家族 → OpenAI；其余（火山私有、自定义完整模板）→ 其他
const STANDARD_OPEN_ADAPTERS = new Set(['', 'openai.gpt-image', 'google.nano-banana', 'velapi.image', 'velapi-video-generations'])

function protocolFamilyOf(model) {
  if (modelPresetFor(model)?.id === 'gemini-generate-content') return 'Gemini'
  if (model.protocolPresetId === 'gemini-images' || model.adapterId === 'google.gemini-image') return 'Gemini'
  if (model.requestTemplate) return '其他'
  return STANDARD_OPEN_ADAPTERS.has(String(model.adapterId || '')) ? 'OpenAI' : '其他'
}

function protocolTitleOf(model) {
  if (modelPresetFor(model)?.id === 'gemini-generate-content') return 'Gemini 原生对话与理解 · generateContent'
  if (model.protocolPresetId === 'gemini-images' || model.adapterId === 'google.gemini-image') return 'Gemini 原生图片 · generateContent · inlineData'
  if (model.requestTemplate) return '其他：自定义模板覆盖了完整请求/响应（非标准 Open 端口）'
  const adapter = String(model.adapterId || '')
  if (STANDARD_OPEN_ADAPTERS.has(adapter)) {
    const port = model.requestPath ? `，请求端口 ${model.requestPath}` : ''
    return `OpenAI · 标准 Open 端口${port}`
  }
  return `其他：非标准协议适配器（${adapter || '未指定'}）`
}

function protocolLabel(presetId) {
  const protocol = (protocols.value || []).find(item => item.id === presetId)
  return protocol ? protocolDisplayLabel(protocol) : (presetId || '未选协议')
}

function channelPreset(channelId) {
  const channel = channels.value.find(item => item.id === channelId)
  if (!channel) return null
  return (protocols.value || []).find(item => item.id === channel.presetId) || null
}

function channelPresetPath(channelId) {
  return String(channelPreset(channelId)?.requestTemplate?.path || '').trim()
}

// 直连绑定关系：渠道模型 → 逻辑模型（只读展示，不再让管理员手选）
const boundLogicalByChannelModel = computed(() => {
  const map = new Map()
  Object.entries(bindings.value || {}).forEach(([logicalModelId, binding]) => {
    if (binding?.mode === 'direct' && binding.channelModelId) map.set(binding.channelModelId, logicalModelId)
  })
  return map
})

// ── 当前渠道的行：模型池候选（未发布） + 已存在的渠道模型 + 刚拉取的上游候选 ──
function rowsForChannel(channel) {
  if (!channel) return []
  const persisted = upstreamModels.value
    .filter(model => model.channelId === channel.id)
    .map(model => ({ ...model, __kind: 'persisted' }))
  const known = new Set(persisted.map(model => model.upstreamModel))
  const pooled = flowModels.value
    .filter(model => (model.channelId || flowChannelId.value) === channel.id)
    .filter(model => !known.has(model.upstreamModel || model.id))
    .map(model => ({
      ...model,
      id: `candidate:${channel.id}:${model.id}`,
      channelId: channel.id,
      upstreamModel: model.upstreamModel || model.id,
      label: model.label || model.id,
      capabilitySpec: model.capabilitySpec || null,
      capabilityStatus: model.capabilityStatus || 'unconfigured',
      capabilitySource: model.capabilitySource || 'discovery',
      requiresReview: model.requiresReview ?? true,
      capabilityConfirmed: model.capabilityConfirmed === true,
      __flowCandidate: true,
      __kind: 'pooled',
    }))
  const pooledIds = new Set(pooled.map(model => model.upstreamModel))
  const discovered = discovery.value?.channelId === channel.id
    ? (discovery.value?.candidates?.models || [])
      .filter(model => (model.channelId || channel.id) === channel.id && !known.has(model.id) && !pooledIds.has(model.id))
      .map(model => ({
        ...model,
        id: `discovered:${channel.id}:${model.id}`,
        __source: model,
        channelId: channel.id,
        upstreamModel: model.id,
        label: model.id,
        __kind: 'discovered',
      }))
    : []
  return [...pooled, ...persisted, ...discovered]
}

const fetchedModelIds = computed(() => new Set(discovery.value?.channelId === selectedChannel.value?.id
  ? (discovery.value?.candidates?.models || []).filter(model => !model.channelId || model.channelId === selectedChannel.value.id).map(model => model.id)
  : []))
const channelRows = computed(() => rowsForChannel(selectedChannel.value))
const discoveredRows = computed(() => channelRows.value.filter(row => row.__kind === 'discovered'))

// ── 流程状态（键 = channelId:upstreamModel，与原工作台的 flowConfirmed 兼容） ──
function rowKeyOf(model) {
  return `${model?.channelId || ''}:${model?.upstreamModel || model?.id || ''}`
}

function isConfirmed(model) {
  return flowConfirmed.value.includes(rowKeyOf(model))
}

function unmarkConfirmed(model) {
  const key = rowKeyOf(model)
  flowConfirmed.value = flowConfirmed.value.filter(item => item !== key)
}

// 已发布模型默认只读；点「修改并重新发布」后进入流程
const reopened = ref(new Set())

function isPublished(row) {
  return row.__kind === 'persisted' && boundLogicalByChannelModel.value.has(row.id)
}

function inFlow(row) {
  return reopened.value.has(rowKeyOf(row)) || isConfirmed(row)
}

function stageOf(row) {
  if (!row) return 'cand'
  if (row.__kind === 'discovered') return 'cand'
  if (isPublished(row) && !inFlow(row)) return 'pub'
  if (!isConfirmed(row)) return 'cap'
  if (!pricingOk(row)) return 'price'
  if (!probeOk(row)) return 'probe'
  return 'ready'
}

function pipeOf(row) {
  const stage = stageOf(row)
  if (stage === 'cand') return ['', '', '', '']
  if (stage === 'pub') return ['done', 'done', 'done', 'done']
  const done = [isConfirmed(row), pricingOk(row), probeOk(row), false]
  const current = done.indexOf(false)
  return done.map((value, index) => (value ? 'done' : index === current ? 'cur' : ''))
}

function inFilter(row, filter) {
  const stage = stageOf(row)
  if (filter === 'all') return true
  if (filter === 'fetched') return fetchedModelIds.value.has(row.upstreamModel)
  if (filter === 'todo') return ['cap', 'price', 'probe'].includes(stage)
  return stage === filter
}

const activeFilter = ref('all')
const visibleRows = computed(() => channelRows.value.filter(row => inFilter(row, activeFilter.value)))
function filterCount(filter) { return channelRows.value.filter(row => inFilter(row, filter)).length }

// ── 候选批量导入 ──
const checkedIds = ref([])
const checkedDiscovered = computed(() => discoveredRows.value.filter(row => checkedIds.value.includes(row.id)))
const allDiscoveredChecked = computed(() => discoveredRows.value.length > 0 && checkedDiscovered.value.length === discoveredRows.value.length)

function toggleAllDiscovered() {
  checkedIds.value = allDiscoveredChecked.value ? [] : discoveredRows.value.map(row => row.id)
}

async function importRows(rows) {
  const models = rows.map(row => row.__source).filter(Boolean)
  if (!models.length) return
  await importDiscoveredModels(models).catch(() => {})
  checkedIds.value = []
  activeFilter.value = 'todo'
  const first = channelRows.value.find(row => row.__kind === 'pooled' && row.upstreamModel === models[0].id)
  selectRow(first || null, 'cap')
}

function importChecked() { return importRows(checkedDiscovered.value) }

// ── 行选择 → 右侧编辑器 ──
const selectedRowId = ref('')
const selectedRow = computed(() => channelRows.value.find(row => row.id === selectedRowId.value) || null)
const detailTab = ref('cap')

const detailTabs = computed(() => {
  const row = selectedRow.value
  if (!row) return []
  return [
    { id: 'cap', label: '能力', done: isConfirmed(row) && !editorUpdated.value },
    { id: 'price', label: '定价', done: pricingOk(row) },
    { id: 'probe', label: '探测', done: probeOk(row) },
  ]
})

function selectRow(row, tab = '') {
  if (!row) { selectedRowId.value = ''; selectEditor(null); return }
  selectedRowId.value = row.id
  if (row.__kind === 'discovered' || stageOf(row) === 'pub') { selectEditor(null); return }
  selectEditor(row)
  const stage = stageOf(row)
  detailTab.value = tab || (stage === 'price' ? 'price' : stage === 'probe' ? 'probe' : 'cap')
}

function runNext(row) {
  const stage = stageOf(row)
  if (stage === 'cand') return importRows([row])
  if (stage === 'ready') return queueRow(row)
  if (stage === 'probe') { selectRow(row, 'probe'); if (isConfirmed(row)) runProbe(row); return }
  selectRow(row, stage === 'price' ? 'price' : 'cap')
}

function reopenRow(row) {
  reopened.value = new Set([...reopened.value, rowKeyOf(row)])
  selectRow(row, 'cap')
}

// ── 编辑器（能力 / 端口 / 协议覆盖） ──
const editor = ref(null)
const editorUpdated = ref(false)
const editorSnapshot = ref('')
const capabilityTouched = ref(false)
const saving = ref(false)

// 编辑器内可见的实际协议 = 供应商协议 + 模型端口覆盖
const editorBaseTemplates = computed(() => {
  const preset = modelPresetFor(editor.value)
  const overridePath = String(editor.value?.requestPath || '').trim()
  const base = preset?.requestTemplate || null
  const requestTemplate = overridePath
    ? (base ? { ...base, path: overridePath } : { path: overridePath })
    : base
  return { requestTemplate, responseTemplate: preset?.responseTemplate || null }
})

const hasTemplates = computed(() => Boolean(editor.value?.requestTemplate || editor.value?.responseTemplate))

function selectEditor(model) {
  if (!model) { editor.value = null; editorUpdated.value = false; editorSnapshot.value = ''; capabilityTouched.value = false; return }
  const capabilityProfileId = model.capabilityProfileId || 'image-generation'
  const protocolPresetId = model.protocolPresetId || suggestModelProtocolId(channelPreset(model.channelId), capabilityProfileId, protocols.value)
  editor.value = reactive({
    id: model.id,
    channelId: model.channelId,
    adapterId: model.adapterId || '',
    label: model.label || '',
    upstreamModel: model.upstreamModel || '',
    capabilityProfileId,
    protocolPresetId,
    logicalModelId: model.__flowCandidate
      ? (model.logicalModelId || model.upstreamModel || '')
      : (boundLogicalByChannelModel.value.get(model.id) || model.logicalModelId || ''),
    enabled: model.enabled ?? true,
    requestPath: model.requestPath || '',
    requestTemplate: model.requestTemplate || null,
    responseTemplate: model.responseTemplate || null,
    supplierPricing: model.supplierPricing || null,
    capabilitySpec: model.capabilitySpec || model.capabilities || null,
    capabilityStatus: model.capabilityStatus || model.capabilitySpec?.capabilityStatus || 'legacy',
    capabilitySource: model.capabilitySource || model.capabilitySpec?.capabilitySource || 'legacy',
    __flowCandidate: model.__flowCandidate === true,
  })
  editorUpdated.value = false
  editorSnapshot.value = JSON.stringify(editor.value)
  capabilityTouched.value = false
}

// 确认后再改任一字段：撤销「能力已确认」，必须重新确认
watch(editor, value => {
  if (!value || !editorSnapshot.value) return
  if (JSON.stringify(value) !== editorSnapshot.value) {
    editorUpdated.value = true
    if (selectedRow.value && isConfirmed(selectedRow.value)) unmarkConfirmed(selectedRow.value)
  }
}, { deep: true })

function applyEditorProtocol(protocolPresetId) {
  if (!editor.value) return
  Object.assign(editor.value, selectRequestProtocol(editor.value, protocolPresetId))
}

function applyEditorModelType() {
  if (!editor.value) return
  capabilityTouched.value = true
  if (!supportsModelProfile(modelPresetFor(editor.value), editor.value.capabilityProfileId)) {
    applyEditorProtocol(suggestModelProtocolId(channelPreset(editor.value.channelId), editor.value.capabilityProfileId, protocols.value))
  }
}
async function saveEditor() {
  if (!editor.value) return
  saving.value = true
  try {
    const payload = { ...editor.value }
    if (capabilityTouched.value) {
      payload.capabilityStatus = 'declared'
      payload.capabilitySource = 'manual'
      payload.requiresReview = false
    }
    if (editor.value.__flowCandidate) {
      const confirmedSpec = { ...(payload.capabilitySpec || {}), capabilityStatus: 'declared', capabilitySource: 'manual', requiresReview: false }
      payload.capabilitySpec = confirmedSpec
      payload.capabilityStatus = 'declared'
      payload.capabilitySource = 'manual'
      payload.requiresReview = false
      payload.capabilityConfirmed = true
      const candidate = flowModels.value.find(model => model.channelId === editor.value.channelId && (model.upstreamModel || model.id) === selectedRow.value?.upstreamModel)
      // 只回写可编辑字段：id/channelId 是模型池主键，不能被编辑器的 candidate: 前缀污染
      if (candidate) {
        Object.assign(candidate, {
          label: payload.label,
          upstreamModel: payload.upstreamModel,
          adapterId: payload.adapterId,
          capabilityProfileId: payload.capabilityProfileId,
          protocolPresetId: payload.protocolPresetId,
          capabilitySpec: payload.capabilitySpec,
          capabilityStatus: 'declared',
          capabilitySource: 'manual',
          requiresReview: false,
          capabilityConfirmed: true,
          requestPath: payload.requestPath || '',
          requestTemplate: payload.requestTemplate || null,
          responseTemplate: payload.responseTemplate || null,
          logicalModelId: payload.logicalModelId,
        })
        flowModels.value = [...flowModels.value]
      }
    } else {
      await saveChannelModel(payload)
    }
    // 行键随上游模型 ID 变化：按保存后的值重新定位
    const savedKey = `${payload.channelId}:${payload.upstreamModel}`
    if (!flowConfirmed.value.includes(savedKey)) flowConfirmed.value = [...flowConfirmed.value, savedKey]
    Object.assign(editor.value, payload)
    editorUpdated.value = false
    editorSnapshot.value = JSON.stringify(editor.value)
    capabilityTouched.value = false
    const row = channelRows.value.find(item => rowKeyOf(item) === savedKey)
    if (row) {
      selectedRowId.value = row.id
      detailTab.value = pricingOk(row) ? (probeOk(row) ? 'cap' : 'probe') : 'price'
    }
  } catch { /* 错误已由工作区 notice 展示 */ } finally { saving.value = false }
}

// ── 模型类型：选项直接来自后端有效模型档案，禁止生成不存在的 profile ID ──
const MODEL_TYPE_LABELS = {
  'text-generation': '大语言模型',
  'multimodal': '多模态模型',
  'image-generation': '生图模型',
  'video-generation': '生视频模型',
  segmentation: '目标分割',
  'layer-decompose': '图层分解',
}

function modelTypeLabel(profileId) {
  const id = String(profileId || '')
  const profile = (capabilityProfiles.value || []).find(item => String(item.id) === id)
  return MODEL_TYPE_LABELS[id] || profile?.label || '未分类'
}

function typeTone(row) {
  const family = capabilityFamilyForProfile(row?.capabilityProfileId)
  return family === 'text' || family === 'multimodal' ? 'accent' : 'info'
}

// 模型类型与渠道默认协议独立；只校验该模型实际选用的协议。
function modelPresetFor(model) {
  if (model?.protocolPresetId) return protocols.value.find(item => item.id === model.protocolPresetId) || null
  return channelPreset(model?.channelId)
}
const editorProtocol = computed(() => modelPresetFor(editor.value))
const editorProtocolPath = computed(() => String(editorProtocol.value?.requestTemplate?.path || editorProtocol.value?.endpointPath || ''))
const modelTypeIncompatible = computed(() => Boolean(editor.value && !supportsModelProfile(editorProtocol.value, editor.value.capabilityProfileId)))
const modelTypeOptions = computed(() => {
  const source = capabilityProfiles.value?.length ? capabilityProfiles.value : Object.entries(MODEL_TYPE_LABELS).map(([id, label]) => ({ id, label }))
  return source.filter(profile => profile.id).map(profile => ({ value: String(profile.id), label: MODEL_TYPE_LABELS[profile.id] || profile.label || profile.id }))
})
const modelProtocolOptions = computed(() => protocols.value.filter(preset => supportsModelProfile(preset, editor.value?.capabilityProfileId)))
const modelTypeHint = computed(() => {
  if (!editor.value) return ''
  if (modelTypeIncompatible.value) return '请选择支持「' + modelTypeLabel(editor.value.capabilityProfileId) + '」的模型协议，再确认能力。'
  const path = editor.value.requestTemplate?.path || editor.value.requestPath || editorProtocolPath.value
  return '适配器跟随协议' + (path ? ' · 请求端口：' + path : '') + (editor.value.adapterId ? ' · 存在旧适配器覆盖，请检查自定义请求' : '')
})

function capabilitySummaryOf(row) {
  const summary = row?.capabilitySummary
  if (Array.isArray(summary) && summary.length) return summary.join(' · ')
  return modelTypeLabel(row?.capabilityProfileId)
}

// ── 已发布定价回显：从逻辑模型目录读 resourcePricing，公式转可读文本 ──
const PRICING_VARIABLE_LABELS = { resolution: '分辨率', quality: '质量', ratio: '比例', count: '数量', megapixels: '百万像素', duration: '时长', referenceImageCount: '参考图' }

function pricingVariableLabel(name) {
  return PRICING_VARIABLE_LABELS[name] || name
}

function pricingFormulaSummary(node) {
  if (!node) return '0'
  if (node.type === 'literal') return String(node.value)
  if (node.type === 'variable') return pricingVariableLabel(node.name)
  const args = node.args || []
  if (node.op === 'add') return `${pricingFormulaSummary(args[0])} + ${pricingFormulaSummary(args[1])}`
  if (node.op === 'subtract') return `${pricingFormulaSummary(args[0])} − ${pricingFormulaSummary(args[1])}`
  if (node.op === 'multiply') return `${pricingFormulaSummary(args[0])} × ${pricingFormulaSummary(args[1])}`
  if (node.op === 'divide') return `${pricingFormulaSummary(args[0])} ÷ ${pricingFormulaSummary(args[1])}`
  if (node.op === 'if') {
    return `(${pricingConditionSummary(node.condition)} ? ${pricingFormulaSummary(node.then)} : ${pricingFormulaSummary(node.else)})`
  }
  return '?'
}

function pricingConditionSummary(node) {
  if (node?.op === '==' && node.args?.[0]?.type === 'variable') {
    return `${pricingVariableLabel(node.args[0].name)}=${node.args[1]?.value}`
  }
  return pricingFormulaSummary(node)
}

function pricingRuleSummary(rule) {
  if (!rule) return '尚未发布定价'
  if (rule.mode === 'per_request') return `按次固定：${rule.amount} 积分 / 次`
  if (rule.mode === 'per_token') return `按 Token：输入 ${rule.inputPer1k} / 输出 ${rule.outputPer1k} 积分每 1K`
  return `按公式：${pricingFormulaSummary(rule.expression)}`
}

function publishedPricingOf(row) {
  const logicalId = boundLogicalByChannelModel.value.get(row?.id) || row?.logicalModelId || ''
  const entry = (logicalModels.value || []).find(item => item.id === logicalId)
  return pricingRuleSummary(entry?.pricing?.resourcePricing)
}

const publishedPricingSummary = computed(() => {
  if (!editor.value || editor.value.__flowCandidate) return ''
  const logicalId = String(editor.value.logicalModelId || '').trim()
  if (!logicalId) return ''
  const entry = (logicalModels.value || []).find(item => item.id === logicalId)
  return entry?.pricing?.resourcePricing ? pricingRuleSummary(entry.pricing.resourcePricing) : ''
})

// ── 定价草稿（逐模型） ──
const pricingDraft = reactive({})
const pricingInputValidity = reactive({})
const CATEGORY_LABELS = { image: '图片', video: '视频', reasoning: '推理', multimodal: '多模态' }
function categoryForProfile(profileId) {
  if (profileId === 'video-generation') return 'video'
  if (profileId === 'text-generation') return 'reasoning'
  if (['multimodal', 'vision', 'video-understanding', 'ocr', 'media-understanding'].includes(profileId)) return 'multimodal'
  return 'image'
}
function logicalPricingRule(row) {
  const id = String(row.logicalModelId || boundLogicalByChannelModel.value.get(row.id) || row.logicalModel?.id || '').trim()
  return logicalModels.value.find(item => item.id === id)?.pricing?.resourcePricing || null
}
function makePricingDraft(row) {
  const category = categoryForProfile(row.capabilityProfileId)
  return { rules: JSON.parse(JSON.stringify({ supplier: row.supplierPricing || defaultDirectPricingRule(category), user: logicalPricingRule(row) || defaultDirectPricingRule(category) })) }
}
function pricingFor(row) { const key = rowKeyOf(row); return pricingDraft[key] || (pricingDraft[key] = makePricingDraft(row)) }
function buildPricingRules(row) {
  const rules = pricingFor(row).rules
  const category = categoryForProfile(row.capabilityProfileId)
  return { supplier: { ...rules.supplier, category }, user: { ...rules.user, category } }
}
const directPricing = computed({
  get: () => selectedRow.value ? buildPricingRules(selectedRow.value) : {},
  set: rules => { if (selectedRow.value) pricingFor(selectedRow.value).rules = rules },
})

// ── 毛利：成本（元）与收费（积分）按「每积分收入」折算；默认取后台套餐里最便宜的一档（最坏情况） ──
const RATE_STORAGE_KEY = 'walangx.admin.credit-yuan'
const planCreditRate = ref(null)
const rateOverride = ref(null)
try {
  const stored = Number(window.localStorage.getItem(RATE_STORAGE_KEY))
  if (Number.isFinite(stored) && stored > 0) rateOverride.value = stored
} catch {}
const rateEditing = ref(false)
const rateDraft = ref(null)

const creditYuan = computed(() => rateOverride.value || planCreditRate.value?.yuan || null)
const creditRateSource = computed(() => {
  if (rateOverride.value) return '手动设置'
  if (planCreditRate.value) return `取自套餐「${planCreditRate.value.source}」· 每积分收入最低的一档，未扣佣金`
  return '套餐数据不可用，请手动设置'
})

async function loadPlanCreditRate() {
  try {
    const response = await api.request('GET', '/api/admin/subscription-products')
    let best = null
    for (const product of response?.products || []) {
      if (product?.type === 'times') continue
      const price = Number(product?.priceFen) / 100
      if (!(price > 0)) continue
      const grant = product?.grant || {}
      const options = [
        ['permanentCredits', ''],
        ['memberPermanentCredits', '·会员到账'],
        ['monthlyCredits', '·月度额度'],
      ]
      for (const [field, suffix] of options) {
        const credits = Number(grant[field])
        if (!(credits > 0)) continue
        const yuan = price / credits
        if (!best || yuan < best.yuan) best = { yuan, source: `${product.name}${suffix} ¥${price} / ${credits} 积分` }
      }
    }
    planCreditRate.value = best
  } catch {
    planCreditRate.value = null
  }
}
loadPlanCreditRate()

function startRateEdit() { rateDraft.value = creditYuan.value; rateEditing.value = true }
function saveRateOverride() {
  const value = Number(rateDraft.value)
  if (!(value > 0)) return
  rateOverride.value = value
  try { window.localStorage.setItem(RATE_STORAGE_KEY, String(value)) } catch {}
  rateEditing.value = false
}
function clearRateOverride() {
  rateOverride.value = null
  try { window.localStorage.removeItem(RATE_STORAGE_KEY) } catch {}
  rateEditing.value = false
}

// 试算样本参数：与后端 workspace 定价摘要使用的默认参数一致
const SAMPLE_PARAMETERS = {
  image: { count: 1, width: 1024, height: 1024, megapixels: 1, quality: 'low', resolution: '1K', referenceImageCount: 0 },
  video: { count: 1, duration: 5, resolution: '720p', ratio: '16:9', referenceImageCount: 0, referenceVideoCount: 0, referenceVideoSeconds: 0 },
  reasoning: { count: 1, inputTokens: 1000, outputTokens: 1000, cachedTokens: 0 },
  multimodal: { count: 1, inputTokens: 1000, outputTokens: 1000, imageCount: 1, videoSeconds: 0, audioSeconds: 0 },
}

// 输入时的本地预估（只覆盖按次 / 按 Token；公式以保存时后端试算为准）
function localQuote(rule, parameters) {
  if (rule.mode === 'per_request') return Number(rule.amount || 0) * Math.max(1, Number(parameters.count || 1))
  if (rule.mode === 'per_token') {
    return (Number(parameters.inputTokens || 0) / 1000) * Number(rule.inputPer1k || 0)
      + (Number(parameters.outputTokens || 0) / 1000) * Number(rule.outputPer1k || 0)
  }
  return null
}

function marginOf(costYuan, userCredits) {
  if (!creditYuan.value || !(userCredits > 0)) return null
  const userYuan = userCredits * creditYuan.value
  return { userYuan, costYuan, rate: (userYuan - costYuan) / userYuan }
}

const pricingStates = reactive({})
const pricingBusy = ref(false)

function pricingStateOf(row) { return pricingStates[rowKeyOf(row)] || null }

// 已保存且与当前草稿一致、后端校验通过（有试算结果）
function pricingSaved(row) {
  const state = pricingStateOf(row)
  return Boolean(state && Number.isFinite(state.costQuote) && Number.isFinite(state.userQuote) && state.rulesJson === JSON.stringify(buildPricingRules(row)))
}

function pricingOk(row) {
  if (pricingInputValidity[rowKeyOf(row)] === false || !pricingSaved(row)) return false
  const state = pricingStateOf(row)
  const margin = marginOf(state.costQuote, state.userQuote)
  return Boolean(margin && margin.rate >= 0)
}

function formatYuan(value) {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  return value < 0.01 ? value.toPrecision(3) : String(Math.round(value * 10000) / 10000)
}

function marginView(row) {
  const rules = buildPricingRules(row)
  const saved = pricingSaved(row)
  const state = pricingStateOf(row)
  const category = rules.supplier.category
  const params = SAMPLE_PARAMETERS[category] || SAMPLE_PARAMETERS.image
  const costQuote = saved ? state.costQuote : localQuote(rules.supplier, params)
  const userQuote = saved ? state.userQuote : localQuote(rules.user, params)
  const unit = rules.supplier.mode === 'per_token' ? '每 1K 入 + 1K 出' : category === 'video' ? '5 秒 720p 一次' : '1 次'
  if (!creditYuan.value) return { tone: 'warn', label: '未设置积分折算', sub: '设置每积分收入后才能计算毛利', value: '—' }
  if (costQuote === null || userQuote === null) return { tone: '', label: '条件定价 · 待校验', sub: '保存后按实际价格规则核验成本与收费', value: '—' }
  const margin = marginOf(costQuote, userQuote)
  if (!margin) return { tone: 'bad', label: '用户收费必须大于 0', sub: '', value: '—' }
  const tone = margin.rate < 0 ? 'bad' : margin.rate < 0.15 ? 'warn' : 'ok'
  const label = margin.rate < 0 ? '亏损' : margin.rate < 0.15 ? '毛利偏低' : '毛利率'
  return {
    tone,
    label: `${label}${saved ? '' : ' · 未保存'}`,
    sub: `样本 ${unit}：用户价 ¥${formatYuan(margin.userYuan)} · 成本 ¥${formatYuan(margin.costYuan)}`,
    value: `${(margin.rate * 100).toFixed(1)}%`,
  }
}

// 保存 = 后端逐条校验两条规则 + 按样本参数试算；只有通过才算「定价有效」
async function savePricingFor(rows) {
  pricingBusy.value = true
  try {
    for (const row of rows) {
      const key = rowKeyOf(row)
      const rules = buildPricingRules(row)
      try {
        if (pricingInputValidity[key] === false) throw new Error('请先修正价格输入')
        const [supplierRule, userRule] = await Promise.all([validatePricing(rules.supplier), validatePricing(rules.user)])
        const params = SAMPLE_PARAMETERS[supplierRule.category] || SAMPLE_PARAMETERS.image
        const [costQuote, userQuote] = await Promise.all([quotePricing(supplierRule, params), quotePricing(userRule, params)])
        pricingStates[key] = { rulesJson: JSON.stringify(rules), costQuote: costQuote.amount, userQuote: userQuote.amount, error: '' }
        const margin = marginOf(costQuote.amount, userQuote.amount)
        if (!margin) pricingStates[key].error = creditYuan.value ? '用户收费必须大于 0' : '请先设置积分折算'
        else if (margin.rate < 0) pricingStates[key].error = `已保存，但当前亏损 ${(margin.rate * 100).toFixed(1)}%，无法通过发布闸门`
      } catch (error) {
        pricingStates[key] = { rulesJson: JSON.stringify(rules), error: `定价无效：${error?.error || error?.message || '校验失败'}` }
      }
    }
    const row = selectedRow.value
    if (row && rows.some(item => item.id === row.id) && pricingOk(row) && !probeOk(row)) detailTab.value = 'probe'
  } finally {
    pricingBusy.value = false
  }
}

async function applyPricingToSiblings(source) {
  const category = categoryForProfile(source.capabilityProfileId)
  const targets = channelRows.value.filter(row =>
    row.id !== source.id
    && row.__kind !== 'discovered'
    && !['pub', 'cand'].includes(stageOf(row))
    && categoryForProfile(row.capabilityProfileId) === category)
  if (!targets.length) {
    await confirm({ eyebrow: '定价', title: '没有可应用的模型', message: '同渠道里没有其他「流程中」的同类模型。已发布模型需要先点「修改并重新发布」。', confirmText: '知道了' })
    return
  }
  const accepted = await confirm({
    eyebrow: '定价',
    title: `把「${shortAdminModelName(source)}」的定价应用到 ${targets.length} 个模型？`,
    message: `范围：同渠道「${selectedChannel.value?.label}」· ${CATEGORY_LABELS[category]}分类 · 流程中（未发布或已重新打开）。应用后会逐个用后端重新校验并试算。`,
    items: targets.map(row => ({ label: shortAdminModelName(row), sub: row.upstreamModel })),
    note: '已发布且未重新打开的模型不受影响。',
    confirmText: '确认应用',
  })
  if (accepted !== true) return
  const snapshot = JSON.parse(JSON.stringify(pricingFor(source)))
  targets.forEach(row => {
    const draft = pricingFor(row)
    Object.assign(draft, JSON.parse(JSON.stringify(snapshot)))
  })
  await savePricingFor(targets)
}

// ── 能力探测：结果绑定能力与端口指纹，变化即失效 ──
const probeStates = reactive({})
function probeRequestOk(item) {
  return typeof item.requestOk === 'boolean' ? item.requestOk : Boolean(item.previewUrl || item.ok)
}
const selectedImageProbe = ref('text-to-image')
const imageProbePresets = [
  { operation: 'text-to-image', label: '文生图', expected: '白底，左蓝色圆形、右红色矩形' },
  { operation: 'image-to-image', label: '图生图', expected: '圆形变绿色，其余保留' },
  { operation: 'masked-edit', label: '局部编辑', expected: '矩形变黄色，遮罩外保持不变' },
]
function imageProbeOperations(row) { return (row.capabilitySpec?.operations || []).filter(operation => imageProbePresets.some(preset => preset.operation === operation)) }

function probeSupported(row) {
  const family = capabilityFamilyForProfile(row?.capabilityProfileId)
  return family === 'text' || family === 'multimodal' || row?.capabilityProfileId === 'image-generation'
}

function probeFingerprint(row) {
  const channel = channels.value.find(item => item.id === row.channelId)
  return JSON.stringify({
    channel: channel ? { endpoint: channel.endpoint, presetId: channel.presetId, authMode: channel.authMode, requestTemplate: channel.requestTemplate, responseTemplate: channel.responseTemplate, updatedAt: channel.updatedAt } : null,
    upstreamModel: row.upstreamModel || '',
    capabilityProfileId: row.capabilityProfileId || '',
    capabilitySpec: row.capabilitySpec || null,
    requestPath: row.requestPath || '',
    requestTemplate: row.requestTemplate || null,
    responseTemplate: row.responseTemplate || null,
    protocolPresetId: row.protocolPresetId || '',
    adapterId: row.adapterId || '',
  })
}

function probeStateOf(row) {
  const state = probeStates[rowKeyOf(row)]
  if (!state) return null
  return { ...state, stale: !state.running && Boolean(state.result) && state.fingerprint !== probeFingerprint(row) }
}

function probeOk(row) {
  if (!probeSupported(row)) return true
  const state = probeStates[rowKeyOf(row)]
  return Boolean(state && !state.running && state.result?.ok && state.fingerprint === probeFingerprint(row))
}

function probeRetryOperations(row) {
  if (row?.capabilityProfileId === 'image-generation') return []
  const state = probeStates[rowKeyOf(row)]
  if (!state || state.fingerprint !== probeFingerprint(row)) return []
  return retryFailedProbeOperations(state.result)
}

function probeRetrySummary(row) {
  const operations = probeRetryOperations(row)
  if (!operations.length) return ''
  const state = probeStates[rowKeyOf(row)]
  const passed = state?.result?.items?.filter(item => item.ok === true).length || 0
  const labels = operations.map(operation => state?.result?.items?.find(item => item.operation === operation)?.label || operation)
  return `已保留 ${passed} 项通过结果；再次运行时仅重试：${labels.join('、')}`
}

function probeButtonLabel(row) {
  const state = probeStateOf(row)
  if (state?.running) return state.operations?.length ? '正在重试失败项…' : '探测中…'
  if (!isConfirmed(row)) return '请先确认能力配置'
  const retryOperations = probeRetryOperations(row)
  if (retryOperations.length) return `只重试失败项（${retryOperations.length}）`
  return state ? '重新探测全部能力' : '运行能力探测'
}

async function runProbe(row) {
  const key = rowKeyOf(row)
  const fingerprint = probeFingerprint(row)
  const previous = probeStates[key]?.fingerprint === fingerprint ? probeStates[key]?.result : null
  const operations = row.capabilityProfileId === 'image-generation'
    ? [selectedImageProbe.value]
    : retryFailedProbeOperations(previous)
  probeStates[key] = { running: true, fingerprint, result: previous, operations }
  const draft = row.__flowCandidate
    ? {
        channelId: row.channelId,
        upstreamModel: row.upstreamModel,
        capabilityProfileId: row.capabilityProfileId,
        protocolPresetId: row.protocolPresetId || '',
        adapterId: row.adapterId || '',
        requestPath: row.requestPath || '',
        requestTemplate: row.requestTemplate || null,
        responseTemplate: row.responseTemplate || null,
      }
    : null
  try {
    const response = await testChannelModelConnection(row.id, row.capabilitySpec, draft, operations)
    if (row.capabilityProfileId === 'image-generation' && response?.result) {
      const fresh = response.result.items || []
      response.result.items = [...(previous?.items || []).filter(item => !fresh.some(result => result.operation === item.operation)), ...fresh]
      response.result.ok = imageProbeAllowsPublication(imageProbeOperations(row), response.result.items)
    }
    if (row.capabilityProfileId !== 'image-generation' && previous && operations.length && response?.result) {
      response.result = mergeConnectionProbeResults(previous, response.result)
    }
    probeStates[key] = { running: false, fingerprint, result: response?.result || null, error: response?.result ? '' : (response?.error || '未返回测试结果') }
  } catch (error) {
    probeStates[key] = { running: false, fingerprint, result: previous, error: error?.error || error?.message || '连接测试失败' }
  }
}

// ── 发布闸门 ──
function gatesOf(row) {
  const state = pricingStateOf(row)
  const margin = pricingSaved(row) ? marginOf(state.costQuote, state.userQuote) : null
  return [
    { label: '能力已确认', ok: isConfirmed(row) && !(selectedRowId.value === row.id && editorUpdated.value), source: '后端强制' },
    { label: '定价有效', ok: pricingSaved(row), source: '后端强制' },
    { label: '毛利非负', ok: Boolean(margin && margin.rate >= 0), source: '界面校验' },
    probeSupported(row)
      ? { label: '能力探测通过', ok: probeOk(row), source: '界面校验' }
      : { label: '能力探测（该类型不适用）', ok: true, source: '不适用' },
  ]
}

// ── 发布队列：按渠道分组，每组一次原子发布 ──
const queueKeys = ref([])
const publishAck = ref(false)
const publishing = ref(false)
const publishError = ref('')

const allRows = computed(() => channels.value.flatMap(channel => rowsForChannel(channel)))
const queuedRows = computed(() => queueKeys.value.map(key => allRows.value.find(row => rowKeyOf(row) === key)).filter(Boolean))
const readyNotQueued = computed(() => channelRows.value.filter(row => stageOf(row) === 'ready' && !isQueued(row)))

function isQueued(row) { return queueKeys.value.includes(rowKeyOf(row)) }
function queueRow(row) {
  if (stageOf(row) !== 'ready' || isQueued(row)) return
  queueKeys.value = [...queueKeys.value, rowKeyOf(row)]
  publishAck.value = false
}
function queueAllReady() { readyNotQueued.value.forEach(queueRow) }
function unqueue(row) { queueKeys.value = queueKeys.value.filter(key => key !== rowKeyOf(row)) }

// 不变量：队列里只保留仍处于「可发布」的模型；任何草稿变化都要求重新勾选确认
watch(allRows, rows => {
  queueKeys.value = queueKeys.value.filter(key => {
    const row = rows.find(item => rowKeyOf(item) === key)
    return row && stageOf(row) === 'ready'
  })
})
watch(pricingDraft, () => { publishAck.value = false }, { deep: true })

async function publishQueue() {
  const rows = queuedRows.value
  if (!rows.length || !publishAck.value) return
  publishing.value = true
  publishError.value = ''
  try {
    const groups = new Map()
    rows.forEach(row => groups.set(row.channelId, [...(groups.get(row.channelId) || []), row]))
    const publishedRows = []
    for (const [channelId, groupRows] of groups) {
      const models = groupRows.map(row => {
        const rules = buildPricingRules(row)
        const upstreamModel = row.upstreamModel || row.id
        const logicalModelId = row.logicalModelId || boundLogicalByChannelModel.value.get(row.id) || upstreamModel
        return {
          ...row,
          channelId,
          upstreamModel,
          logicalModel: { id: logicalModelId, label: row.label || upstreamModel },
          capabilityConfirmed: true,
          supplierPricing: rules.supplier,
          userPricing: rules.user,
        }
      })
      await publishSupplierFlow({ channelId, models })
      publishedRows.push(...groupRows)
    }
    const publishedKeys = new Set(publishedRows.map(row => rowKeyOf(row)))
    flowModels.value = flowModels.value.filter(model => !publishedKeys.has(`${model.channelId || flowChannelId.value}:${model.upstreamModel || model.id}`))
    flowConfirmed.value = flowConfirmed.value.filter(key => !publishedKeys.has(key))
    reopened.value = new Set([...reopened.value].filter(key => !publishedKeys.has(key)))
    publishedKeys.forEach(key => { delete pricingDraft[key]; delete pricingStates[key]; delete probeStates[key] })
    queueKeys.value = queueKeys.value.filter(key => !publishedKeys.has(key))
    publishAck.value = false
    // 已发布的行会被「待处理 / 可发布」筛选隐藏：回到全部，让刚发布的模型留在视野里
    if (!['all', 'pub'].includes(activeFilter.value)) activeFilter.value = 'all'
    selectRow(channelRows.value.find(row => publishedKeys.has(rowKeyOf(row))) || null)
  } catch (error) {
    publishError.value = String(error?.error || error?.message || '发布失败，请检查定价与能力配置后重试')
  } finally {
    publishing.value = false
  }
}

// ── 删除 ──
// 模型池候选仅本地移除；已存在的渠道模型走服务端级联删除
async function removeModel(model) {
  if (model.__flowCandidate) {
    const accepted = await confirm({
      eyebrow: '模型池',
      title: `移除「${model.label || model.upstreamModel || model.id}」？`,
      message: '该模型尚未发布，仅从模型池移除，不影响任何线上配置。',
      items: [{ label: model.label || model.upstreamModel || model.id, sub: model.upstreamModel || model.id }],
      danger: true,
      confirmText: '移除',
    })
    if (accepted !== true) return
    flowModels.value = flowModels.value.filter(item => !(item.channelId === model.channelId && (item.upstreamModel || item.id) === model.upstreamModel))
    forgetRow(model)
    return
  }
  const logicalModelId = boundLogicalByChannelModel.value.get(model.id) || model.logicalModelId
  const binding = bindings.value[logicalModelId] || null
  const accepted = await confirm({
    eyebrow: '模型池',
    title: `删除「${model.label || model.upstreamModel || model.id}」？`,
    message: binding ? '该模型已发布并承载线上路由，删除会立即解除绑定：' : '将删除该供应商模型：',
    items: [
      { label: model.label || model.upstreamModel || model.id, sub: model.upstreamModel || model.id },
      ...(binding ? [{ label: `逻辑模型 ${logicalModelId}`, sub: binding.mode === 'group' ? `路由组 ${binding.routeGroupId}` : '直连绑定 · 删除后该逻辑模型无可用线路' }] : []),
    ],
    note: '逻辑模型保留，可重新绑定到其他线路或另行删除。',
    danger: true,
    confirmText: '确认删除',
  })
  if (accepted !== true) return
  await deleteChannelModel(model).catch(() => {})
  forgetRow(model)
}

function forgetRow(model) {
  const key = rowKeyOf(model)
  unmarkConfirmed(model)
  delete pricingDraft[key]
  delete pricingStates[key]
  delete probeStates[key]
  queueKeys.value = queueKeys.value.filter(item => item !== key)
  if (selectedRowId.value === model.id) selectRow(null)
}

async function removeChannel(channel) {
  const doomed = upstreamModels.value.filter(item => item.channelId === channel.id)
  const live = doomed.filter(item => boundLogicalByChannelModel.value.has(item.id))
  const accepted = await confirm({
    eyebrow: '供应商中心',
    title: `删除渠道「${channel.label}」？`,
    message: live.length
      ? `影响：${live.length} 个已发布模型会失去路由。删除前请先在联动工作台为相关逻辑模型配置其他可用线路。该渠道共 ${doomed.length} 个上游模型：`
      : `将删除渠道 ${channel.endpoint || ''} 及其名下 ${doomed.length} 个上游模型：`,
    items: doomed.length
      ? doomed.map(item => ({ label: item.label || item.upstreamModel || item.id, sub: boundLogicalByChannelModel.value.has(item.id) ? `已发布 · 逻辑模型 ${boundLogicalByChannelModel.value.get(item.id)}` : (item.upstreamModel || item.id) }))
      : [{ label: '该渠道暂无上游模型', sub: '仅删除渠道配置' }],
    note: '相关路由绑定会自动解除；逻辑模型保留。密钥一并移除，此操作不可撤销。',
    danger: true,
    confirmText: '确认删除',
  })
  if (accepted !== true) return
  await deleteChannel(channel).catch(() => {})
  delete credentialStates[channel.id]
  if (selectedChannelId.value === channel.id) selectedChannelId.value = ''
  selectRow(null)
}

// ── 进度条 ──
const flowSteps = computed(() => {
  const rows = channelRows.value
  const candidates = rows.filter(row => row.__kind === 'discovered').length
  const todo = rows.filter(row => inFilter(row, 'todo')).length
  const published = rows.filter(row => stageOf(row) === 'pub').length
  const current = !selectedChannel.value ? 0 : candidates ? 1 : todo ? 2 : 3
  const steps = [
    { title: '选择渠道', detail: selectedChannel.value?.label || '未选择' },
    { title: '拉取 · 导入', detail: candidates ? `${candidates} 个候选待导入` : '无待导入' },
    { title: '能力 · 定价 · 探测', detail: todo ? `${todo} 个待处理` : '无待处理' },
    { title: '发布', detail: queueKeys.value.length ? `${queueKeys.value.length} 个在队列` : `${published} 个已发布` },
  ]
  return steps.map((step, index) => ({ ...step, state: index < current ? 'done' : index === current ? 'on' : '' }))
})

// 首次进入：选中第一个需要处理的模型
watch(channelRows, rows => {
  if (selectedRowId.value && rows.some(row => row.id === selectedRowId.value)) return
  const next = rows.find(row => !['pub', 'cand'].includes(stageOf(row))) || null
  if (next) selectRow(next)
}, { immediate: true })
</script>

<style scoped>
.wb { display: flex; flex-direction: column; gap: 14px; min-width: 0; container-type: inline-size; }

/* ── 进度条 ── */
.wb-flow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 22px; margin: 0; padding: 0; list-style: none; }
.wb-flow li { position: relative; display: flex; align-items: center; gap: 8px; padding: 7px 12px; border: 1px solid var(--c-border-soft); border-radius: 10px; background: var(--c-surface); color: var(--c-muted); font-size: 12px; }
.wb-flow li + li::before { content: '→'; position: absolute; left: -16px; color: var(--c-faint); }
.wb-flow li b { color: var(--c-text); font-weight: 600; }
.wb-flow-n { display: grid; place-items: center; width: 20px; height: 20px; border-radius: 6px; background: var(--c-surface-3); color: var(--c-muted); font-size: 11px; font-weight: 800; }
.wb-flow li.on { border-color: var(--c-accent-line); background: var(--c-accent-wash); color: var(--c-accent-hi); }
.wb-flow li.on .wb-flow-n { background: var(--c-accent); color: var(--c-on-accent); }
.wb-flow li.done .wb-flow-n { background: var(--c-ok); color: var(--c-bg); }

/* ── 三栏 ── */
.wb-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; align-items: start; }
@container (min-width: 860px) { .wb-grid { grid-template-columns: 250px minmax(0, 1fr); } .wb-detail { grid-column: 1 / -1; } }
@container (min-width: 1200px) { .wb-grid { grid-template-columns: 240px minmax(0, 1fr) 360px; } .wb-detail { grid-column: auto; position: sticky; top: calc(var(--nav-h, 64px) + 84px); max-height: calc(100vh - var(--nav-h, 64px) - 100px); overflow-y: auto; } }

.wb-card { min-width: 0; border: 1px solid var(--c-border-soft); border-radius: var(--c-radius); background: var(--c-surface); }
.wb-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 14px 16px; border-bottom: 1px solid var(--c-border-soft); }
.wb-card-head h3 { margin: 0; color: var(--c-text); font-size: 13.5px; font-weight: 700; }
.wb-card-head small { display: block; margin-top: 2px; color: var(--c-faint); font-size: 11px; }
.wb-card-body { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; }
.wb-card-body + .wb-card-body { border-top: 1px solid var(--c-border-soft); }

/* ── 左：渠道树 ── */
.wb-sup { margin-bottom: 8px; }
.wb-sup-head { display: flex; justify-content: space-between; padding: 2px 2px 6px; color: var(--c-faint); font-size: 10.5px; }
.wb-sup-head b { color: var(--c-muted); font-family: var(--c-mono); font-size: 11px; font-weight: 600; }
.wb-ch { display: flex; flex-direction: column; gap: 4px; width: 100%; margin-bottom: 7px; padding: 10px 12px; border: 1px solid var(--c-border-soft); border-radius: 10px; background: var(--c-surface); color: var(--c-text); font: inherit; text-align: left; cursor: pointer; transition: border-color .14s ease, background-color .14s ease; }
.wb-ch:hover { border-color: var(--c-border); background: var(--c-surface-2); }
.wb-ch.on { border-color: var(--c-accent); background: var(--c-accent-wash); }
.wb-ch-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.wb-ch-top b { font-size: 12.5px; }
.wb-ch-ep { overflow: hidden; color: var(--c-faint); text-overflow: ellipsis; white-space: nowrap; }
.wb-ch-kv { display: flex; align-items: center; gap: 6px; color: var(--c-faint); font-size: 10.5px; }
.wb-ch-kv span { margin-left: auto; white-space: nowrap; }
.wb-ch-kv code { color: var(--c-muted); }
.wb-legend { display: flex; flex-wrap: wrap; gap: 10px; padding: 10px 16px; border-top: 1px solid var(--c-border-soft); color: var(--c-faint); font-size: 10.5px; }
.wb-legend span { display: inline-flex; align-items: center; gap: 5px; }
.wb-dot { display: inline-block; flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--c-faint); }
.wb-dot.ok { background: var(--c-ok); box-shadow: 0 0 0 3px var(--c-ok-wash); }
.wb-dot.warn { background: var(--c-warn); box-shadow: 0 0 0 3px var(--c-warn-wash); }
.wb-dot.bad { background: var(--c-danger); box-shadow: 0 0 0 3px var(--c-danger-wash); }
.wb-dot.idle { background: var(--c-faint); box-shadow: 0 0 0 3px var(--c-surface-3); }

/* ── 中：渠道头 + 列表 ── */
.wb-ch-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--c-border-soft); }
.wb-ch-title { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.wb-ch-name { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.wb-ch-name b { color: var(--c-text); font-size: 14px; }
.wb-ch-title small { color: var(--c-faint); font-size: 11px; overflow-wrap: anywhere; }
.wb-ch-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 7px; }
.wb-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 16px; border-bottom: 1px solid var(--c-border-soft); }
.wb-seg { display: flex; gap: 3px; padding: 3px; border: 1px solid var(--c-border); border-radius: 9px; background: var(--c-surface-2); }
.wb-seg button { padding: 5px 10px; border: 0; border-radius: 7px; background: transparent; color: var(--c-muted); font: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer; }
.wb-seg button:hover { color: var(--c-text); }
.wb-seg button span { margin-left: 5px; color: var(--c-faint); font-size: 10.5px; }
.wb-seg button.on { background: var(--c-accent); color: var(--c-on-accent); }
.wb-seg button.on span { color: color-mix(in srgb, var(--c-on-accent) 75%, transparent); }
.wb-bulk { display: flex; flex-wrap: wrap; gap: 7px; }

.wb-table-scroll { overflow-x: auto; }
.wb-table { width: 100%; min-width: 620px; border-collapse: collapse; font-size: 12.5px; }
.wb-table th { padding: 10px 12px; border-bottom: 1px solid var(--c-border); background: var(--c-surface-2); color: var(--c-muted); font-size: 10.5px; font-weight: 600; letter-spacing: .5px; text-align: left; white-space: nowrap; }
.wb-table td { padding: 10px 12px; border-bottom: 1px solid var(--c-border-soft); color: var(--c-text); vertical-align: middle; }
.wb-table tbody tr { cursor: pointer; }
.wb-table tbody tr:hover td { background: var(--c-surface-2); }
.wb-table tbody tr.on td { background: var(--c-accent-wash); }
.wb-table tbody tr.on td:first-child { box-shadow: inset 3px 0 0 var(--c-accent); }
.wb-table tbody tr:focus-visible { outline: 2px solid var(--c-accent-hi); outline-offset: -2px; }
.wb-table tr.wb-empty-row { cursor: default; }
.wb-table tr.wb-empty-row td { background: transparent; }
.wb-col-check { width: 32px; }
.wb-col-check input { width: 15px; height: 15px; accent-color: var(--c-accent); }
.wb-col-next { text-align: right; white-space: nowrap; }
.wb-model { display: block; font-size: 12.5px; }
.wb-table small { color: var(--c-faint); }
.wb-pipe { display: inline-flex; gap: 3px; }
.wb-pipe i { width: 16px; height: 4px; border-radius: 3px; background: var(--c-surface-3); }
.wb-pipe i.done { background: var(--c-ok); }
.wb-pipe i.cur { background: var(--c-accent); }

/* ── 右：详情 ── */
.wb-detail-title { min-width: 0; }
.wb-detail-title h3 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wb-dtabs { display: flex; padding: 0 8px; border-bottom: 1px solid var(--c-border-soft); }
.wb-dtabs button { position: relative; padding: 10px 12px; border: 0; background: transparent; color: var(--c-muted); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.wb-dtabs button:hover { color: var(--c-text); }
.wb-dtabs button.on { color: var(--c-accent-hi); }
.wb-dtabs button.on::after { content: ''; position: absolute; left: 10px; right: 10px; bottom: -1px; height: 2px; border-radius: 2px; background: var(--c-accent); }
.wb-ok { margin-left: 4px; color: var(--c-ok); }

.wb-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 12px; }
.wb-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; color: var(--c-muted); font-size: 11px; font-weight: 600; }
.wb-field.wide, .wb-field-note.wide { grid-column: 1 / -1; }
.wb-field.inline { flex-direction: row; align-items: center; gap: 8px; }
.wb-field input:not([type='checkbox']), .wb-field select, .wb-pair input, .wb-pair select, .wb-port input, .wb-port select {
  width: 100%; height: 34px; padding: 0 10px; border: 1px solid var(--c-border); border-radius: 8px;
  background: var(--c-surface-2); color: var(--c-text); font: inherit; font-size: 12.5px; font-weight: 400; outline: none;
}
.wb-field input:focus, .wb-field select:focus, .wb-pair input:focus, .wb-port input:focus { border-color: var(--c-accent); }
.wb-check { flex-direction: row; align-items: center; gap: 8px; }
.wb-check input { width: 15px; height: 15px; accent-color: var(--c-accent); }
.wb-field-note { color: var(--c-faint); font-size: 10.5px; font-weight: 500; }
.wb-field-note.warn { color: var(--c-warn); }
.wb-static { display: flex; align-items: center; min-height: 34px; padding: 0 10px; border: 1px dashed var(--c-border); border-radius: 8px; background: var(--c-surface-2); color: var(--c-text); font-size: 12.5px; font-weight: 500; }
.wb-static.empty { color: var(--c-faint); }
.wb-port, .wb-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.wb-details summary { padding: 8px 0; border-top: 1px solid var(--c-border-soft); color: var(--c-text); font-size: 12px; font-weight: 700; cursor: pointer; }
.wb-details summary small { margin-left: 6px; color: var(--c-faint); font-size: 10.5px; font-weight: 400; }
.wb-note-text { margin: 0; color: var(--c-faint); font-size: 11px; line-height: 1.6; }
.wb-facts { display: grid; gap: 8px; margin: 0; }
.wb-facts div { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 8px; font-size: 12px; }
.wb-facts dt { color: var(--c-faint); }
.wb-facts dd { margin: 0; color: var(--c-text); overflow-wrap: anywhere; }

.wb-margin { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border: 1px solid var(--c-border); border-radius: 9px; background: var(--c-surface-2); }
.wb-margin b { color: var(--c-text); font-size: 17px; }
.wb-margin.ok { border-color: var(--c-ok-line); } .wb-margin.ok b { color: var(--c-ok); }
.wb-margin.warn { border-color: var(--c-warn-line); } .wb-margin.warn b { color: var(--c-warn); }
.wb-margin.bad { border-color: var(--c-danger-line); } .wb-margin.bad b { color: var(--c-danger); }
.wb-margin-label { color: var(--c-text); font-size: 12px; font-weight: 600; }
.wb-margin-sub { margin-top: 2px; color: var(--c-faint); font-size: 11px; }
.wb-rate { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; color: var(--c-muted); font-size: 11.5px; }
.wb-rate b { color: var(--c-text); }
.wb-rate small { color: var(--c-faint); font-size: 10.5px; }
.wb-link { padding: 0; border: 0; background: none; color: var(--c-accent-hi); font: inherit; font-size: 11.5px; cursor: pointer; }

.wb-probe { display: flex; flex-direction: column; gap: 7px; margin: 0; padding: 0; list-style: none; }
.wb-probe li { display: flex; align-items: center; gap: 10px; padding: 9px 11px; border: 1px solid var(--c-border-soft); border-radius: 9px; font-size: 12px; }
.wb-probe small { display: block; color: var(--c-faint); font-size: 10.5px; }
.wb-image-probe-presets{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:6px 0;border:0;min-width:0}
.wb-image-probe-presets legend{font-size:12px;color:var(--c-muted);padding:0}
.wb-image-probe-presets label{display:flex;align-items:center;justify-content:center;flex:1;gap:6px;padding:4px 8px;min-height:44px;white-space:nowrap;cursor:pointer;border:1px solid var(--c-border-soft);border-radius:7px;font-size:12px}
.wb-image-probe-presets label:has(input:checked){border-color:var(--c-accent);background:var(--c-surface-3);color:var(--c-text)}
.wb-image-probe-presets input{margin-top:3px;flex-shrink:0}
.wb-image-probe-presets small{display:block;color:var(--c-faint);margin-top:4px}
.wb-image-probe-presets label:has(input:disabled){opacity:.55;cursor:default}
.wb-probe-preview{display:block;width:128px;max-width:100%;height:auto;margin-top:8px;border-radius:6px}
.wb-probe .wb-probe-item{display:block;padding:8px 10px}
.wb-probe-body{min-width:0}
.wb-probe-heading{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 8px}
.wb-probe-heading strong{font-size:12px}
.wb-probe-heading small{font-size:10px;white-space:nowrap}
.wb-probe-statuses{display:flex;flex-wrap:wrap;gap:4px 12px;margin:4px 0;font-size:11px}
.wb-probe-details summary{display:flex;align-items:center;gap:4px;min-height:32px;color:var(--c-muted);cursor:pointer;font-size:11px}
.wb-probe-details summary::before{content:'›';font-size:16px}
.wb-probe-details[open] summary::before{transform:rotate(90deg)}
.wb-probe-details summary:focus-visible{outline:2px solid var(--c-accent);outline-offset:2px}
.wb-probe-error{overflow-wrap:anywhere}
.wb-probe-statuses .success{color:var(--c-success,#16a34a)}
.wb-probe-statuses .warning{color:var(--c-warning,#b7791f)}
.wb-probe-statuses .failure{color:var(--c-danger,#dc2626)}
.wb-probe-checks{padding:0;margin:6px 0;list-style:none}
.wb-probe .wb-probe-checks li{display:block;padding:3px 0;border:0;font-size:11px}
.wb-lat { margin-left: auto; white-space: nowrap; }
.wb-gi { display: inline-grid; flex: none; place-items: center; width: 18px; height: 18px; border-radius: 50%; font-size: 10px; font-weight: 800; }
.wb-gi.y { background: var(--c-ok); color: var(--c-bg); }
.wb-gi.n { background: var(--c-surface-3); color: var(--c-faint); }
.wb-gi.x { background: var(--c-danger); color: var(--c-bg); }
.wb-gates-title { color: var(--c-muted); font-size: 11px; font-weight: 700; letter-spacing: .6px; }
.wb-gates ul { margin: 0; padding: 0; list-style: none; }
.wb-gates li { display: flex; align-items: center; gap: 9px; padding: 7px 0; border-bottom: 1px dashed var(--c-border-soft); color: var(--c-text); font-size: 12px; }
.wb-gates li:last-child { border-bottom: 0; }
.wb-gates li small { margin-left: auto; color: var(--c-faint); font-size: 10px; }
.wb-row-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.wb-row-actions .grow { flex: 1; }

/* ── 底：发布队列 ── */
.wb-pub { position: sticky; bottom: 14px; z-index: 6; display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 11px 16px; border: 1px solid var(--c-accent-line); border-radius: var(--c-radius); background: color-mix(in srgb, var(--c-surface) 94%, transparent); backdrop-filter: blur(10px); box-shadow: var(--c-shadow); }
.wb-pub.empty { position: static; border-color: var(--c-border-soft); box-shadow: none; }
.wb-pub > b { color: var(--c-text); font-size: 12.5px; white-space: nowrap; }
.wb-pub > b span { color: var(--c-accent-hi); }
.wb-pub code { margin-left: auto; color: var(--c-faint); }
.wb-qchips { display: flex; flex: 1; flex-wrap: wrap; gap: 6px; min-width: 0; }
.wb-qchip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 6px 4px 10px; border: 1px solid var(--c-accent-line); border-radius: 7px; background: var(--c-accent-wash); color: var(--c-accent-hi); font-size: 11.5px; }
.wb-qchip button { padding: 0 3px; border: 0; background: transparent; color: inherit; font-size: 11px; cursor: pointer; }
.wb-ack { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border: 1px solid var(--c-border-soft); border-radius: 8px; background: var(--c-surface-2); color: var(--c-text); font-size: 12px; white-space: nowrap; }
.wb-ack input { accent-color: var(--c-accent); }

/* ── 通用 ── */
.mono { font-family: var(--c-mono); font-size: 10.5px; }
.wb-muted { color: var(--c-muted); font-size: 12px; }
.wb-empty { padding: 28px 12px; color: var(--c-faint); font-size: 12px; line-height: 1.7; text-align: center; }
.wb-empty-tall { padding: 60px 16px; }
.wb-tag { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border: 1px solid var(--c-border); border-radius: 7px; background: var(--c-surface-2); color: var(--c-muted); font-size: 11px; font-weight: 600; white-space: nowrap; }
.wb-tag.ok { border-color: var(--c-ok-line); background: var(--c-ok-wash); color: var(--c-ok); }
.wb-tag.warn { border-color: var(--c-warn-line); background: var(--c-warn-wash); color: var(--c-warn); }
.wb-tag.bad { border-color: var(--c-danger-line); background: var(--c-danger-wash); color: var(--c-danger); }
.wb-tag.accent { border-color: var(--c-accent-line); background: var(--c-accent-wash); color: var(--c-accent-hi); }
.wb-tag.info { border-color: var(--c-info-line); background: var(--c-info-wash); color: var(--c-info); }
.wb-tag.block { justify-content: center; width: 100%; padding: 8px; }
.wb-banner { padding: 9px 12px; border: 1px solid var(--c-border); border-left-width: 3px; border-radius: 8px; background: var(--c-surface-2); color: var(--c-muted); font-size: 11.5px; line-height: 1.6; }
.wb-list > .wb-banner { margin: 10px 16px 0; }
.wb-banner.ok { border-color: var(--c-ok-line); border-left-color: var(--c-ok); color: var(--c-ok); }
.wb-banner.warn { border-color: var(--c-warn-line); border-left-color: var(--c-warn); color: var(--c-warn); }
.wb-banner.danger { border-color: var(--c-danger-line); border-left-color: var(--c-danger); color: var(--c-danger); }
.wb-banner.wide { flex-basis: 100%; }
.wb-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 13px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface-2); color: var(--c-text); font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; cursor: pointer; transition: border-color .14s ease, background-color .14s ease; }
.wb-btn:hover:not(:disabled) { border-color: color-mix(in srgb, var(--c-border) 60%, var(--c-text)); background: var(--c-surface-3); }
.wb-btn:disabled { opacity: .42; cursor: not-allowed; }
.wb-btn.primary { border-color: var(--c-accent); background: var(--c-accent); color: var(--c-on-accent); }
.wb-btn.primary:hover:not(:disabled) { border-color: var(--c-accent-hi); background: var(--c-accent-hi); }
.wb-btn.ghost { background: transparent; }
.wb-btn.danger { border-color: transparent; background: transparent; color: var(--c-danger); }
.wb-btn.danger:hover:not(:disabled) { background: var(--c-danger-wash); }
.wb-btn.sm { height: 27px; padding: 0 10px; font-size: 11px; }
.wb-btn.block { width: 100%; }
</style>
