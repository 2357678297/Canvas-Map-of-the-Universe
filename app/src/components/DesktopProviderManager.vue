<template>
  <div class="pm">
    <header class="pm-head">
      <div>
        <h3>供应商</h3>
        <p>每个供应商对应一条上游接入：地址、协议、密钥，以及给路由用的类别与能力开关。密钥只保存在本机凭据库。</p>
      </div>
      <div class="pm-head-actions">
        <button type="button" :disabled="busy" @click="newProvider">＋ 新建供应商</button>
        <button type="button" :disabled="busy" @click="$emit('refresh')">重新载入</button>
      </div>
    </header>

    <p v-if="notice" class="pm-notice" role="status">{{ notice }}</p>
    <p v-if="error" class="pm-error" role="alert">{{ error }}</p>

    <!-- 平铺供应商表 -->
    <div class="pm-table-wrap">
      <table class="pm-table">
        <thead>
          <tr>
            <th scope="col">ID</th>
            <th scope="col">名称</th>
            <th scope="col">API 地址</th>
            <th scope="col">接口协议</th>
            <th scope="col">API Key</th>
            <th scope="col">模型类别</th>
            <th scope="col">思考等级</th>
            <th scope="col">文本</th>
            <th scope="col">图片</th>
            <th scope="col">高级</th>
            <th scope="col"><span class="pm-sr">操作</span></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.id"
            :class="{ on: form.id === row.id }"
            @click="load(row)"
          >
            <td class="pm-id" :title="row.id">{{ row.id }}</td>
            <td>{{ row.name }}</td>
            <td class="pm-url" :title="row.baseUrl">{{ row.baseUrl }}</td>
            <td>{{ protocolLabel(row.protocol) }}</td>
            <td>
              <span class="pm-pill" :class="row.hasKey ? 'ok' : 'warn'">{{ row.hasKey ? '已配置' : '未配置' }}</span>
            </td>
            <td>{{ categoryLabel(row.category) }}</td>
            <td>{{ thinkingLabel(row.thinkingLevel) }}</td>
            <td><span class="pm-flag" :class="{ off: !row.supportsText }">{{ row.supportsText ? '支持' : '关闭' }}</span></td>
            <td><span class="pm-flag" :class="{ off: !row.supportsImage }">{{ row.supportsImage ? '支持' : '关闭' }}</span></td>
            <td>
              <span class="pm-pill" :class="advancedKeys(row).length ? 'ok' : 'mute'">
                {{ advancedKeys(row).length ? advancedKeys(row).length + ' 项' : '默认' }}
              </span>
            </td>
            <td class="pm-row-actions">
              <button type="button" @click.stop="load(row)">编辑</button>
              <button type="button" class="danger" :disabled="busy" @click.stop="remove(row)">删除</button>
            </td>
          </tr>
          <tr v-if="!rows.length">
            <td colspan="11" class="pm-empty">还没有供应商。点「新建供应商」填地址和密钥即可。</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 编辑区 -->
    <form class="pm-form" @submit.prevent="save">
      <div class="pm-form-head">
        <strong>{{ isNew ? '新建供应商' : '编辑供应商' }}</strong>
        <code v-if="form.id">{{ form.id }}</code>
      </div>

      <div class="pm-grid">
        <label>名称
          <input v-model.trim="form.name" maxlength="100" placeholder="如 中转站 A / 本地 Ollama" required />
        </label>
        <label>接口协议
          <CustomSelect v-model="form.protocol" :options="protocolOptions" aria-label="接口协议" teleport-target=".studio-settings" />
        </label>
        <label class="pm-span2">API 地址
          <input v-model.trim="form.baseUrl" type="url" placeholder="https://api.example.com/v1" :readonly="Boolean(form.channelId)" required />
          <small v-if="form.channelId">在「渠道」中修改地址。</small>
        </label>
        <label class="pm-span2">API Key
          <input
            v-model="form.key"
            type="password"
            autocomplete="off"
            :placeholder="form.hasKey ? '已保存，留空沿用' : '本机免鉴权服务可留空'"
          />
        </label>
        <label>模型类别
          <CustomSelect v-model="form.category" :options="categoryOptions" aria-label="模型类别" teleport-target=".studio-settings" />
        </label>
        <label>思考等级
          <CustomSelect v-model="form.thinkingLevel" :options="thinkingOptions" aria-label="思考等级" teleport-target=".studio-settings" />
        </label>
      </div>
      <p class="pm-cat-hint">{{ categoryHint }}</p>

      <div class="pm-switches">
        <label class="pm-switch" :class="{ on: form.supportsText }">
          <input v-model="form.supportsText" type="checkbox" />
          <span>支持文本</span>
        </label>
        <label class="pm-switch" :class="{ on: form.supportsImage }">
          <input v-model="form.supportsImage" type="checkbox" />
          <span>支持图片</span>
        </label>
        <span class="pm-switch-hint">关掉后，路由不会再把这个供应商用于对应能力。</span>
      </div>

      <fieldset class="pm-advanced">
        <legend>高级 · JSON 结构</legend>
        <div class="pm-advanced-bar">
          <span>直接写结构化扩展字段（headers、限流、默认参数等），保存时校验 JSON。</span>
          <div class="pm-advanced-actions">
            <button type="button" @click="formatAdvanced">格式化</button>
            <button type="button" @click="resetAdvanced">清空</button>
          </div>
        </div>
        <textarea
          v-model="form.advancedText"
          class="pm-json"
          spellcheck="false"
          rows="8"
          aria-label="高级 JSON 配置"
          @blur="validateAdvanced"
        ></textarea>
        <p v-if="advancedError" class="pm-error" role="alert">{{ advancedError }}</p>
        <p v-else class="pm-advanced-ok">{{ advancedSummary }}</p>
      </fieldset>

      <div class="pm-actions">
        <button type="button" :disabled="busy" @click="resetForm">重置表单</button>
        <button type="submit" class="primary" :disabled="busy || Boolean(advancedError)">
          {{ busy ? '正在处理…' : isNew ? '创建供应商' : '保存供应商' }}
        </button>
      </div>
    </form>

    <!-- 隐藏的模型表：按类别区分主流模型，仅作参考，不写入连接配置 -->
    <section class="pm-catalog" aria-label="模型表">
      <header class="pm-catalog-head">
        <button type="button" class="pm-catalog-toggle" :aria-expanded="catalogOpen" @click="catalogOpen = !catalogOpen">
          {{ catalogOpen ? '收起模型表' : '展开模型表' }}
        </button>
        <span class="pm-catalog-note">按类别区分的参考表：判定「模型类别」用，点行可复制模型 ID</span>
      </header>
      <div v-if="catalogOpen" class="pm-catalog-body">
        <div class="pm-catalog-filters">
          <button
            v-for="item in categoryFilters"
            :key="item.id || 'all'"
            type="button"
            class="pm-filter"
            :class="{ on: catalogCategory === item.id }"
            @click="catalogCategory = item.id"
          >{{ item.label }}<em>{{ countFor(item.id) }}</em></button>
          <input v-model.trim="catalogQuery" class="pm-catalog-search" type="search" placeholder="搜索模型名或 ID" aria-label="搜索模型" />
        </div>
        <div v-for="group in catalogGroups" :key="group.family.id" class="pm-catalog-group">
          <h4>{{ group.family.label }} <small>{{ group.family.hint }}</small></h4>
          <table class="pm-table compact">
            <thead>
              <tr><th scope="col">模型</th><th scope="col">模型 ID</th><th scope="col">类别</th><th scope="col">备注</th></tr>
            </thead>
            <tbody>
              <tr v-for="model in group.models" :key="model.id" @click="copyModel(model.id)">
                <td>{{ model.label }}</td>
                <td class="pm-id" :title="model.id">{{ model.id }}</td>
                <td>
                  <span v-for="cat in model.categories" :key="cat" class="pm-chip">{{ categoryLabel(cat) }}</span>
                </td>
                <td>{{ model.note || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!catalogGroups.length" class="pm-empty">没有匹配的模型</p>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { studioRequest } from '../utils/desktopStudio.js'
import CustomSelect from './CustomSelect.vue'
import { MODEL_CATEGORIES, countByCategory, groupByFamily, modelsOfCategory } from '../data/modelCatalog.js'

const props = defineProps({
  connections: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['refresh', 'changed'])

const protocolOptions = [
  { value: 'openai', label: 'OpenAI 兼容' },
  { value: 'anthropic', label: 'Anthropic 原生' },
  { value: 'gemini', label: 'Gemini 原生' },
]
const categoryOptions = [
  { value: 'text', label: '文本' },
  { value: 'multimodal', label: '多模态' },
  { value: 'image', label: '图像生成' },
  { value: 'video', label: '视频生成' },
]
const thinkingOptions = [
  { value: 'off', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
]

const notice = ref('')
const error = ref('')
const localBusy = ref(false)
const advancedError = ref('')
const advancedSummary = ref('')

const blank = () => ({
  id: '',
  channelId: '',
  name: '',
  baseUrl: '',
  protocol: 'openai',
  key: '',
  hasKey: false,
  category: 'text',
  thinkingLevel: 'off',
  supportsText: true,
  supportsImage: true,
  advancedText: '{}',
})
const form = reactive(blank())

const rows = computed(() => props.connections || [])
const isNew = computed(() => !form.id)
const busy = computed(() => props.busy || localBusy.value)

/* ── 模型表（隐藏参考表）：按类别过滤，用于判定「模型类别」 ── */
const catalogOpen = ref(false)
const catalogCategory = ref('')
const catalogQuery = ref('')
const categoryFilters = [{ id: '', label: '全部' }, ...MODEL_CATEGORIES]

function countFor(categoryId) {
  return modelsOfCategory(categoryId, form.protocol).length
}

const categoryHint = computed(() => {
  const list = modelsOfCategory(form.category, form.protocol)
  const sample = list.slice(0, 4).map(model => model.id).join('、')
  return `${categoryLabel(form.category)}：当前协议下 ${list.length} 个模型${sample ? '，如 ' + sample : ''}`
})

const catalogGroups = computed(() => {
  const query = catalogQuery.value.toLowerCase()
  const base = modelsOfCategory(catalogCategory.value || '', form.protocol)
  const filtered = query
    ? base.filter(model => `${model.label} ${model.id} ${model.family}`.toLowerCase().includes(query))
    : base
  return groupByFamily(filtered)
})

async function copyModel(id) {
  try {
    await navigator.clipboard.writeText(id)
    notice.value = `已复制模型 ID：${id}`
  } catch {
    notice.value = `模型 ID：${id}`
  }
}

// 切类别时，模型表跟着切到对应类别（保持“看到的就是这一类”）
watch(() => form.category, value => {
  if (catalogOpen.value) catalogCategory.value = value
})

function protocolLabel(value) {
  return protocolOptions.find(item => item.value === value)?.label || value || '—'
}
function categoryLabel(value) {
  return categoryOptions.find(item => item.value === value)?.label || '文本'
}
function thinkingLabel(value) {
  return thinkingOptions.find(item => item.value === value)?.label || '关闭'
}
function advancedKeys(row) {
  const advanced = row?.advanced
  return advanced && typeof advanced === 'object' ? Object.keys(advanced) : []
}

function prettyAdvanced(value) {
  if (!value || typeof value !== 'object' || !Object.keys(value).length) return '{}'
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return '{}'
  }
}

function load(row) {
  Object.assign(form, {
    id: row.id,
    channelId: row.channelId || '',
    name: row.name || '',
    baseUrl: row.baseUrl || '',
    protocol: row.protocol || 'openai',
    key: '',
    hasKey: Boolean(row.hasKey),
    category: row.category || 'text',
    thinkingLevel: row.thinkingLevel || 'off',
    supportsText: row.supportsText !== false,
    supportsImage: row.supportsImage !== false,
    advancedText: prettyAdvanced(row.advanced),
  })
  validateAdvanced()
  notice.value = ''
  error.value = ''
}

function resetForm() {
  Object.assign(form, blank())
  advancedError.value = ''
  advancedSummary.value = ''
  notice.value = ''
  error.value = ''
}

function newProvider() {
  resetForm()
  form.name = '新供应商'
  notice.value = ''
}

function parseAdvanced() {
  const raw = String(form.advancedText || '').trim()
  if (!raw) return {}
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (cause) {
    throw new Error('JSON 语法错误：' + (cause?.message || '无法解析'))
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('高级配置必须是 JSON 对象（{ ... }）')
  if (JSON.stringify(parsed).length > 20000) throw new Error('高级配置过大（上限 20KB）')
  return parsed
}

function validateAdvanced() {
  try {
    const parsed = parseAdvanced()
    advancedError.value = ''
    const keys = Object.keys(parsed)
    advancedSummary.value = keys.length ? `已填写 ${keys.length} 项：${keys.slice(0, 6).join('、')}${keys.length > 6 ? '…' : ''}` : '未填写扩展字段（使用默认）'
    return parsed
  } catch (cause) {
    advancedError.value = cause.message
    advancedSummary.value = ''
    return null
  }
}

function formatAdvanced() {
  try {
    form.advancedText = JSON.stringify(parseAdvanced(), null, 2)
    validateAdvanced()
  } catch (cause) {
    advancedError.value = cause.message
  }
}

function resetAdvanced() {
  form.advancedText = '{}'
  validateAdvanced()
}

async function save() {
  const advanced = validateAdvanced()
  if (advanced === null) return
  localBusy.value = true
  error.value = ''
  notice.value = ''
  try {
    const id = form.id || `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    const payload = {
      name: form.name,
      baseUrl: form.baseUrl,
      ...(form.channelId ? { channelId: form.channelId } : {}),
      protocol: form.protocol,
      category: form.category,
      thinkingLevel: form.thinkingLevel,
      supportsText: form.supportsText,
      supportsImage: form.supportsImage,
      advanced,
    }
    if (form.key.trim()) payload.key = form.key.trim()
    const result = await studioRequest('connections/' + id, 'PUT', payload)
    form.id = result?.connection?.id || id
    form.channelId = result?.connection?.channelId || ''
    form.key = ''
    form.hasKey = Boolean(result?.connection?.hasKey)
    notice.value = isNew.value ? '供应商已创建。' : '供应商已保存。'
    emit('changed')
    emit('refresh')
  } catch (cause) {
    error.value = cause?.message || '保存失败'
  } finally {
    localBusy.value = false
  }
}

async function remove(row) {
  if (!window.confirm(`删除供应商「${row.name || row.id}」？已用它配置的模型会从路由候选中移除。`)) return
  localBusy.value = true
  error.value = ''
  try {
    await studioRequest('connections/' + row.id, 'DELETE')
    if (form.id === row.id) resetForm()
    notice.value = '已删除供应商。'
    emit('changed')
    emit('refresh')
  } catch (cause) {
    error.value = cause?.message || '删除失败'
  } finally {
    localBusy.value = false
  }
}

watch(() => props.connections, list => {
  if (!form.id) return
  const row = (list || []).find(item => item.id === form.id)
  if (row) load(row)
}, { deep: false })
</script>

<style scoped>
.pm { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.pm-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.pm-head h3 { margin: 0; font-size: 16px; }
.pm-head p { margin: 4px 0 0; color: var(--muted); font-size: 12px; line-height: 1.6; max-width: 52ch; }
.pm-head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.pm-notice { margin: 0; padding: 6px 10px; border-radius: 7px; font-size: 12px; color: var(--ink); background: color-mix(in srgb, var(--accent) 14%, transparent); }
.pm-error { margin: 0; padding: 6px 10px; border-radius: 7px; font-size: 12px; color: #ffb5ac; background: rgba(220, 80, 80, .14); }

.pm-table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 10px; }
.pm-table { width: 100%; border-collapse: collapse; font-size: 12px; min-width: 940px; }
.pm-table th, .pm-table td { padding: 8px 10px; text-align: left; border-bottom: 1px solid color-mix(in srgb, var(--line) 55%, transparent); vertical-align: middle; }
.pm-table th { position: sticky; top: 0; background: var(--panel); color: var(--muted); font-weight: 650; font-size: 11px; white-space: nowrap; }
.pm-table tbody tr { cursor: pointer; }
.pm-table tbody tr:hover { background: color-mix(in srgb, var(--ink) 5%, transparent); }
.pm-table tbody tr.on { background: color-mix(in srgb, var(--accent) 14%, transparent); }
.pm-table tbody tr:last-child td { border-bottom: 0; }
.pm-id { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11px; color: var(--muted); max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pm-url { max-width: 230px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pm-empty { text-align: center; color: var(--muted); padding: 18px 10px; }
.pm-pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11px; font-weight: 650; white-space: nowrap; }
.pm-pill.ok { color: #8ff0c0; background: rgba(60, 190, 130, .16); }
.pm-pill.warn { color: #ffd479; background: rgba(230, 170, 60, .16); }
.pm-pill.mute { color: var(--muted); background: color-mix(in srgb, var(--ink) 8%, transparent); }
.pm-flag { font-size: 12px; color: var(--ink); }
.pm-flag.off { color: var(--muted); text-decoration: line-through; }
.pm-row-actions { white-space: nowrap; text-align: right; }
.pm-row-actions button { min-height: 0; height: 26px; padding: 0 8px; font-size: 11px; }
.pm-row-actions button.danger { color: #ffb5ac; border-color: rgba(220, 80, 80, .5); }
.pm-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }

.pm-form { display: grid; gap: 12px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; }
.pm-form-head { display: flex; align-items: center; gap: 10px; }
.pm-form-head code { font-size: 11px; color: var(--muted); }
.pm-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.pm-grid label { display: grid; gap: 5px; }
.pm-span2 { grid-column: 1 / -1; }
.pm-switches { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.pm-switch { display: inline-flex; align-items: center; gap: 7px; min-height: 34px; padding: 0 12px; border: 1px solid var(--line); border-radius: 999px; background: var(--panel); cursor: pointer; font-size: 12px; }
.pm-switch input { min-height: 0; width: 16px; height: 16px; margin: 0; padding: 0; }
.pm-switch.on { border-color: var(--accent); color: var(--ink); background: color-mix(in srgb, var(--accent) 16%, var(--panel)); }
.pm-switch-hint { color: var(--muted); font-size: 11px; }

.pm-advanced { display: grid; gap: 8px; margin: 0; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; }
.pm-advanced legend { padding: 0 6px; color: var(--muted); font-size: 12px; }
.pm-advanced-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; color: var(--muted); font-size: 11px; }
.pm-advanced-actions { display: flex; gap: 6px; }
.pm-advanced-actions button { min-height: 0; height: 26px; padding: 0 10px; font-size: 11px; }
.pm-json { width: 100%; min-height: 140px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: color-mix(in srgb, var(--ink) 6%, var(--panel)); color: var(--ink); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; line-height: 1.55; resize: vertical; box-sizing: border-box; }
.pm-json:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.pm-advanced-ok { margin: 0; color: var(--muted); font-size: 11px; }
.pm-actions { display: flex; justify-content: flex-end; gap: 8px; }
.pm-actions .primary { background: #2452ac; border-color: #5282d7; color: #fff; font-weight: 600; }

.pm-cat-hint { margin: 0; color: var(--muted); font-size: 11px; }

/* 模型表（默认收起） */
.pm-catalog { border: 1px solid var(--line); border-radius: 10px; }
.pm-catalog-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 12px; }
.pm-catalog-toggle { min-height: 0; height: 28px; padding: 0 12px; font-size: 12px; }
.pm-catalog-note { color: var(--muted); font-size: 11px; }
.pm-catalog-body { display: grid; gap: 10px; padding: 0 12px 12px; }
.pm-catalog-filters { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.pm-filter { min-height: 0; height: 28px; padding: 0 11px; border-radius: 999px; font-size: 12px; }
.pm-filter em { margin-left: 5px; font-style: normal; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.pm-filter.on { border-color: var(--accent); color: var(--ink); background: color-mix(in srgb, var(--accent) 18%, var(--panel)); }
.pm-catalog-search { flex: 1; min-width: 180px; height: 28px; font-size: 12px; }
.pm-catalog-group h4 { margin: 4px 0 6px; font-size: 12px; }
.pm-catalog-group h4 small { margin-left: 6px; color: var(--muted); font-weight: 400; font-size: 11px; }
.pm-table.compact { min-width: 0; }
.pm-table.compact th, .pm-table.compact td { padding: 6px 9px; font-size: 11.5px; }
.pm-table.compact tbody tr { cursor: copy; }
.pm-chip { display: inline-block; margin: 1px 4px 1px 0; padding: 1px 7px; border-radius: 999px; font-size: 10.5px; color: var(--muted); background: color-mix(in srgb, var(--ink) 9%, transparent); white-space: nowrap; }

@media (max-width: 760px) {
  .pm-grid { grid-template-columns: 1fr; }
}
</style>
