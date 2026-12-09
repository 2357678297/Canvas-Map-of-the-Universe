<template>
  <section
    class="ch-home"
    :class="[`is-${themeKey}`, { 'is-active': active, 'is-dragging': dragging }]"
    data-ch="home"
    :data-ch-mode="currentMode"
    :data-ch-theme="themeKey"
    @keydown.esc.stop="closeModelMenu"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent
    @dragleave="onDragLeave"
    @drop.prevent="onDrop"
  >
    <div class="ch-scroll">
      <div class="ch-stage">
        <header class="ch-brand">
          <span class="ch-mark" role="img" aria-label="Vel 哇浪"></span>
        </header>

        <h1 class="ch-greeting" data-ch="greeting">{{ greeting }}</h1>

        <form class="ch-composer" data-ch="composer" @submit.prevent="submit">
          <div class="ch-composer-head">
            <button
              v-if="attachmentsEnabled"
              type="button"
              class="ch-attach"
              data-ch="attach"
              :aria-label="`添加附件 · 支持 ${acceptLabel}`"
              :title="`添加附件 · 支持 ${acceptLabel}`"

              @click="openFilePicker"
            >
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.5v11M4.5 10h11" /></svg>
            </button>
            <span v-else class="ch-attach is-disabled" aria-hidden="true">
              <svg viewBox="0 0 20 20"><path d="M10 4.5v11M4.5 10h11" /></svg>
            </span>
            <div v-if="files.length" class="ch-files" aria-label="待发送附件">
              <span v-for="(file, index) in files" :key="`${file.name}-${file.size}-${index}`" class="ch-file" data-ch="file-chip">
                <span class="ch-file-name" :title="file.name">{{ file.name }}</span>
                <button type="button" class="ch-file-remove" :aria-label="`移除 ${file.name}`" @click="removeFile(index)">
                  <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 6 8 8M14 6l-8 8" /></svg>
                </button>
              </span>
            </div>
            <button type="button" class="ch-library" data-ch="open-library" @click="emit('open-cases')">提示词库</button>
          </div>

          <label class="ch-sr-only" :for="promptInputId">创作内容</label>
          <textarea
            :id="promptInputId"
            ref="promptEl"
            v-model="activeDraft.text"
            data-ch="prompt"
            class="ch-input"
            :placeholder="activeMode.placeholder"
            :maxlength="activeMode.limit"
            rows="3"
            @input="onPromptInput"
            @keydown.enter="onPromptEnter"
            @keydown.esc.stop="closeModelMenu"
          ></textarea>

          <div class="ch-composer-bar">
            <div class="ch-modes" role="group" aria-label="创作模式">
              <button
                v-for="item in MODES"
                :key="item.id"
                type="button"
                class="ch-mode"
                :data-ch="`mode-${item.id}`"
                :aria-pressed="currentMode === item.id"
                @click="selectMode(item.id)"
              >{{ item.label }}</button>
            </div>

            <div class="ch-model">
              <button
                type="button"
                class="ch-model-toggle"
                data-ch="model-toggle"
                aria-haspopup="listbox"
                :aria-expanded="modelMenuOpen"
                :aria-label="`选择模型 ${currentModelLabel}`"
                :disabled="!currentModels.length"
                @click="toggleModelMenu"
              >
                <img v-if="currentModelIcon" class="ch-model-icon" :src="currentModelIcon" alt="" />
                <span class="ch-model-label">{{ currentModelLabel }}</span>
                <svg class="ch-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6.5 4 4 4-4" /></svg>
              </button>
              <ul v-if="modelMenuOpen" class="ch-model-list" data-ch="model-menu" role="listbox" :aria-label="`${activeMode.label}模型`">
                <li v-for="model in menuModels" :key="model.id" role="none">
                  <button
                    type="button"
                    role="option"
                    class="ch-model-option"
                    data-ch="model-option"
                    :data-ch-model="model.id"
                    :aria-selected="model.id === activeParams.modelId"
                    :title="modelLabel(model)"
                    @click="chooseModel(model.id)"
                  >
                    <img v-if="modelIcon(model)" :src="modelIcon(model)" alt="" />
                    <span>{{ modelLabel(model) }}</span>
                    <svg v-if="model.id === activeParams.modelId" class="ch-check" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10.5 3.2 3.2L15 6.8" /></svg>
                  </button>
                </li>
                <li v-if="!menuModels.length" class="ch-model-empty" role="none">没有支持「{{ featureLabel }}」的模型</li>
                <li v-else-if="menuModels.length < currentModels.length" class="ch-model-note" role="none" data-ch="model-filter-note">已按「{{ featureLabel }}」筛选</li>
              </ul>
            </div>

            <button type="button" class="ch-icon" data-ch="parameters" :aria-label="`${activeMode.label}参数`" title="参数" :aria-expanded="paramsOpen" aria-controls="studio-creation-parameters" @click="paramsOpen = !paramsOpen">
              <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#wc-icon-sliders" /></svg>
            </button>
            <button v-if="!currentModels.length" type="button" class="ch-library ch-configure" data-ch="settings" @click="emit('open-settings')">配置模型</button>

            <button type="submit" class="ch-send" data-ch="submit" :aria-label="submitLabel" :title="submitLabel" :disabled="busy || !canSubmit">
              <svg v-if="!busy" viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 10h12.2M10.4 4.6 15.8 10l-5.4 5.4" /></svg>
              <span v-else class="ch-spinner" aria-hidden="true"></span>
            </button>
          </div>

          <div v-show="paramsOpen" id="studio-creation-parameters" class="ch-params" data-ch="params" :aria-label="`${activeMode.label}参数`">
            <div v-for="group in paramGroups" :key="group.key" class="ch-param" :data-ch-group="group.key" role="group" :aria-label="group.label">
              <span class="ch-param-label">{{ group.label }}</span>
              <div class="ch-param-body">
                <template v-if="group.kind === 'ratio'">
                  <button
                    v-for="value in group.values"
                    :key="value"
                    type="button"
                    class="ch-chip ch-chip-ratio"
                    :data-ch="`param-${group.key}-${value}`"
                    :aria-pressed="group.value === value"
                    :title="value"

                    @click="setParam(group.key, value)"
                  >
                    <svg v-if="value !== 'auto' && ratioRect(value)" viewBox="0 0 26 26" aria-hidden="true"><rect v-bind="ratioRect(value)" /></svg>
                    <span>{{ value === 'auto' ? '自动' : value }}</span>
                  </button>
                </template>
                <template v-else-if="group.kind === 'duration'">
                  <input
                    class="ch-range"
                    data-ch="param-duration"
                    type="range"
                    :min="group.min"
                    :max="group.max"
                    :step="group.step"
                    :value="group.value"
                    :aria-label="`视频时长 ${group.min} 到 ${group.max} 秒`"

                    @input="setParam(group.key, Number($event.target.value))"
                  />
                  <b class="ch-range-value">{{ group.value }}s</b>
                </template>
                <template v-else-if="group.kind === 'switch'">
                  <button
                    type="button"
                    class="ch-switch"
                    :data-ch="`param-${group.key}`"
                    role="switch"
                    :aria-checked="group.value === true"
                    :aria-label="group.label"
                    :disabled="group.disabled"
                    @click="setParam(group.key, group.value !== true)"
                  >
                    <i aria-hidden="true"></i>
                    <span>{{ group.onLabel || '开启' }}</span>
                  </button>
                </template>
                <template v-else-if="group.kind === 'text'">
                  <input
                    class="ch-text"
                    :data-ch="`param-${group.key}`"
                    type="text"
                    :value="group.value"
                    :list="group.datalist"
                    :maxlength="group.maxlength"
                    :aria-label="group.label"

                    @keydown.enter.prevent
                    @input="setParam(group.key, $event.target.value)"
                  />
                </template>
                <template v-else>
                  <button
                    v-for="option in group.options"
                    :key="String(option.value)"
                    type="button"
                    class="ch-chip"
                    :data-ch="`param-${group.key}-${option.value}`"
                    :aria-pressed="String(group.value) === String(option.value)"

                    @click="setParam(group.key, option.value)"
                  >{{ option.label }}</button>
                </template>
              </div>
            </div>
          </div>

          <div v-if="caseFillVisible || error || notice || featureHint || audioUrl" class="ch-composer-foot">
            <button v-if="caseFillVisible" type="button" class="ch-undo" data-ch="undo-case" @click="undoCaseFill">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 9h7.5a4.5 4.5 0 0 1 0 9H8M4 9l3.4-3.4M4 9l3.4 3.4" /></svg>
              撤销填词
            </button>
            <p v-if="error" class="ch-error" role="alert" data-ch="error">{{ error }}</p>
            <p v-else-if="featureHint" class="ch-hint" role="status" data-ch="feature-hint">{{ featureHint }}</p>
            <p v-else-if="notice" class="ch-notice" role="status" data-ch="notice">{{ notice }}</p>
            <audio v-if="audioUrl" class="ch-audio" data-ch="audio-result" :src="audioUrl" controls></audio>
          </div>

          <p v-if="lengthHint" class="ch-count" :class="{ 'is-limit': remainingCharacters <= 0 }">{{ characterCount }} / {{ activeMode.limit }}</p>
        </form>

        <slot name="results"></slot>

        <div class="ch-cases" data-ch="cases">
          <StudioHomeCases
            :active="active"
            :source="promptSource"
            @use="applyCase"
            @open-library="emit('open-cases')"
          />
        </div>
      </div>
    </div>

    <input
      ref="fileInput"
      class="ch-file-input"
      type="file"
      multiple
      :accept="acceptAttribute"
      tabindex="-1"
      aria-hidden="true"
      @change="onFilePicked"
    />
    <datalist v-if="currentMode === 'audio'" id="ch-voice-options">
      <option v-for="voice in VOICE_PRESETS" :key="voice" :value="voice"></option>
    </datalist>
  </section>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { IMAGE_QUALITY_LABELS, QUALITY_KEY_ORDER, normalizeImageResolution } from '../../shared/image-quality-pricing.js'
