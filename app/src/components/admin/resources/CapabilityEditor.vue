<template>
  <section class="capability-editor" aria-label="模型能力配置">
    <div class="capability-editor-row capability-template-row">
      <label class="capability-field capability-template-field">
        <span>能力模板</span>
        <select :value="draft.templateId" @change="applyTemplate($event.target.value)">
          <option v-for="item in templateOptions" :key="item.id" :value="item.id">{{ item.label }}</option>
        </select>
      </label>
      <div class="capability-summary" aria-live="polite">
        <span v-for="item in summary" :key="item">{{ item }}</span>
        <em v-if="!summary.length">未声明能力</em>
      </div>
      <span class="capability-status" :class="statusClass">{{ statusLabel }}</span>
    </div>

    <fieldset class="capability-fieldset">
      <legend>可执行操作</legend>
      <div class="capability-check-grid">
        <label v-for="item in operationOptions" :key="item.value" class="capability-check" :class="{ on: draft.operations.includes(item.value) }">
          <input type="checkbox" :checked="draft.operations.includes(item.value)" @change="toggleOperation(item.value, $event.target.checked)" />
          <span>{{ item.label }}</span>
        </label>
      </div>
    </fieldset>

    <div class="capability-editor-grid">
      <fieldset class="capability-fieldset">
        <legend>输入能力 <small>用户可输入的上限</small></legend>
        <div class="capability-control-list">
          <label v-for="item in mediaOptions" :key="item.key" class="capability-field capability-media-limit">
            <span>{{ item.label }}</span>
            <div>
              <input type="number" min="0" step="1" :value="draft.inputs[item.key]?.max ?? 0" @input="updateMediaLimit(item.key, $event.target.value)" />
              <em>张/个</em>
            </div>
          </label>
          <label class="capability-check capability-inline-check" :class="{ on: draft.inputs.mask?.enabled }">
            <input type="checkbox" :checked="draft.inputs.mask?.enabled === true" @change="setInputEnabled('mask', $event.target.checked)" />
            <span>支持蒙版</span>
          </label>
          <label class="capability-field">
            <span>提示词最大长度</span>
            <input type="number" min="1" step="1" :value="draft.inputs.prompt?.maxLength || ''" @input="setInputPromptLimit($event.target.value)" />
          </label>
        </div>
      </fieldset>

      <fieldset class="capability-fieldset">
        <legend>输出与控制 <small>声明 = 用户可选范围 + 默认选中；不声明 = 前端隐藏且请求不传参</small></legend>
        <div class="capability-control-list">
          <div v-for="item in multiEnumOptions" :key="item.group + item.key" class="capability-field capability-field-chips">
            <span>{{ item.label }} <small>勾选声明支持值</small></span>
            <div class="capability-chips">
              <label
                v-for="value in enumValues(item)"
                :key="value"
                class="capability-chip"
                :class="{ on: isDeclared(item, value) }"
              >
                <input type="checkbox" :checked="isDeclared(item, value)" @change="toggleEnumValue(item, value, $event.target.checked)" />
                <span>{{ value }}</span>
              </label>
            </div>
            <div class="capability-chips-footer">
              <select :value="enumValue(item)" :disabled="!declaredValues(item).length" @change="setEnumDefault(item, $event.target.value)">
                <option :value="UNDECLARED">不声明</option>
                <option v-for="value in declaredValues(item)" :key="value" :value="value">默认 {{ value }}</option>
              </select>
            </div>
          </div>
          <label v-for="item in declaredEnumOptions" :key="item.group + item.key" class="capability-field">
            <span>{{ item.label }}</span>
            <select :value="enumValue(item)" @change="updateEnum(item, $event.target.value)">
              <option :value="UNDECLARED">不声明</option>
              <option v-for="value in enumValues(item)" :key="value" :value="value" :title="value">{{ enumValueLabel(item.key, value) }}{{ isEnumDefault(item, value) ? ' · 默认' : '' }}</option>
            </select>
          </label>
          <label v-for="item in declaredBooleanOptions" :key="item.group + item.key" class="capability-field">
            <span>{{ item.label }}</span>
            <select :value="booleanValue(item)" @change="updateBoolean(item, $event.target.value)">
              <option :value="UNDECLARED">不声明</option>
              <option value="off">支持 · 默认关</option>
              <option value="on">支持 · 默认开</option>
            </select>
          </label>
          <label v-for="item in numberOptions" :key="item.group + item.key" class="capability-field">
            <span>{{ item.label }}</span>
            <div class="capability-number-row">
              <input type="number" :min="draft[item.group][item.key]?.min" :max="draft[item.group][item.key]?.max" :step="draft[item.group][item.key]?.step || 1" :value="draft[item.group][item.key]?.default ?? draft[item.group][item.key]?.min ?? ''" @change="updateField(item.group, item.key, { ...(draft[item.group][item.key] || {}), default: Number($event.target.value) })" />
              <small v-if="draft[item.group][item.key]?.min !== undefined">{{ draft[item.group][item.key].min }}–{{ draft[item.group][item.key].max }}</small>
            </div>
          </label>
          <details v-if="undeclaredCount" class="capability-undeclared">
            <summary>未声明能力（{{ undeclaredCount }}）</summary>
            <div class="capability-control-list">
              <p class="capability-hint">声明后前端才显示对应选项；选中值作为用户未主动选择时的默认，用户仍可自行更改。</p>
              <label v-for="item in undeclaredEnumOptions" :key="item.group + item.key" class="capability-field">
                <span>{{ item.label }}</span>
                <select :value="enumValue(item)" @change="updateEnum(item, $event.target.value)">
                  <option :value="UNDECLARED">不声明</option>
                  <option v-for="value in enumValues(item)" :key="value" :value="value" :title="value">{{ enumValueLabel(item.key, value) }}</option>
                </select>
              </label>
              <label v-for="item in undeclaredBooleanOptions" :key="item.group + item.key" class="capability-field">
                <span>{{ item.label }}</span>
                <select :value="booleanValue(item)" @change="updateBoolean(item, $event.target.value)">
                  <option :value="UNDECLARED">不声明</option>
                  <option value="off">支持 · 默认关</option>
                  <option value="on">支持 · 默认开</option>
                </select>
              </label>
            </div>
          </details>
        </div>
      </fieldset>
    </div>

    <div v-if="validationErrors.length" class="capability-errors" role="alert">
      <strong>能力配置需要修正</strong>
      <span v-for="error in validationErrors" :key="error.field">{{ error.message }}</span>
    </div>
  </section>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import {
  IMAGE_QUALITIES,
  IMAGE_RATIOS,
  IMAGE_RESOLUTIONS,
  capabilityTemplatesForFamily,
  VIDEO_RATIOS,
  VIDEO_RESOLUTIONS,
  capabilityFamilyForProfile,
  capabilitySummary,
  capabilityValidationErrors,
  normalizeCapabilitySpec,
} from '../../../../shared/model-capability-schema.js'

