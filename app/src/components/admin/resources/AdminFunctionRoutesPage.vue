<template>
  <section class="fr" aria-label="功能路由">
    <header class="fr-intro">
      <div>
        <h2>功能路由</h2>
        <p>每个功能可勾选多个可用模型，再指定一个默认模型。前台模型选单只展示已勾选且有可用线路的模型；没有模型选单的功能使用默认模型。已勾选模型全部失效时停止调用。</p>
      </div>
      <button type="button" class="fr-btn" :disabled="loading" @click="load">{{ loading ? '刷新中…' : '刷新' }}</button>
    </header>

    <div v-if="error" class="fr-banner danger" role="alert">{{ error }}<button type="button" class="fr-link" @click="load">重试</button></div>

    <!-- ═══ 功能 → 模型 ═══ -->
    <div class="fr-cards">
      <article v-for="fn in functions" :key="fn.key" class="fr-card" :class="'is-' + fn.status">
        <header class="fr-card-head">
          <div>
            <h3>{{ fn.label }}</h3>
            <small>{{ fn.surface }}</small>
          </div>
          <span class="fr-tag" :class="sourceTone(fn)">{{ sourceLabel(fn) }}</span>
        </header>
        <p class="fr-desc">{{ fn.description }}<br /><span class="fr-muted">需要：{{ fn.requirement }}</span></p>

        <div class="fr-now">
          <span class="fr-muted">当前实际使用</span>
          <template v-if="fn.effectiveModelId">
            <b>{{ labelOf(fn, fn.effectiveModelId) }}</b>
            <ul class="fr-routes">
              <li v-for="(route, index) in destinationsOf(fn, fn.effectiveModelId)" :key="index">
                <span class="fr-dot" :class="route.state"></span>
                <template v-if="route.state === 'ready'"><code>{{ route.host || '—' }}</code> · {{ route.upstreamModel }} · {{ protocolName(route.protocol) }}</template>
                <template v-else><span class="fr-warn">{{ route.reason }}</span></template>
              </li>
            </ul>
          </template>
          <b v-else class="fr-danger-text">未配置</b>
        </div>

        <div v-if="fn.message" class="fr-banner" :class="fn.status === 'error' ? 'danger' : 'warn'">{{ fn.message }}</div>

        <fieldset class="fr-model-field" :disabled="saving === fn.key">
          <legend class="fr-sr-only">可用模型（多选）</legend>
          <button
            type="button"
            class="fr-model-toggle"
            :aria-expanded="modelsExpanded(fn)"
            :aria-controls="`fr-models-${fn.key}`"
            @click="toggleModels(fn)"
          >
            <span class="fr-model-toggle-copy">
              <b>可用模型</b>
              <small>{{ selectedModelSummary(fn) }}</small>
            </span>
            <span class="fr-model-toggle-meta">
              已选 {{ draft[fn.key]?.modelIds.length || 0 }} 项
              <span class="fr-chevron" :class="{ expanded: modelsExpanded(fn) }" aria-hidden="true"></span>
            </span>
          </button>
          <div v-if="modelsExpanded(fn)" :id="`fr-models-${fn.key}`" class="fr-model-panel">
            <div class="fr-model-tools"><button type="button" class="fr-link" @click="selectAll(fn)">全选可用</button><button type="button" class="fr-link" @click="setDraftModels(fn, [])">清空选择</button></div>
            <div class="fr-model-list">
              <label v-for="item in choiceOptions(fn)" :key="item.id" class="fr-model-option" :class="{ selected: draft[fn.key]?.modelIds.includes(item.id), blocked: !item.eligible || !item.routeReady }">
                <input type="checkbox" :aria-label="item.label" :checked="draft[fn.key]?.modelIds.includes(item.id)" :disabled="(!item.eligible || !item.routeReady) && !draft[fn.key]?.modelIds.includes(item.id)" @change="toggleModel(fn, item.id, $event.target.checked)" />
                <span><b>{{ item.label }}</b><small>{{ item.eligible && item.routeReady ? `${item.profileLabel} · ${item.providerCount} 条线路` : item.reason || '没有可用线路' }}</small></span>
              </label>
            </div>
          </div>
        </fieldset>
        <label class="fr-field">
          <span>默认模型</span>
          <select v-model="draft[fn.key].defaultModelId" :disabled="saving === fn.key || !draft[fn.key].modelIds.length" aria-label="默认模型">
            <option v-if="!draft[fn.key].modelIds.length" value="">{{ fn.key === 'lalang-chat' ? '请至少勾选一个模型' : '未勾选，使用功能默认配置' }}</option>
            <option v-for="id in draft[fn.key].modelIds" :key="id" :value="id">{{ labelOf(fn, id) }}</option>
          </select>
        </label>
        <p v-if="!usable(fn).length" class="fr-hint">还没有可选的模型。先到「联动工作台」发布一个符合要求的模型。<button type="button" class="fr-link" @click="goWorkbench">去联动工作台</button></p>
        <p v-else-if="fn.source === 'none' && !draft[fn.key]?.modelIds.length" class="fr-hint">建议选择：<button type="button" class="fr-link" @click="setDraftModels(fn, [usable(fn)[0].id])">{{ usable(fn)[0].label }}</button></p>

        <footer class="fr-actions">
          <button type="button" class="fr-btn primary" :disabled="saving === fn.key || !changed(fn)" @click="save(fn)">{{ saving === fn.key ? '保存中…' : '保存' }}</button>
          <button v-if="fn.key !== 'lalang-chat' && fn.configuredModelIds?.length" type="button" class="fr-btn" :disabled="saving === fn.key" @click="clear(fn)">恢复默认</button>
        </footer>
      </article>
    </div>

    <!-- ═══ 模型去向 ═══ -->
    <section class="fr-dest" aria-label="已发布模型去向">
      <header class="fr-dest-head">
        <div>
          <h3>模型去向</h3>
          <small>已发布的每个模型 → 绑定方式 → 实际线路 → 被哪些功能使用。这里只读；线路与定价在「联动工作台」维护。</small>
        </div>
        <div class="fr-dest-tools">
          <input v-model.trim="query" type="search" placeholder="搜索模型" aria-label="搜索模型" />
          <label class="fr-check"><input v-model="onlyProblems" type="checkbox" />只看有问题的（<b>{{ problemCount }}</b>）</label>
        </div>
      </header>
      <div class="fr-table-scroll">
        <table class="fr-table">
          <thead><tr><th>模型</th><th>类型</th><th>状态</th><th>绑定</th><th>实际线路</th><th>被这些功能使用</th></tr></thead>
          <tbody>
            <tr v-for="item in visibleDestinations" :key="item.id">
              <td><b>{{ item.label }}</b><small class="fr-mono">{{ item.id }}</small></td>
              <td><span class="fr-tag">{{ item.profileLabel }}</span></td>
              <td>
                <span class="fr-tag" :class="item.active ? 'ok' : ''">{{ item.active ? '启用' : '停用' }}</span>
                <span class="fr-tag" :class="item.visible ? '' : 'warn'">{{ item.visible ? '用户可见' : '用户不可见' }}</span>
                <span v-if="!item.pricingConfigured" class="fr-tag warn">未定价</span>
              </td>
              <td>{{ bindingText(item.binding) }}</td>
              <td>
                <ul class="fr-routes">
                  <li v-for="(route, index) in item.routes" :key="index">
                    <span class="fr-dot" :class="route.state"></span>
                    <template v-if="route.state === 'ready'"><code>{{ route.host || '—' }}</code> · {{ route.upstreamModel }} · {{ protocolName(route.protocol) }}</template>
                    <template v-else><span class="fr-warn">{{ route.reason }}</span></template>
                  </li>
                  <li v-if="!item.routes.length"><span class="fr-dot skipped"></span><span class="fr-warn">没有任何线路</span></li>
                </ul>
              </td>
              <td>
                <span v-for="fn in item.usedBy" :key="fn.key" class="fr-tag accent">{{ fn.label }}</span>
                <span v-if="!item.usedBy.length" class="fr-muted">—</span>
              </td>
            </tr>
            <tr v-if="!visibleDestinations.length"><td colspan="6" class="fr-empty">{{ loading ? '读取中…' : '没有符合条件的模型' }}</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<script setup>
