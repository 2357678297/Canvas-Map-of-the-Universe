<template>
  <div class="pte-wrap">
    <div class="pte-head">
      <strong>请求 / 响应模板 <small>sub2api 式字段映射</small></strong>
      <div class="pte-mode" role="group" aria-label="编辑模式">
        <button type="button" :class="{ on: mode === 'rows' }" @click="switchMode('rows')">可视化</button>
        <button type="button" :class="{ on: mode === 'json' }" @click="switchMode('json')">JSON</button>
      </div>
    </div>

    <div class="pte-inherit" v-if="inherit">
      <div class="pte-inherit-head">
        <span class="pte-inherit-badge">继承供应商协议</span>
        <span>该模型不写自己的模板，实际请求按「供应商渠道协议 + 模型端口」执行：</span>
        <button type="button" class="pte-mini" @click="makeIndependent">改为协议覆盖</button>
      </div>
      <div class="pte-inherit-grid">
        <div><span>请求</span><code>{{ baseRequestTemplate?.path || '/v1/chat/completions' }}</code></div>
        <div><span>Body</span><code>{{ baseBodyMark }}</code></div>
        <div><span>响应提取</span><code>{{ baseResponseTemplate?.content?.path || 'choices.0.message.content' }}</code></div>
      </div>
    </div>

    <div class="pte-note">
      规则：JSON 是规范源，表单是它的投影。任一时刻只有一种编辑模式生效；切到 JSON 编辑时表单锁定（避免互相覆盖），
      解析成功的 JSON 会自动回填表单；往返稳定（相同 JSON 解析再编译结果不变），表单表达不了的复杂结构在 JSON 模式里编辑。
    </div>

    <template v-if="mode === 'rows'">
      <fieldset class="pte-fieldset">
        <legend>请求 requestTemplate</legend>
        <div class="pte-grid2">
          <label class="pte-full"><span>请求路径</span>
            <div class="pte-path-row">
              <input v-model="rows.path" list="pte-path-presets" placeholder="/v1/chat/completions" spellcheck="false" />
              <select :value="pathPresetValue" title="常用端口" @change="applyPathPreset($event.target.value)">
                <option value="">常用端口…</option>
                <option v-for="item in PATH_PRESETS" :key="item.value" :value="item.value">{{ item.label }}</option>
              </select>
            </div>
            <datalist id="pte-path-presets">
              <option v-for="item in PATH_PRESETS" :key="item.value" :value="item.value"></option>
            </datalist>
          </label>
          <label class="pte-full"><span>请求方法</span>
            <select v-model="rows.method"><option value="POST">POST</option><option value="GET">GET</option></select>
          </label>
        </div>
        <div class="pte-subhead">
          <span>Body 字段映射 <small>值支持 $引用统一字段 / {{ interpMark }} 插值 / JSON 字面量</small></span>
          <button type="button" class="pte-mini" @click="addBodyRow">＋ 添行</button>
        </div>
        <div class="pte-rows">
          <div v-for="(row, index) in rows.body" :key="index" class="pte-row">
            <input v-model="row.key" placeholder="上游字段名（如 messages）" spellcheck="false" />
            <select v-model="row.kind" title="取值方式">
              <option value="ref">$引用</option>
              <option value="interp">{{ interpMark }} 插值</option>
              <option value="static">静态</option>
            </select>
            <input v-model="row.value" class="pte-row-value" :placeholder="refPlaceholder(row.kind)" spellcheck="false" />
            <button type="button" class="pte-mini danger" title="删除该行" @click="rows.body.splice(index, 1)">✕</button>
          </div>
          <div v-if="!rows.body.length" class="pte-empty">尚未配置 Body 字段。默认走 <code>{{ defaultBodyMark }}</code>，可直接添行覆盖。</div>
        </div>
        <label class="pte-full pte-check"><input v-model="rows.stream" type="checkbox" /> <span>stream（默认 true）</span></label>
      </fieldset>

      <fieldset class="pte-fieldset">
        <legend>响应 responseTemplate</legend>
        <div class="pte-grid2">
          <label class="pte-full"><span>内容提取路径 content.path</span><input v-model="rows.resContentPath" placeholder="choices.0.message.content" spellcheck="false" /></label>
          <label class="pte-full"><span>流式路径 sse.contentPath</span><input v-model="rows.sseContentPath" placeholder="choices.0.delta.content" spellcheck="false" /></label>
          <label class="pte-full"><span>流式结束标记 sse.doneMarker</span><input v-model="rows.sseDoneMarker" placeholder="[DONE]" spellcheck="false" /></label>
          <label class="pte-full"><span>错误提取 error.path</span><input v-model="rows.errorPath" placeholder="error.message" spellcheck="false" /></label>
        </div>
        <div class="pte-subhead"><span>值引用白名单</span></div>
        <div class="pte-refs"><code v-for="ref in REFS" :key="ref">${{ ref }}</code></div>
      </fieldset>
    </template>

    <template v-else>
      <fieldset class="pte-fieldset">
        <legend>requestTemplate</legend>
        <textarea v-model="json.request" class="pte-json" rows="8" spellcheck="false" :placeholder="JSON.stringify({ path: '/v1/chat/completions', body: { model: '$model', messages: '$messages' } }, null, 2)" />
      </fieldset>
      <fieldset class="pte-fieldset">
        <legend>responseTemplate</legend>
        <textarea v-model="json.response" class="pte-json" rows="6" spellcheck="false" :placeholder="JSON.stringify({ content: { path: 'choices.0.message.content' }, sse: { contentPath: 'choices.0.delta.content', doneMarker: '[DONE]' }, error: { path: 'error.message' } }, null, 2)" />
      </fieldset>
      <div v-if="jsonError" class="pte-json-error">{{ jsonError }}</div>
      <div class="pte-subhead"><span>解析成功后切回可视化即同步。</span></div>
    </template>

    <div v-if="!inherit" class="pte-actions">
      <button type="button" class="pte-mini" @click="restoreInherit">恢复继承供应商协议</button>
    </div>
  </div>
