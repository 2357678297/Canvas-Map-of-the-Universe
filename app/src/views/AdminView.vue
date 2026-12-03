<template>
  <!-- 后台固定深色控制台（console-theme.css），不随前台浅色 / 深色切换 -->
  <div class="admin-page" data-theme="dark" data-console="v4" :class="{ 'is-rail-collapsed': railCollapsed }">
    <div class="admin-inner">

      <AdminSidebar
        :active-group="activeAdminGroup"
        :items="ADMIN_GROUP_OPTIONS"
        :collapsed="railCollapsed"
        @select="setAdminGroup"
      />

      <!-- 顶栏只承载「折叠 + 当前位置」，不重复侧栏的模块列表（2026-08-30 去冗余的约束保留） -->
      <header class="admin-console-topbar">
        <button
          type="button"
          class="admin-console-toggle"
          :title="railCollapsed ? '展开侧栏' : '折叠侧栏'"
          :aria-label="railCollapsed ? '展开侧栏' : '折叠侧栏'"
          :aria-expanded="!railCollapsed"
          @click="toggleRail"
        >☰</button>
        <div class="admin-console-crumb">
          <h1>{{ adminGroupMeta.label }}<template v-if="activeAdminGroup === 'system'"><span aria-hidden="true"> / </span>{{ activeSystemSectionMeta.label }}</template></h1>
          <p>{{ activeAdminGroup === 'system' ? activeSystemSectionMeta.hint : adminGroupMeta.hint }}</p>
        </div>
      </header>

      <main class="admin-main">
      <AdminSystemTabs
        v-if="activeAdminGroup === 'system'"
        :active-section="activeSystemSection"
        :hint="activeSystemSectionMeta.hint"
        :items="SYSTEM_SECTION_OPTIONS"
        :status="activeAdminSurfaceState.status"
        @select="setSystemSection"
      />
      <!-- ─── Section: 后台 Agent 助手 ─── -->
            <AdminAgentGroup v-if="activeAdminGroup === 'agent'" />
            <AdminUiThemeGroup v-if="activeAdminGroup === 'ui'" />

      

            <AdminSystemGroup v-if="activeAdminGroup === 'system'" />

      <!-- ─── Section: 通知与巡检 ─── -->
      

      <!-- ─── Section: 图片模型路由 ─── -->
            <AdminResourcesGroup v-if="activeAdminGroup === 'resources'" />
            <AdminArchPage v-if="activeAdminGroup === 'arch'" />

      <!-- ─── Section: AI 模型配置 ─── -->
      

      <!-- ─── Section: AI 聊天权益 ─── -->
            <AdminCommerceGroup v-if="activeAdminGroup === 'commerce'" />

      <!-- ─── Section: 订阅套餐 ─── -->
      

      <!-- ─── Section: 代理分销 ─── -->
      

      <!-- ─── Section: 邀请奖励配置 ─── -->
      

      <!-- ─── Section: OSS 媒体存储 ─── -->
      

      

      <!-- ─── Section: 服务器控制 ─── -->
      

      <!-- ─── 2-Col: 积分定价 + 公告 ─── -->
      

	      <!-- ─── Section: 冒泡提示管理 ─── -->
	      

	      <!-- ─── Section: 内容管理（标签+图片） ─── -->
	      

      <!-- ─── Section: SMTP 邮箱配置 ─── -->
      

      <!-- ─── Section: 系统日志 ─── -->
      

      <!-- ─── Section: 维护模式 / 任务日志 ─── -->
      

      

      <!-- ─── Section: 用户权益与权益券 ─── -->
            <AdminUsersGroup v-if="activeAdminGroup === 'users'" />

      <!-- ─── Section: 用户管理 ─── -->
      

      </main>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, defineAsyncComponent, provide, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import '../styles/admin/admin.css'
import '../styles/admin/console-theme.css'
import AdminSidebar from '../components/admin/shell/AdminSidebar.vue'
import AdminSystemTabs from '../components/admin/shell/AdminSystemTabs.vue'
const AdminResourcesGroup = defineAsyncComponent(() => import('../components/admin/groups/AdminResourcesGroup.vue'))
const AdminArchPage = defineAsyncComponent(() => import('../components/admin/resources/AdminArchPage.vue'))
const AdminCommerceGroup = defineAsyncComponent(() => import('../components/admin/groups/AdminCommerceGroup.vue'))
const AdminUsersGroup = defineAsyncComponent(() => import('../components/admin/groups/AdminUsersGroup.vue'))
const AdminSystemGroup = defineAsyncComponent(() => import('../components/admin/groups/AdminSystemGroup.vue'))
const AdminAgentGroup = defineAsyncComponent(() => import('../components/admin/groups/AdminAgentGroup.vue'))
const AdminUiThemeGroup = defineAsyncComponent(() => import('../components/admin/groups/AdminUiThemeGroup.vue'))
import { useApi } from '../composables/useApi'
import { modelPricingFeatures, normalizeModelPricingFeature } from '../../shared/model-pricing.js'
import {
  IMAGE_QUALITY_KEYS,
  IMAGE_QUALITY_LABELS,
  isGptImage2ModelId,
  normalizeImageQualityForModel,
  normalizeQualityResolutionSurcharges,
  supportedImageQualities,
} from '../../shared/image-quality-pricing.js'
import { normalizeVideoResolutionKey, normalizeVideoResolutionList, VIDEO_RESOLUTION_KEYS, VIDEO_RESOLUTION_LABELS } from '../../shared/video-pricing.js'
import { MEDIA_DURATION_OPTIONS, normalizeMediaPricing } from '../../shared/media-pricing.js'
import { modelIconPath as resolveModelIconPath } from '../utils/model-icons.js'
import { createAdminSurfaceLoader } from '../utils/admin-surface-loader.js'


