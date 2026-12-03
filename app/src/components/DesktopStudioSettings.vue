<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { studioRequest } from '../utils/desktopStudio.js'

const props = defineProps({ projectId: String, theme: String, beforeSync: Function })
const emit = defineEmits(['close', 'changed', 'project-changed'])

const featureLabels = {
  agent: '浪浪对话', vision: '看图与图片描述', 'text-to-image': '文生图', 'image-to-image': '整图编辑',
  'masked-edit': '局部编辑', 'image-compose': '多图融合', 'text-to-video': '文生视频',
  'image-to-video': '图生视频', 'reference-to-video': '参考媒体生视频',
}
const adapters = {
  openai: {
    chat_completions: ['Chat Completions', 'agent', 'vision'],
    responses: ['Responses', 'agent', 'vision'],
    'openai-images': ['Images', 'text-to-image', 'image-to-image', 'masked-edit', 'image-compose'],
    'openai-chat': ['兼容聊天端点生图', 'text-to-image', 'image-to-image', 'image-compose'],
    'openai-videos': ['Videos', 'text-to-video', 'image-to-video'],
  },
  anthropic: { messages: ['Messages', 'agent', 'vision'] },
  gemini: {
    generate_content: ['Gemini 原生 · 对话', 'agent', 'vision'],
    'gemini-image': ['Gemini 原生 · 图片', 'text-to-image', 'image-to-image', 'image-compose'],
    'gemini-video': ['Gemini 原生 · 视频', 'text-to-video', 'image-to-video', 'reference-to-video'],
  },
}
const tabs = { connections: '服务连接', routes: '功能路由', platform: '平台与同步' }
const section = ref('connections')
const dialog = ref(null)
const busy = ref(false)
const notice = ref('')
const error = ref('')
const connections = ref([])
const routes = ref({})
const savedModels = ref([])
const platform = ref(null)
const pending = ref(null)
const cloudProjects = ref([])
const syncState = ref(null)
const available = ref([])
const feature = ref('agent')
const selected = ref([])
const defaultId = ref('')
const connection = ref(blank())
const modelsDatalistId = 'desktop-available-models'
let pollId
let destroyed = false

function blank() {
  return { id: crypto.randomUUID(), name: '', baseUrl: 'https://api.velapi.cc', protocol: 'openai', key: '', hasKey: false, models: [] }
}
function modelRow() {
  const adapter = Object.keys(adapters[connection.value.protocol])[0]
  return { id: crypto.randomUUID(), label: '', model: '', adapter, capabilities: [adapters[connection.value.protocol][adapter][1]], tools: false }
}
function edit(item) {
  available.value = []
  connection.value = { ...structuredClone(JSON.parse(JSON.stringify(item))), key: '' }
}
function changeProtocol() {
  available.value = []
  for (const row of connection.value.models) {
    row.adapter = Object.keys(adapters[connection.value.protocol])[0]
    changeAdapter(row)
  }
}
function changeAdapter(row) {
  row.capabilities = [adapters[connection.value.protocol][row.adapter][1]]
  row.tools = false
}

async function guarded(operation) {
  if (busy.value) return
  busy.value = true
  notice.value = ''
  error.value = ''
  try { await operation() } catch (reason) { error.value = reason.message }
  finally { busy.value = false }
}

async function reloadSettings() {
  const data = await studioRequest('settings')
  connections.value = data.connections || []
  routes.value = data.routes || {}
  const response = await fetch('/api/models')
  savedModels.value = response.ok ? (await response.json()).models || [] : []
  restoreRoute()
}

const routeOptions = computed(() => {
  const local = connections.value.flatMap(row => row.models.filter(model => model.capabilities.includes(feature.value)).map(model => ({
    source: 'custom', modelId: model.id, label: `${model.label || model.model} · ${row.name}`,
  })))
  const cloud = savedModels.value
    .filter(model => model.source === 'platform' && model.desktopFeatures?.includes(feature.value))
    .map(model => ({ source: 'platform', modelId: model.id, label: `${model.label || model.name || model.id} · 平台积分` }))
  return [...local, ...cloud]
})
const rowKey = ({ source, modelId }) => source + ':' + modelId
function restoreRoute() {
  const data = routes.value[feature.value]
  selected.value = (data?.candidates || []).map(rowKey)
  defaultId.value = data?.default ? rowKey(data.default) : ''
}
function saveRoute() {
  return guarded(async () => {
    const candidates = routeOptions.value.filter(row => selected.value.includes(rowKey(row)))
    const chosen = candidates.find(row => rowKey(row) === defaultId.value) || candidates[0] || null
    await studioRequest('routes/' + feature.value, 'PUT', {
      candidates: candidates.map(({ source, modelId }) => ({ source, modelId })),
      default: chosen && { source: chosen.source, modelId: chosen.modelId },
    })
    await reloadSettings()
    emit('changed')
    notice.value = '路由已保存。'
  })
}

