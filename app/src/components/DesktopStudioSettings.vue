<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { desktopFeatureLabels } from '../../shared/desktop-model-config.js'
import { studioRequest } from '../utils/desktopStudio.js'
import {
  APPEARANCE_THEMES,
  GLASS_LEVELS,
  glassLevel,
  appearance,
  initAppearance,
  resetTheme,
  setTheme,
  setThemeParam,
  themeParams,
} from '../utils/appearanceThemes.js'
import DesktopChannelSettings from './DesktopChannelSettings.vue'
import DesktopSettingsIcon from './DesktopSettingsIcon.vue'
import DesktopStorageSettings from './DesktopStorageSettings.vue'
import {
  applyOptionPrefs,
  addOption,
  creationParamPrefs,
  hideOption,
  isGroupHidden,
  removeOption,
  resetMode,
  setGroupHidden,
} from '../utils/creationParamPrefs.js'

const props = defineProps({
  projectId: String,
  theme: String,
  beforeSync: Function,
  canvasPlugins: { type: Array, default: () => [] },
  promptSource: { type: String, default: '' },
  appVersion: { type: String, default: '' },
  appBuild: { type: String, default: '' },
  updateState: { type: Object, default: () => ({ checking: false, text: '', latest: '' }) },
})
const emit = defineEmits(['close', 'changed', 'project-changed', 'platform-status', 'theme', 'appearance', 'toggle-plugin', 'prompt-source', 'open-prompts', 'check-update', 'open-release'])