</template>

<script setup>
import { ref, watch, computed } from 'vue'
import {
  TEMPLATE_REFS,
  templateToRows,
  rowsToTemplates,
} from '../../../../shared/protocol-template-sync.js'
import { PATH_PRESETS } from '../../../../shared/protocol-endpoints.js'

/**
 * 表达式 ↔ 可视化表单 同步规则（canonical-first）— 唯一实现位于
 * ../../../../shared/protocol-template-sync.js（前端编辑器与后端校验共用）。
 * 本组件只做模式切换/emit 桥接：props(规范源) → templateToRows 投影，
 * 用户编辑 → rowsToTemplates 编译 → emit（签名去重防回环）。
 *
 * 协议来源：
 *   · inherit=true  —— 模型没有自己的模板：只读展示「供应商协议 + 模型端口」的实际效果，
 *                     不 emit；管理员点「改为协议覆盖」才把它变成模型自己的模板。
 *   · inherit=false —— 模型自定义了完整模板（协议覆盖），表单可编辑并 emit。
 */
const REFS = TEMPLATE_REFS
const interpMark = '{{ name }}'
const defaultBodyMark = '{"model":"$model","messages":"$messages"}'

// 常用端口预设：选中后同时写入请求方法；响应路径仍为聊天默认值时一并补齐
const CHAT_RESPONSE_DEFAULTS = { contentPath: 'choices.0.message.content', sseContentPath: 'choices.0.delta.content', errorPath: 'error.message' }

const props = defineProps({
  requestTemplate: { type: Object, default: null },
  responseTemplate: { type: Object, default: null },
  // 供应商协议 + 模型端口覆盖后的实际模板（仅用于继承态预览）
  baseRequestTemplate: { type: Object, default: null },
  baseResponseTemplate: { type: Object, default: null },
  inherit: { type: Boolean, default: true },
})
const emit = defineEmits(['update:requestTemplate', 'update:responseTemplate'])

const mode = ref('rows')
const jsonError = ref('')