function saveConnection() {
  return guarded(async () => {
    const { id, key, hasKey: _hasKey, ...form } = connection.value
    const response = await studioRequest('connections/' + id, 'PUT', { ...form, ...(key ? { key } : {}) })
    await reloadSettings()
    const saved = response.connection || connections.value.find(row => row.id === id)
    if (saved) edit(saved)
    emit('changed')
    notice.value = '服务连接已保存。'
  })
}

function discover() {
  return guarded(async () => {
    const { id, baseUrl, protocol, key } = connection.value
    const result = await studioRequest('connections/' + id + '/discover', 'POST', { baseUrl, protocol, ...(key ? { key } : {}) })
    available.value = result.models || []
    notice.value = available.value.length ? `找到 ${available.value.length} 个模型，可在模型名中选择或直接输入。` : '服务未返回模型列表，可以直接输入模型名。'
  })
}

async function reloadPlatform() {
  platform.value = await studioRequest('platform')
  pending.value = platform.value.pending
  if (platform.value.connected) {
    if (props.projectId) syncState.value = await studioRequest('sync/' + encodeURIComponent(props.projectId))
    try {
      const result = await studioRequest('sync/projects')
      cloudProjects.value = result.projects || []
    } catch (reason) {
      cloudProjects.value = []
      if (!syncState.value?.pending) error.value = reason.message
    }
  } else {
    cloudProjects.value = []
    syncState.value = null
  }
}
function poll() {
  clearTimeout(pollId)
  if (!pending.value || destroyed) return
  pollId = setTimeout(async () => {
    try {
      const result = await studioRequest('platform/poll', 'POST')
      if (result.status === 'connected') {
        pending.value = null
        await reloadPlatform()
        await reloadSettings()
        emit('changed')
        notice.value = '已连接哇浪。'
      } else if (result.status === 'expired' || result.status === 'denied' || result.status === 'cancelled') {
        pending.value = null
        error.value = result.status === 'denied' ? '浏览器已拒绝授权。' : '授权已结束，可重新登录。'
      }
    } catch (reason) {
      error.value = reason.message
    }
    poll()
  }, (pending.value.interval || 3) * 1000)
}
function startLogin() {
  return guarded(async () => {
    pending.value = await studioRequest('platform/start', 'POST')
    poll()
  })
}
function sync(mode, id = props.projectId) {
  return guarded(async () => {
    if (mode !== 'disable' && props.beforeSync && !await props.beforeSync()) throw new Error('请等待本地项目及对话保存完成，再试一次。')
    const target = mode === 'open' ? 'sync/open' : 'sync/' + encodeURIComponent(id)
    const result = await studioRequest(target, 'POST', mode === 'open' ? { cloudId: id } : { mode })
    await reloadPlatform()
    if (result.status === 'queued') {
      notice.value = '已保留同步请求。恢复连接后会自动重试，也可以手动同步。'
      return
    }
    if (mode === 'disable') {
      notice.value = '已关闭此项目的同步。'
      return
    }
    emit('project-changed', result.projectId || id)
    notice.value = result.status === 'conflict' ? '已保留本机冲突副本并取回云端版本。' : '项目已同步。'
  })
}

