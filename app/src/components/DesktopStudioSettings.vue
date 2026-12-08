<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { desktopFeatureLabels } from '../../shared/desktop-model-config.js'
import { studioRequest } from '../utils/desktopStudio.js'
import DesktopChannelSettings from './DesktopChannelSettings.vue'
import DesktopSettingsIcon from './DesktopSettingsIcon.vue'
import DesktopStorageSettings from './DesktopStorageSettings.vue'

const props = defineProps({
  projectId: String,
  theme: String,
  beforeSync: Function,
  canvasPlugins: { type: Array, default: () => [] },
  promptSource: { type: String, default: '' },
})
const emit = defineEmits(['close', 'changed', 'project-changed', 'platform-status', 'theme', 'appearance', 'toggle-plugin', 'prompt-source', 'open-prompts'])

const tabs = [
  ['channels', '渠道', 'channel'], ['plugins', '插件', 'plugin'],
  ['appearance', '外观', 'palette'], ['platform', '对象存储', 'server'], ['system', '偏好设置', 'sliders'],
  ['prompts', '提示词来源', 'prompts'], ['storage', '本地存储', 'disk'],
]
const closeBehaviorOptions = [
  { value: 'ask', label: '每次询问我', desc: '关闭窗口时选择如何处理。' },
  { value: 'minimize', label: '最小化到托盘', desc: '窗口收进托盘，任务继续执行。' },
  { value: 'quit', label: '直接退出程序', desc: '退出时，进行中的任务会中断。' },
]
const featureOptions = Object.entries(desktopFeatureLabels).map(([value, label]) => ({ value, label }))
const section = ref('channels')
const channelPage = ref('models')
const dialog = ref(null)
const channelEditor = ref(null)
const busy = ref(false)
const backupBusy = ref(false)
const notice = ref('')
const error = ref('')
const connectionState = ref({ channels: [], connections: [], routes: {}, callScriptNames: {} })
const platformModels = ref([])
const platform = ref(null)
const pending = ref(null)
const cloudProjects = ref([])
const syncState = ref(null)
const closeBehavior = ref('ask')
const promptSources = ref(null)
const feature = ref('agent')
const selected = ref([])
const defaultId = ref('')
let pollId
let destroyed = false

watch(() => platform.value?.connected, connected => {
  if (typeof connected === 'boolean') emit('platform-status', connected)
})

const routeOptions = computed(() => {
  const names = new Map(connectionState.value.channels.map(row => [row.id, row.name]))
  const local = connectionState.value.connections.flatMap(group => group.models.filter(model => model.capabilities.includes(feature.value)).map(model => ({
    source: 'custom', modelId: model.id, label: [model.label || model.model, names.get(group.channelId), group.name].filter(Boolean).join(' · '),
  })))
  const cloud = platformModels.value
    .filter(model => model.source === 'platform' && model.desktopFeatures?.includes(feature.value))
    .map(model => ({ source: 'platform', modelId: model.id, label: `${model.label || model.name || model.id} · 平台积分` }))
  return [...local, ...cloud]
})
const rowKey = row => `${row.source}:${row.modelId}`
const defaultModelOptions = computed(() => [
  { value: '', label: '使用第一个候选' },
  ...routeOptions.value.filter(row => selected.value.includes(rowKey(row))).map(row => ({ value: rowKey(row), label: row.label })),
])

async function guarded(operation) {
  if (busy.value) return
  busy.value = true
  notice.value = ''
  error.value = ''
  try { await operation() }
  catch (reason) { error.value = reason.message }
  finally { busy.value = false }
}

async function reloadSettings() {
  const data = await studioRequest('settings')
  connectionState.value = { channels: data.channels || [], connections: data.connections || [], routes: data.routes || {}, callScriptNames: data.callScriptNames || {} }
  const response = await fetch('/api/models').catch(() => null)
  platformModels.value = response?.ok ? (await response.json()).models || [] : []
  restoreRoute()
}

function refreshModels() {
  return guarded(async () => {
    await reloadSettings()
    emit('changed')
  })
}