import { IMAGE_PANEL_RATIOS, ratioTileRect } from '../utils/promptImageSettings.js'
import {
  normalizeVideoDuration,
  normalizeVideoRatio,
  normalizeVideoResolution,
  videoCapabilitiesForModel,
  videoDurationOptionsForModel,
  videoDurationRangeForModel,
  videoRatioOptionsForModel,
  videoResolutionOptionsForModel,
} from '../utils/canvas-video-workflow.js'
import { modelIconPath } from '../utils/model-icons.js'
import { desktopModelFeatureLabels } from '../../shared/desktop-model-config.js'
import StudioHomeCases from './StudioHomeCases.vue'

const props = defineProps({
  active: { type: Boolean, default: false },
  theme: { type: String, default: '' },
  promptSource: { type: String, default: '' },
  modelOptions: { type: Object, default: () => ({}) },
  create: { type: Function, required: true },
})
const emit = defineEmits(['open-cases', 'open-settings'])

const MODES = Object.freeze([
  {
    id: 'agent', label: 'Agent 模式', limit: 8000, accept: 'image/*,.txt,.md,.csv,.json',
    acceptLabel: '图片或文本文件', placeholder: '描述你想完成的任务。需要生成素材时，Agent 会先给出可确认的任务卡…',
  },
  {
    id: 'image', label: '图片创作', limit: 8000, accept: 'image/*',
    acceptLabel: '图片', placeholder: '描述你想生成的画面，可添加参考图…',
  },
  {
    id: 'video', label: '视频创作', limit: 8000, accept: 'image/*,video/*',
    acceptLabel: '图片或视频', placeholder: '描述画面、动作与运镜，可添加参考素材…',
  },
  {
    id: 'audio', label: '音频创作', limit: 4096, accept: '',
    acceptLabel: '无附件', placeholder: '输入要合成语音的文字（最多 4096 字符）…',
  },
])
const MODE_IDS = MODES.map((item) => item.id)
const SUBMIT_LABELS = Object.freeze({ agent: '发送给 Agent', image: '生成图片', video: '生成视频', audio: '生成音频' })
const VOICE_PRESETS = Object.freeze(['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse'])
const STORAGE_KEY = 'studio.creation.home.v1'
const BACKGROUND_LABELS = Object.freeze({ auto: '自动', opaque: '不透明', transparent: '透明' })

