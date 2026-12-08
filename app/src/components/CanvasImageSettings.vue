<template>
  <section
    :id="id"
    ref="panel"
    class="canvas-image-settings"
    role="dialog"
    :aria-labelledby="`${id}-title`"
    tabindex="-1"
    @pointerdown.stop
    @click.stop
    @dblclick.stop
    @keydown.stop="onKeydown"
    @keyup.space.stop
  >
    <header class="image-settings-heading">
      <h2 :id="`${id}-title`">图像设置</h2>
      <div v-if="models.length" class="image-settings-model">
        <button ref="modelToggle" class="image-settings-disclosure" type="button" :aria-expanded="showModels" :aria-controls="`${id}-models`" :title="activeModelLabel" @click="showModels = !showModels">
          <span>{{ activeModelLabel || '选择模型' }}</span>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
        </button>
        <div v-if="showModels" :id="`${id}-models`" class="image-settings-model-list" role="group" aria-label="图片模型">
          <button v-for="model in models" :key="model.id" class="image-settings-chip" type="button" :aria-pressed="model.id === modelId" :title="model.label" @click="chooseModel(model.id)">
            <img v-if="model.icon" :src="model.icon" alt=""/><span>{{ model.label }}</span>
          </button>
        </div>
      </div>
    </header>

    <section class="image-settings-group image-settings-quality" role="group" :aria-labelledby="`${id}-quality`">
      <span :id="`${id}-quality`" class="image-settings-label">质量</span>
      <div class="image-settings-choices is-six">
        <button v-for="value in qualityChoices" :key="value" type="button" class="image-settings-chip" :aria-pressed="settings.quality === value" :disabled="!settings.qualities.includes(value)" :title="settings.qualities.includes(value) ? undefined : '当前模型不支持此质量档位'" @click="emit('change', 'quality', value)">{{ IMAGE_QUALITY_LABELS[value] || value }}</button>
      </div>
    </section>

    <section class="image-settings-group image-settings-size" role="group" :aria-labelledby="`${id}-size`">
      <div class="image-settings-line">
        <span :id="`${id}-size`" class="image-settings-label">尺寸</span>
        <button type="button" class="image-settings-switch" role="switch" :aria-checked="settings.align" title="将显示及输入的尺寸对齐到 16 的倍数" @click="emit('change', 'imageAlign16', !settings.align)">
          <span>16 倍数对齐</span><i aria-hidden="true"/>
        </button>
      </div>
      <div class="image-settings-dimensions" :title="settings.fixed ? '所选模型支持的像素尺寸' : '按比例和分辨率估算；实际像素尺寸由模型决定'" @focusout="onSizeFocusout">
        <label class="image-settings-dimension"><span>W</span><input v-model="width" type="text" inputmode="numeric" maxlength="5" placeholder="自动" aria-label="宽度（像素）" @focus="$event.target.select()" @keydown.enter.prevent="commitSize" /></label>
        <button type="button" class="image-settings-swap" aria-label="交换宽高" title="交换宽高" :disabled="!settings.size || !canSwap" @click="swapSize"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 5H3m0 0 2.5-2.5M3 5l2.5 2.5M3 11h10m0 0-2.5-2.5M13 11l-2.5 2.5"/></svg></button>
        <label class="image-settings-dimension"><span>H</span><input v-model="height" type="text" inputmode="numeric" maxlength="5" placeholder="自动" aria-label="高度（像素）" @focus="$event.target.select()" @keydown.enter.prevent="commitSize" /></label>
      </div>
      <p v-if="sizeError" class="image-settings-notice" role="status">{{ sizeError }}</p>
    </section>

    <section class="image-settings-group image-settings-resolution" role="group" :aria-labelledby="`${id}-resolution`">
      <span :id="`${id}-resolution`" class="image-settings-label">分辨率</span>
      <div class="image-settings-choices is-four">
        <button v-for="value in resolutionChoices" :key="value" type="button" class="image-settings-chip" :aria-pressed="settings.autoResolution ? value === 'auto' : value === settings.resolution" :disabled="value !== 'auto' && !settings.resolutions.includes(value)" :title="value === 'auto' ? '使用当前模型的默认分辨率' : settings.resolutions.includes(value) ? undefined : '当前模型不支持此分辨率'" @click="emit('change', 'resolution', value)">{{ value === 'auto' ? '自动' : value === '1K' ? '1k' : value }}</button>
      </div>
    </section>

    <section class="image-settings-group image-settings-ratios" role="group" :aria-labelledby="`${id}-ratio`">
      <div class="image-settings-line">
        <span :id="`${id}-ratio`" class="image-settings-label">宽高比</span>
        <button v-if="extraRatios.length" class="image-settings-more" type="button" :aria-expanded="showExtraRatios" @click="showExtraRatios = !showExtraRatios">{{ showExtraRatios ? '收起' : '更多比例' }}</button>
      </div>
      <div class="image-settings-choices is-five">
        <button v-for="value in visibleRatios" :key="value" type="button" class="image-settings-chip image-settings-ratio" :aria-pressed="settings.ratio === value" :disabled="!settings.ratios.includes(value)" :title="settings.ratios.includes(value) ? undefined : '当前模型不支持此宽高比'" @click="emit('change', 'ratio', value)">
          <svg v-if="value !== 'auto'" viewBox="0 0 26 26" aria-hidden="true"><rect v-bind="ratioTileRect(value)" /></svg>
          <span>{{ value === 'auto' ? '自动' : value }}</span>
        </button>
      </div>
    </section>

    <div class="image-settings-line image-settings-background">
      <div class="image-settings-background-copy">
        <span class="image-settings-label">透明背景</span>
        <span :id="`${id}-transparency`">开启后生成无背景的透明图像（仅部分模型可用）</span>
      </div>
      <button type="button" class="image-settings-switch" role="switch" aria-label="透明背景" :aria-describedby="`${id}-transparency`" :aria-checked="settings.transparent" :disabled="!settings.canTransparent" :title="settings.canTransparent ? undefined : '当前模型不支持透明背景'" @click="emit('change', 'imageBackground', settings.transparent ? 'auto' : 'transparent')"><i aria-hidden="true"/></button>
    </div>

    <section class="image-settings-group image-settings-count" role="group" :aria-labelledby="`${id}-count`">
      <span :id="`${id}-count`" class="image-settings-label">生成张数</span>
      <div class="image-settings-choices is-six">
        <button v-for="value in settings.counts" :key="value" type="button" class="image-settings-chip" :aria-pressed="settings.count === String(value)" @click="emit('change', 'cnt', value)">{{ value }} 张</button>
      </div>
    </section>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { IMAGE_QUALITY_LABELS, QUALITY_KEY_ORDER } from '../../shared/image-quality-pricing.js'