import { useAdminHealthOperations } from '../composables/admin/useAdminHealthOperations.js'
import { useAdminNotifyOperations } from '../composables/admin/useAdminNotifyOperations.js'
import { useAdminReleaseOperations } from '../composables/admin/useAdminReleaseOperations.js'
import { useAdminRuntimeOperations } from '../composables/admin/useAdminRuntimeOperations.js'
import { useAdminStorageOperations } from '../composables/admin/useAdminStorageOperations.js'
import {
  IMAGE_RESOLUTION_OPTIONS,
  normalizeImageResolutionForModel,
  supportedImageResolutions,
} from '../../shared/image-resolution-options.js'

const RichEditor = defineAsyncComponent(() => import('../components/RichEditor.vue'))
const LalangPresetEditor = defineAsyncComponent(() => import('../components/LalangPresetEditor.vue'))
const { api } = useApi()
const route = useRoute()
const RAIL_COLLAPSED_STORAGE_KEY = 'walangx.admin.rail-collapsed'
const railCollapsed = ref(false)
try { railCollapsed.value = window.localStorage.getItem(RAIL_COLLAPSED_STORAGE_KEY) === '1' } catch {}
function toggleRail() {
  railCollapsed.value = !railCollapsed.value
  try { window.localStorage.setItem(RAIL_COLLAPSED_STORAGE_KEY, railCollapsed.value ? '1' : '0') } catch {}
}
const adminDateTime = value => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '暂无'
const storageOperations = useAdminStorageOperations({ api, formatReleaseTime: adminDateTime })
const notifyOperations = useAdminNotifyOperations({ api, formatChannelTime: adminDateTime })
const runtimeOperations = useAdminRuntimeOperations({ api })
const releaseOperations = useAdminReleaseOperations({ api })
const ADMIN_NAV_STORAGE_KEY = 'walangx-admin-navigation'
const ADMIN_GROUP_OPTIONS = [
  { id: 'resources', icon: '▣', label: '资源管理', hint: '路由 · 模型 · 定价 · 内容' },
  { id: 'arch', icon: '⌘', label: '架构图', hint: '供应商链路 · 五层架构' },
  { id: 'commerce', icon: '◈', label: '商业配置', hint: '聊天权益 · 奖励' },
  { id: 'users', icon: '◎', label: '用户会员', hint: '账号 · 权限 · 卡密' },
  { id: 'system', icon: '⚙', label: '系统运维', hint: '通知 · 服务器 · 日志' },
  { id: 'agent', icon: '✦', label: 'Agent 助手', hint: '预设 · 诊断 · 确认操作' },
  { id: 'ui', icon: '◐', label: '界面主控', hint: '色板 · 对话卡预览 · 发布' },
]
const ADMIN_GROUP_IDS = ADMIN_GROUP_OPTIONS.map(item => item.id)
const SYSTEM_SECTION_OPTIONS = [
  { id: 'health', label: '运行状态', hint: '故障与恢复' },
  { id: 'notify', label: '通知通信', hint: '巡检与邮箱' },
  { id: 'storage', label: '存储备份', hint: 'OSS 与业务快照' },
  { id: 'runtime', label: '任务日志', hint: '服务器与任务追踪' },
  { id: 'release', label: '发布记录', hint: '摘要与公告' },
]
const SYSTEM_SECTION_IDS = SYSTEM_SECTION_OPTIONS.map(item => item.id)
function readAdminNavigation() {
  try {
    const value = JSON.parse(window.localStorage.getItem(ADMIN_NAV_STORAGE_KEY) || '{}')
    return {
      group: ADMIN_GROUP_IDS.includes(value.group) ? value.group : 'resources',
      systemSection: SYSTEM_SECTION_IDS.includes(value.systemSection) ? value.systemSection : 'health',
    }
  } catch {
    return { group: 'resources', systemSection: 'health' }
  }
}
const initialAdminNavigation = readAdminNavigation()
if (route.params.workspace) initialAdminNavigation.group = 'resources'
const activeAdminGroup = ref(initialAdminNavigation.group)
const activeSystemSection = ref(initialAdminNavigation.systemSection)
const adminSurfaceStates = reactive({})
let adminSurfaceLoader = null
const ADMIN_GROUP_META = {
  resources: { label: '资源管理', hint: '统一路由 · 模型顺序 · 统一定价 · 内容资产' },
  arch: { label: '架构图', hint: '供应商链路 · 五层架构' },
  commerce: { label: '商业配置', hint: '聊天权益 · 签到与邀请奖励' },
  users: { label: '用户会员', hint: '账号权限 · 会员 · 卡密' },
  system: { label: '系统运维', hint: '通知巡检 · 服务器 · 日志' },
  agent: { label: 'Agent 助手', hint: '只读诊断 · 操作需确认' },
  ui: { label: '界面主控', hint: '草稿调试 · 对话卡舞台 · 发布回滚' },
}
const adminGroupMeta = computed(() => ADMIN_GROUP_META[activeAdminGroup.value] || ADMIN_GROUP_META.resources)
const activeSystemSectionMeta = computed(() => SYSTEM_SECTION_OPTIONS.find(item => item.id === activeSystemSection.value) || SYSTEM_SECTION_OPTIONS[0])
const activeAdminSurfaceKey = computed(() => activeAdminGroup.value === 'system' ? `system:${activeSystemSection.value}` : activeAdminGroup.value)
const activeAdminSurfaceState = computed(() => adminSurfaceStates[activeAdminSurfaceKey.value] || { status: 'idle' })
function persistAdminNavigation() {
  try {
    window.localStorage.setItem(ADMIN_NAV_STORAGE_KEY, JSON.stringify({ group: activeAdminGroup.value, systemSection: activeSystemSection.value }))
  } catch {}
}
function loadAdminSurface(key, options) {
  return adminSurfaceLoader?.load(key, options) || Promise.resolve({ key, status: 'idle' })
}
function setAdminGroup(group) {
  if (!ADMIN_GROUP_IDS.includes(group)) return
  activeAdminGroup.value = group
  persistAdminNavigation()
  loadAdminSurface(activeAdminSurfaceKey.value)
  try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch {}
}