/*
 * Cases live in their own component: it owns loading, sources and card rendering,
 * this page only forwards `active`/`source` and applies a chosen prompt.
 */

const promptInputId = 'studio-creation-prompt'
const currentMode = ref('agent')
const busy = ref(false)
const error = ref('')
const notice = ref('')
const dragging = ref(false)
const modelMenuOpen = ref(false)
const paramsOpen = ref(false)
const audioUrl = ref('')
const caseFill = ref(null)
const promptEl = ref(null)
const fileInput = ref(null)
const documentTheme = ref('')

const drafts = reactive(createDrafts())

function defaultParams(mode) {
  if (mode === 'agent') return { modelId: '', useHistory: true }
  if (mode === 'image') {
    return { modelId: '', ratio: '1:1', resolution: '1K', cnt: '1', quality: '', imageBackground: 'auto', imageResolutionAuto: false }
  }
  if (mode === 'video') return { modelId: '', ratio: '16:9', duration: 5, resolution: '720p', generateAudio: false }
  return { modelId: '', voice: 'alloy' }
}

function createDrafts() {
  return Object.fromEntries(MODE_IDS.map((id) => [id, { text: '', files: [], params: defaultParams(id) }]))
}

const activeDraft = computed(() => drafts[currentMode.value])
const activeParams = computed(() => drafts[currentMode.value].params)
const activeMode = computed(() => MODES.find((item) => item.id === currentMode.value) || MODES[0])
const imageFileCount = computed(() => files.value.filter((file) => String(file.type || '').startsWith('image/')).length)
const videoFileCount = computed(() => files.value.filter((file) => String(file.type || '').startsWith('video/')).length)
/** 当前输入实际走的功能：带图/带视频会切到对应操作，后端也用同一套规则复核。 */
const currentFeature = computed(() => {
  const mode = currentMode.value
  if (mode === 'agent') return imageFileCount.value > 0 ? 'vision' : 'agent'
  if (mode === 'image') return imageFileCount.value > 0 ? 'image-to-image' : 'text-to-image'
  if (mode === 'video') {
    if (videoFileCount.value > 0 || imageFileCount.value > 1) return 'reference-to-video'
    return imageFileCount.value === 1 ? 'image-to-video' : 'text-to-video'
  }
  return 'text-to-audio'
})
const featureLabel = computed(() => desktopModelFeatureLabels[currentFeature.value] || currentFeature.value)
/** 模型带 `desktopFeatures` 时按功能过滤；缺失该字段的旧模型保持可用。 */
function modelSupportsFeature(model, feature = currentFeature.value) {
  const features = Array.isArray(model?.desktopFeatures) ? model.desktopFeatures : null
  return features ? features.includes(feature) : true
}
const menuModels = computed(() => currentModels.value.filter((model) => modelSupportsFeature(model)))
const currentModelSupported = computed(() => !currentModel.value || modelSupportsFeature(currentModel.value))
/** 声明公开链接参考视频的模型不收本机视频文件。 */
function requiresPublicVideo(model) {
  return Array.isArray(model?.publicVideoReferences) && model.publicVideoReferences.includes('video')
}
const localVideoBlocked = computed(() => currentMode.value === 'video' && requiresPublicVideo(currentModel.value))
const acceptAttribute = computed(() => {
  if (localVideoBlocked.value) return 'image/*'
  return activeMode.value.accept || undefined
})
const acceptLabel = computed(() => (localVideoBlocked.value && currentMode.value === 'video' ? '图片' : activeMode.value.acceptLabel))
const files = computed(() => activeDraft.value.files)
const submitLabel = computed(() => SUBMIT_LABELS[currentMode.value] || SUBMIT_LABELS.agent)
const attachmentsEnabled = computed(() => currentMode.value !== 'audio')
const characterCount = computed(() => activeDraft.value.text.length)
const remainingCharacters = computed(() => activeMode.value.limit - characterCount.value)
const lengthHint = computed(() => characterCount.value >= activeMode.value.limit * 0.8)
const canSubmit = computed(() => activeDraft.value.text.trim().length > 0
  && Boolean(activeParams.value.modelId)
  && currentModelSupported.value
  && !(localVideoBlocked.value && videoFileCount.value > 0))
const hasDraft = computed(() => MODE_IDS.some((id) => drafts[id].text.trim().length > 0 || drafts[id].files.length > 0))
const caseFillVisible = computed(() => caseFill.value?.mode === currentMode.value && activeDraft.value.text === caseFill.value.applied)
/** 附件把功能切走时，就地提示而不动既有附件。 */
const featureHint = computed(() => {
  if (currentModel.value && !currentModelSupported.value) {
    return `当前模型不支持「${featureLabel.value}」，换一个模型即可继续，附件会保留。`
  }
  if (localVideoBlocked.value && videoFileCount.value > 0) {
    return '这个模型的参考视频需要公开链接，首页只能传本机图片，请移除本机视频或换模型。'
  }
  return ''
})

const themeKey = computed(() => {
  const declared = String(props.theme || '').toLowerCase()
  if (declared === 'light' || declared === 'dark') return declared
  return documentTheme.value === 'light' ? 'light' : 'dark'
})
const greeting = computed(() => {
  const hour = greetingHour.value
  const head = hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 13 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  return `${head}，今天想创作什么？`
})
const greetingHour = ref(new Date().getHours())

const modelGroups = computed(() => {
  const groups = props.modelOptions && typeof props.modelOptions === 'object' ? props.modelOptions : {}
  return Object.fromEntries(MODE_IDS.map((id) => [id, Array.isArray(groups[id]) ? groups[id].filter((model) => model && model.id) : []]))
})
const currentModels = computed(() => modelGroups.value[currentMode.value] || [])
const currentModel = computed(() => {
  const list = currentModels.value
  return list.find((model) => model.id === activeParams.value.modelId) || list[0] || null
})
const currentModelLabel = computed(() => (currentModel.value ? modelLabel(currentModel.value) : '未配置模型'))
const currentModelIcon = computed(() => (currentModel.value ? modelIcon(currentModel.value) : ''))