import { findImagePanelPreset, IMAGE_PANEL_RATIOS, ratioTileRect } from '../utils/promptImageSettings.js'

import { useCanvasAnchoredPanel } from '../composables/useCanvasAnchoredPanel.js'

const props = defineProps({
  id: { type: String, required: true },
  anchor: { required: true },
  viewport: { required: true },
  settings: { type: Object, required: true },
  models: { type: Array, required: true },
  modelId: { type: String, default: '' },
})
const emit = defineEmits(['change', 'close', 'size'])
const panel = ref(null)
const modelToggle = ref(null)
const showModels = ref(false)
const showExtraRatios = ref(false)
const sizeError = ref('')
const width = ref(''), height = ref('')
const activeModelLabel = computed(() => props.models.find(model => model.id === props.modelId)?.label || '')
const qualityChoices = computed(() => [...new Set([...QUALITY_KEY_ORDER, ...props.settings.qualities])])
const resolutionChoices = ['1K', '2K', '4K', 'auto']
const extraRatios = computed(() => props.settings.ratios.filter(value => /^\d{1,2}:\d{1,2}$/.test(value) && !IMAGE_PANEL_RATIOS.includes(value)))
const visibleRatios = computed(() => showExtraRatios.value || extraRatios.value.includes(props.settings.ratio) ? [...IMAGE_PANEL_RATIOS, ...extraRatios.value] : IMAGE_PANEL_RATIOS)
const canSwap = computed(() => props.settings.ratios.includes(props.settings.ratio.split(':').reverse().join(':')))

function resetSize() {
  width.value = String(props.settings.size?.width || '')
  height.value = String(props.settings.size?.height || '')
}
watch([() => props.settings.size?.width, () => props.settings.size?.height, () => props.settings.align, () => props.modelId], () => {
  resetSize()
  sizeError.value = ''
}, { immediate: true })