watch(() => route.params.workspace, workspace => {
  if (!workspace || activeAdminGroup.value === 'resources') return
  activeAdminGroup.value = 'resources'
  persistAdminNavigation()
  loadAdminSurface('resources')
})
function setSystemSection(section) {
  if (!SYSTEM_SECTION_IDS.includes(section)) return
  activeSystemSection.value = section
  persistAdminNavigation()
  loadAdminSurface(activeAdminSurfaceKey.value)
  try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch {}
}


// 全部档案卡片是否对应一个真实 catalog model：group.id 在 models 中真实存在且非内部配置键。
// 供应商连接、路由组或合成展示组不会命中，避免误删连接/组。


async function fetchUpscaleAdminConfig() {
  try {
    const r = await api.request('GET', '/api/admin/upscale-config')
    if (r?.config) upscaleAdminConfig.value = {
      modelIds: [...(r.config.modelIds || [])],
      defaultModelId: r.config.defaultModelId || r.config.modelIds?.[0] || '',
      modelCosts: Object.fromEntries((r.config.availableModels || []).map(model => [
        model.id,
        Math.max(0, Number(r.config.modelCosts?.[model.id] ?? r.config.costCredits ?? 200) || 0),
      ])),
      availableModels: [...(r.config.availableModels || [])],
    }
  } catch (e) {
    upscaleAdminMsg.value = { ok: false, text: '4K 配置加载失败: ' + (e.message || '未知错误') }
  }
}


// ─── 敏感字段显示控制 ───


// ─── 屏蔽敏感信息（仅用于受控输入框的值显示） ───
function maskSensitive(val, showStart = 4, showEnd = 4) {
  if (!val) return ''
  if (val.length <= showStart + showEnd + 4) return '••••••••'
  return val.substring(0, showStart) + '••••' + val.substring(val.length - showEnd)
}

const models = ref({})
const capabilityProfiles = ref([])
const providerPresets = ref([])
const providerConnections = ref([])
const routeGroups = ref([])
const routeBindings = ref({})


async function fetchModelRouting() {
  const result = await api.request('GET', '/api/admin/model-routing')
  capabilityProfiles.value = Array.isArray(result.capabilityProfiles) ? result.capabilityProfiles : []
  providerPresets.value = Array.isArray(result.presets) ? result.presets : []
  providerConnections.value = Array.isArray(result.connections) ? result.connections : []
  routeGroups.value = Array.isArray(result.routeGroups) ? result.routeGroups : []
  routeBindings.value = result.bindings || {}
}


const providerHealth = ref({ groups: [], providers: [], records: [] })
const providerProbeDraft = reactive({})

const providerRuntimeRunning = reactive({})
const healthOperations = useAdminHealthOperations({ api, fetchProviderHealth: () => fetchProviderHealth(), formatProviderTestTime, providerRuntimeRunning })


const defaultProviderProbe = () => ({
  enabled: false,
  scheduleEnabled: false,
  scheduleTime: '12:00',
  timezone: 'Asia/Shanghai',
  resolution: '1K',
  ratio: '1:1',
  quality: 'low',
  prompt: 'Create a simple blue circle on a plain white background.',
  videoPrompt: 'Create a short product turntable video on a plain background.',
  duration: 5,
  textPrompt: 'Reply with exactly: WALANGX_OK',
  visionPrompt: 'Read the uppercase word inside the red rectangle. Reply with that word only.',
  mediaPrompt: 'The one-second video changes from a red screen to a green screen. Reply with exactly: GREEN.',
  expectedMediaText: 'GREEN',
  target: 'blue circle',
  instruction: 'Split the image into distinct non-overlapping editable layers.',
  layers: 4,
  expectedText: 'WALANGX',
})


function syncProviderProbeDraft(rows = []) {
  for (const provider of rows) {
    providerProbeDraft[provider.id] = { ...defaultProviderProbe(), ...(provider.probe || {}) }
  }
}


function formatProviderTestTime(value) {
  if (!value) return '等待完成'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { hour12: false })
}

async function fetchProviderHealth() {
  try {
    const result = await api.request('GET', '/api/admin/provider-health')
    providerHealth.value = result || { groups: [], providers: [], records: [] }
    syncProviderProbeDraft(providerHealth.value.providers || [])
  } catch (error) {
    publicModelOrderMsg.value = { ok: false, text: '供应商健康状态加载失败' }
  }
}


const publicModelOrder = ref([])
const savedPublicModelOrder = ref([])

const publicModelOrderMsg = ref(null)


function adminModelIcon(modelId = '') {
  return resolveModelIconPath(modelId) || '/favicon.png'
}


const imageProviders = ref({ schemaVersion: 1, defaultProfileId: '', profiles: [] })
const imageProviderMsg = ref(null)
const imageProviderSaving = ref(false)
const imageProviderTesting = ref(false)
const imageProviderSecretInput = ref('')
const imageProviderForm = ref(defaultImageProviderForm())
const imageProviderEditingExisting = computed(() => imageProviders.value.profiles.some(p => p.id === imageProviderForm.value.id))

function defaultImageProviderForm() {
  return {
    id: 'gpt-image2',
    displayName: 'GPT-Image2 统一渠道',
    protocol: 'openAiImages',
    authMode: 'xApiKey',
    baseUrl: '',
    generationPath: '/v1/images/generations',
    model: 'gpt-image2',
    enabled: true,
    timeoutSeconds: 120,
    maxRequestsPerHour: 60,
    hasCredential: false,
    credentialHint: '',
  }
}