function modelLabel(model) {
  return String(model?.label || model?.name || model?.model || model?.id || '')
}
function modelIcon(model) {
  return String(model?.icon || '') || modelIconPath(model?.id, model)
}
function capabilitySpec(model = {}) {
  if (model?.capabilities && typeof model.capabilities === 'object') return model.capabilities
  if (model?.capabilitySpec && typeof model.capabilitySpec === 'object') return model.capabilitySpec
  return {}
}
function ratioRect(ratio) {
  return /^\d{1,2}:\d{1,2}$/.test(String(ratio || '')) ? ratioTileRect(String(ratio)) : null
}
function imageRatioChoices(model) {
  const field = capabilitySpec(model).outputs?.ratio
  const values = field?.enabled !== false && Array.isArray(field?.values) ? field.values.filter(Boolean) : []
  return values.length ? values : [...IMAGE_PANEL_RATIOS]
}
function imageResolutionChoices(model) {
  const field = capabilitySpec(model).outputs?.resolution
  const values = field?.enabled !== false && Array.isArray(field?.values) ? field.values.map((value) => normalizeImageResolution(value)).filter(Boolean) : []
  return values.length ? [...new Set(values)] : ['1K', '2K', '4K']
}
function imageQualityChoices(model) {
  const declared = model?.supportedQualities
    ?? model?.parameterCapabilities?.quality?.values
    ?? model?.parameterCapabilities?.quality?.options
    ?? capabilitySpec(model).controls?.quality?.values
  const normalized = Array.isArray(declared) ? [...new Set(declared.map((value) => String(value || '').trim().toLowerCase()).filter(Boolean))] : []
  return [
    ...QUALITY_KEY_ORDER.filter((key) => normalized.includes(key)),
    ...normalized.filter((key) => !QUALITY_KEY_ORDER.includes(key)),
  ]
}
function imageBackgroundChoices(model) {
  const field = capabilitySpec(model).controls?.background
  if (!field || field.enabled === false || !Array.isArray(field.values)) return []
  return field.values.filter((value) => ['auto', 'opaque', 'transparent'].includes(value))
}
/** 桌面图片任务只接受 1–4 张；单张模型直接收起张数。 */
function imageCountChoices(model) {
  const field = capabilitySpec(model).outputs?.count
  const max = Number(field?.max)
  const limit = Number.isFinite(max) && max > 0 ? Math.min(4, Math.max(1, Math.floor(max))) : 4
  if (field?.enabled === false || limit <= 1) return [1]
  const values = []
  for (let value = 1; value <= limit; value++) values.push(value)
  return values
}
function normalizeCount(value, model) {
  const choices = imageCountChoices(model)
  const count = Number.parseInt(String(value ?? ''), 10)
  if (choices.includes(count)) return String(count)
  return String(choices[choices.length - 1] || 1)
}
function videoRatioChoices(model) {
  const values = videoRatioOptionsForModel(model || {})
  return values.length ? values : ['16:9', '9:16']
}
function videoResolutionChoices(model) {
  const values = videoResolutionOptionsForModel(model || {})
  return values.length ? values : ['720p']
}
function videoAudioCapability(model) {
  return videoCapabilitiesForModel(model || {}).supportsAudio === true
}

function normalizeParams(mode, params, model) {
  if (!model) return
  params.modelId = model.id
  if (mode === 'image') {
    const ratios = imageRatioChoices(model)
    if (!ratios.includes(params.ratio)) params.ratio = ratios.includes('1:1') ? '1:1' : ratios[0]
    const resolutions = imageResolutionChoices(model)
    if (!resolutions.includes(params.resolution)) {
      const preferred = normalizeImageResolution(model.defaultResolution)
      params.resolution = resolutions.includes(preferred) ? preferred : resolutions[0]
    }
    const qualities = imageQualityChoices(model)
    if (!qualities.length) params.quality = ''
    else if (!qualities.includes(params.quality)) {
      const preferred = String(model.defaultQuality || '').toLowerCase()
      params.quality = qualities.includes(preferred) ? preferred : qualities[0]
    }
    const backgrounds = imageBackgroundChoices(model)
    if (!backgrounds.length) params.imageBackground = ''
    else if (!backgrounds.includes(params.imageBackground)) params.imageBackground = backgrounds.includes('auto') ? 'auto' : backgrounds[0]
    params.cnt = normalizeCount(params.cnt, model)
    return
  }
  if (mode === 'video') {
    params.ratio = normalizeVideoRatio(params.ratio, model)
    params.resolution = normalizeVideoResolution(params.resolution, model)
    params.duration = normalizeVideoDuration(params.duration, model)
    if (!videoAudioCapability(model)) params.generateAudio = false
  }
}

watch(
  [currentMode, () => props.modelOptions?.[currentMode.value]],
  () => {
    const list = currentModels.value
    if (!list.length) {
      activeParams.value.modelId = ''
      return
    }
    const model = list.find((item) => item.id === activeParams.value.modelId)
      || list.find((item) => modelSupportsFeature(item))
      || list[0]
    normalizeParams(currentMode.value, activeParams.value, model)
  },
  { immediate: true },
)
watch(currentModel, (model) => {
  if (model) normalizeParams(currentMode.value, activeParams.value, model)
})
watch(currentMode, () => {
  closeModelMenu()
  error.value = ''
  notice.value = ''
})
watch(() => [drafts.agent.text, drafts.image.text, drafts.video.text, drafts.audio.text, ...MODE_IDS.map((id) => drafts[id].params)], persistDrafts, { deep: true })
watch(() => props.active, (isActive) => {
  if (isActive) greetingHour.value = new Date().getHours()
  else closeModelMenu()
})