function selectTab(tab) {
  section.value = tab
  error.value = ''
  notice.value = ''
  if (tab === 'platform') void guarded(reloadPlatform)
}
function showTerms() {
  return guarded(() => window.walangxDesktop.showTerms())
}
onMounted(() => {
  dialog.value.showModal()
  void guarded(async () => { await reloadSettings(); platform.value = await studioRequest('platform'); pending.value = platform.value.pending; poll() })
})
onUnmounted(() => { destroyed = true; clearTimeout(pollId) })
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" :class="['studio-settings', theme]" aria-labelledby="studio-settings-title" @cancel.prevent="emit('close')">
      <header class="studio-settings-head">
        <h2 id="studio-settings-title">桌面设置</h2>
        <button type="button" aria-label="关闭桌面设置" @click="emit('close')">关闭</button>
      </header>
      <div class="studio-settings-layout">
        <nav aria-label="设置分类">
          <button v-for="(label, tab) in tabs" :key="tab" type="button" :aria-current="section === tab ? 'page' : undefined" @click="selectTab(tab)">{{ label }}</button>
        </nav>
        <section class="studio-settings-body" :aria-busy="busy">
          <p v-if="notice" class="studio-notice" role="status">{{ notice }}</p>
          <p v-if="error" class="studio-error" role="alert">{{ error }}</p>
          <template v-if="section === 'connections'">
            <div class="studio-connection-list">
              <button type="button" @click="edit(blank())">新建连接</button>
              <button v-for="row in connections" :key="row.id" type="button" :aria-pressed="connection.id === row.id" @click="edit(row)">{{ row.name }}</button>
            </div>
            <form @submit.prevent="saveConnection">
              <div class="studio-grid">
                <label>连接名称<input v-model.trim="connection.name" placeholder="如 VelAPI 或 Ollama" maxlength="100" /></label>
                <label>协议<select v-model="connection.protocol" @change="changeProtocol"><option value="openai">OpenAI 兼容</option><option value="anthropic">Anthropic 原生</option><option value="gemini">Gemini 原生</option></select></label>
              </div>
              <label>服务地址<input v-model.trim="connection.baseUrl" type="url" required /></label>
              <label>API Key<input v-model="connection.key" type="password" autocomplete="off" :placeholder="connection.hasKey ? '已保存，留空沿用' : '本机免鉴权服务可留空'" /></label>
              <div class="studio-actions"><button type="button" :disabled="busy" @click="discover">读取模型列表</button><button type="button" :disabled="busy" @click="connection.models.push(modelRow())">添加模型</button></div>
              <datalist :id="modelsDatalistId"><option v-for="id in available" :key="id" :value="id" /></datalist>
              <fieldset v-for="(model, index) in connection.models" :key="model.id" class="studio-model">
                <legend>模型</legend>
                <label>上游模型名<input v-model.trim="model.model" :list="modelsDatalistId" required maxlength="200" /></label>
                <label>接口类型<select v-model="model.adapter" @change="changeAdapter(model)"><option v-for="(info, id) in adapters[connection.protocol]" :key="id" :value="id">{{ info[0] }}</option></select></label>
                <div class="studio-checklist">
                  <label v-for="cap in adapters[connection.protocol][model.adapter]?.slice(1)" :key="cap"><input v-model="model.capabilities" type="checkbox" :value="cap" />{{ featureLabels[cap] }}</label>
                  <label v-if="model.capabilities.includes('agent')"><input v-model="model.tools" type="checkbox" />支持 Agent 工具调用</label>
                </div>
                <button type="button" @click="connection.models.splice(index, 1)">移除模型</button>
              </fieldset>
              <button class="studio-primary" type="submit" :disabled="busy">{{ busy ? '正在处理…' : '保存服务连接' }}</button>
            </form>
          </template>
          <template v-else-if="section === 'routes'">
            <form @submit.prevent="saveRoute">
              <label>功能<select v-model="feature" @change="restoreRoute"><option v-for="(label, value) in featureLabels" :key="value" :value="value">{{ label }}</option></select></label>
              <fieldset v-if="routeOptions.length" class="studio-checklist"><legend>候选模型</legend><label v-for="row in routeOptions" :key="rowKey(row)"><input v-model="selected" type="checkbox" :value="rowKey(row)" />{{ row.label }}</label></fieldset>
              <p v-else>先添加支持此能力的模型，或登录平台查看可用模型。</p>
              <label>默认模型<select v-model="defaultId"><option value="">使用第一个候选</option><option v-for="row in routeOptions.filter(item => selected.includes(rowKey(item)))" :key="rowKey(row)" :value="rowKey(row)">{{ row.label }}</option></select></label>
              <button class="studio-primary" type="submit" :disabled="busy">保存路由</button>
            </form>
          </template>
          <template v-else>
            <h3>哇浪账号</h3>
            <div v-if="platform?.connected" class="studio-actions"><span>{{ platform.account?.name }}</span><button type="button" :disabled="busy" @click="guarded(async () => { await studioRequest('platform/logout', 'POST'); await reloadPlatform(); await reloadSettings(); emit('changed') })">退出平台</button></div>
            <div v-else-if="pending">
              <p>在浏览器中确认授权码 <strong>{{ pending.userCode }}</strong> 后，这里会自动更新。</p>
              <button type="button" @click="guarded(() => studioRequest('platform/open', 'POST'))">重新打开授权页</button>
            </div>
            <button v-else class="studio-primary" type="button" :disabled="busy" @click="startLogin">在浏览器登录</button>
            <template v-if="platform?.connected && projectId">
              <h3>当前项目云同步</h3>
              <div class="studio-actions">
                <span>{{ syncState?.attention ? '需要手动同步' : syncState?.pending ? '等待同步' : syncState?.enabled ? '已开启同步' : '仅本机' }}</span>
                <button v-if="syncState?.pending || syncState?.enabled" type="button" :disabled="busy" @click="sync(syncState.pending || 'sync')">{{ syncState.pending ? '重试同步' : '立即同步' }}</button>
                <button v-if="syncState?.enabled || syncState?.pending" type="button" :disabled="busy" @click="sync('disable')">关闭同步</button>
                <button v-else type="button" :disabled="busy" @click="sync('enable')">开启同步</button>
              </div>
              <p>开启后会上传当前项目内容及其引用素材。</p>
              <h3>我的云项目</h3>
              <ul class="studio-cloud-list"><li v-for="row in cloudProjects" :key="row.id"><span>{{ row.name }}</span><button type="button" :disabled="busy" @click="sync('open', row.id)">打开</button></li></ul>
            </template>
            <button class="studio-terms" type="button" @click="showTerms">查看使用条款</button>
          </template>
        </section>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.studio-settings{--bg:#181c25;--panel:#222836;--ink:#eef2f8;--muted:#b6c2d6;--line:#47536a;--accent:#75a4ff;box-sizing:border-box;width:min(760px,calc(100% - 32px));max-height:min(780px,calc(100% - 32px));padding:0;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:16px;font:14px/1.6 "Segoe UI","Microsoft YaHei",sans-serif}
.studio-settings.light{--bg:#fff;--panel:#f3f6fb;--ink:#142039;--muted:#42546e;--line:#8c9ab0;--accent:#1c4fb2}
.studio-settings::backdrop{background:#03081499}
.studio-settings-head{display:flex;justify-content:space-between;align-items:center;padding:14px 24px;border-bottom:1px solid var(--line)}
.studio-settings-head h2{font-size:20px;margin:0}.studio-settings h3{font-size:16px;margin:18px 0 6px}
.studio-settings-layout{display:grid;grid-template-columns:152px minmax(0,1fr)}
.studio-settings nav{display:flex;flex-direction:column;align-items:stretch;gap:8px;padding:16px 12px;border-right:1px solid var(--line)}
.studio-settings-body{padding:16px 24px;min-width:0}.studio-settings-body p{color:var(--muted)}
.studio-settings :is(button,input,select){min-width:0;min-height:40px;border:1px solid var(--line);border-radius:7px;background:var(--panel);color:var(--ink);padding:5px 10px;font:inherit;box-sizing:border-box}
.studio-settings :is(button,input,select):focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.studio-settings button{cursor:pointer;overflow-wrap:anywhere}.studio-settings button:disabled{cursor:wait;opacity:.65}
.studio-settings button[aria-current],.studio-settings button[aria-pressed="true"]{border-color:var(--accent);color:var(--accent)}
.studio-settings .studio-primary{background:#2452ac;color:#fff;border-color:#5282d7;font-weight:600}
.studio-settings form{display:grid;gap:12px}.studio-settings label{display:grid;gap:5px}
.studio-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.studio-actions,.studio-connection-list{display:flex;align-items:center;flex-wrap:wrap;gap:8px}.studio-connection-list{margin:0 0 12px}
.studio-model,.studio-checklist{display:grid;gap:8px;min-width:0;padding:8px 12px;border:1px solid var(--line);border-radius:8px;margin:0}
.studio-checklist label{display:flex;align-items:center;gap:8px;overflow-wrap:anywhere}
.studio-checklist input[type=checkbox]{min-height:0;width:18px;height:18px;flex:none}
.studio-settings-body .studio-error{color:#ffb5ac}.studio-settings.light .studio-error{color:#9e2222}
.studio-cloud-list{margin:8px 0 10px;padding:0;list-style:none}.studio-cloud-list li{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px}
.studio-terms{margin-top:12px}
@media(max-width:580px){.studio-settings-layout{grid-template-columns:1fr}.studio-settings nav{flex-direction:row;flex-wrap:wrap;border-right:none;border-bottom:1px solid var(--line)}.studio-settings-body{padding:12px 16px}.studio-grid{grid-template-columns:1fr}}
</style>