import { computed, inject, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useApi } from '../../../composables/useApi.js'

const { api } = useApi()
const router = useRouter()
const { notice } = inject('admin-resource-workspace')

const functions = ref([])
const destinations = ref([])
const loading = ref(false)
const error = ref('')
const saving = ref('')
const draft = reactive({})
const expandedModels = reactive({})
const query = ref('')
const onlyProblems = ref(false)

const PROTOCOL_NAMES = {
  'openai-chat': 'OpenAI Chat',
  'openai-images': 'OpenAI Images',
  'gemini-generate-content': 'Gemini 原生',
  'velapi-images': 'VelAPI 图片',
  'velapi-video-generations': 'VelAPI 视频',
  'walangx-video-generations': 'WalAngX 视频',
  'custom-json': '自定义 JSON',
}
const protocolName = id => PROTOCOL_NAMES[id] || id || '—'

function apply(result) {
  if (result.functions) functions.value = result.functions
  if (result.destinations) destinations.value = result.destinations
  for (const fn of functions.value) draft[fn.key] = selectionOf(fn)
}

function selectionOf(fn) {
  const modelIds = [...(fn.configuredModelIds || (fn.configuredModelId ? [fn.configuredModelId] : []))]
  return { modelIds, defaultModelId: fn.configuredDefaultModelId || fn.configuredModelId || modelIds[0] || '' }
}
function setDraftModels(fn, modelIds) {
  const previous = draft[fn.key]?.defaultModelId
  draft[fn.key] = { modelIds, defaultModelId: modelIds.includes(previous) ? previous : modelIds[0] || '' }
}
const selectAll = fn => setDraftModels(fn, usable(fn).map(item => item.id))
function toggleModel(fn, id, selected) {
  const ids = draft[fn.key]?.modelIds || []
  setDraftModels(fn, selected ? [...new Set([...ids, id])] : ids.filter(value => value !== id))
}
function choiceOptions(fn) {
  const known = new Set(fn.options.map(item => item.id))
  const missing = (draft[fn.key]?.modelIds || []).filter(id => !known.has(id)).map(id => ({ id, label: id, eligible: false, routeReady: false, reason: '模型已删除，请取消勾选' }))
  return [...fn.options, ...missing]
}
const modelsExpanded = fn => expandedModels[fn.key] === true
const toggleModels = fn => { expandedModels[fn.key] = !modelsExpanded(fn) }
function selectedModelSummary(fn) {
  const labels = (draft[fn.key]?.modelIds || []).map(id => labelOf(fn, id))
  if (!labels.length) return '尚未选择模型'
  const summary = labels.slice(0, 2).join('、')
  return labels.length > 2 ? `${summary} +${labels.length - 2}` : summary
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    apply(await api.request('GET', '/api/admin/function-routes'))
  } catch (requestError) {
    error.value = String(requestError?.error || requestError?.message || '功能路由读取失败')
  } finally {
    loading.value = false
  }
}