const paramGroups = computed(() => {
  const mode = currentMode.value
  const params = activeParams.value
  const model = currentModel.value || {}
  if (mode === 'agent') {
    return [{
      key: 'useHistory', label: '连续对话', kind: 'switch',
      value: params.useHistory, onLabel: params.useHistory ? '记住对话' : '单次提问',
    }]
  }
  if (mode === 'image') {
    const groups = [{
      key: 'ratio', label: '比例', kind: 'ratio',
      values: imageRatioChoices(model), value: params.ratio,
    }]
    const resolutions = imageResolutionChoices(model)
    groups.push({
      key: 'resolution', label: '分辨率', kind: 'choice', value: params.imageResolutionAuto ? 'auto' : params.resolution,
      options: [{ value: 'auto', label: '自动' }, ...resolutions.map((value) => ({ value, label: value }))],
    })
    const counts = imageCountChoices(model)
    if (counts.length > 1) {
      groups.push({
        key: 'cnt', label: '张数', kind: 'choice', value: String(params.cnt),
        options: counts.map((value) => ({ value: String(value), label: `${value} 张` })),
      })
    }
    const qualities = imageQualityChoices(model)
    if (qualities.length) {
      groups.push({
        key: 'quality', label: '质量', kind: 'choice', value: params.quality,
        options: qualities.map((value) => ({ value, label: IMAGE_QUALITY_LABELS[value] || value })),
      })
    }
    const backgrounds = imageBackgroundChoices(model)
    if (backgrounds.length > 1) {
      groups.push({
        key: 'imageBackground', label: '背景', kind: 'choice', value: params.imageBackground,
        options: backgrounds.map((value) => ({ value, label: BACKGROUND_LABELS[value] || value })),
      })
    }
    return groups
  }
  if (mode === 'video') {
    const groups = [{
      key: 'ratio', label: '比例', kind: 'choice', value: params.ratio,
      options: videoRatioChoices(model).map((value) => ({ value, label: value })),
    }]
    const range = videoDurationRangeForModel(model)
    const options = videoDurationOptionsForModel(model)
    groups.push(options.length && options.length <= 6
      ? {
          key: 'duration', label: '时长', kind: 'choice', value: String(params.duration),
          options: options.map((value) => ({ value: String(value), label: `${value}s` })),
        }
      : { key: 'duration', label: '时长', kind: 'duration', min: range.min, max: range.max, step: range.step, value: params.duration })
    const resolutions = videoResolutionChoices(model)
    if (resolutions.length > 1) {
      groups.push({
        key: 'resolution', label: '分辨率', kind: 'choice', value: params.resolution,
        options: resolutions.map((value) => ({ value, label: value })),
      })
    }
    if (videoAudioCapability(model)) {
      groups.push({
        key: 'generateAudio', label: '声音', kind: 'switch',
        value: params.generateAudio === true, onLabel: params.generateAudio === true ? '生成声音' : '静音',
      })
    }
    return groups
  }
  return [{
    key: 'voice', label: '音色', kind: 'text', value: params.voice,
    datalist: 'ch-voice-options', maxlength: 100,
  }]
})

function setParam(key, value) {
  const params = activeParams.value
  if (key === 'resolution' && currentMode.value === 'image') {
    if (value === 'auto') {
      params.imageResolutionAuto = true
      return
    }
    params.imageResolutionAuto = false
    params.resolution = String(value)
    return
  }
  if (key === 'cnt') {
    params.cnt = String(value)
    return
  }
  if (key === 'duration') {
    params.duration = Number(value)
    return
  }
  if (key === 'quality') {
    params.quality = String(value)
    return
  }
  if (key === 'voice') {
    params.voice = String(value).slice(0, 100)
    return
  }
  params[key] = value
}

function selectMode(mode) {
  if (currentMode.value === mode) return
  currentMode.value = mode
  nextTick(() => promptEl.value?.focus())
}
function onPromptInput() {
  error.value = ''
  if (caseFill.value?.mode === currentMode.value && activeDraft.value.text !== caseFill.value.applied) caseFill.value = null
}
function applyCase(item) {
  const text = String(item?.prompt || item?.text || item?.content || '').trim()
  if (!text) return
  const limit = activeMode.value.limit
  const previous = activeDraft.value.text
  const applied = text.slice(0, limit)
  caseFill.value = previous.trim() ? { mode: currentMode.value, previous, applied } : null
  activeDraft.value.text = applied
  error.value = ''
  notice.value = ''
  nextTick(() => promptEl.value?.focus())
}
function undoCaseFill() {
  if (!caseFill.value) return
  activeDraft.value.text = caseFill.value.previous
  caseFill.value = null
}

function openFilePicker() {
  if (busy.value || !attachmentsEnabled.value) return
  fileInput.value?.click()
}
function allowedFiles(list) {
  const mode = currentMode.value
  const incoming = [...(list || [])].filter(Boolean)
  if (mode === 'audio') return { accepted: [], rejected: incoming.length, rejectedVideo: 0, blockedByPublicLink: false }
  const videoReferences = mode === 'video' && videoCapabilitiesForModel(currentModel.value || {}).maxReferenceVideos > 0
  const blockedByPublicLink = mode === 'video' && requiresPublicVideo(currentModel.value)
  const accepted = []
  let rejected = 0
  let rejectedVideo = 0
  for (const file of incoming) {
    const type = String(file.type || '')
    const isImage = type.startsWith('image/')
    const isVideo = type.startsWith('video/')
    const isDocument = /\.(?:txt|md|csv|json)$/i.test(file.name || '')
    const ok = mode === 'agent' ? isImage || isDocument
      : mode === 'image' ? isImage
        : isImage || (isVideo && videoReferences && !blockedByPublicLink)
    if (ok) accepted.push(file)
    else {
      rejected++
      if (isVideo) rejectedVideo++
    }
  }
  return { accepted, rejected, rejectedVideo, blockedByPublicLink }
}
function addFiles(list) {
  const { accepted, rejected, rejectedVideo, blockedByPublicLink } = allowedFiles(list)
  if (rejected) {
    notice.value = ''
    if (blockedByPublicLink && rejectedVideo) error.value = '这个模型的参考视频需要公开链接，首页只能添加本机图片。'
    else if (rejectedVideo) error.value = '当前模型不接受本机视频参考，可以改用图片。'
    else error.value = '当前模式不接受这类附件。'
  }
  if (!accepted.length) return
  notice.value = ''
  const seen = new Set(activeDraft.value.files.map((file) => `${file.name}:${file.size}:${file.type}`))
  for (const file of accepted) {
    if (activeDraft.value.files.length >= 5) {
      error.value = '一次最多添加 5 个附件。'
      break
    }
    const key = `${file.name}:${file.size}:${file.type}`
    if (seen.has(key)) continue
    seen.add(key)
    activeDraft.value.files.push(file)
  }
}
function onFilePicked(event) {
  addFiles(event.target?.files)
  if (event.target) event.target.value = ''
}
function removeFile(index) {
  activeDraft.value.files.splice(index, 1)
  error.value = ''
  notice.value = ''
}
function onDragEnter() {
  if (attachmentsEnabled.value && !busy.value) dragging.value = true
}
function onDragLeave(event) {
  if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) dragging.value = false
}
function onDrop(event) {
  dragging.value = false
  if (busy.value || !attachmentsEnabled.value) return
  addFiles(event.dataTransfer?.files)
}