const tabs = [
  ['channels', '渠道', 'channel'], ['routes', '功能路由', 'route'], ['plugins', '插件', 'plugin'],
  ['appearance', '外观', 'palette'], ['platform', '对象存储', 'server'], ['system', '偏好设置', 'sliders'],
  ['prompts', '提示词来源', 'prompts'], ['storage', '本地存储', 'disk'], ['params', '创作参数', 'sliders'], ['about', '版本与更新', 'download'],
]
const paramCustomGroups = [
  { mode: 'image', modeLabel: '图片创作', key: 'ratio', label: '比例', options: ['auto', '1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '5:4', '4:5', '21:9', '9:21', '2:1', '1:2', '3:1'], labelOf: value => (value === 'auto' ? '自动' : value) },
  { mode: 'image', modeLabel: '图片创作', key: 'resolution', label: '分辨率', options: ['auto', '1K', '2K', '4K'] },
  { mode: 'image', modeLabel: '图片创作', key: 'quality', label: '质量', options: ['auto', 'low', 'medium', 'high'], labelOf: value => ({ auto: '自动', low: '低', medium: '中', high: '高' }[value] || value) },
  { mode: 'image', modeLabel: '图片创作', key: 'imageBackground', label: '背景', options: ['auto', 'opaque', 'transparent'], labelOf: value => ({ auto: '自动', opaque: '不透明', transparent: '透明' }[value] || value) },
  { mode: 'video', modeLabel: '视频创作', key: 'ratio', label: '比例', options: ['16:9', '9:16', '1:1', '4:3', '3:4'] },
  { mode: 'video', modeLabel: '视频创作', key: 'resolution', label: '分辨率', options: ['480p', '720p', '1080p'] },
  { mode: 'video', modeLabel: '视频创作', key: 'duration', label: '时长（滑杆）' },
  { mode: 'agent', modeLabel: 'Agent', key: 'contextWindow', label: '上下文', options: ['200k', '500k', '1M'] },
]
const appearanceThemes = APPEARANCE_THEMES
const currentThemeParams = computed(() => themeParams())
const themeDetails = ref({})
function toggleThemeDetails(id) { themeDetails.value = { ...themeDetails.value, [id]: !themeDetails.value[id] } }
function chooseTheme(id) { setTheme(id) }
function setAppearanceParam(key, value) { setThemeParam(key, value) }
function resetAppearanceTheme() { resetTheme() }
initAppearance()
const paramDraft = ref({})
const paramNotice = ref('')
function paramKey(group) { return group.mode + ':' + group.key }
function paramRow(group) { return creationParamPrefs?.[group.mode]?.[group.key] || {} }
function paramOptions(group) {
  const base = (group.options || []).map(value => ({ value, label: group.labelOf ? group.labelOf(value) : value }))
  const visible = applyOptionPrefs(group.mode, group.key, base)
  const hidden = (paramRow(group).hiddenOptions || []).map(value => ({ value, label: group.labelOf ? group.labelOf(value) : value, hidden: true }))
  return [...visible.map(item => ({ ...item, hidden: false })), ...hidden.filter(row => !visible.some(item => String(item.value) === String(row.value)))]
}
function paramIsHidden(group) { return isGroupHidden(group.mode, group.key) }
function toggleParamGroup(group) { setGroupHidden(group.mode, group.key, !paramIsHidden(group)); paramNotice.value = '' }
function toggleParamOption(group, option) {
  if (option.hidden) removeOption(group.mode, group.key, option.value)
  else hideOption(group.mode, group.key, option.value)
  paramNotice.value = ''
}
function addParamOption(group) {
  const draft = String(paramDraft.value[paramKey(group)] || '')
  const result = addOption(group.mode, group.key, draft)
  if (!result.ok) { paramNotice.value = result.error; return }
  paramDraft.value[paramKey(group)] = ''
  paramNotice.value = '已添加 ' + draft
}
function resetParamMode(mode) { resetMode(mode); paramNotice.value = '已恢复默认参数' }
const closeBehaviorOptions = [
  { value: 'ask', label: '每次询问我', desc: '关闭窗口时选择如何处理。' },
  { value: 'minimize', label: '最小化到托盘', desc: '窗口收进托盘，任务继续执行。' },
  { value: 'quit', label: '直接退出程序', desc: '退出时，进行中的任务会中断。' },
]
const featureOptions = Object.entries(desktopFeatureLabels).map(([value, label]) => ({ value, label }))
const section = ref('channels')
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
          <p v-if="error" class="studio-feedback studio-error" role="alert">{{ error }}</p>
          <p v-else-if="notice" class="studio-feedback" role="status">{{ notice }}</p>
          <template v-if="section === 'params'">
            <form aria-label="创作参数" @submit.prevent>
              <p v-if="paramNotice" class="studio-feedback" role="status">{{ paramNotice }}</p>
              <fieldset v-for="mode in ['image', 'video', 'agent']" :key="mode" class="studio-fieldset">
                <legend>{{ { image: '图片创作', video: '视频创作', agent: 'Agent' }[mode] }}</legend>
                <div v-for="group in paramCustomGroups.filter(item => item.mode === mode)" :key="group.key" class="studio-param-row" :data-settings-param="group.mode + ':' + group.key">
                  <div class="studio-param-head">
                    <strong>{{ group.label }}</strong>
                    <label class="studio-param-toggle">
                      <input type="checkbox" :checked="!paramIsHidden(group)" @change="toggleParamGroup(group)" />
                      显示
                    </label>
                  </div>
                  <div v-if="group.options" class="studio-param-chips">
                    <button
                      v-for="option in paramOptions(group)"
                      :key="String(option.value)"
                      type="button"
                      class="studio-param-chip"
                      :class="{ off: option.hidden }"
                      :title="option.hidden ? '点击恢复' : '点击隐藏'"
                      :data-param-option="group.key + ':' + option.value"
                      @click="toggleParamOption(group, option)"
                    >{{ option.label }}<span aria-hidden="true">{{ option.hidden ? '＋' : '×' }}</span></button>
                  </div>
                  <p v-else class="studio-param-hint">用滑杆选择 4–45 秒，上限由模型声明的时长决定。</p>
                  <p class="studio-param-hint">这里勾选的选项就是首页控件里显示的项；取消勾选即在首页隐藏。</p>
                  <div v-if="group.options" class="studio-param-add">
                    <input v-model="paramDraft[paramKey(group)]" :aria-label="'添加' + group.label" :placeholder="'添加自定义' + group.label" maxlength="32" @keydown.enter.prevent="addParamOption(group)" />
                    <button type="button" @click="addParamOption(group)">添加</button>
                  </div>
                </div>
                <button class="studio-param-reset" type="button" @click="resetParamMode(mode)">恢复本组默认</button>
              </fieldset>
            </form>
          </template>
          <template v-if="section === 'about'">
            <form aria-label="版本与更新" @submit.prevent="emit('check-update')">
              <fieldset class="studio-fieldset">
                <legend>当前版本</legend>
                <p>工作台 <b>{{ appVersion || '未知' }}</b><template v-if="appBuild"> · 构建 <code>{{ appBuild.slice(0, 12) }}</code></template></p>
                <p>更新只替换本机程序文件，项目、素材与对话都保留。</p>
                <p v-if="updateState.latest">最新正式版 <b>{{ updateState.latest }}</b></p>
              </fieldset>
              <div class="studio-update-actions">
                <button class="studio-primary" type="submit" :disabled="updateState.checking" data-settings-action="check-update">
                  {{ updateState.checking ? '正在检查…' : '检查更新' }}
                </button>
                <button class="studio-update-secondary" v-if="updateState.latest" type="button" data-settings-action="open-release" @click="emit('open-release')">打开下载页</button>
                <span class="studio-update-status" role="status" data-settings-status="update">{{ updateState.text }}</span>
              </div>
            </form>
          </template>
          <DesktopChannelSettings v-show="section === 'channels'" ref="channelEditor" :busy="busy" :channels="connectionState.channels" :connections="connectionState.connections" :call-script-names="connectionState.callScriptNames" :theme="theme" @refresh="refreshModels" @group-saved="updateSavedGroup" @scripts-changed="updateScriptNames" />
          <template v-if="section === 'routes'">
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
                <p v-if="!routeOptions.length">请先在「渠道」中添加支持此功能的模型。</p>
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
          </template>
          <template v-else-if="section === 'plugins'">
            <section class="studio-card" aria-labelledby="studio-plugins-title">
              <header class="studio-section-head">
                <div>
                  <h3 id="studio-plugins-title">画布插件</h3>
                  <p>勾选后会出现在图片工具菜单里；隐藏的插件不会加载。</p>
                </div>
                <span class="studio-count">{{ canvasPlugins.filter(item => item.enabled).length }} / {{ canvasPlugins.length }} 已启用</span>
              </header>
              <div class="studio-check-list">
                <label v-for="plugin in canvasPlugins" :key="plugin.id" class="studio-check-row" :class="{ on: plugin.enabled }">
                  <input type="checkbox" :checked="plugin.enabled" @change="emit('toggle-plugin', plugin.id, $event.target.checked)" />
                  <span class="studio-check-copy">
                    <strong>{{ plugin.label }}</strong>
                    <small>{{ plugin.batch ? '批量处理' : '单张处理' }}</small>
                  </span>
                </label>
              </div>
            </section>
          </template>
          <template v-else-if="section === 'appearance'">
            <div class="studio-theme-grid" role="radiogroup" aria-label="主题">
              <div
                v-for="item in appearanceThemes"
                :key="item.id"
                class="studio-theme-item"
                :data-theme-card="item.id"
              >
                <div class="studio-theme-card" :class="{ on: appearance.theme === item.id }">
                  <button
                    type="button"
                    role="radio"
                    class="studio-theme-pick"
                    :aria-checked="appearance.theme === item.id"
                    :aria-label="`使用主题 ${item.name}`"
                    @click="chooseTheme(item.id)"
                  >
                    <span class="studio-theme-scene" :class="'is-' + item.id" aria-hidden="true">
                      <span class="studio-thumb-island"></span>
                      <span class="studio-thumb-panel">
                        <span class="studio-thumb-bar"></span>
                        <span class="studio-thumb-line"></span>
                        <span class="studio-thumb-line short"></span>
                      </span>
                      <span class="studio-thumb-card is-a"></span>
                      <span class="studio-thumb-card is-b"></span>
                      <span class="studio-thumb-card is-c"></span>
                    </span>
                    <span class="studio-theme-caption">
                      <span class="studio-theme-name">
                        <strong>{{ item.name }}</strong>
                        <DesktopSettingsIcon v-if="appearance.theme === item.id" class="studio-theme-check" name="check" />
                      </span>
                      <small>{{ item.desc }}</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    class="studio-theme-detail-btn"
                    :aria-expanded="themeDetails[item.id] === true"
                    :aria-label="`${item.name}外观微调`"
                    :title="`${item.name}外观微调`"
                    :data-theme-detail="item.id"
                    @click="toggleThemeDetails(item.id)"
                  ><DesktopSettingsIcon name="sliders" /></button>
                </div>

                <div v-if="themeDetails[item.id] === true" class="studio-theme-params" :data-theme-params="item.id">
                  <div class="studio-param-row">
                    <span class="studio-param-name">明暗</span>
                    <div class="studio-segmented" role="group" aria-label="明暗">
                      <button type="button" :aria-pressed="theme === 'light'" @click="emit('theme', 'light')">浅色</button>
                      <button type="button" :aria-pressed="theme === 'dark'" @click="emit('theme', 'dark')">深色</button>
                    </div>
                  </div>
                  <div class="studio-param-row">
                    <span class="studio-param-name">强调色</span>
                    <div class="studio-param-inline">
                      <input type="color" :value="currentThemeParams.accent || '#2563eb'" aria-label="强调色" @input="setAppearanceParam('accent', $event.target.value)" />
                      <button type="button" class="studio-secondary" @click="setAppearanceParam('accent', '')">默认</button>
                    </div>
                  </div>
                  <div class="studio-param-row">
                    <span class="studio-param-name">圆角</span>
                    <div class="studio-param-inline">
                      <input type="range" min="6" max="24" step="1" :value="currentThemeParams.radius" :aria-label="`圆角 ${currentThemeParams.radius}px`" @input="setAppearanceParam('radius', $event.target.value)" />
                      <b class="studio-param-value">{{ currentThemeParams.radius }}px</b>
                    </div>
                  </div>
                  <div class="studio-param-row">
                    <span class="studio-param-name">弹窗遮罩</span>
                    <div class="studio-param-inline">
                      <input type="range" min="20" max="90" step="1" :value="currentThemeParams.scrim" :aria-label="`遮罩 ${currentThemeParams.scrim}%`" @input="setAppearanceParam('scrim', $event.target.value)" />
                      <b class="studio-param-value">{{ currentThemeParams.scrim }}%</b>
                    </div>
                  </div>
                  <div v-if="item.id === 'glass'" class="studio-param-row">
                    <span class="studio-param-name">玻璃强度</span>
                    <div class="studio-segmented" role="group" aria-label="玻璃强度">
                      <button v-for="level in GLASS_LEVELS" :key="level.value" type="button" :data-appearance="`glass-${level.value}`" :aria-pressed="glassLevel(currentThemeParams.glass).value === level.value" @click="setAppearanceParam('glass', level.value)">{{ level.label }}</button>
                    </div>
                  </div>
                  <div class="studio-theme-foot">
                    <button type="button" class="studio-secondary" data-appearance="reset" @click="resetAppearanceTheme">恢复本主题默认</button>
                    <button type="button" class="studio-secondary" @click="openWorkspaceSetting('appearance')">壁纸与主题管理</button>
                  </div>
                </div>
              </div>
            </div>
            <p class="studio-theme-note">只影响本机界面，不改画布和对话。</p>
          </template>
          <template v-else-if="section === 'system'">
            <section class="studio-card" aria-labelledby="studio-system-title">
              <header class="studio-section-head">
                <div>
                  <h3 id="studio-system-title">偏好设置</h3>
                  <p>控制关闭窗口的行为，以及更多本机选项。</p>
                </div>
              </header>
              <div class="studio-option-list" role="group" aria-label="关闭窗口时">
                <button v-for="option in closeBehaviorOptions" :key="option.value" type="button" :aria-pressed="closeBehavior === option.value" :disabled="busy" @click="saveCloseBehavior(option.value)">
                  <span class="studio-option-radio" :class="{ on: closeBehavior === option.value }" aria-hidden="true"></span>
                  <span class="studio-option-copy"><strong>{{ option.label }}</strong><small>{{ option.desc }}</small></span>
                </button>
              </div>
              <div class="studio-actions studio-more">
                <button type="button" class="studio-secondary" @click="selectTab('storage')">储存设置</button>
                <button type="button" class="studio-secondary" @click="guarded(() => window.walangxDesktop.showTerms())">查看使用条款</button>
              </div>
            </section>
          </template>
          <template v-else-if="section === 'storage'">
            <DesktopStorageSettings />
          </template>
          <template v-else-if="section === 'prompts'">
            <section class="studio-card" aria-labelledby="studio-prompts-title">
              <header class="studio-section-head">
                <div>
                  <h3 id="studio-prompts-title">提示词来源</h3>
                  <p>选择打开提示词库时默认显示的来源；内容随桌面版保存，离线可用。</p>
                </div>
              </header>
              <div v-if="promptSources" class="studio-option-list" role="group" aria-label="默认提示词来源">
                <button type="button" :aria-pressed="!promptSource" @click="emit('prompt-source', '')"><span>全部提示词</span><span>{{ promptSources.reduce((sum, row) => sum + row.count, 0) }} 条</span></button>
                <button v-for="row in promptSources" :key="row.id" type="button" :aria-pressed="promptSource === row.id" @click="emit('prompt-source', row.id)"><span>{{ row.name }}</span><span>{{ row.count }} 条</span></button>
              </div>
              <div class="studio-actions studio-more">
                <button type="button" class="studio-secondary" @click="emit('open-prompts')">打开提示词库</button>
              </div>
            </section>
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
  --thumb-bg:#0b0f16; --thumb-panel:#39424f; --thumb-line:rgba(255,255,255,.16);
  --thumb-wall:#3b5473;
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
  --thumb-bg:#eef2f7; --thumb-panel:#ffffff; --thumb-line:rgba(15,23,42,.10);
  --thumb-wall:#c6d4e4;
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
.studio-pill-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr)); gap:8px; }
.studio-pill { position:relative; display:grid; place-items:center; min-height:36px; padding:4px 9px; text-align:center; border-radius:9px; border:1px solid var(--line); background:var(--field); cursor:pointer; font-size:13px; overflow-wrap:anywhere; }
.studio-pill.on { border-color:var(--accent); background:var(--active); color:var(--active-ink); }
.studio-pill input { position:absolute; width:1px; height:1px; opacity:0; }
.studio-pill:has(:focus-visible) { outline:2px solid var(--accent); outline-offset:2px; }
.studio-checklist { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr)); gap:10px 18px; }
.studio-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.studio-checklist label { display:grid; grid-template-columns:auto minmax(0,1fr); align-items:start; gap:8px; min-width:0; overflow-wrap:anywhere; line-height:1.45; cursor:pointer; }
.studio-checklist label input { margin-top:2px; }
@media (max-width:1180px) { .studio-checklist { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media (max-width:760px) { .studio-checklist { grid-template-columns:minmax(0,1fr); } }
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
.studio-param-row { display:grid; gap:6px; padding:8px 0; border-bottom:1px solid var(--studio-line, rgba(128,128,128,.18)); }
.studio-param-head { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.studio-param-toggle { display:inline-flex; align-items:center; gap:6px; font-size:12px; color:var(--ui-muted); cursor:pointer; }
.studio-param-chips { display:flex; flex-wrap:wrap; gap:6px; }
.studio-param-chip { display:inline-flex; align-items:center; gap:6px; padding:3px 9px; border:1px solid var(--studio-line, rgba(128,128,128,.28)); border-radius:999px; background:transparent; color:inherit; font:inherit; font-size:12px; cursor:pointer; }
.studio-param-chip span { opacity:.55; }
.studio-param-chip.off { opacity:.45; text-decoration:line-through; }
.studio-param-add { display:flex; gap:8px; align-items:center; }
.studio-param-add input { flex:1 1 auto; min-width:0; padding:5px 9px; border:1px solid var(--studio-line, rgba(128,128,128,.28)); border-radius:8px; background:transparent; color:inherit; font:inherit; font-size:12px; }
.studio-param-add button, .studio-param-reset { padding:4px 10px; border:1px solid var(--studio-line, rgba(128,128,128,.28)); border-radius:8px; background:transparent; color:inherit; font:inherit; font-size:12px; cursor:pointer; }
.studio-param-hint { margin:0; font-size:11.5px; color:var(--ui-muted); }
.studio-update-actions { display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-top:14px; }
.studio-update-actions .studio-primary { justify-self:start; }
.studio-update-secondary {
  padding:8px 14px; border-radius:8px; font:inherit; font-size:13px; cursor:pointer;
  border:1px solid var(--studio-line, rgba(128,128,128,.32)); background:transparent; color:inherit;
}
.studio-update-secondary:hover { background:rgba(128,128,128,.12); }
.studio-update-status { font-size:12.5px; opacity:.72; min-height:18px; }
/* ── 设置面板统一规范 ─────────────────────────────
   内容铺满面板可用宽度：网格类分组按容器自适应列数，线性表单另设可读上限。 */
.studio-settings-body { --studio-measure: 100%; }
.studio-settings-body > :not(.studio-channel-page) { max-width: var(--studio-measure); }
.studio-settings-body > form > *,
.studio-settings-body > section { max-width: var(--studio-measure); }
.studio-card { display: grid; gap: 14px; padding: 16px 18px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--field); }
.studio-card + .studio-card { margin-top: 16px; }
.studio-section-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.studio-section-head h3 { margin: 0; font-size: 14px; font-weight: 650; }
.studio-section-head p { margin: 4px 0 0; font-size: 12px; line-height: 1.55; color: var(--muted); }
.studio-count { flex: none; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, currentColor 8%, transparent); color: var(--muted); font-size: 11px; line-height: 1.6; white-space: nowrap; }
.studio-check-list { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.studio-check-row { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 10px; min-height: 74px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); cursor: pointer; transition: border-color .15s ease, background-color .15s ease; }
.studio-check-row:hover { border-color: color-mix(in srgb, var(--accent) 42%, var(--line)); background: var(--field-hover); }
.studio-check-row.on { border-color: color-mix(in srgb, var(--accent) 55%, var(--line)); }
.studio-check-row input { margin: 2px 0 0; }
.studio-check-copy { display: grid; gap: 3px; min-width: 0; }
.studio-check-copy strong { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.studio-check-copy small { color: var(--muted); font-size: 11.5px; }
@media (max-width: 1180px) { .studio-check-list { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 860px) { .studio-check-list { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 560px) { .studio-check-list { grid-template-columns: minmax(0, 1fr); } }
.studio-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-top: 12px; border-top: 1px solid color-mix(in srgb, var(--line) 60%, transparent); }
.studio-card > .studio-row:first-of-type { padding-top: 0; border-top: 0; }
.studio-row-copy { display: grid; gap: 3px; min-width: 0; }
.studio-row-copy strong { font-size: 13px; font-weight: 600; }
.studio-row-copy small { color: var(--muted); font-size: 11.5px; line-height: 1.5; }
.studio-segmented { display: inline-flex; flex: none; padding: 3px; gap: 3px; border: 1px solid var(--line); border-radius: 9px; background: color-mix(in srgb, currentColor 4%, transparent); }
.studio-segmented button { padding: 5px 14px; border: 0; border-radius: 6px; background: transparent; color: var(--muted); font: inherit; font-size: 12.5px; cursor: pointer; }
.studio-segmented button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent, #fff); }
.studio-secondary { flex: none; padding: 6px 12px; border: 1px solid var(--line); border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: 12.5px; cursor: pointer; }
.studio-secondary:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
@media (max-width: 760px) {
  .studio-row { flex-direction: column; align-items: stretch; gap: 8px; }
  .studio-segmented, .studio-secondary { align-self: flex-start; }
}
/* 偏好设置：单选行与卡片一致 */
.studio-option-list { max-width: 760px; gap: 4px; margin: 0; }
/* 偏好设置：选项铺成等宽卡片，避免右侧留下大片空白。 */
.studio-card[aria-labelledby="studio-system-title"] .studio-option-list {
  max-width: none;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: 8px;
}
.studio-option-list > button, .studio-option-list > label, .studio-option-list > li { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 38px; padding: 8px 10px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.studio-option-list > :is(button, label):has(.studio-option-radio) { display: grid; grid-template-columns: auto minmax(0, 1fr); justify-content: start; }
.studio-option-list > button:hover, .studio-option-list > label:hover { background: color-mix(in srgb, currentColor 5%, transparent); }
.studio-option-list > button[aria-pressed="true"] { border-color: color-mix(in srgb, var(--accent) 42%, transparent); background: color-mix(in srgb, var(--accent) 10%, transparent); }
.studio-option-radio { width: 14px; height: 14px; border-radius: 50%; border: 1.5px solid color-mix(in srgb, currentColor 34%, transparent); }
.studio-option-radio.on { border-color: var(--accent); background: radial-gradient(circle, var(--accent) 0 42%, transparent 46%); }
.studio-option-copy { display: grid; gap: 2px; min-width: 0; }
.studio-option-copy strong { font-size: 13px; font-weight: 600; }
.studio-option-copy small { color: var(--muted); font-size: 11.5px; line-height: 1.5; }
/* 外观：一块底色、一组内容块、一行说明。内缩统一 6%，内间距与外间距按 10:16 取样。 */
.studio-theme-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 16px; align-items: start; }
.studio-theme-item { display: grid; gap: 10px; align-content: start; min-width: 0; }
.studio-theme-card {
  position: relative;
  aspect-ratio: 16 / 9;
  border-radius: 14px;
  overflow: hidden;
  background-color: var(--thumb-bg);
  /* 同色相的环境光 + 画布点阵，最多两层。 */
  background-image:
    radial-gradient(120% 82% at 0% 0%, color-mix(in srgb, var(--thumb-wall) 60%, transparent), transparent 70%),
    radial-gradient(circle, color-mix(in srgb, var(--ink) 7%, transparent) 1px, transparent 1.1px);
  background-size: 100% 100%, 16px 16px;
  transition: box-shadow .15s ease;
}
.studio-theme-card:hover { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ink) 16%, transparent); }
.studio-theme-card.on { box-shadow: inset 0 0 0 2px var(--accent); }
.studio-theme-card .studio-theme-pick { position: absolute; inset: 0; display: block; width: 100%; padding: 0; border: 0; border-radius: inherit; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.studio-theme-scene { position: absolute; inset: 0; }
/* 顶栏、面板与画布卡片共用 6% 内缩和 6% 栏间距。 */
.studio-thumb-island { position: absolute; left: 6%; top: 6%; width: 26%; height: 5%; border-radius: 999px; border: 0; background: color-mix(in srgb, var(--thumb-panel) 92%, transparent); }
.studio-thumb-panel { position: absolute; left: 6%; top: 18%; width: 26%; height: 40%; display: grid; grid-template-rows: auto auto auto; align-content: start; gap: 7%; padding: 5%; border-radius: 6px; border: 0; background: var(--thumb-panel); }
.studio-thumb-bar { display: block; width: 52%; height: 7%; min-height: 2px; border-radius: 2px; background: color-mix(in srgb, var(--ink) 46%, transparent); }
.studio-thumb-line { display: block; width: 100%; height: 6%; min-height: 2px; border-radius: 2px; background: color-mix(in srgb, var(--ink) 24%, transparent); }
.studio-thumb-line.short { width: 64%; }
.studio-thumb-card { position: absolute; border-radius: 5px; border: 0; background: color-mix(in srgb, var(--thumb-panel) 80%, var(--thumb-bg)); }
.studio-thumb-card.is-a { left: 38%; top: 18%; width: 26%; height: 22%; }
.studio-thumb-card.is-b { left: 38%; top: 46%; width: 26%; height: 12%; }
.studio-thumb-card.is-c { left: 70%; top: 18%; width: 24%; height: 12%; }
.studio-theme-scene.is-glass .studio-thumb-panel,
.studio-theme-scene.is-glass .studio-thumb-island,
.studio-theme-scene.is-glass .studio-thumb-card {
  border: 0;
  background: color-mix(in srgb, var(--thumb-panel) 44%, transparent);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .55);
  -webkit-backdrop-filter: blur(4px) saturate(1.05);
  backdrop-filter: blur(4px) saturate(1.05);
}
.studio-theme-scene.is-glass .studio-thumb-line { background: color-mix(in srgb, var(--ink) 32%, transparent); }
.studio-theme-scene.is-glass .studio-thumb-bar { background: color-mix(in srgb, var(--ink) 56%, transparent); }
/* 说明压在底部渐隐带上，左右内缩与内容块同为 6%。 */
.studio-theme-caption { position: absolute; left: 0; right: 0; bottom: 0; display: grid; gap: 3px; padding: 26px 6% 6%; background: linear-gradient(180deg, transparent, color-mix(in srgb, var(--thumb-bg) 94%, transparent) 54%); color: var(--ink); }
.studio-theme-name { display: flex; align-items: center; gap: 6px; min-width: 0; }
.studio-theme-name strong { min-width: 0; font-size: 13.5px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.studio-theme-check { flex: none; width: 14px; height: 14px; color: var(--accent); }
.studio-theme-caption small { display: -webkit-box; font-size: 11.5px; line-height: 1.5; opacity: .76; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; }
/* 微调：右上角的无框图标按钮，同样贴在 6% 内缩线上。 */
.studio-theme-card .studio-theme-detail-btn { position: absolute; right: 6%; top: 6%; z-index: 2; display: grid; place-items: center; min-width: 28px; min-height: 28px; padding: 0; border: 0; border-radius: 8px; background: transparent; color: var(--ink); opacity: .72; }
.studio-theme-card .studio-theme-detail-btn svg { width: 15px; height: 15px; }
.studio-theme-card .studio-theme-detail-btn:hover:not(:disabled) { opacity: 1; background: color-mix(in srgb, var(--ink) 14%, transparent); }
.studio-theme-card .studio-theme-detail-btn[aria-expanded="true"] { opacity: 1; background: color-mix(in srgb, var(--accent) 28%, transparent); }
.studio-theme-params { display: grid; gap: 2px; }
@media (max-width: 620px) {
  .studio-theme-grid { grid-template-columns: minmax(0, 1fr); }
}
.studio-theme-note { margin: 14px 2px 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
.studio-param-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 10px; }
.studio-param-name { color: var(--muted); font-size: 12px; }
.studio-theme-foot { display: flex; gap: 8px; flex-wrap: wrap; padding-top: 12px; }
.studio-param-inline { display: inline-flex; align-items: center; gap: 10px; flex: none; }
.studio-param-inline input[type="range"] { width: clamp(96px, 14vw, 168px); accent-color: var(--accent); }
.studio-param-inline input[type="color"] { width: 26px; height: 26px; padding: 0; border: 1px solid var(--line); border-radius: 50%; background: transparent; cursor: pointer; }
.studio-param-value { min-width: 42px; font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; }
</style>