async function put(fn, selection, successText) {
  saving.value = fn.key
  try {
    const result = await api.request('PUT', `/api/admin/function-routes/${encodeURIComponent(fn.key)}`, selection)
    // 只替换这一项，其余功能未保存的修改不受影响
    functions.value = functions.value.map(item => (item.key === fn.key ? result.function : item))
    draft[fn.key] = selectionOf(result.function)
    if (result.destinations) destinations.value = result.destinations
    expandedModels[fn.key] = false
    notice.value = { ok: true, text: successText }
  } catch (requestError) {
    notice.value = { ok: false, text: String(requestError?.error || requestError?.message || '保存失败') }
  } finally {
    saving.value = ''
  }
}

const save = fn => put(fn, draft[fn.key], `「${fn.label}」已保存 ${draft[fn.key].modelIds.length} 个可用模型`)
const clear = fn => put(fn, { modelIds: [], defaultModelId: '' }, `「${fn.label}」已恢复为默认配置`)
const changed = fn => JSON.stringify(draft[fn.key]) !== JSON.stringify(selectionOf(fn)) && (fn.key !== 'lalang-chat' || Boolean(draft[fn.key]?.modelIds.length))
const goWorkbench = () => router.push('/admin/resources/suppliers')

const usable = fn => fn.options.filter(item => item.eligible && item.routeReady)
const blocked = fn => fn.options.filter(item => !item.eligible || !item.routeReady).map(item => ({ ...item, reason: item.reason || '没有可用线路' }))
const labelOf = (fn, id) => fn.options.find(item => item.id === id)?.label || id || '—'
const destinationsOf = (fn, id) => fn.options.find(item => item.id === id)?.destinations || []

const SOURCE_LABELS = { configured: '已指定', default: '默认', fallback: '自动兜底', none: '未配置' }
const sourceLabel = fn => SOURCE_LABELS[fn.source] || fn.source
const sourceTone = fn => (fn.source === 'configured' ? 'ok' : fn.source === 'default' ? 'accent' : fn.source === 'fallback' ? 'warn' : 'bad')

function bindingText(binding = {}) {
  if (binding.mode === 'group') return `路由组：${binding.routeGroupLabel || binding.routeGroupId || '—'}（按顺序兜底）`
  return binding.channelModelId ? `直连：${binding.channelModelId}` : '直连'
}