function toggleModelMenu() {
  if (busy.value || !currentModels.value.length) return
  modelMenuOpen.value = !modelMenuOpen.value
}
function closeModelMenu() {
  modelMenuOpen.value = false
}
function chooseModel(id) {
  notice.value = ''
  const model = currentModels.value.find((item) => item.id === id)
  if (model) normalizeParams(currentMode.value, activeParams.value, model)
  closeModelMenu()
}

function requestParams(mode) {
  const params = drafts[mode].params
  if (mode === 'agent') return { useHistory: params.useHistory === true }
  if (mode === 'image') {
    const model = currentModel.value || {}
    return {
      ratio: params.ratio,
      resolution: params.imageResolutionAuto ? '' : params.resolution,
      cnt: Number(params.cnt),
      imageResolutionAuto: params.imageResolutionAuto === true,
      ...(params.quality ? { quality: params.quality } : {}),
      ...(params.imageBackground ? { imageBackground: params.imageBackground } : {}),
      ...(imageCountChoices(model).length === 1 ? { count: 1 } : {}),
    }
  }
  if (mode === 'video') {
    return {
      ratio: params.ratio,
      duration: Number(params.duration),
      resolution: params.resolution,
      generateAudio: params.generateAudio === true,
    }
  }
  return { voice: String(params.voice || '').trim() }
}

function onPromptEnter(event) {
  if (event.isComposing || event.keyCode === 229 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return
  event.preventDefault()
  void submit()
}

async function submit() {
  if (busy.value) return
  const mode = currentMode.value
  const draft = drafts[mode]
  const text = draft.text.trim()
  error.value = ''
  notice.value = ''
  if (!text) {
    error.value = mode === 'audio' ? '先输入要合成语音的文字。' : '先写下你想创作的内容。'
    return
  }
  if (mode === 'audio' && text.length > 4096) {
    error.value = '音频文本最多 4096 字符。'
    return
  }
  if (mode === 'audio' && !String(draft.params.voice || '').trim()) {
    error.value = '请填写音色。'
    return
  }
  const modelId = currentModel.value?.id || ''
  if (!modelId) {
    error.value = '还没有可用模型，请先在桌面设置里配置。'
    return
  }
  if (!currentModelSupported.value) {
    error.value = `当前模型不支持「${featureLabel.value}」，请换一个模型或移除附件。`
    return
  }
  if (localVideoBlocked.value && videoFileCount.value > 0) {
    error.value = '这个模型的参考视频需要公开链接，请移除本机视频或换模型。'
    return
  }
  if (typeof props.create !== 'function') {
    error.value = '当前环境还没有接入生成服务。'
    return
  }
  const submittedText = draft.text
  const submittedFiles = [...draft.files]
  busy.value = true
  try {
    const result = await props.create({
      mode,
      modelId,
      prompt: text,
      files: [...submittedFiles],
      params: requestParams(mode),
    })
    const blob = mode === 'audio' && result instanceof Blob ? result : null
    const succeeded = Boolean(blob) || result !== false
    if (!succeeded) {
      notice.value = '这次没有生成结果，草稿已保留。'
      return
    }
    if (blob) setAudioResult(blob)
    // Only clear what was submitted: tabs stay usable while the request runs.
    if (draft.text === submittedText) draft.text = ''
    const unchangedFiles = draft.files.length === submittedFiles.length
      && draft.files.every((file, index) => file === submittedFiles[index])
    if (unchangedFiles) draft.files.splice(0)
    if (!draft.text.trim() && caseFill.value?.mode === mode) caseFill.value = null
    if (!blob) notice.value = '已提交，结果会显示在下方。'
  } catch (reason) {
    error.value = reason?.message || '提交失败，草稿已保留。'
  } finally {
    busy.value = false
  }
}

function setAudioResult(blob) {
  if (audioUrl.value.startsWith('blob:')) URL.revokeObjectURL(audioUrl.value)
  audioUrl.value = URL.createObjectURL(blob)
}

let persistTimer = null
function persistDrafts() {
  if (persistTimer) window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    persistTimer = null
    try {
      const payload = Object.fromEntries(MODE_IDS.map((id) => [id, { text: drafts[id].text, params: { ...drafts[id].params } }]))
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
    } catch {}
  }, 240)
}
function restoreDrafts() {
  let saved = null
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') } catch { saved = null }
  if (!saved || typeof saved !== 'object') return
  for (const id of MODE_IDS) {
    const row = saved[id]
    if (!row || typeof row !== 'object') continue
    if (typeof row.text === 'string') drafts[id].text = row.text.slice(0, MODES.find((mode) => mode.id === id).limit)
    if (row.params && typeof row.params === 'object') {
      Object.assign(drafts[id].params, Object.fromEntries(
        Object.entries(row.params).filter(([key]) => key in drafts[id].params),
      ))
    }
  }
}

let themeObserver = null
let greetingTimer = null
function onDocumentPointerDown(event) {
  if (!modelMenuOpen.value) return
  if (event.target?.closest?.('.ch-model')) return
  closeModelMenu()
}
onMounted(() => {
  restoreDrafts()
  greetingHour.value = new Date().getHours()
  greetingTimer = window.setInterval(() => { greetingHour.value = new Date().getHours() }, 60_000)
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  if (typeof document !== 'undefined') {
    documentTheme.value = document.documentElement?.dataset?.theme === 'light' ? 'light' : ''
    themeObserver = new MutationObserver(() => {
      documentTheme.value = document.documentElement?.dataset?.theme === 'light' ? 'light' : ''
    })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  }
})
onBeforeUnmount(() => {
  if (greetingTimer) window.clearInterval(greetingTimer)
  if (persistTimer) window.clearTimeout(persistTimer)
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  themeObserver?.disconnect()
  if (audioUrl.value.startsWith('blob:')) URL.revokeObjectURL(audioUrl.value)
})