function imageProviderHost(provider) {
  const endpoint = provider?.endpoint || provider?.baseUrl || ''
  try {
    return new URL(endpoint).host || '未设置地址'
  } catch {
    return endpoint || '未设置地址'
  }
}

function publicImageProviderPayload() {
  return {
    id: imageProviderForm.value.id,
    displayName: imageProviderForm.value.displayName,
    protocol: imageProviderForm.value.protocol,
    authMode: imageProviderForm.value.authMode,
    baseUrl: imageProviderForm.value.baseUrl,
    generationPath: imageProviderForm.value.generationPath,
    model: imageProviderForm.value.model,
    enabled: imageProviderForm.value.enabled,
    timeoutSeconds: Number(imageProviderForm.value.timeoutSeconds || 120),
    maxRequestsPerHour: Number(imageProviderForm.value.maxRequestsPerHour || 60),
  }
}

async function fetchImageProviders() {
  try {
    const r = await api.request('GET', '/api/admin/image-providers')
    imageProviders.value = {
      schemaVersion: r.schemaVersion || 1,
      defaultProfileId: r.defaultProfileId || '',
      profiles: Array.isArray(r.profiles) ? r.profiles : [],
    }
    if (!imageProviderForm.value.id && imageProviders.value.profiles[0]) editImageProvider(imageProviders.value.profiles[0])
  } catch (e) {
    imageProviderMsg.value = { ok: false, text: '渠道加载失败: ' + (e.message || '未知') }
  }
}

function editImageProvider(profile) {
  imageProviderForm.value = {
    ...defaultImageProviderForm(),
    ...profile,
    timeoutSeconds: Number(profile.timeoutSeconds || 120),
    maxRequestsPerHour: Number(profile.maxRequestsPerHour || 60),
  }
  imageProviderSecretInput.value = ''
  imageProviderMsg.value = null
}

function newImageProvider() {
  imageProviderForm.value = defaultImageProviderForm()
  imageProviderSecretInput.value = ''
  imageProviderMsg.value = null
}

async function saveImageProvider() {
  imageProviderSaving.value = true
  imageProviderMsg.value = { ok: false, text: '保存渠道中...' }
  try {
    const existing = imageProviderEditingExisting.value
    const payload = publicImageProviderPayload()
    const path = existing ? `/api/admin/image-providers/${encodeURIComponent(payload.id)}` : '/api/admin/image-providers'
    await api.request(existing ? 'PUT' : 'POST', path, payload)
    if (imageProviderSecretInput.value.trim()) {
      await api.request('PUT', `/api/admin/image-providers/${encodeURIComponent(payload.id)}/credential`, { apiKey: imageProviderSecretInput.value.trim() })
      imageProviderSecretInput.value = ''
    }
    await fetchImageProviders()
    const updated = imageProviders.value.profiles.find(p => p.id === payload.id)
    if (updated) editImageProvider(updated)
    imageProviderMsg.value = { ok: true, text: '渠道已保存，密钥不会回显' }
  } catch (e) {
    imageProviderMsg.value = { ok: false, text: '保存失败: ' + (e.error || e.message || '未知') }
  } finally {
    imageProviderSaving.value = false
  }
}

async function testImageProvider() {
  if (!imageProviderForm.value.id) return
  imageProviderTesting.value = true
  imageProviderMsg.value = { ok: false, text: '正在测试渠道连接...' }
  try {
    const r = await api.request('POST', `/api/admin/image-providers/${encodeURIComponent(imageProviderForm.value.id)}/test-connection`)
    await fetchImageProviders()
    const updated = imageProviders.value.profiles.find(p => p.id === imageProviderForm.value.id)
    if (updated) editImageProvider(updated)
    imageProviderMsg.value = { ok: Boolean(r.result?.passed), text: r.result?.passed ? `连接可达 · ${r.result.elapsedMs || 0}ms` : (r.result?.message || '连接未通过') }
  } catch (e) {
    imageProviderMsg.value = { ok: false, text: '测试失败: ' + (e.error || e.message || '未知') }
  } finally {
    imageProviderTesting.value = false
  }
}

async function setDefaultImageProvider() {
  if (!imageProviderForm.value.id) return
  imageProviderMsg.value = { ok: false, text: '正在设置默认渠道...' }
  try {
    const r = await api.request('PUT', `/api/admin/image-providers/default/${encodeURIComponent(imageProviderForm.value.id)}`)
    imageProviders.value = {
      schemaVersion: r.schemaVersion || 1,
      defaultProfileId: r.defaultProfileId || imageProviderForm.value.id,
      profiles: Array.isArray(r.profiles) ? r.profiles : imageProviders.value.profiles,
    }
    imageProviderMsg.value = { ok: true, text: '已设为默认渠道' }
  } catch (e) {
    imageProviderMsg.value = { ok: false, text: '设置失败: ' + (e.error || e.message || '未知') }
  }
}

function applyAdminModelsResponse(response = {}) {
  models.value = response.models || {}
  if (response.routeBindings && typeof response.routeBindings === 'object') {
    routeBindings.value = { ...response.routeBindings }
  }
  const order = Array.isArray(response.publicModelOrder)
    ? response.publicModelOrder.filter(id => models.value[id])
    : []
  publicModelOrder.value = [...order]
  savedPublicModelOrder.value = [...order]
}

const reloadAdminModels = async () => {
  publicModelOrderMsg.value = null
  try {
    applyAdminModelsResponse(await api.request('GET', '/api/admin/models'))
    await Promise.all([fetchProviderHealth(), fetchModelRouting()])
  } catch (e) {
    publicModelOrderMsg.value = { ok: false, text: '顺序加载失败' }
  }
}