const hasProblem = item => !item.active || !item.routeReady || !item.pricingConfigured || item.routes.some(route => route.state === 'skipped')
const problemCount = computed(() => destinations.value.filter(hasProblem).length)
const visibleDestinations = computed(() => destinations.value.filter(item => {
  if (onlyProblems.value && !hasProblem(item)) return false
  if (!query.value) return true
  return `${item.id} ${item.label}`.toLowerCase().includes(query.value.toLowerCase())
}))

onMounted(load)
</script>

<style scoped>
.fr { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.fr-intro { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.fr-intro h2 { margin: 0 0 4px; color: var(--c-text); font-size: 17px; font-weight: 800; }
.fr-intro p { margin: 0; max-width: 760px; color: var(--c-muted); font-size: 12.5px; line-height: 1.7; }

.fr-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; }
.fr-card { display: flex; flex-direction: column; gap: 12px; padding: 16px; border: 1px solid var(--c-border-soft); border-radius: var(--c-radius); background: var(--c-surface); }
.fr-card.is-error { border-color: var(--c-danger-line); }
.fr-card.is-warn { border-color: var(--c-warn-line); }
.fr-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.fr-card-head h3 { margin: 0; color: var(--c-text); font-size: 14px; font-weight: 700; }
.fr-card-head small { display: block; margin-top: 2px; color: var(--c-faint); font-size: 11px; }
.fr-desc { margin: 0; color: var(--c-muted); font-size: 12px; line-height: 1.7; }
.fr-muted { color: var(--c-faint); font-size: 11.5px; }
.fr-now { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1px solid var(--c-border-soft); border-radius: 10px; background: var(--c-surface-2); }
.fr-now b { color: var(--c-text); font-size: 13px; }
.fr-danger-text { color: var(--c-danger) !important; }
.fr-routes { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; color: var(--c-muted); font-size: 11.5px; }
.fr-routes li { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.fr-routes code { color: var(--c-text); font-family: var(--c-mono); font-size: 11px; }
.fr-warn { color: var(--c-warn); }
.fr-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--c-ok); box-shadow: 0 0 0 3px var(--c-ok-wash); transform: translateY(-1px); }
.fr-dot.skipped { background: var(--c-warn); box-shadow: 0 0 0 3px var(--c-warn-wash); }

.fr-field { display: flex; flex-direction: column; gap: 5px; color: var(--c-muted); font-size: 11px; font-weight: 600; }
.fr-model-field { min-width: 0; margin: 0; padding: 0; border: 0; }
.fr-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.fr-model-toggle { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 48px; padding: 8px 10px; border: 1px solid var(--c-border-soft); border-radius: 8px; background: var(--c-surface-2); color: var(--c-text); font: inherit; text-align: left; cursor: pointer; }
.fr-model-toggle:hover:not(:disabled) { border-color: var(--c-border); background: var(--c-surface-3); }
.fr-model-toggle:focus-visible { outline: 2px solid var(--c-accent-hi); outline-offset: 2px; }
.fr-model-toggle:disabled { opacity: .55; cursor: wait; }
.fr-model-toggle-copy { display: grid; gap: 2px; min-width: 0; }
.fr-model-toggle-copy b { font-size: 12px; font-weight: 650; }
.fr-model-toggle-copy small { overflow: hidden; color: var(--c-faint); font-size: 11px; font-weight: 400; text-overflow: ellipsis; white-space: nowrap; }
.fr-model-toggle-meta { display: inline-flex; flex: none; align-items: center; gap: 8px; color: var(--c-muted); font-size: 11px; white-space: nowrap; }
.fr-chevron { width: 7px; height: 7px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(45deg) translateY(-2px); transition: transform 160ms ease; }
.fr-chevron.expanded { transform: rotate(225deg) translate(-1px, -1px); }
.fr-model-panel { padding-top: 4px; }
.fr-model-tools { display: flex; justify-content: flex-end; gap: 8px; padding: 6px 0; }
.fr-model-list { display: grid; gap: 4px; max-height: 180px; overflow-y: auto; overscroll-behavior: contain; }
.fr-model-option { display: flex; align-items: center; gap: 9px; min-height: 44px; padding: 7px 9px; border: 1px solid transparent; border-radius: 7px; cursor: pointer; }
.fr-model-option:hover { background: var(--c-surface-2); }
.fr-model-option.selected { border-color: var(--c-accent-line); background: var(--c-accent-wash); }
.fr-model-option input { flex: none; width: 16px; height: 16px; margin: 0; accent-color: var(--c-accent); }
.fr-model-option > span { display: grid; gap: 2px; min-width: 0; }
.fr-model-option b { color: var(--c-text); font-size: 12px; overflow-wrap: anywhere; }
.fr-model-option small { color: var(--c-muted); font-size: 11px; }
.fr-model-option.blocked small { color: var(--c-warn); }
.fr-model-option:has(input:disabled) { opacity: .55; cursor: not-allowed; }
.fr-model-option:focus-within { outline: 2px solid var(--c-accent-hi); outline-offset: -2px; }
.fr-field select, .fr-dest-tools input[type='search'] { height: 34px; padding: 0 10px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface-2); color: var(--c-text); font: inherit; font-size: 12.5px; font-weight: 400; outline: none; }
.fr-field select:focus, .fr-dest-tools input:focus { border-color: var(--c-accent); }
.fr-hint { margin: 0; color: var(--c-faint); font-size: 11.5px; }
.fr-actions { display: flex; gap: 8px; margin-top: auto; }