const UNDECLARED = '__undeclared__'

// 各枚举控件可声明的取值集合：模板没给值时也能手动声明
const ENUM_FALLBACKS = {
  ratio: { image: IMAGE_RATIOS, video: VIDEO_RATIOS },
  resolution: { image: IMAGE_RESOLUTIONS, video: VIDEO_RESOLUTIONS },
  quality: { image: IMAGE_QUALITIES },
  background: { image: ['auto', 'transparent', 'opaque'] },
  outputFormat: { image: ['png', 'jpeg', 'webp'], video: ['mp4'] },
  moderation: { image: ['auto', 'low'] },
}

const props = defineProps({
  modelValue: { type: Object, default: () => ({}) },
  capabilityProfileId: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue'])

const draft = reactive(normalizeCapabilitySpec(props.modelValue, {
  profileId: props.capabilityProfileId,
  family: capabilityFamilyForProfile(props.capabilityProfileId),
}))

const templateOptions = computed(() => capabilityTemplatesForFamily(capabilityFamilyForProfile(props.capabilityProfileId)).map(item => ({ id: item.templateId, label: item.label })))

const operationOptions = computed(() => {
  if (draft.family === 'video') return [
    { value: 'text-to-video', label: '文生视频' },
    { value: 'image-to-video', label: '首帧图生视频' },
    { value: 'reference-to-video', label: '参考生视频' },
    { value: 'first-last-frame', label: '首尾帧' },
  ]
  if (draft.family === 'text') return [
    { value: 'chat', label: '对话生成' },
    { value: 'completion', label: '文本补全' },
  ]
  if (draft.family === 'multimodal') return [
    { value: 'chat', label: '多模态对话' },
    { value: 'image-understanding', label: '图片理解' },
    { value: 'video-understanding', label: '视频理解' },
    { value: 'document-understanding', label: 'PDF 文档' },
    { value: 'ocr', label: 'OCR' },
  ]
  return [
    { value: 'text-to-image', label: '文生图' },
    { value: 'image-to-image', label: '图像编辑' },
    { value: 'masked-edit', label: '蒙版编辑' },
  ]
})
const mediaOptions = computed(() => {
  if (draft.family === 'video') return [
    { key: 'firstFrame', label: '首帧图片' }, { key: 'lastFrame', label: '尾帧图片' }, { key: 'referenceImages', label: '参考图片' }, { key: 'referenceVideos', label: '参考视频' }, { key: 'referenceAudios', label: '参考音频' },
  ]
  if (draft.family === 'multimodal') return [
    { key: 'referenceImages', label: '参考图片' }, { key: 'referenceVideos', label: '参考视频' }, { key: 'referenceDocuments', label: '参考文档（PDF）' },
  ]
  // 大语言模型是纯文本模型：图片/视频/PDF 属于「多模态模型」分类，不在语言模型上声明
  if (draft.family === 'text') return []
  return draft.family === 'image' ? [{ key: 'referenceImages', label: '参考图片' }] : []
})
// 分辨率用勾选声明支持集合（多选），其余枚举用单选默认值
const MULTI_ENUM_KEYS = new Set(['resolution'])

// 枚举值可读标签：只翻译语义型取值，比例、分辨率、文件格式等保持原样
const ENUM_VALUE_LABELS = {
  quality: { auto: '自动', low: '低', medium: '中', high: '高' },
  background: { auto: '自动', transparent: '透明', opaque: '不透明' },
  moderation: { auto: '自动', low: '低' },
}

function enumValueLabel(key, value) {
  return ENUM_VALUE_LABELS[key]?.[String(value)] || String(value)
}

// 能力项与其输入承载的绑定：取消能力项时同步关闭输入，避免留下孤立上限
const OPERATION_INPUT_BINDINGS = {
  'image-understanding': 'referenceImages',
  'video-understanding': 'referenceVideos',
  'document-understanding': 'referenceDocuments',
}

const enumOptions = computed(() => {
  const options = draft.family === 'video'
    ? [['outputs', 'ratio', '视频比例'], ['outputs', 'resolution', '视频分辨率'], ['controls', 'outputFormat', '输出格式']]
    : draft.family === 'image'
      ? [['outputs', 'ratio', '图片比例'], ['outputs', 'resolution', '图片分辨率'], ['controls', 'quality', '质量档位'], ['controls', 'background', '背景'], ['controls', 'outputFormat', '输出格式'], ['controls', 'moderation', '审核等级']]
      : []
  return options.filter(([, key]) => !MULTI_ENUM_KEYS.has(key)).map(([group, key, label]) => ({ group, key, label }))
})

const multiEnumOptions = computed(() => {
  const options = draft.family === 'video'
    ? [['outputs', 'resolution', '视频分辨率']]
    : draft.family === 'image'
      ? [['outputs', 'resolution', '图片分辨率']]
      : []
  return options.map(([group, key, label]) => ({ group, key, label }))
})
const numberOptions = computed(() => {
  const options = draft.family === 'video' ? [['outputs', 'duration', '时长']] : draft.family === 'image' ? [['outputs', 'count', '生成数量']] : [['outputs', 'count', '生成数量']]
  if (draft.family === 'image' && draft.controls.outputCompression?.enabled !== false) options.push(['controls', 'outputCompression', '压缩质量'])
  return options.filter(item => draft[item[0]]?.[item[1]]?.enabled !== false).map(([group, key, label]) => ({ group, key, label }))
})
const booleanOptions = computed(() => {
  const options = draft.family === 'video'
    ? [['controls', 'generateAudio', '生成音频'], ['controls', 'watermark', '水印'], ['controls', 'seed', '固定 seed'], ['controls', 'cameraFixed', '固定镜头'], ['controls', 'returnLastFrame', '返回尾帧']]
    : [['controls', 'stream', '流式输出'], ['controls', 'searchGrounding', '联网增强'], ['controls', 'thinking', '思考模式']]
  return options.filter(item => draft[item[0]]?.[item[1]]?.type === 'boolean').map(([group, key, label]) => ({ group, key, label }))
})

// 已声明项直接渲染；未声明项收进「未声明能力」折叠区，避免整排灰色控件噪声
const declaredEnumOptions = computed(() => enumOptions.value.filter(item => enumValue(item) !== UNDECLARED))
const undeclaredEnumOptions = computed(() => enumOptions.value.filter(item => enumValue(item) === UNDECLARED))
const declaredBooleanOptions = computed(() => booleanOptions.value.filter(item => booleanValue(item) !== UNDECLARED))
const undeclaredBooleanOptions = computed(() => booleanOptions.value.filter(item => booleanValue(item) === UNDECLARED))
const undeclaredCount = computed(() => undeclaredEnumOptions.value.length + undeclaredBooleanOptions.value.length)

// ── 无声明 / 已声明 的双向取值映射 ──
function enumValues(item) {
  const field = draft[item.group]?.[item.key] || {}
  const fallback = ENUM_FALLBACKS[item.key]?.[draft.family] || []
  const current = Array.isArray(field.values) ? field.values : []
  const selected = field.enabled === false ? '' : String(field.default || '')
  return [...new Set([...current, ...fallback, selected].filter(Boolean))]
}

function enumValue(item) {
  const field = draft[item.group]?.[item.key] || {}
  if (field.enabled === false) return UNDECLARED
  return String(field.default || field.values?.[0] || UNDECLARED)
}

function updateEnum(item, value) {
  const field = { ...(draft[item.group]?.[item.key] || { type: 'enum', values: [] }) }
  if (value === UNDECLARED) {
    delete field.default
    updateField(item.group, item.key, { ...field, enabled: false, values: [] })
    return
  }
  const values = [...new Set([...(field.values || []), ...(ENUM_FALLBACKS[item.key]?.[draft.family] || []), value])]
  updateField(item.group, item.key, { ...field, enabled: true, values, default: value })
}

// ── 多选枚举（分辨率）：勾选声明支持集合 + 默认值 ──
function declaredValues(item) {
  const field = draft[item.group]?.[item.key] || {}
  if (field.enabled === false) return []
  return Array.isArray(field.values) ? field.values : []
}

function isDeclared(item, value) {
  return declaredValues(item).includes(value)
}

function toggleEnumValue(item, value, checked) {
  const field = { ...(draft[item.group]?.[item.key] || { type: 'enum', values: [] }) }
  const values = new Set(declaredValues(item))
  if (checked) values.add(value)
  else values.delete(value)
  const next = [...values]
  if (!next.length) {
    delete field.default
    updateField(item.group, item.key, { ...field, enabled: false, values: [] })
    return
  }
  const current = String(field.default || '')
  updateField(item.group, item.key, { ...field, enabled: true, values: next, default: next.includes(current) ? current : next[0] })
}

function setEnumDefault(item, value) {
  const field = { ...(draft[item.group]?.[item.key] || { type: 'enum', values: [] }) }
  const declared = declaredValues(item)
  if (value === UNDECLARED || !declared.length) {
    delete field.default
    updateField(item.group, item.key, { ...field, enabled: false, values: [] })
    return
  }
  updateField(item.group, item.key, { ...field, enabled: true, values: declared, default: value })
}

function isEnumDefault(item, value) {
  const field = draft[item.group]?.[item.key] || {}
  return field.enabled !== false && String(field.default || '') === String(value)
}

function booleanValue(item) {
  const field = draft[item.group]?.[item.key] || {}
  if (field.enabled === false) return UNDECLARED
  return field.default === true ? 'on' : 'off'
}

function updateBoolean(item, value) {
  const field = { ...(draft[item.group]?.[item.key] || { type: 'boolean' }) }
  if (value === UNDECLARED) {
    updateField(item.group, item.key, { ...field, enabled: false })
    return
  }
  updateField(item.group, item.key, { ...field, enabled: true, default: value === 'on' })
}
const summary = computed(() => capabilitySummary(draft))
const validationErrors = computed(() => capabilityValidationErrors(draft))
const statusLabel = computed(() => validationErrors.value.length ? '配置无效' : '已声明')
const statusClass = computed(() => validationErrors.value.length ? 'invalid' : 'declared')

function emitDraft() {
  emit('update:modelValue', JSON.parse(JSON.stringify(draft)))
}
function applyTemplate(templateId) {
  const family = capabilityFamilyForProfile(props.capabilityProfileId)
  const template = templateOptions.value.find(item => item.id === templateId)
  if (!template) return
  const currentMetadata = Object.fromEntries(['capabilityStatus', 'capabilitySource', 'requiresReview'].filter(key => draft[key] !== undefined).map(key => [key, draft[key]]))
  const next = normalizeCapabilitySpec({ ...currentMetadata }, { templateId, profileId: props.capabilityProfileId, family })
  Object.keys(draft).forEach(key => delete draft[key])
  Object.assign(draft, next)
  emitDraft()
}
function toggleOperation(operation, enabled) {
  const values = new Set(draft.operations)
  if (enabled) values.add(operation)
  else values.delete(operation)
  draft.operations = [...values]
  // 取消图片/视频理解时同步关闭对应输入上限，避免残留「未声明能力仍然生效」
  const boundInput = OPERATION_INPUT_BINDINGS[operation]
  if (boundInput && !enabled && draft.inputs[boundInput]) {
    draft.inputs[boundInput] = { ...draft.inputs[boundInput], enabled: false, min: 0, max: 0 }
  }
  emitDraft()
}
function updateMediaLimit(key, value) {
  const max = Math.max(0, Math.round(Number(value) || 0))
  const current = draft.inputs[key] || { type: 'media-list', min: 0, roles: [] }
  draft.inputs[key] = { ...current, type: 'media-list', enabled: max > 0, min: Math.min(Number(current.min || 0), max), max }
  emitDraft()
}
function setInputEnabled(key, enabled) {
  draft.inputs[key] = { ...(draft.inputs[key] || { type: 'media-list', min: 0, max: 0, roles: [] }), enabled }
  emitDraft()
}
function setInputPromptLimit(value) {
  draft.inputs.prompt = { ...(draft.inputs.prompt || { enabled: true, type: 'text', required: true }), maxLength: Math.max(1, Number(value) || 1) }
  emitDraft()
}
function updateField(group, key, value) {
  draft[group][key] = value
  emitDraft()
}

watch(
  [() => props.modelValue, () => props.capabilityProfileId],
  ([value, profileId]) => {
    const next = normalizeCapabilitySpec(value, { profileId, family: capabilityFamilyForProfile(profileId) })
    const nextJson = JSON.stringify(next)
    if (nextJson !== JSON.stringify(draft)) {
      Object.keys(draft).forEach(key => delete draft[key])
      Object.assign(draft, next)
    }
    if (value && typeof value === 'object' && Object.keys(value).length && JSON.stringify(value) !== nextJson) emitDraft()
  },
  { deep: true, immediate: true },
)
</script>

<style scoped>
.capability-editor { display: flex; flex-direction: column; gap: 12px; min-width: 0; padding: 12px; border: 1px solid var(--c-border-soft); border-radius: 10px; background: var(--c-surface); }
.capability-editor-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; }
.capability-status { flex: 0 0 auto; padding: 4px 8px; border-radius: 999px; background: var(--c-ok-wash); color: var(--c-ok); font-size: 10px; font-weight: 800; }
.capability-status.invalid { background: var(--c-danger-wash); color: var(--c-danger); }
.capability-template-row { align-items: flex-end; }
.capability-template-field { flex: 0 1 260px; }
.capability-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-width: 0; }
.capability-summary span, .capability-summary em { padding: 3px 7px; border: 1px solid var(--c-border-soft); border-radius: 5px; background: var(--c-surface); color: var(--c-muted); font-size: 10.5px; font-style: normal; }
.capability-summary em { color: var(--c-warn); }
.capability-fieldset { min-width: 0; margin: 0; padding: 10px; border: 1px solid var(--c-border-soft); border-radius: 8px; background: var(--c-surface); }
.capability-fieldset legend { padding: 0 5px; color: var(--c-text); font-size: 11.5px; font-weight: 800; }
.capability-fieldset legend small { color: var(--c-faint); font-size: 10px; font-weight: 600; }
.capability-hint { margin: 0; color: var(--c-faint); font-size: 10.5px; line-height: 1.5; }
.capability-check-grid { display: flex; flex-wrap: wrap; gap: 7px; }
.capability-check { display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 0 8px; border: 1px solid var(--c-border-soft); border-radius: 6px; color: var(--c-muted); cursor: pointer; font-size: 11px; }
.capability-check.on { border-color: var(--c-accent-line); background: var(--c-accent-wash); color: var(--c-accent-hi); }
.capability-check input { accent-color: var(--c-accent); margin: 0; }
.capability-editor-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
.capability-control-list { display: grid; gap: 8px; min-width: 0; }
.capability-field { display: grid; gap: 4px; min-width: 0; color: var(--c-muted); font-size: 10.5px; font-weight: 700; }
.capability-field input:not([type='checkbox']), .capability-field select { box-sizing: border-box; width: 100%; min-width: 0; height: 31px; padding: 0 8px; border: 1px solid var(--c-border); border-radius: 6px; background: var(--c-surface); color: var(--c-text); font-size: 11.5px; outline: 0; }
.capability-field input:focus, .capability-field select:focus { border-color: var(--c-accent); box-shadow: 0 0 0 2px rgba(37,99,235,.12); }
.capability-media-limit > div, .capability-number-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.capability-field-chips { gap: 6px; }
.capability-field-chips > span small { color: var(--c-faint); font-weight: 600; }
.capability-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.capability-chip { display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border: 1px solid var(--c-border-soft); border-radius: 6px; background: var(--c-surface); color: var(--c-muted); font-size: 11px; font-weight: 700; cursor: pointer; }
.capability-chip.on { border-color: var(--c-accent-line); background: var(--c-accent-wash); color: var(--c-accent-hi); }
.capability-chip input { margin: 0; accent-color: var(--c-accent); }
.capability-chips-footer { display: flex; align-items: center; gap: 8px; }
.capability-chips-footer select { max-width: 180px; }
.capability-chips-footer small { color: var(--c-faint); font-size: 10px; font-weight: 600; }
.capability-media-limit input { max-width: 120px; }
.capability-media-limit em { color: var(--c-faint); font-size: 10px; font-style: normal; }
.capability-number-row small { flex: 0 0 auto; color: var(--c-faint); font-size: 10px; }
.capability-inline-check { width: fit-content; }
.capability-undeclared { min-width: 0; margin-top: 2px; }
.capability-undeclared summary { width: fit-content; cursor: pointer; color: var(--c-faint); font-size: 10.5px; font-weight: 700; }
.capability-undeclared summary:hover { color: var(--c-muted); }
.capability-undeclared .capability-control-list { margin-top: 8px; }
.capability-errors { display: grid; gap: 3px; padding: 8px 10px; border-left: 3px solid var(--c-danger); background: var(--c-surface); color: var(--c-danger); font-size: 10.5px; line-height: 1.45; }
.capability-errors strong { color: var(--c-danger); }
@media (max-width: 760px) { .capability-editor-row, .capability-template-row { align-items: stretch; flex-direction: column; } .capability-template-field { flex-basis: auto; } .capability-editor-grid { grid-template-columns: 1fr; } .capability-summary { width: 100%; } }
</style>