const displayRequest = computed(() => (props.inherit ? props.baseRequestTemplate : props.requestTemplate))
const displayResponse = computed(() => (props.inherit ? props.baseResponseTemplate : props.responseTemplate))
const baseBodyMark = computed(() => {
  const body = props.baseRequestTemplate?.body
  return body && Object.keys(body).length ? JSON.stringify(body) : defaultBodyMark
})

const rows = ref(templateToRows(displayRequest.value, displayResponse.value))
const json = ref({ request: '', response: '' })

/* ---------- 导入：共享模块（规范源 → rows 投影） ---------- */
function importFromTemplates(req, res) {
  importing = true
  rows.value = templateToRows(req, res)
  syncJsonFromRows()
  importing = false
}

/* ---------- 编译：共享模块（rows → JSON） ---------- */
function compileRowsToTemplates() {
  return rowsToTemplates(rows.value)
}

/* ---------- 双向桥 ---------- */
function syncJsonFromRows() {
  const { requestTemplate, responseTemplate } = compileRowsToTemplates()
  const wasImporting = importing
  importing = true
  json.value.request = JSON.stringify(requestTemplate, null, 2)
  json.value.response = JSON.stringify(responseTemplate, null, 2)
  importing = wasImporting
}
function tryParseJson(text, label) {
  try {
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} 必须是 JSON 对象`)
    return parsed
  } catch (error) {
    jsonError.value = `${label}: ${error.message}`
    return null
  }
}

/* ---------- 同步核心：单向流 + 签名去重（防重入循环） ----------
 * 数据流只有一个方向：props(规范源) → rows/json 投影 → emit 回父级。
 * 所有 emit 都经过签名比对：相同模板不重复 emit，父级 set 回来触发 prop watch 时
 * 因签名相同直接跳过，天然无循环。
 * 程序化导入（props 变化/切换继承态）期间不 emit：避免只读预览被误当成协议覆盖。
 * 模式切换契约：
 *   - rows → json：把当前 rows 编译结果同步进 json 区（json 从表单推导）
 *   - json → rows：解析 json；成功则以 JSON 为权威回填 rows，失败则停留 json 模式并提示
 */
let lastEmittedSignature = ''
let importing = false
function signatureOf(req, res) {
  return JSON.stringify({ r: req, s: res })
}
function emitIfChanged(req, res) {
  const signature = signatureOf(req, res)
  if (signature === lastEmittedSignature) return
  lastEmittedSignature = signature
  emit('update:requestTemplate', req)
  emit('update:responseTemplate', res)
}
function emitTemplatesFromRows() {
  const { requestTemplate, responseTemplate } = compileRowsToTemplates()
  emitIfChanged(requestTemplate, responseTemplate)
}
function emitTemplatesFromJson() {
  // JSON 模式：只发射解析成功的结果；不完整/非法时保持 lastEmittedSignature 不变（父级仍持有上次合法值）
  const req = tryParseJson(json.value.request, 'requestTemplate')
  const res = tryParseJson(json.value.response, 'responseTemplate')
  if (req && res) emitIfChanged(req, res)
}

// props（规范源）变化 → 重新投影到 rows（不直接 emit）
watch([displayRequest, displayResponse], ([req, res]) => importFromTemplates(req, res), { deep: true })

// 用户编辑（rows 或 json）→ 编译 → emit（签名去重，天然无回环；导入期间跳过）
watch(rows, () => {
  if (importing || mode.value !== 'rows') return
  syncJsonFromRows()
  emitTemplatesFromRows()
}, { deep: true, flush: 'sync' })
watch(json, () => {
  if (importing || mode.value !== 'json') return
  emitTemplatesFromJson()
}, { deep: true, flush: 'sync' })

syncJsonFromRows()

function switchMode(next) {
  if (next === mode.value) return
  if (next === 'json') {
    // 进入 JSON 前把当前表单快照同步进去
    syncJsonFromRows()
    jsonError.value = ''
  } else {
    // 切回可视化：JSON 是权威，解析成功才回填
    const req = tryParseJson(json.value.request, 'requestTemplate')
    const res = tryParseJson(json.value.response, 'responseTemplate')
    if (!req || !res) {
      // 解析失败：停留 JSON 模式并保留错误提示，绝不破坏表单
      return
    }
    importFromTemplates({ requestTemplate: req }, { responseTemplate: res })
    jsonError.value = ''
  }
  mode.value = next
}

const compiled = computed(() => {
  if (mode.value === 'json') {
    const req = tryParseJson(json.value.request, 'requestTemplate')
    const res = tryParseJson(json.value.response, 'responseTemplate')
    const valid = Boolean(req && res && !jsonError.value)
    return { requestTemplate: req || null, responseTemplate: res || null, valid }
  }
  return { ...compileRowsToTemplates(), valid: true }
})

function refPlaceholder(kind) {
  if (kind === 'ref') return '$model · $messages · $maxTokens · $stream · $temperature · $prompt · $size · $aspectRatio · $resolution · $duration · $extra.xxx'
  if (kind === 'interp') return '{{ model }} 或 {{ extra.foo }}'
  return '字面量：字符串 / 123 / true / {"a":1}'
}
function addBodyRow() { rows.value.body.push({ key: '', kind: 'ref', value: '' }) }

const pathPresetValue = computed(() => (PATH_PRESETS.some(item => item.value === rows.value.path) ? rows.value.path : ''))

function applyPathPreset(value) {
  const preset = PATH_PRESETS.find(item => item.value === value)
  if (!preset) return
  rows.value.path = preset.value
  if (preset.method) rows.value.method = preset.method
  const response = preset.response
  if (!response) return
  if (response.contentPath && (!rows.value.resContentPath || rows.value.resContentPath === CHAT_RESPONSE_DEFAULTS.contentPath)) rows.value.resContentPath = response.contentPath
  if (response.sseContentPath && (!rows.value.sseContentPath || rows.value.sseContentPath === CHAT_RESPONSE_DEFAULTS.sseContentPath)) rows.value.sseContentPath = response.sseContentPath
}

/* ---------- 协议覆盖 / 继承供应商协议 切换 ---------- */
function makeIndependent() {
  const request = props.baseRequestTemplate || { path: '/v1/chat/completions', body: { model: '$model', messages: '$messages' } }
  const response = props.baseResponseTemplate || {}
  importFromTemplates(request, response)
  emitIfChanged(request, response)
}

function restoreInherit() {
  lastEmittedSignature = ''
  emit('update:requestTemplate', null)
  emit('update:responseTemplate', null)
}

defineExpose({ getTemplates: () => compiled.value })
</script>

<style scoped>
.pte-wrap{display:flex;flex-direction:column;gap:12px;margin-top:12px;padding:14px;border:1px solid var(--c-border-soft);border-radius:10px;background:var(--c-surface)}
.pte-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.pte-head strong{font-size:13px;color:var(--c-text);font-weight:700}
.pte-head small{font-size:11px;color:var(--c-muted);font-weight:400;margin-left:6px}
.pte-mode{display:flex;gap:4px;background:var(--c-surface-3);padding:2px;border-radius:8px}
.pte-mode button{height:26px;padding:0 12px;border-radius:6px;border:none;background:transparent;color:var(--c-muted);font-size:12px;font-weight:600;cursor:pointer;transition:all .15s ease}
.pte-mode button.on{background:var(--c-surface);color:var(--c-accent-hi);box-shadow:0 1px 2px rgba(0,0,0,0.06)}
.pte-inherit{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--c-accent-line);border-radius:8px;background:var(--c-accent-wash)}
.pte-inherit-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--c-accent-hi)}
.pte-inherit-badge{flex:0 0 auto;padding:2px 8px;border-radius:999px;background:var(--c-accent);color:#fff;font-size:10.5px;font-weight:700}
.pte-inherit-head button{margin-left:auto}
.pte-inherit-grid{display:grid;gap:5px;font-size:11px;color:var(--c-text)}
.pte-inherit-grid > div{display:flex;gap:8px;align-items:baseline}
.pte-inherit-grid span{flex:0 0 56px;color:var(--c-muted);font-weight:700}
.pte-inherit-grid code{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:var(--c-text);background:var(--c-surface);border:1px solid var(--c-accent-line);border-radius:5px;padding:2px 6px;overflow-wrap:anywhere}
.pte-note{font-size:11px;line-height:1.6;color:var(--c-muted);background:var(--c-surface);padding:8px 12px;border-radius:6px;border:1px solid var(--c-border-soft)}
.pte-fieldset{margin:0;padding:12px 14px;border:1px solid var(--c-border-soft);border-radius:8px;background:var(--c-surface);display:flex;flex-direction:column;gap:10px}
.pte-fieldset legend{font-size:12px;font-weight:700;color:var(--c-text);padding:0 6px}
.pte-hint{font-size:11px;line-height:1.5;color:var(--c-accent-hi);background:var(--c-accent-wash);border:1px solid var(--c-accent-line);border-radius:6px;padding:6px 9px}
.pte-grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.pte-full{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--c-muted);font-weight:600}
.pte-full input,.pte-full select{height:34px;padding:0 10px;border-radius:6px;border:1px solid var(--c-border);background:var(--c-surface);color:var(--c-text);font-size:12.5px;outline:none}
.pte-full input:focus,.pte-full select:focus{border-color:var(--c-accent);box-shadow:0 0 0 2px rgba(37,99,235,0.12)}
.pte-full.pte-check{flex-direction:row;align-items:center;gap:6px;font-size:12px;font-weight:500;color:var(--c-text)}
.pte-path-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(130px,auto);gap:8px;align-items:center}
.pte-path-row select{min-width:130px}
.pte-subhead{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;font-weight:700;color:var(--c-text);margin-top:4px}
.pte-subhead small{font-size:11px;color:var(--c-muted);font-weight:400}
.pte-mini{height:24px;padding:0 10px;border-radius:6px;border:1px solid rgba(37,99,235,0.3);background:rgba(37,99,235,0.06);color:var(--c-accent-hi);font-size:11.5px;font-weight:600;cursor:pointer}
.pte-mini:hover{background:rgba(37,99,235,0.12)}
.pte-mini.danger{border-color:rgba(239,68,68,0.3);background:rgba(239,68,68,0.06);color:var(--c-danger)}
.pte-mini.danger:hover{background:rgba(239,68,68,0.12)}
.pte-rows{display:flex;flex-direction:column;gap:6px}
.pte-row{display:grid;grid-template-columns:minmax(90px,1.1fr) 90px minmax(140px,2fr) 28px;gap:6px;align-items:center}
.pte-row input,.pte-row select{height:30px;padding:0 8px;border-radius:6px;border:1px solid var(--c-border);background:var(--c-surface);color:var(--c-text);font-size:12px;outline:none}
.pte-row input:focus,.pte-row select:focus{border-color:var(--c-accent);box-shadow:0 0 0 2px rgba(37,99,235,0.12)}
.pte-row .pte-row-value{font-family:ui-monospace,Consolas,monospace}
.pte-row ::placeholder{color:var(--c-faint)}
.pte-empty{font-size:11.5px;color:var(--c-muted);padding:8px 4px}
.pte-empty code{color:var(--c-accent-hi);background:var(--c-surface-2);padding:1px 4px;border-radius:4px}
.pte-refs{display:flex;flex-wrap:wrap;gap:5px}
.pte-refs code{font-size:10.5px;color:var(--c-accent-hi);background:var(--c-accent-wash);border:1px solid var(--c-accent-line);padding:2px 7px;border-radius:5px;font-family:ui-monospace,Consolas,monospace}
.pte-json{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid var(--c-border);background:var(--c-surface);color:var(--c-text);font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.5;resize:vertical;outline:none}
.pte-json:focus{border-color:var(--c-accent);box-shadow:0 0 0 3px rgba(37,99,235,0.1)}
.pte-json-error{font-size:11.5px;color:var(--c-danger);padding:4px 6px;background:var(--c-danger-wash);border-radius:6px;border:1px solid var(--c-danger-line)}
.pte-actions{display:flex;justify-content:flex-end}
</style>