const createModelId = ref('')
const createModelLabel = ref('')
const createModelRole = ref('generate')
const createModelMsg = ref(null)

const submitCreateModel = async () => {
  const id = createModelId.value.trim()
  if (!id) { createModelMsg.value = { ok: false, text: '模型 ID 不能为空' }; return }
  createModelMsg.value = { ok: false, text: '创建中...' }
  try {
    await api.request('POST', '/api/admin/models', {
      modelId: id,
      config: {
        label: createModelLabel.value.trim() || id,
        role: createModelRole.value,
        protocol: createModelRole.value === 'video-generate' ? 'poyo-seedance' : createModelRole.value === 'video-understanding' ? 'openai-video-understanding' : '',
        active: true,
      }
    })
    const r = await api.request('GET', '/api/admin/models')
    applyAdminModelsResponse(r)
    showCreateModel.value = false
    createModelId.value = ''
    createModelLabel.value = ''
    createModelRole.value = 'generate'
    createModelMsg.value = null
  } catch (e) {
    createModelMsg.value = { ok: false, text: '创建失败: ' + (e.message || e.error || '未知') }
  }
}


function editableVideoDurationCapabilities(model = {}) {
  const configured = model.videoCapabilities && typeof model.videoCapabilities === 'object' ? model.videoCapabilities : {}
  const options = Array.isArray(configured.durationOptions)
    ? [...new Set(configured.durationOptions.map(Number).filter(value => Number.isFinite(value) && value >= 1 && value <= 60).map(Math.round))].sort((left, right) => left - right)
    : []
  const min = Math.min(60, Math.max(1, Math.round(Number(configured.durationMin) || options[0] || 1)))
  const max = Math.max(min, Math.min(60, Math.round(Number(configured.durationMax) || options.at(-1) || min)))
  const step = Math.min(max - min || 1, Math.max(1, Math.round(Number(configured.durationStep) || 1)))
  return { min, max, step, options: options.filter(value => value >= min && value <= max) }
}
function editableVideoDurationOptions(model = {}) {
  const capabilities = editableVideoDurationCapabilities(model)
  if (capabilities.options.length) return capabilities.options
  const values = []
  for (let value = capabilities.min; value <= capabilities.max; value += capabilities.step) values.push(value)
  if (!values.includes(capabilities.max)) values.push(capabilities.max)
  return values
}


// ─── OpenAPI 文档配置 ───
const openApiCfgs = ref({})
const apiFieldNames = computed(() => {
  if (!openApiDialog.parsed?.fields) return []
  return Object.keys(openApiDialog.parsed.fields)
})
const extraFieldNames = computed(() => {
  if (!openApiDialog.parsed?.fields) return []
  const mapped = new Set(Object.values(openApiDialog.mapping).filter(Boolean))
  return Object.keys(openApiDialog.parsed.fields).filter(f => !mapped.has(f))
})

const openApiDialog = reactive({
  visible: false,
  modelId: '',
  fetchUrl: '',
  fetching: false,
  rawSpec: '',
  parsing: false,
  parseErr: '',
  parsed: null,
  mapping: { prompt: '', images: '', ratio: '', imageSize: '', model: '' },
  extraVals: {},
  textPath: '',
  imagePath: '',
  saving: false,
  cfgMsg: null,
})

const fetchOpenApiUrl = async () => {
  const url = openApiDialog.fetchUrl.trim()
  if (!url) { openApiDialog.parseErr = '请输入 URL'; return }
  openApiDialog.fetching = true
  openApiDialog.parseErr = ''
  try {
    const r = await api.request('POST', `/api/admin/models/${encodeURIComponent(openApiDialog.modelId)}/openapi/fetch`, { url })
    openApiDialog.rawSpec = r.content
    applyParsed(r.parsed)
  } catch (e) {
    openApiDialog.parseErr = '抓取失败: ' + (e.error || e.message || '')
  } finally {
    openApiDialog.fetching = false
  }
}

const applyParsed = (parsed) => {
  openApiDialog.parsed = parsed
  const fields = parsed.fields || {}
  const mapping = openApiDialog.mapping
  if (!mapping.prompt && fields.prompt) mapping.prompt = 'prompt'
  if (!mapping.images && fields.images) mapping.images = 'images'
  if (!mapping.ratio && fields.aspectRatio) mapping.ratio = 'aspectRatio'
  if (!mapping.imageSize && fields.imageSize) mapping.imageSize = 'imageSize'
  if (!mapping.model && fields.model) mapping.model = 'model'
  if (!openApiDialog.textPath && parsed.respFields) {
    const keys = Object.keys(parsed.respFields)
    if (keys.includes('data')) openApiDialog.textPath = 'data'
    else if (keys.includes('text')) openApiDialog.textPath = 'text'
    else if (keys.includes('content')) openApiDialog.textPath = 'content'
  }
  if (!openApiDialog.imagePath && parsed.respFields?.results) openApiDialog.imagePath = 'results[0].url'
  const extra = {}
  for (const f of Object.keys(fields)) {
    if (!Object.values(mapping).includes(f)) {
      if (f === 'replyType') extra[f] = 'json'
      else if (f === 'imageSize') extra[f] = '1K'
      else extra[f] = parsed.example[f] !== undefined ? String(parsed.example[f]) : ''
    }
  }
  openApiDialog.extraVals = extra
}