function restoreRoute() {
  const data = connectionState.value.routes[feature.value]
  selected.value = (data ? data.candidates : routeOptions.value).map(rowKey)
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

async function reloadPlatform() {
  platform.value = await studioRequest('platform')
  pending.value = platform.value.pending
  if (!platform.value.connected) {
    syncState.value = null
    cloudProjects.value = []
    return
  }
  if (props.projectId) syncState.value = await studioRequest('sync/' + encodeURIComponent(props.projectId))
  try { cloudProjects.value = (await studioRequest('sync/projects')).projects || [] }
  catch (reason) { cloudProjects.value = []; if (!syncState.value?.pending) throw reason }
}

function poll() {
  clearTimeout(pollId)
  if (!pending.value || destroyed) return
  pollId = setTimeout(async () => {
    try {
      const result = await studioRequest('platform/poll', 'POST')
      if (result.status === 'connected') {
        pending.value = null
        platform.value = { connected: true, account: result.account }
        await reloadPlatform()
        await reloadSettings()
        emit('changed')
        notice.value = '已连接哇浪。'
      } else if (['expired', 'denied', 'cancelled'].includes(result.status)) {
        pending.value = null
        error.value = result.status === 'denied' ? '浏览器已拒绝授权。' : '授权已结束，可重新登录。'
      }
    } catch (reason) { error.value = reason.message }
    poll()
  }, (pending.value.interval || 3) * 1000)
}

function startLogin() {
  return guarded(async () => {
    pending.value = await studioRequest('platform/start', 'POST')
    poll()
  })
}

function disconnectPlatform() {
  return guarded(async () => {
    platform.value = await studioRequest('platform/logout', 'POST')
    await reloadPlatform()
    await reloadSettings()
    emit('changed')
  })
}

function sync(mode, id = props.projectId) {
  return guarded(async () => {
    if (mode !== 'disable' && props.beforeSync && !await props.beforeSync()) throw new Error('请等待本地项目及对话保存完成，再试一次。')
    const target = mode === 'open' ? 'sync/open' : 'sync/' + encodeURIComponent(id)
    const result = await studioRequest(target, 'POST', mode === 'open' ? { cloudId: id } : { mode })
    await reloadPlatform()
    if (result.status === 'queued') {
      notice.value = '已保留同步请求。恢复连接后会自动重试。'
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

function updateScriptNames(scripts) {
  const callScriptNames = Object.fromEntries(scripts.map(({ id, name }) => [id, name]))
  connectionState.value = { ...connectionState.value, callScriptNames }
}

function updateSavedGroup(connection) {
  const state = connectionState.value
  const exists = state.connections.some(row => row.id === connection.id)
  const connections = exists
    ? state.connections.map(row => row.id === connection.id ? connection : row)
    : [...state.connections, connection]
  connectionState.value = { ...state, connections }
  emit('changed')
}

async function selectTab(tab) {
  if (section.value === 'channels' && tab !== section.value) {
    const saved = await channelEditor.value?.saveGroup()
    if (saved === false) return
  }
  if (section.value !== tab) {
    section.value = tab
    notice.value = ''
    error.value = ''
  }
  if (tab === 'platform') void reloadPlatform().catch(reason => { if (section.value === tab) error.value = reason.message })
  if (tab === 'system') void loadCloseBehavior()
  if (tab === 'prompts' && !promptSources.value) {
    void loadPromptSources().catch(reason => { if (section.value === tab) error.value = reason.message })
  }
}

async function selectChannelPage(page) {
  if (channelPage.value === page || busy.value) return
  if (channelPage.value === 'models' && await channelEditor.value?.saveGroup() === false) return
  if (section.value !== 'channels' || channelPage.value === page) return
  channelPage.value = page
  notice.value = ''
  error.value = ''
}

async function loadPromptSources() {
  promptSources.value = (await studioRequest('prompts?pageSize=1')).sources || []
}

async function loadCloseBehavior() {
  try {
    const prefs = await window.walangxDesktop?.getPreferences?.()
    if (prefs?.closeBehavior) closeBehavior.value = prefs.closeBehavior
  } catch { /* The default remains usable if the bridge is not ready. */ }
}

async function saveCloseBehavior(value) {
  if (closeBehavior.value === value) return
  await guarded(async () => {
    const prefs = await window.walangxDesktop.setCloseBehavior(value)
    closeBehavior.value = prefs.closeBehavior
    notice.value = '窗口偏好已保存。'
  })
}

async function canClose() {
  if (busy.value || backupBusy.value) return false
  return await channelEditor.value?.confirmClose() !== false && !busy.value && !backupBusy.value
}

async function close() {
  if (await canClose()) emit('close')
}

async function openWorkspaceSetting(target) {
  if (!await canClose()) return
  emit('close')
  emit(target)
}

async function backup(mode) {
  if (!await canClose()) return
  backupBusy.value = true
  await guarded(async () => {
    const method = mode === 'import' ? 'importChannelSettings' : 'exportChannelSettings'
    const result = await window.walangxDesktop[method]?.()
    if (!result?.ok) throw new Error(result?.error || '配置文件操作失败。')
    if (result.canceled) return
    if (mode === 'import') {
      await reloadSettings()
      emit('changed')
      notice.value = `已导入 ${result.count} 个渠道。`
    } else notice.value = `已导出 ${result.count} 个渠道。`
  })
  backupBusy.value = false
}

onMounted(() => {
  dialog.value.showModal()
  void guarded(async () => {
    await reloadSettings()
    platform.value = await studioRequest('platform')
    pending.value = platform.value.pending
    poll()
  })
})
onUnmounted(() => { destroyed = true; clearTimeout(pollId) })
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" :class="['studio-settings', theme]" aria-labelledby="studio-settings-title" @cancel.prevent="close">
      <header class="studio-settings-head">
        <h2 id="studio-settings-title"><DesktopSettingsIcon name="sliders" />桌面设置</h2>
        <button type="button" aria-label="关闭桌面设置" title="关闭设置" @click="close"><DesktopSettingsIcon name="close" /></button>
      </header>
      <div class="studio-settings-layout">
        <aside class="studio-settings-sidebar">
          <nav aria-label="设置分类">
            <button v-for="[tab, label, icon] in tabs" :key="tab" type="button" :aria-current="section === tab ? 'page' : undefined" @click="selectTab(tab)"><DesktopSettingsIcon :name="icon" /><span>{{ label }}</span></button>
          </nav>
          <div class="studio-settings-backup" aria-label="渠道配置备份">
            <div>
              <button type="button" aria-label="导入配置" :disabled="busy" @click="backup('import')"><DesktopSettingsIcon name="import" />导入</button>
              <button type="button" aria-label="导出配置" :disabled="busy" @click="backup('export')"><DesktopSettingsIcon name="export" />导出</button>
            </div>
            <small>含密钥的备份请妥善保管</small>
          </div>
        </aside>
        <section class="studio-settings-body" :class="{ 'studio-channel-page': section === 'channels' }" :aria-busy="busy" :key="'body'">
          <div v-if="section === 'channels'" class="studio-channel-nav" role="group" aria-label="渠道配置">
            <button type="button" :aria-pressed="channelPage === 'models'" :disabled="busy" @click="selectChannelPage('models')">渠道与模型</button>
            <button type="button" :aria-pressed="channelPage === 'routes'" :disabled="busy" @click="selectChannelPage('routes')">功能路由</button>
          </div>
          <p v-if="error" class="studio-feedback studio-error" role="alert">{{ error }}</p>
          <p v-else-if="notice" class="studio-feedback" role="status">{{ notice }}</p>
          <DesktopChannelSettings v-show="section === 'channels' && channelPage === 'models'" ref="channelEditor" :busy="busy" :channels="connectionState.channels" :connections="connectionState.connections" :call-script-names="connectionState.callScriptNames" :theme="theme" @refresh="refreshModels" @group-saved="updateSavedGroup" @scripts-changed="updateScriptNames" />
          <div v-if="section === 'channels' && channelPage === 'routes'" class="studio-route-page">
            <form aria-label="功能路由" @submit.prevent="saveRoute">
              <fieldset class="studio-fieldset">
                <legend>功能</legend>
                <div class="studio-pill-grid">
                  <label v-for="opt in featureOptions" :key="opt.value" class="studio-pill" :class="{ on: feature === opt.value }">
                    <input v-model="feature" type="radio" :value="opt.value" @change="restoreRoute" /><span>{{ opt.label }}</span>
                  </label>
                </div>
              </fieldset>
              <fieldset class="studio-fieldset studio-checklist">
                <legend>候选模型</legend>
                <label v-for="row in routeOptions" :key="rowKey(row)"><input v-model="selected" type="checkbox" :value="rowKey(row)" />{{ row.label }}</label>
                <p v-if="!routeOptions.length">请先在「渠道与模型」中添加支持此功能的模型。</p>
              </fieldset>
              <fieldset class="studio-fieldset">
                <legend>默认模型</legend>
                <div class="studio-pill-grid">
                  <label v-for="opt in defaultModelOptions" :key="opt.value || 'auto'" class="studio-pill" :class="{ on: defaultId === opt.value }">
                    <input v-model="defaultId" type="radio" :value="opt.value" /><span>{{ opt.label }}</span>
                  </label>
                </div>
              </fieldset>
              <button class="studio-primary" type="submit" :disabled="busy || !routeOptions.length">保存路由</button>
            </form>
          </div>
          <template v-else-if="section === 'plugins'">
            <h3>画布插件</h3>
            <p>选择显示在图片工具菜单中的本地插件。</p>
            <div class="studio-option-list">
              <label v-for="plugin in canvasPlugins" :key="plugin.id"><span>{{ plugin.label }}</span><input type="checkbox" :checked="plugin.enabled" @change="emit('toggle-plugin', plugin.id, $event.target.checked)" /></label>
            </div>
          </template>
          <template v-else-if="section === 'appearance'">
            <h3>外观</h3>
            <div class="studio-actions" role="group" aria-label="配色模式">
              <button type="button" :aria-pressed="theme === 'light'" @click="emit('theme', 'light')">浅色</button>
              <button type="button" :aria-pressed="theme === 'dark'" @click="emit('theme', 'dark')">深色</button>
              <button type="button" @click="openWorkspaceSetting('appearance')">主题与壁纸…</button>
            </div>
          </template>
          <template v-else-if="section === 'system'">
            <h3>关闭窗口时</h3>
            <div class="studio-option-list" role="group" aria-label="关闭窗口时">
              <button v-for="option in closeBehaviorOptions" :key="option.value" type="button" :aria-pressed="closeBehavior === option.value" :disabled="busy" @click="saveCloseBehavior(option.value)">
                <span><strong>{{ option.label }}</strong><small>{{ option.desc }}</small></span>
                <span v-if="closeBehavior === option.value" aria-hidden="true">✓</span>
              </button>
            </div>
            <div class="studio-actions studio-more">
              <button type="button" @click="selectTab('storage')">储存设置</button>
              <button type="button" @click="guarded(() => window.walangxDesktop.showTerms())">查看使用条款</button>
            </div>
          </template>
          <template v-else-if="section === 'storage'">
            <DesktopStorageSettings />
          </template>
          <template v-else-if="section === 'prompts'">
            <h3>提示词来源</h3>
            <p>选择打开提示词库时默认显示的来源。提示词内容随桌面版保存。</p>
            <div v-if="promptSources" class="studio-option-list" role="group" aria-label="默认提示词来源">
              <button type="button" :aria-pressed="!promptSource" @click="emit('prompt-source', '')"><span>全部提示词</span><span>{{ promptSources.reduce((sum, row) => sum + row.count, 0) }} 条</span></button>
              <button v-for="row in promptSources" :key="row.id" type="button" :aria-pressed="promptSource === row.id" @click="emit('prompt-source', row.id)"><span>{{ row.name }}</span><span>{{ row.count }} 条</span></button>
            </div>
            <p v-else-if="!error" role="status">正在读取提示词来源…</p>
            <button type="button" class="studio-more" @click="openWorkspaceSetting('open-prompts')">打开提示词库</button>
          </template>
          <template v-else-if="section === 'platform'">
            <h3>哇浪云端</h3>
            <p>按项目同步画布、对话和引用素材。</p>
            <div v-if="platform?.connected" class="studio-actions"><span>{{ platform.account?.name }}</span><button type="button" :disabled="busy" @click="disconnectPlatform">退出平台</button></div>
            <div v-else-if="pending">
              <p>在浏览器中确认授权码 <strong>{{ pending.userCode }}</strong>。</p>
              <button type="button" :disabled="busy" @click="guarded(() => studioRequest('platform/open', 'POST'))">重新打开授权页</button>
            </div>
            <button v-else class="studio-primary" type="button" :disabled="busy" @click="startLogin">在浏览器登录</button>
            <template v-if="platform?.connected && projectId">
              <h3>当前项目云同步</h3>
              <div class="studio-actions">
                <span>{{ syncState?.attention ? '需要手动同步' : syncState?.pending ? '等待同步' : syncState?.enabled ? '已开启同步' : '仅本机' }}</span>
                <button v-if="syncState?.enabled || syncState?.pending" type="button" :disabled="busy" @click="sync(syncState.pending || 'sync')">{{ syncState.pending ? '重试同步' : '立即同步' }}</button>
                <button v-if="syncState?.enabled || syncState?.pending" type="button" :disabled="busy" @click="sync('disable')">关闭同步</button>
                <button v-else type="button" :disabled="busy" @click="sync('enable')">开启同步</button>
              </div>
              <h3>我的云项目</h3>
              <ul class="studio-option-list studio-cloud-list"><li v-for="row in cloudProjects" :key="row.id"><span>{{ row.name }}</span><button type="button" :disabled="busy" @click="sync('open', row.id)">打开</button></li></ul>
            </template>
          </template>
        </section>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.studio-settings {
  --bg:var(--ui-surface-sunken,#191e27); --panel:var(--ui-surface-raised,#242d3b); --rail:color-mix(in srgb,var(--panel) 62%,var(--bg));
  --ink:var(--ui-text,#eef2f8); --muted:var(--ui-muted,#b6c2d6); --line:var(--ui-border,#414c60); --line-soft:var(--wb-divider,rgba(255,255,255,.10));
  --field:var(--ui-surface,#202732); --field-hover:color-mix(in srgb,var(--ink) 7%,var(--field)); --pill:var(--bg);
  --active:color-mix(in srgb,var(--ui-action,#1d4ed8) 26%,var(--field)); --active-ink:var(--ink); --accent:var(--ui-focus,#8ab4ff); --placeholder:var(--ui-subtle,#a6b2c3);
  --primary:var(--ui-action,#1d4ed8); --on-primary:var(--ui-on-action,#fff); --danger:var(--ui-danger,#fda29b); --success:var(--ui-success,#6ce9a6); --storage-error:var(--danger); --r-sm:9px; --r-md:12px;
  color-scheme:dark; color:var(--ink); box-sizing:border-box; position:fixed; inset:0; margin:auto;
  padding:0; width:min(1280px,calc(100vw - 40px)); max-width:none; height:min(780px,calc(100dvh - 40px)); max-height:none;
  overflow:hidden; background:var(--bg);
  border:1px solid var(--line); border-radius:18px; font:14px/1.45 "Segoe UI","Microsoft YaHei",sans-serif;
  box-shadow:var(--wb-float-shadow,0 28px 90px rgba(0,0,0,.45));
}
.studio-settings.light {
  --bg:var(--ui-surface,#fafbfd); --panel:var(--ui-surface-raised,#fff); --rail:color-mix(in srgb,var(--ink) 3%,var(--bg));
  --ink:var(--ui-text,#142039); --muted:var(--ui-muted,#536173); --line:var(--ui-border,#d7dce4); --line-soft:var(--wb-divider,rgba(15,23,42,.1));
  --field:var(--ui-surface-raised,#fff); --field-hover:color-mix(in srgb,var(--ink) 4%,var(--field)); --pill:var(--ui-surface-sunken,#e8edf3);
  --active:color-mix(in srgb,var(--primary) 10%,var(--field)); --active-ink:var(--ink); --accent:var(--ui-focus,#1d4ed8); --placeholder:var(--ui-subtle,#5c687a);
  --danger:var(--ui-danger,#b42318); --success:var(--ui-success,#067647);
  color-scheme:light; box-shadow:var(--wb-float-shadow,0 24px 80px rgba(15,23,42,.2));
}
.studio-settings[open] { display:flex; flex-direction:column; }
.studio-settings::backdrop { background:var(--wb-scrim,rgba(4,6,10,.62)); }
.studio-settings-head { display:flex; flex:0 0 59px; align-items:center; justify-content:space-between; padding:0 14px 0 21px; border-bottom:1px solid var(--line-soft); box-sizing:border-box; background:var(--panel); }
.studio-settings-head h2 { display:flex; align-items:center; gap:9px; font-size:16px; font-weight:650; margin:0; }
.studio-settings-head h2 svg { color:var(--accent); }
.studio-settings-layout { display:grid; grid-template-columns:clamp(138px,13.35%,176px) minmax(0,1fr); flex:1; min-height:0; }
.studio-settings-sidebar { display:flex; min-height:0; flex-direction:column; justify-content:space-between; gap:12px; padding:20px 12px 18px; border-inline-end:1px solid var(--line-soft); background:var(--rail); }
.studio-settings-sidebar nav { display:grid; align-content:start; gap:4px; min-height:0; overflow:auto; }
.studio-settings :is(button, input, select):focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
.studio-settings button { border:1px solid var(--line); background:var(--field); color:var(--ink); font:inherit; cursor:pointer; padding:0 12px; min-height:34px; border-radius:var(--r-sm); }
.studio-settings button:hover:not(:disabled) { background:var(--field-hover); }
.studio-settings button:disabled { opacity:.45; cursor:default; }
.studio-settings-head button { padding:0; min-width:32px; min-height:32px; display:grid; place-items:center; background:transparent; border-color:transparent; color:var(--muted); }
.studio-settings-head svg { width:16px; height:16px; }
.studio-settings-sidebar button { display:flex; align-items:center; gap:10px; border:0; background:transparent; white-space:nowrap; }
.studio-settings-sidebar nav button { position:relative; text-align:left; padding:0 12px; min-height:40px; border-radius:9px; }
.studio-settings-sidebar nav button[aria-current] { background:var(--active); color:var(--active-ink); font-weight:600; }
.studio-settings-sidebar nav button[aria-current]::before { content:''; position:absolute; left:0; top:10px; bottom:10px; width:3px; border-radius:3px; background:var(--accent); }
.studio-settings-sidebar :is(nav,.studio-settings-backup) svg { flex:none; }
.studio-settings-backup { display:grid; gap:8px; border-top:1px solid var(--line-soft); padding-top:11px; text-align:center; }
.studio-settings-backup > div { display:flex; justify-content:center; gap:4px; }
.studio-settings-backup button { gap:5px; padding:0 7px; font-size:13px; }
.studio-settings-backup svg { width:16px; height:16px; }
.studio-settings-backup small { font-size:11px; color:var(--muted); }
.studio-settings-body { min-width:0; min-height:0; overflow:auto; padding:22px; }
.studio-channel-page { display:flex; flex-direction:column; padding:0; overflow:hidden; }
.studio-channel-page > :deep(.channels-layout) { flex:1; height:auto; }
.studio-channel-nav {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 6px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--line-soft);
}
.studio-channel-nav button { font-size: 13px; }
.studio-route-page {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 18px 22px 22px;
}
.studio-settings ::-webkit-scrollbar { width:10px; height:10px; }
.studio-settings ::-webkit-scrollbar-thumb { background:rgba(143,141,156,.48); border:3px solid transparent; background-clip:content-box; border-radius:999px; }
.studio-settings-body h3 { margin:20px 0 10px; font-size:15px; font-weight:650; }
.studio-settings-body > h3:first-of-type { margin-top:0; }
.studio-settings-body p { color:var(--muted); font-size:13px; }
.studio-settings-body .studio-feedback { margin:0 0 12px; }
.studio-channel-page .studio-feedback { margin:0; padding:8px 16px; border-bottom:1px solid var(--line-soft); }
.studio-settings-body .studio-error { color:var(--danger); overflow-wrap:anywhere; }
.studio-settings-body form { display:grid; gap:14px; }
.studio-settings .studio-primary { background:var(--primary); color:var(--on-primary); border-color:transparent; }
.studio-settings .studio-primary:hover:not(:disabled) { background:var(--wb-action-hover,var(--primary)); }
.studio-settings-body button[aria-pressed=true] { background:var(--active); color:var(--active-ink); border-color:var(--accent); }
.studio-primary { justify-self:end; }
.studio-fieldset { min-width:0; margin:0; border:1px solid var(--line); padding:12px; border-radius:var(--r-md); }
.studio-fieldset legend { color:var(--muted); padding:0 6px; font-size:12px; }
.studio-pill-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr)); gap:8px; }
.studio-pill { position:relative; display:grid; place-items:center; min-height:36px; padding:4px 9px; text-align:center; border-radius:9px; border:1px solid var(--line); background:var(--field); cursor:pointer; font-size:13px; overflow-wrap:anywhere; }
.studio-pill.on { border-color:var(--accent); background:var(--active); color:var(--active-ink); }
.studio-pill input { position:absolute; width:1px; height:1px; opacity:0; }
.studio-pill:has(:focus-visible) { outline:2px solid var(--accent); outline-offset:2px; }
.studio-checklist { display:grid; gap:10px; }
.studio-checklist label,.studio-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.studio-settings input[type=checkbox] { width:16px; height:16px; margin:0; flex:none; accent-color:var(--accent); }
.studio-option-list { display:grid; max-width:740px; gap:8px; list-style:none; margin:12px 0; padding:0; }
.studio-option-list > :is(button,label,li) { display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:42px; text-align:left; padding:8px 12px; border-radius:10px; border:1px solid var(--line); background:var(--field); }
.studio-option-list button strong,.studio-option-list button small { display:block; }
.studio-option-list button small { color:var(--muted); margin-top:2px; }
.studio-more { margin:14px 0; }
@media(max-width:1180px) { .studio-settings-sidebar nav button{font-size:13px;gap:8px} }
@media(max-width:870px) {
  .studio-settings { width:calc(100vw - 20px); height:calc(100dvh - 20px); border-radius:22px; }
  .studio-settings-layout { grid-template-columns:minmax(0,1fr); grid-template-rows:auto minmax(0,1fr); }
  .studio-settings-sidebar { padding:6px 10px; flex-direction:row; align-items:center; border-inline-end:0; border-bottom:1px solid var(--line-soft); min-width:0; }
  .studio-settings-sidebar nav { grid-template-columns:repeat(4,minmax(0,1fr)); flex:1; }
  .studio-settings-sidebar nav button { min-height:32px; padding:0 8px; font-size:12px; }
  .studio-settings-sidebar nav svg,.studio-settings-backup small { display:none; }
  .studio-settings-backup { border:0; padding:0; }
  .studio-settings-backup > div { flex-wrap:wrap; }
  .studio-channel-page { display:block; overflow:auto; }
}
@media(max-width:490px) {
  .studio-settings-head { flex-basis:48px; }
  .studio-settings-sidebar { flex-wrap:wrap; }
  .studio-settings-sidebar nav { flex-basis:100%; }
  .studio-settings-sidebar nav button { padding:0 4px; justify-content:center; }
  .studio-settings-backup button { min-height:26px; }
}
</style>