.fr-dest { border: 1px solid var(--c-border-soft); border-radius: var(--c-radius); background: var(--c-surface); }
.fr-dest-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--c-border-soft); }
.fr-dest-head h3 { margin: 0; color: var(--c-text); font-size: 14px; font-weight: 700; }
.fr-dest-head small { display: block; max-width: 640px; margin-top: 2px; color: var(--c-faint); font-size: 11.5px; line-height: 1.6; }
.fr-dest-tools { display: flex; align-items: center; gap: 12px; }
.fr-check { display: flex; align-items: center; gap: 6px; color: var(--c-muted); font-size: 12px; white-space: nowrap; }
.fr-check input { accent-color: var(--c-accent); }
.fr-table-scroll { overflow-x: auto; }
.fr-table { width: 100%; min-width: 860px; border-collapse: collapse; font-size: 12.5px; }
.fr-table th { padding: 10px 12px; border-bottom: 1px solid var(--c-border); background: var(--c-surface-2); color: var(--c-muted); font-size: 10.5px; font-weight: 600; letter-spacing: .5px; text-align: left; white-space: nowrap; }
.fr-table td { padding: 10px 12px; border-bottom: 1px solid var(--c-border-soft); color: var(--c-text); vertical-align: top; }
.fr-table td b { display: block; }
.fr-table td .fr-tag { margin: 0 4px 4px 0; }
.fr-mono { display: block; color: var(--c-faint); font-family: var(--c-mono); font-size: 10.5px; }
.fr-empty { padding: 28px; color: var(--c-faint); text-align: center; }

.fr-tag { display: inline-flex; align-items: center; padding: 3px 9px; border: 1px solid var(--c-border); border-radius: 7px; background: var(--c-surface-2); color: var(--c-muted); font-size: 11px; font-weight: 600; white-space: nowrap; }
.fr-tag.ok { border-color: var(--c-ok-line); background: var(--c-ok-wash); color: var(--c-ok); }
.fr-tag.warn { border-color: var(--c-warn-line); background: var(--c-warn-wash); color: var(--c-warn); }
.fr-tag.bad { border-color: var(--c-danger-line); background: var(--c-danger-wash); color: var(--c-danger); }
.fr-tag.accent { border-color: var(--c-accent-line); background: var(--c-accent-wash); color: var(--c-accent-hi); }
.fr-banner { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 12px; border: 1px solid var(--c-border); border-left-width: 3px; border-radius: 8px; background: var(--c-surface-2); color: var(--c-muted); font-size: 11.5px; line-height: 1.6; }
.fr-banner.warn { border-color: var(--c-warn-line); border-left-color: var(--c-warn); color: var(--c-warn); }
.fr-banner.danger { border-color: var(--c-danger-line); border-left-color: var(--c-danger); color: var(--c-danger); }
.fr-btn { display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 14px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface-2); color: var(--c-text); font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.fr-btn:hover:not(:disabled) { background: var(--c-surface-3); }
.fr-btn:disabled { opacity: .42; cursor: not-allowed; }
.fr-btn.primary { border-color: var(--c-accent); background: var(--c-accent); color: var(--c-on-accent); }
.fr-btn.primary:hover:not(:disabled) { border-color: var(--c-accent-hi); background: var(--c-accent-hi); }
.fr-link { padding: 0 4px; border: 0; background: none; color: var(--c-accent-hi); font: inherit; font-size: inherit; cursor: pointer; }

@media (max-width: 480px) {
  .fr-model-toggle { align-items: flex-start; }
  .fr-model-toggle-copy small { max-width: 46vw; }
  .fr-model-toggle-meta { padding-top: 1px; }
}
</style>