const openOpenApiDialog = async (id) => {
  openApiDialog.modelId = id
  openApiDialog.visible = true
  openApiDialog.rawSpec = ''
  openApiDialog.fetchUrl = ''
  openApiDialog.fetching = false
  openApiDialog.parsed = null
  openApiDialog.parseErr = ''
  openApiDialog.mapping = { prompt: '', images: '', ratio: '', imageSize: '', model: '' }
  openApiDialog.extraVals = {}
  openApiDialog.textPath = ''
  openApiDialog.imagePath = ''
  openApiDialog.cfgMsg = null
  try {
    const r = await api.request('GET', `/api/admin/models/${encodeURIComponent(id)}/openapi`)
    if (r.config) {
      const cfg = r.config
      openApiDialog.mapping = cfg.fieldMapping || { prompt: '', images: '', ratio: '', imageSize: '', model: '' }
      openApiDialog.extraVals = cfg.extraFields || {}
      openApiDialog.textPath = cfg.textPath || ''
      openApiDialog.imagePath = cfg.imagePath || ''
      openApiDialog.rawSpec = cfg.rawSpec || ''
      if (cfg.rawSpec) {
        try {
          const parsed = await importSpecParse(cfg.rawSpec)
          applyParsed(parsed)
        } catch {}
      }
    }
  } catch { /* ignore */ }
}

const closeOpenApiDialog = () => {
  openApiDialog.visible = false
  openApiDialog.modelId = ''
}

const parseOpenApiDoc = async () => {
  if (!openApiDialog.rawSpec.trim()) { openApiDialog.parseErr = '请粘贴 OpenAPI 文档'; return }
  openApiDialog.parsing = true
  openApiDialog.parseErr = ''
  try {
    const r = await api.request('POST', `/api/admin/models/${encodeURIComponent(openApiDialog.modelId)}/openapi/parse`, { content: openApiDialog.rawSpec })
    applyParsed(r.parsed)
  } catch (e) {
    openApiDialog.parseErr = e.error || e.message || '解析失败'
  } finally {
    openApiDialog.parsing = false
  }
}

const saveOpenApiDoc = async () => {
  if (!openApiDialog.parsed) { openApiDialog.cfgMsg = { ok: false, text: '请先解析文档' }; return }
  openApiDialog.saving = true
  openApiDialog.cfgMsg = null
  try {
    const cfg = {
      spec: openApiDialog.rawSpec,
      rawSpec: openApiDialog.rawSpec,
      endpoint: openApiDialog.parsed.endpoint,
      method: openApiDialog.parsed.method,
      authTemplate: openApiDialog.parsed.authTemplate,
      fieldMapping: { ...openApiDialog.mapping },
      extraFields: { ...openApiDialog.extraVals },
      imageFormat: 'base64_string',
      textPath: openApiDialog.textPath,
      imagePath: openApiDialog.imagePath,
    }
    await api.request('POST', `/api/admin/models/${encodeURIComponent(openApiDialog.modelId)}/openapi`, cfg)
    openApiCfgs.value[openApiDialog.modelId] = true
    openApiDialog.cfgMsg = { ok: true, text: '保存成功 ✓' }
    setTimeout(() => { openApiDialog.cfgMsg = null; closeOpenApiDialog() }, 1500)
  } catch (e) {
    openApiDialog.cfgMsg = { ok: false, text: '保存失败: ' + (e.message || '未知') }
  } finally {
    openApiDialog.saving = false
  }
}

const importSpecParse = async (spec) => {
  const r = await api.request('POST', `/api/admin/models/${encodeURIComponent(openApiDialog.modelId)}/openapi/parse`, { content: spec })
  return r.parsed
}

const fetchOpenApiCfgs = async () => {
  for (const id of Object.keys(models.value)) {
    try {
      const r = await api.request('GET', `/api/admin/models/${encodeURIComponent(id)}/openapi`)
      if (r.config) openApiCfgs.value[id] = true
    } catch { /* ignore */ }
  }
}

// 签到配置


// 代理分销配置
const affiliateProfiles = ref([])
const affiliateWithdrawals = ref([])

const affiliateMsg = ref(null)
const affiliateForm = reactive({ trialPassRate: 20, membershipRate: 25, pointsPackRate: 20, timesCardRate: 30, freezeDays: 7, minWithdrawalYuan: 10 })


const applyAffiliateConfig = config => {
  affiliateForm.trialPassRate = Number(config?.rates?.trial_pass || 0) / 100
  affiliateForm.membershipRate = Number(config?.rates?.membership || 0) / 100
  affiliateForm.pointsPackRate = Number(config?.rates?.points_pack || 0) / 100
  affiliateForm.timesCardRate = Number(config?.rates?.times_card || 0) / 100
  affiliateForm.freezeDays = Number(config?.freezeDays ?? 7)
  affiliateForm.minWithdrawalYuan = Number(config?.minWithdrawalFen || 1000) / 100
}

const fetchAffiliateAdmin = async () => {
  try {
    const result = await api.request('GET', '/api/admin/affiliate')
    affiliateProfiles.value = result.profiles || []
    affiliateWithdrawals.value = result.withdrawals || []
    applyAffiliateConfig(result.config)
  } catch (error) {
    affiliateMsg.value = { ok: false, text: '代理数据加载失败: ' + (error.message || error.error || '未知') }
  }
}


const setAffiliateStatus = async (userRecord, status) => {
  if (!userRecord?.id) return
  try {
    const result = await api.request('POST', `/api/admin/users/${userRecord.id}/affiliate`, { status })
    if (Array.isArray(userRecord.roles)) userRecord.roles = result.roles || userRecord.roles
    if (result.inviteCode) userRecord.inviteCode = result.inviteCode
    affiliateMsg.value = { ok: true, text: `${userRecord.name || userRecord.email || '用户'} 代理状态已更新` }
    await fetchAffiliateAdmin()
  } catch (error) {
    affiliateMsg.value = { ok: false, text: '代理状态更新失败: ' + (error.message || error.error || '未知') }
  }
}


// 邀请奖励配置