defineExpose({ hasDraft, busy })
</script>

<style scoped>
.ch-home {
  --ch-dock: 96px;
  --ch-bg: #15171b;
  --ch-dot: rgba(255, 255, 255, .13);
  --ch-text: #f3f5f8;
  --ch-muted: #a4adbb;
  --ch-card: #1d2026;
  --ch-card-border: rgba(255, 255, 255, .1);
  --ch-chip: rgba(255, 255, 255, .055);
  --ch-chip-hover: rgba(255, 255, 255, .12);
  --ch-selected: rgba(94, 143, 255, .18);
  --ch-accent: #6f9dff;
  --ch-danger: #ff9a92;
  --ch-shadow: 0 18px 48px rgba(0, 0, 0, .34);
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background-color: var(--ch-bg);
  background-image: radial-gradient(var(--ch-dot) 1px, transparent 1px);
  background-size: 22px 22px;
  background-position: -1px -1px;
  color: var(--ch-text);
  font: 400 14px/1.55 "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", "Segoe UI", system-ui, sans-serif;
  font-synthesis: none;
}
.ch-home,
.ch-home *,
.ch-home *::before,
.ch-home *::after { box-sizing: border-box; }
.ch-home.is-light {
  --ch-bg: #f7f8fa;
  --ch-dot: rgba(15, 23, 42, .13);
  --ch-text: #172033;
  --ch-muted: #5c6875;
  --ch-card: #ffffff;
  --ch-card-border: rgba(15, 23, 42, .11);
  --ch-chip: rgba(15, 23, 42, .05);
  --ch-chip-hover: rgba(15, 23, 42, .1);
  --ch-selected: rgba(29, 78, 216, .12);
  --ch-accent: #1d4ed8;
  --ch-danger: #b42318;
  --ch-shadow: 0 16px 40px rgba(15, 23, 42, .1);
}
.ch-home.is-dragging .ch-composer { border-color: var(--ch-accent); }

.ch-scroll {
  height: 100%;
  overflow: auto;
  overscroll-behavior: contain;
  /* 小窗优先保证左侧 Dock 可用；宽屏改为两侧等大安全余量（见下）。 */
  padding-block: clamp(32px, 8vh, 96px) clamp(40px, 8vh, 88px);
  padding-inline: calc(var(--ch-dock) + clamp(10px, 1.8vw, 26px)) clamp(14px, 2.4vw, 32px);
  scrollbar-width: thin;
}
@media (min-width: 1240px) {
  .ch-scroll { padding-inline: calc(var(--ch-dock) + clamp(16px, 3vw, 56px)); }
}
.ch-stage {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  width: min(1104px, 100%);
  margin-inline: auto;
}
.ch-stage :slotted(*) { margin-block-start: clamp(20px, 3vh, 32px); }

.ch-brand { display: flex; justify-content: center; }
.ch-mark {
  --ch-mark-h: 65px;
  display: block;
  width: calc(var(--ch-mark-h) * 1.93);
  height: var(--ch-mark-h);
  background: url('/lockup.png') left center / auto 100% no-repeat;
  /* Isolate the script mark where the following lettering overhangs it. */
  clip-path: polygon(0 0, 100% 0, 100% 36%, 98% 42%, 98% 78%, 97.5% 86%, 97.5% 100%, 0 100%);
}
.ch-home.is-dark .ch-mark { filter: brightness(0) invert(1); opacity: .94; }

.ch-greeting {
  margin: clamp(10px, 1.8vh, 18px) 0 clamp(20px, 3vh, 34px);
  text-align: center;
  font-size: clamp(24px, 2.6vw, 34px);
  font-weight: 700;
  line-height: 1.35;
  letter-spacing: .01em;
}