function commitSize() {
  if (width.value === String(props.settings.size?.width || '') && height.value === String(props.settings.size?.height || '')) return
  const preset = findImagePanelPreset(width.value, height.value, props.settings)
  if (!preset) {
    sizeError.value = '该尺寸不在当前模型的预设中，请选择支持的比例和分辨率。'
    resetSize()
    return
  }
  sizeError.value = ''
  emit('size', preset)
  // Committing the same preset must also restore its canonical display values.
  resetSize()
}
function onSizeFocusout(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) commitSize()
}
function swapSize() {
  sizeError.value = ''
  emit('change', 'ratio', props.settings.ratio.split(':').reverse().join(':'))
  resetSize()
}
function chooseModel(id) {
  emit('change', 'modelId', id)
  showModels.value = false
  modelToggle.value?.focus({ preventScroll: true })
}
function onKeydown(event) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  if (showModels.value) {
    showModels.value = false
    modelToggle.value?.focus({ preventScroll: true })
  } else emit('close')
}

useCanvasAnchoredPanel(panel, () => props.anchor, () => props.viewport)
</script>

<style scoped>
.canvas-image-settings {
  /* Reference swatches; other themes can override the component's values below. */
  --image-settings-bg: #222326;
  --image-settings-field: #222328;
  --image-settings-text: #efedf2;
  --image-settings-label: #c2c1cc;
  --image-settings-muted: #b0afb8;
  --image-settings-border: #3c3e46;
  --image-settings-off: #595a5c;
  --image-settings-on: #030303;
  --image-settings-knob: #fff;
  position: fixed;
  z-index: 9000;
  box-sizing: border-box;
  width: min(520px, var(--canvas-panel-max-width, calc(100vw - 24px)));
  max-height: var(--canvas-panel-max-height, calc(100vh - 24px));
  padding: 20px 18px 18px;
  border-radius: 22px;
  background: var(--image-settings-bg);
  color: var(--image-settings-text);
  font: 14px/1.3 "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", "Segoe UI", system-ui, sans-serif;
  font-synthesis: none;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  outline: none;
  container-type: inline-size;
}
.canvas-image-settings:not([data-positioned]) { visibility: hidden; }
:global(html[data-theme="light"] .canvas-image-settings) {
  --image-settings-bg: #f6f6f8;
  --image-settings-field: #ebecf0;
  --image-settings-text: #23252f;
  --image-settings-label: #4d4f5d;
  --image-settings-muted: #565969;
  --image-settings-border: #c7c9d2;
  --image-settings-off: #737584;
  --image-settings-on: #252733;
  box-shadow: 0 10px 32px rgb(28 30 43 / 15%);
}
.image-settings-heading { min-height: 26px; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.image-settings-heading h2 { flex: none; margin: 0; font-size: 18px; font-weight: 750; line-height: 26px; }
.image-settings-group { display: grid; gap: 9px; min-width: 0; }
.image-settings-label { color: var(--image-settings-label); font-size: 13px; line-height: 18px; font-weight: 400; }
.image-settings-quality { margin-top: 16px; }
.image-settings-size { margin-top: 20px; gap: 8px; }
.image-settings-resolution { margin-top: 10px; }
.image-settings-resolution > .image-settings-label { line-height: 19px; }
.image-settings-ratios { margin-top: 15px; }
.image-settings-count { margin-top: 12px; }
.image-settings-line { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 18px; }
.image-settings-choices { display: grid; gap: 10px; }
.image-settings-choices.is-six { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.image-settings-choices.is-five { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.image-settings-choices.is-four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.canvas-image-settings button, .canvas-image-settings input { font-family: inherit; }
.canvas-image-settings button { cursor: pointer; }
.canvas-image-settings button:disabled { cursor: default; }
.image-settings-chip {
  display: grid;
  place-content: center;
  align-items: center;
  height: 36px;
  min-width: 0;
  padding: 0 4px;
  border: 1px solid var(--image-settings-border);
  border-radius: 999px;
  color: var(--image-settings-text);
  background: transparent;
  font-size: 14px;
  line-height: 18px;
  font-weight: 500;
  white-space: nowrap;
}
.image-settings-chip:hover:not(:disabled) { background: color-mix(in srgb, var(--image-settings-text) 6%, transparent); }
.image-settings-chip[aria-pressed="true"] { border-color: var(--image-settings-text); }
.image-settings-chip:disabled { color: color-mix(in srgb, var(--image-settings-text) 54%, var(--image-settings-bg)); }
.image-settings-chip:disabled[aria-pressed="true"] { border-color: var(--image-settings-border); }
.image-settings-ratio { height: 72px; gap: 7px; border-radius: 22px; }
.image-settings-ratio svg { width: 26px; height: 26px; margin-inline: auto; fill: none; stroke: currentColor; stroke-width: 2; }
.image-settings-dimensions { display: grid; grid-template-columns: minmax(0, 1fr) 34px minmax(0, 1fr); align-items: center; }
.image-settings-dimension { box-sizing: border-box; display: flex; align-items: center; gap: 16px; height: 44px; padding: 0 10px; border-radius: 10px; background: var(--image-settings-field); }
.image-settings-dimension > span { width: 18px; flex: none; color: var(--image-settings-muted); font-weight: 600; }
.image-settings-dimension input { width: 100%; min-width: 0; height: 28px; padding: 0; border: 0; border-radius: 3px; background: transparent; color: var(--image-settings-text); font-size: 14px; font-weight: 500; font-variant-numeric: tabular-nums; }
.image-settings-dimension input::placeholder { color: var(--image-settings-muted); }
.image-settings-swap { display: grid; place-items: center; width: 28px; height: 28px; justify-self: center; padding: 0; border: 0; border-radius: 7px; background: transparent; color: var(--image-settings-muted); }
.image-settings-swap:hover:not(:disabled) { color: var(--image-settings-text); background: color-mix(in srgb, var(--image-settings-text) 8%, transparent); }
.image-settings-swap:disabled { opacity: .54; }
.image-settings-swap svg, .image-settings-disclosure svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.image-settings-switch { position: relative; display: inline-flex; flex-shrink: 0; align-items: center; gap: 8px; min-height: 18px; padding: 0; border: 0; color: var(--image-settings-label); background: transparent; font-size: 12px; }
.image-settings-switch::before { content: ''; position: absolute; inset: -4px 0; }
.image-settings-switch i { position: relative; flex: none; width: 28px; height: 16px; border-radius: 99px; background: var(--image-settings-off); }
.image-settings-switch i::after { content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: var(--image-settings-knob); }
.image-settings-switch[aria-checked="true"] i { background: var(--image-settings-on); }
.image-settings-switch[aria-checked="true"] i::after { left: 14px; }
.image-settings-background { min-height: 28px; margin-top: 15px; }
.image-settings-background-copy { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 12px; color: var(--image-settings-muted); font-size: 12px; }
.image-settings-background-copy .image-settings-label { font-size: 12px; }
.image-settings-model { position: relative; min-width: 0; }
.image-settings-disclosure, .image-settings-more { padding: 2px 0; border: 0; border-radius: 4px; background: transparent; color: var(--image-settings-label); font-size: 12px; }
.image-settings-more { line-height: 14px; }
.image-settings-disclosure { display: flex; align-items: center; gap: 4px; max-width: 100%; }
.image-settings-disclosure span, .image-settings-model-list button span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.image-settings-disclosure svg { flex: none; }
.image-settings-model-list { position: absolute; top: calc(100% + 7px); right: 0; z-index: 1; display: grid; gap: 4px; width: min(235px, 85cqw); max-height: 214px; overflow: auto; padding: 5px; border: 1px solid var(--image-settings-border); border-radius: 12px; background: var(--image-settings-bg); box-shadow: 0 10px 22px rgb(0 0 0 / 25%); }
.image-settings-model-list button { display: flex; gap: 8px; justify-content: flex-start; padding: 0 9px; border-radius: 8px; text-align: left; }
.image-settings-model-list img { width: 16px; height: 16px; border-radius: 4px; object-fit: contain; }
.image-settings-notice { margin: 0; color: var(--image-settings-label); font-size: 12px; }
.canvas-image-settings :is(button,input):focus-visible { outline: 2px solid var(--image-settings-text); outline-offset: 2px; }
@container (max-width: 365px) {
  .image-settings-choices { gap: 7px; }
  .image-settings-chip { font-size: 12px; }
  .image-settings-ratio { height: 60px; border-radius: 16px; }
  .image-settings-dimension { gap: 8px; }
}
</style>