const fetchInviteCfg = async () => {
  try {
    const r = await api.request('GET', '/api/admin/invite-config')
    if (r.config) Object.assign(inviteCfg, r.config)
  } catch {}
}


const tierKeys = ['free', 'member']
const tierLabel = tier => tier === 'member' ? '会员' : '普通用户'
const formatShortDate = value => value ? new Date(value).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }) : ''
const formatChannelTime = value => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '暂无'


const fetchAgentSkills = async (domain = skillDomain.value) => {
  try {
    const r = await api.request('GET', '/api/admin/skills?domain=' + encodeURIComponent(domain))
    agentSkills[domain] = r.skills || []
  } catch (e) {
    skillMsg.value = { ok: false, text: 'Skill 列表加载失败' }
  }
}


const toggleFeature = async (u, feature) => {
  const current = u.features || []
  const has = current.includes(feature)
  const next = has ? current.filter(f => f !== feature) : [...current, feature]
  try {
    await api.request('POST', '/api/admin/users/' + u.id + '/features', { features: next })
    u.features = next
    userMsg.value = { ok: true, text: (has ? '关闭' : '开启') + feature + ' 成功' }
    setTimeout(() => { userMsg.value = null }, 2000)
  } catch (e) {
    userMsg.value = { ok: false, text: '设置失败: ' + (e.error || e.message || '未知') }
  }
}


// ─── importInput ref (用于触发文件选择) ───


// ─── AI聊天配置 ───


const loadChatConfig = async () => {
  try {
    const r = await api.request('GET', '/api/admin/chat-config')
    if (r.dailyFreeRounds !== undefined) chatCfg.dailyFreeRounds = r.dailyFreeRounds
  } catch {}
}


	// ── 冒泡提示管理 ──
	
	
	
	
		
		

		

	

	

	

	

	

		

			

		// ── 内容管理（标签+图片） ──
	
	
	
	
	
	

		

		

	

	

	

	

	

	

	


const {
  clearOssStorage, createLocalDataBackup, fetchLocalDataBackup, fetchOssStorageConfig, importSupabaseRecovery,
  localDataBackup, localDataBackupBusy, localDataBackupMsg, ossStorageConfig, ossStorageLoading, ossStorageMsg,
  ossStorageSaving, ossStorageValidation, previewLocalDataBackup, restoreLocalDataBackup, saveOssStorage,
  selectSupabaseRecoveryFile, supabaseRecoveryFile, supabaseRecoveryInput, validateOssStorage,
} = storageOperations
const {
  checkHealth, clawbotQr, clawbotQrLoading, clawbotQrMsg, envHost, envPort, fetchNotifyConfig, fetchNotifyRecords,
  fetchSmtpStatus, fetchWechatStatus, notifyConfig, notifyErrorLabel, notifyMsg, notifyRecords, notifyStatusLabel,
  notifyTypeLabel, refreshClawBotLoginQr, resetWechatBinding, restartServer, saveNotifyConfig, saveSmtpConfig,
  saveWechatBinding, sendDailyReport, sendInspectReport, sendNotifyTest, serverMsg, showSmtpPass, smtp, smtpMsg,
  testSmtp, wechatMsg, wechatStatus,
} = notifyOperations
const {
  creditLedger, fetchCreditLedger, fetchJobDetail, fetchJobs, fetchLogs, fetchMaintenance, formatDuration,
  formatLedgerAmount, formatTaskDateTime, formatTaskTime, jobFilters, jobPage, jobs, jobStatuses, jobTotal,
  jobTotalPages, logCount, logs, logType, maintenance, maintenanceMsg, maintenanceRunningJobs, maskTaskId,
  saveMaintenance, selectedJob, selectedJobAttemptRows, selectedJobOutputs, selectedJobRequestRows,
  selectedJobRoute, taskSourceLabel, providerTestRequestHeadline, providerTestRequestRows,
} = runtimeOperations
const {
  copyReleaseDigest, createReleaseReport, deleteReleaseDigest, fetchReleaseReports, formatReleaseDay,
  formatReleaseTime, publishReleaseReport, releaseReportDays, releaseReportDigests, releaseReportEditable,
  releaseReportForm, releaseReportMsg, releaseReportStatusLabel, saveReleaseDigest, saveReleaseFailureNote,
  saveReleaseReport, withdrawReleaseReport,
} = releaseOperations
const {
  fetchIncidentCenter, incidentCenter, incidentCircuitRows, incidentEvents, incidentLoading, incidentMsg,
  incidentPolicy, incidentReconciliationCount, incidentReconciling, incidentSaving, isolateProviderRuntime,
  recoverProviderRuntime, runIncidentReconciliation, runtimeCategoryLabel, runtimeEventLabel, saveIncidentPolicy,
} = healthOperations

const ensureAdminModels = async () => {
  if (Object.keys(models.value || {}).length) return
  await reloadAdminModels()
}

const adminGroupOperationCache = new Map()
const registeredAdminSurfaces = new Set()
function getAdminGroupOperations(key, factory) {
  if (!adminGroupOperationCache.has(key)) adminGroupOperationCache.set(key, factory())
  return adminGroupOperationCache.get(key)
}
function registerAdminSurface(key, tasks) {
  if (!registeredAdminSurfaces.has(key)) {
    adminSurfaceLoader.register(key, tasks)
    registeredAdminSurfaces.add(key)
  }
  return loadAdminSurface(key)
}

adminSurfaceLoader = createAdminSurfaceLoader({
  'system:health': [fetchIncidentCenter],
  'system:notify': [fetchNotifyConfig, fetchNotifyRecords, fetchWechatStatus, fetchSmtpStatus],
  'system:storage': [fetchOssStorageConfig, fetchLocalDataBackup],
  'system:runtime': [fetchMaintenance, fetchJobs, fetchCreditLedger, fetchLogs],
  'system:release': [fetchReleaseReports],
}, (key, state) => {
  adminSurfaceStates[key] = state
})