.ch-composer {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(1000px, 100%);
  margin-inline: auto;
  padding: 14px 16px 12px;
  border: 1px solid var(--ch-card-border);
  border-radius: 22px;
  background: var(--ch-card);
  box-shadow: var(--ch-shadow);
  transition: border-color .16s ease;
}
.ch-composer-head { display: flex; align-items: flex-start; gap: 12px; min-height: 54px; }
.ch-attach {
  display: grid;
  place-items: center;
  width: 44px;
  height: 54px;
  flex: none;
  padding: 0;
  border: 1px solid var(--ch-card-border);
  border-radius: 9px;
  background: transparent;
  color: var(--ch-muted);
  cursor: pointer;
}
.ch-attach svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; }
.ch-attach:not(.is-disabled):hover { background: var(--ch-chip-hover); color: var(--ch-text); }
.ch-attach.is-disabled { opacity: .38; cursor: default; }
.ch-files { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; max-height: 66px; overflow: auto; }
.ch-file {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 190px;
  padding: 2px 4px 2px 9px;
  border-radius: 999px;
  background: var(--ch-chip);
  font-size: 12px;
}
.ch-file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ch-file-remove { display: grid; place-items: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--ch-muted); cursor: pointer; }
.ch-file-remove svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
.ch-file-remove:hover { background: var(--ch-chip-hover); color: var(--ch-text); }
.ch-library {
  margin-inline-start: auto;
  padding: 4px 10px;
  border: 1px solid var(--ch-card-border);
  border-radius: 999px;
  background: transparent;
  color: var(--ch-muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.ch-library:hover { color: var(--ch-text); background: var(--ch-chip-hover); }

.ch-input {
  width: 100%;
  min-height: 86px;
  max-height: 260px;
  padding: 2px 2px 6px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 15px;
  line-height: 1.6;
  resize: none;
  outline: none;
}
.ch-input::placeholder { color: var(--ch-muted); }
.ch-icon[aria-expanded="true"] { background: var(--ch-selected); color: var(--ch-text); }
.ch-configure { margin-inline-start: 0; }

.ch-composer-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ch-modes {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 999px;
  background: var(--ch-chip);
}
.ch-mode {
  min-height: 28px;
  padding: 3px 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ch-muted);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color .14s ease, color .14s ease;
}
.ch-mode:hover { color: var(--ch-text); }
.ch-mode[aria-pressed="true"] { background: var(--ch-card); color: var(--ch-text); box-shadow: 0 1px 3px rgba(0, 0, 0, .18); }
.ch-home.is-light .ch-mode[aria-pressed="true"] { box-shadow: 0 1px 3px rgba(15, 23, 42, .12); }

.ch-model { position: relative; margin-inline-start: auto; max-width: 220px; }
.ch-model-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 220px;
  min-height: 30px;
  padding: 3px 9px 3px 7px;
  border: 1px solid var(--ch-card-border);
  border-radius: 999px;
  background: transparent;
  color: var(--ch-text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.ch-model-toggle:hover:not(:disabled) { background: var(--ch-chip-hover); }
.ch-model-toggle:disabled { opacity: .55; cursor: default; }
.ch-model-icon { width: 16px; height: 16px; flex: none; border-radius: 4px; object-fit: contain; }
.ch-model-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ch-chevron { width: 13px; height: 13px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
.ch-model-list {
  position: absolute;
  z-index: 6;
  inset-inline-end: 0;
  top: calc(100% + 6px);
  width: min(280px, 76vw);
  max-height: 268px;
  margin: 0;
  padding: 5px;
  overflow: auto;
  list-style: none;
  border: 1px solid var(--ch-card-border);
  border-radius: 12px;
  background: var(--ch-card);
  box-shadow: var(--ch-shadow);
}
.ch-model-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 32px;
  padding: 5px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ch-text);
  font: inherit;
  font-size: 12.5px;
  text-align: start;
  cursor: pointer;
}
.ch-model-option img { width: 16px; height: 16px; flex: none; border-radius: 4px; object-fit: contain; }
.ch-model-option span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ch-model-option:hover { background: var(--ch-chip-hover); }
.ch-model-option[aria-selected="true"] { background: var(--ch-selected); }
.ch-check { width: 15px; height: 15px; margin-inline-start: auto; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
.ch-model-empty { padding: 8px; color: var(--ch-muted); font-size: 12px; }

.ch-icon {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ch-muted);
  cursor: pointer;
}
.ch-icon svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; }
.ch-icon:hover { background: var(--ch-chip-hover); color: var(--ch-text); }
.ch-send {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: none;
  margin-inline-start: 2px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--ch-accent);
  color: #fff;
  cursor: pointer;
}
.ch-send svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.ch-send:disabled { opacity: .45; cursor: default; }
.ch-spinner { width: 14px; height: 14px; border: 2px solid rgba(255, 255, 255, .45); border-top-color: #fff; border-radius: 50%; animation: ch-spin .8s linear infinite; }
@keyframes ch-spin { to { transform: rotate(360deg); } }

.ch-params { display: flex; flex-direction: column; gap: 8px; padding-top: 9px; border-top: 1px solid var(--ch-card-border); }
.ch-param { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 10px; }
.ch-param-label { max-width: 84px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ch-muted); font-size: 12px; }
.ch-param-body { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.ch-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 2px 10px;
  border: 1px solid var(--ch-card-border);
  border-radius: 999px;
  background: transparent;
  color: var(--ch-text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.ch-chip:hover:not(:disabled) { background: var(--ch-chip-hover); }
.ch-chip[aria-pressed="true"] { border-color: var(--ch-accent); background: var(--ch-selected); color: var(--ch-text); }
.ch-chip-ratio svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.5; }
.ch-range { flex: 1 1 120px; min-width: 90px; accent-color: var(--ch-accent); }
.ch-range-value { color: var(--ch-text); font-size: 12px; font-variant-numeric: tabular-nums; }
.ch-switch {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ch-muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.ch-switch i { position: relative; width: 28px; height: 16px; border-radius: 99px; background: var(--ch-chip); box-shadow: inset 0 0 0 1px var(--ch-card-border); }
.ch-switch i::after { content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: var(--ch-muted); transition: left .14s ease, background-color .14s ease; }
.ch-switch[aria-checked="true"] i { background: var(--ch-accent); }
.ch-switch[aria-checked="true"] i::after { left: 14px; background: #fff; }
.ch-text {
  width: min(220px, 100%);
  min-height: 28px;
  padding: 3px 10px;
  border: 1px solid var(--ch-card-border);
  border-radius: 999px;
  background: transparent;
  color: var(--ch-text);
  font: inherit;
  font-size: 12px;
}

.ch-composer-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.ch-undo {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border: 1px solid var(--ch-card-border);
  border-radius: 999px;
  background: transparent;
  color: var(--ch-muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.ch-undo svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; }
.ch-undo:hover { color: var(--ch-text); background: var(--ch-chip-hover); }
.ch-error { margin: 0; color: var(--ch-danger); font-size: 12px; }
.ch-notice { margin: 0; color: var(--ch-muted); font-size: 12px; }
.ch-hint { margin: 0; color: var(--ch-muted); font-size: 12px; }
.ch-model-note { padding: 5px 8px 2px; color: var(--ch-muted); font-size: 11px; }
.ch-audio { width: min(360px, 100%); height: 34px; }
.ch-count { margin: 0; color: var(--ch-muted); font-size: 11.5px; text-align: end; font-variant-numeric: tabular-nums; }
.ch-count.is-limit { color: var(--ch-danger); }

.ch-cases { width: 100%; margin-block-start: clamp(30px, 5.5vh, 60px); }
.ch-cases :deep(.ch-cases-missing) { margin: 0; color: var(--ch-muted); font-size: 12px; }

.ch-file-input { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); border: 0; }
.ch-sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }

.ch-home :is(button, textarea, input, audio):focus-visible { outline: 2px solid var(--ch-accent); outline-offset: 2px; }
.ch-model-option:focus-visible { outline-offset: -2px; }

@media (max-width: 760px) {
  .ch-home { --ch-dock: 76px; }
  .ch-mark { --ch-mark-h: 52px; }
  .ch-param { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .ch-param-label { padding-inline-start: 2px; }
  .ch-model { margin-inline-start: 0; max-width: 100%; }
  .ch-library { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .ch-home *, .ch-home *::before, .ch-home *::after { transition: none !important; animation: none !important; }
}
</style>