onMounted(() => {
  loadAdminSurface(activeAdminSurfaceKey.value)
})


provide('admin-business-dependencies', {
  IMAGE_QUALITY_KEYS,
  IMAGE_QUALITY_LABELS,
  IMAGE_RESOLUTION_OPTIONS,
  MEDIA_DURATION_OPTIONS,
  VIDEO_RESOLUTION_KEYS,
  VIDEO_RESOLUTION_LABELS,
  adminModelIcon,
  affiliateForm,
  affiliateMsg,
  affiliateProfiles,
  affiliateWithdrawals,
  api,
  apiFieldNames,
  applyAdminModelsResponse,
  applyAffiliateConfig,
  capabilityProfiles,
  closeOpenApiDialog,
  computed,
  createModelId,
  createModelLabel,
  createModelMsg,
  createModelRole,
  defaultProviderProbe,
  editableVideoDurationCapabilities,
  editableVideoDurationOptions,
  ensureAdminModels,
  extraFieldNames,
  fetchAffiliateAdmin,
  fetchAgentSkills,
  fetchImageProviders,
  fetchInviteCfg,
  fetchModelRouting,
  fetchOpenApiCfgs,
  fetchOpenApiUrl,
  fetchProviderHealth,
  fetchUpscaleAdminConfig,
  formatChannelTime,
  formatProviderTestTime,
  formatShortDate,
  getAdminGroupOperations,
  isGptImage2ModelId,
  isolateProviderRuntime,
  jobs,
  loadChatConfig,
  maintenance,
  modelPricingFeatures,
  models,
  normalizeImageQualityForModel,
  normalizeImageResolutionForModel,
  normalizeMediaPricing,
  normalizeModelPricingFeature,
  normalizeQualityResolutionSurcharges,
  normalizeVideoResolutionKey,
  normalizeVideoResolutionList,
  openApiDialog,
  parseOpenApiDoc,
  providerConnections,
  providerHealth,
  providerPresets,
  providerProbeDraft,
  providerRuntimeRunning,
  providerTestRequestHeadline,
  providerTestRequestRows,
  publicModelOrder,
  publicModelOrderMsg,
  reactive,
  recoverProviderRuntime,
  ref,
  registerAdminSurface,
  reloadAdminModels,
  routeBindings,
  routeGroups,
  saveOpenApiDoc,
  savedPublicModelOrder,
  setAffiliateStatus,
  submitCreateModel,
  supportedImageQualities,
  supportedImageResolutions,
  tierKeys,
  tierLabel,
  watch,
})

provide('admin-system-context', {
  activeSystemSection,
  api,
  checkHealth,
  clawbotQr,
  clawbotQrLoading,
  clawbotQrMsg,
  clearOssStorage,
  copyReleaseDigest,
  createLocalDataBackup,
  createReleaseReport,
  creditLedger,
  deleteReleaseDigest,
  envHost,
  envPort,
  fetchCreditLedger,
  fetchIncidentCenter,
  fetchJobDetail,
  fetchJobs,
  fetchLocalDataBackup,
  fetchLogs,
  fetchMaintenance,
  fetchNotifyConfig,
  fetchNotifyRecords,
  fetchReleaseReports,
  fetchWechatStatus,
  formatChannelTime,
  formatDuration,
  formatLedgerAmount,
  formatProviderTestTime,
  formatReleaseDay,
  formatReleaseTime,
  formatTaskDateTime,
  formatTaskTime,
  importSupabaseRecovery,
  incidentCenter,
  incidentCircuitRows,
  incidentEvents,
  incidentLoading,
  incidentMsg,
  incidentPolicy,
  incidentReconciliationCount,
  incidentReconciling,
  incidentSaving,
  jobFilters,
  jobPage,
  jobs,
  jobStatuses,
  jobTotal,
  jobTotalPages,
  localDataBackup,
  localDataBackupBusy,
  localDataBackupMsg,
  logCount,
  logs,
  logType,
  maintenance,
  maintenanceMsg,
  maintenanceRunningJobs,
  maskTaskId,
  notifyConfig,
  notifyErrorLabel,
  notifyMsg,
  notifyRecords,
  notifyStatusLabel,
  notifyTypeLabel,
  ossStorageConfig,
  ossStorageLoading,
  ossStorageMsg,
  ossStorageSaving,
  ossStorageValidation,
  previewLocalDataBackup,
  providerRuntimeRunning,
  publishReleaseReport,
  recoverProviderRuntime,
  refreshClawBotLoginQr,
  releaseReportDays,
  releaseReportDigests,
  releaseReportEditable,
  releaseReportForm,
  releaseReportMsg,
  releaseReportStatusLabel,
  resetWechatBinding,
  restartServer,
  restoreLocalDataBackup,
  runIncidentReconciliation,
  runtimeCategoryLabel,
  runtimeEventLabel,
  saveIncidentPolicy,
  saveMaintenance,
  saveNotifyConfig,
  saveOssStorage,
  saveReleaseDigest,
  saveReleaseFailureNote,
  saveReleaseReport,
  saveSmtpConfig,
  saveWechatBinding,
  selectedJob,
  selectedJobAttemptRows,
  selectedJobOutputs,
  selectedJobRequestRows,
  selectedJobRoute,
  selectSupabaseRecoveryFile,
  sendDailyReport,
  sendInspectReport,
  sendNotifyTest,
  serverMsg,
  showSmtpPass,
  smtp,
  smtpMsg,
  supabaseRecoveryFile,
  supabaseRecoveryInput,
  taskSourceLabel,
  testSmtp,
  validateOssStorage,
  wechatMsg,
  wechatStatus,
  withdrawReleaseReport,
})


</script>
