<template>
  <section
    ref="pickerRef"
    class="model-orbit-picker"
    role="dialog"
    aria-modal="true"
    aria-labelledby="model-picker-title"
    tabindex="-1"
    @keydown="onKeydown"
  >
    <header class="model-picker-header">
      <div>
        <span class="model-picker-kicker">MODEL ROUTER</span>
        <h2 id="model-picker-title">选择生成模型</h2>
      </div>
      <button type="button" class="model-picker-close" aria-label="关闭模型选择" title="关闭" @click="$emit('close')">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </header>

    <div class="model-picker-summary" aria-live="polite">
      <img :src="iconFor(activeModel?.id, activeModel)" :alt="activeModel?.label || '模型'" />
      <div class="model-picker-copy">
        <span>当前聚焦</span>
        <strong>{{ activeModel?.label || '暂无可用模型' }}</strong>
      </div>
      <div class="model-picker-status">
        <span class="model-health" :class="healthClass(activeModel)"></span>
        <span>{{ healthLabel(activeModel) }}</span>
      </div>
      <div class="model-picker-price">
        <strong>{{ modelCost(activeModel) }}</strong>
        <span>积分 / 张 · {{ resolution }}</span>
      </div>
    </div>

    <div
      class="model-orbit-stage"
      :class="{ 'is-dragging': dragging }"
      aria-label="可拖动的模型列表"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @wheel.prevent="onWheel"
    >
      <div class="model-orbit-arc" aria-hidden="true"></div>
      <button
        v-for="(model, index) in models"
        :key="model.id"
        type="button"
        class="model-orbit-item"
        :class="{ active: index === activeIndex }"
        :style="orbitStyle(index)"
        :aria-label="`聚焦 ${model.label}`"
        :aria-pressed="index === activeIndex"
        @click="focusModel(index)"
      >
        <span class="model-orbit-disc">
          <img :src="iconFor(model.id, model)" alt="" draggable="false" />
        </span>
        <span class="model-orbit-name">{{ shortLabel(model) }}</span>
      </button>
      <span class="model-drag-hint" aria-hidden="true">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M8 7l-5 5 5 5M16 7l5 5-5 5M3 12h18" />
        </svg>
        拖动或滚轮切换
      </span>
    </div>

    <footer class="model-picker-footer">
      <div class="model-picker-dots" role="tablist" aria-label="模型快速定位">
        <button
          v-for="(model, index) in models"
          :key="`dot-${model.id}`"
          type="button"
          :class="{ active: index === activeIndex }"
          :aria-label="model.label"
          :aria-selected="index === activeIndex"
          role="tab"
          @click="setActive(index)"
        ></button>
      </div>
      <button type="button" class="model-picker-confirm" :disabled="!activeModel" @click="confirmSelection">
        <span>使用 {{ shortLabel(activeModel) }}</span>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </button>
    </footer>
  </section>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { modelIconPath as resolveModelIconPath } from '../utils/model-icons.js'

const props = defineProps({
  models: { type: Array, default: () => [] },
  modelValue: { type: String, default: '' },
  costs: { type: Object, default: () => ({}) },
  resolution: { type: String, default: '2K' },
})

const emit = defineEmits(['select', 'close'])
const pickerRef = ref(null)
const activeIndex = ref(0)
const dragging = ref(false)
let pointerId = null
let pointerStartX = 0
let pointerStartIndex = 0
let pointerTravel = 0
let lastWheelAt = 0

const activeModel = computed(() => props.models[activeIndex.value] || null)

function normalizeIndex(index) {
  const count = props.models.length
  if (!count) return 0
  return ((index % count) + count) % count
}

function syncActiveModel() {
  const selected = props.models.findIndex(model => model.id === props.modelValue)
  activeIndex.value = selected >= 0 ? selected : 0
}

function setActive(index) {
  activeIndex.value = normalizeIndex(index)
}

function signedOffset(index) {
  const count = props.models.length
  if (!count) return 0
  let offset = index - activeIndex.value
  if (offset > count / 2) offset -= count
  if (offset < -count / 2) offset += count
  return offset
}

function orbitStyle(index) {
  const offset = signedOffset(index)
  const distance = Math.abs(offset)
  const x = offset * 132
  const y = Math.min(62, distance * distance * 16)
  const scale = Math.max(0.56, 1 - distance * 0.19)
  return {
    opacity: distance > 2.1 ? 0 : Math.max(0.32, 1 - distance * 0.25),
    pointerEvents: distance > 2.1 ? 'none' : 'auto',
    zIndex: 20 - Math.round(distance * 3),
    transform: `translate3d(calc(-50% + ${x}px), ${y}px, 0) scale(${scale}) rotate(${offset * -5}deg)`,
  }
}

function focusModel(index) {
  if (pointerTravel > 8) return
  setActive(index)
}

function onPointerDown(event) {
  if (event.button !== undefined && event.button !== 0) return
  pointerId = event.pointerId
  pointerStartX = event.clientX
  pointerStartIndex = activeIndex.value
  pointerTravel = 0
  dragging.value = true
  event.currentTarget.setPointerCapture?.(event.pointerId)
}

function onPointerMove(event) {
  if (!dragging.value || event.pointerId !== pointerId) return
  const delta = event.clientX - pointerStartX
  pointerTravel = Math.max(pointerTravel, Math.abs(delta))
  const step = Math.round(delta / 74)
  setActive(pointerStartIndex - step)
}

function onPointerUp(event) {
  if (pointerId !== null && event.pointerId === pointerId) {
    event.currentTarget.releasePointerCapture?.(event.pointerId)
  }
  dragging.value = false
  pointerId = null
  window.setTimeout(() => { pointerTravel = 0 }, 0)
}

function onWheel(event) {
  const now = Date.now()
  if (now - lastWheelAt < 140) return
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  if (Math.abs(delta) < 4) return
  setActive(activeIndex.value + (delta > 0 ? 1 : -1))
  lastWheelAt = now
}

function onKeydown(event) {
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    setActive(activeIndex.value - 1)
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    setActive(activeIndex.value + 1)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    confirmSelection()
  } else if (event.key === 'Escape') {
    emit('close')
  }
}

function confirmSelection() {
  if (activeModel.value) emit('select', activeModel.value.id)
}

function iconFor(modelId = '', model = {}) {
  return resolveModelIconPath(modelId, model) || '/favicon.png'
}

function shortLabel(model) {
  if (!model) return '模型'
  return String(model.shortLabel || model.label || '').trim() || String(model.id || '')
}

function healthClass(model) {
  const level = model?.health?.level || (model?.configOk ? 'green' : 'red')
  return `is-${level}`
}

function healthLabel(model) {
  if (!model) return '未连接'
  return model.health?.label || (model.configOk ? '可用' : '不可用')
}

function modelCost(model) {
  if (!model) return '-'
  const raw = props.costs?.[model.id]
  if (raw == null) return '-'
  const value = Number(raw)
  return Number.isFinite(value) ? value : '-'
}

watch(() => [props.modelValue, props.models], syncActiveModel, { deep: true })

onMounted(() => {
  syncActiveModel()
  nextTick(() => pickerRef.value?.focus())
})
</script>

<style scoped>
.model-orbit-picker{
  --klein:#002FA7;
  --klein-deep:#001F75;
  --orange:#FF7A00;
  --ink:#0F172A;
  --muted:#64748B;
  --glass:rgba(255,255,255,.72);
  --glass-strong:rgba(255,255,255,.88);
  --glass-soft:rgba(255,255,255,.52);
  --line:rgba(255,255,255,.55);
  --line-dark:rgba(0,47,167,.12);
  width:min(660px,calc(100vw - 28px));
  overflow:hidden;
  border:1px solid var(--line);
  border-radius:28px;
  background:
    linear-gradient(145deg, rgba(255,255,255,.86) 0%, rgba(255,255,255,.62) 48%, rgba(242,246,255,.7) 100%);
  color:var(--ink);
  box-shadow:
    0 1px 0 rgba(255,255,255,.85) inset,
    0 -1px 0 rgba(0,47,167,.04) inset,
    0 24px 64px rgba(8,24,72,.2),
    0 8px 20px rgba(0,47,167,.08);
  backdrop-filter:blur(22px) saturate(1.35);
  -webkit-backdrop-filter:blur(22px) saturate(1.35);
  outline:none;
}
.model-picker-header{
  height:64px;
  padding:0 20px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  border-bottom:1px solid rgba(0,47,167,.08);
  background:linear-gradient(180deg, rgba(255,255,255,.55), rgba(255,255,255,.22));
}
.model-picker-kicker{
  display:block;
  margin-bottom:2px;
  color:var(--klein);
  font-size:9px;
  font-weight:800;
  letter-spacing:1.5px;
}
.model-picker-header h2{
  margin:0;
  color:var(--ink);
  font-size:17px;
  line-height:1.2;
  font-weight:760;
}
.model-picker-close{
  width:36px;
  height:36px;
  display:grid;
  place-items:center;
  border:1px solid rgba(255,255,255,.7);
  border-radius:999px;
  background:rgba(255,255,255,.55);
  color:var(--muted);
  cursor:pointer;
  box-shadow:0 1px 0 rgba(255,255,255,.9) inset, 0 6px 14px rgba(15,34,69,.06);
  backdrop-filter:blur(10px);
  -webkit-backdrop-filter:blur(10px);
  transition:border-color .15s,color .15s,background .15s,transform .15s;
}
.model-picker-close:hover{
  border-color:rgba(0,47,167,.28);
  color:var(--klein);
  background:rgba(242,245,255,.9);
  transform:scale(1.04);
}
.model-picker-summary{
  min-height:62px;
  margin:12px 14px 0;
  padding:12px 14px;
  display:grid;
  grid-template-columns:44px minmax(0,1fr) auto auto;
  align-items:center;
  gap:12px;
  border:1px solid rgba(255,255,255,.7);
  border-radius:18px;
  background:
    linear-gradient(135deg, rgba(255,255,255,.78), rgba(247,249,255,.58));
  box-shadow:
    0 1px 0 rgba(255,255,255,.9) inset,
    inset 3px 0 0 var(--klein),
    0 10px 24px rgba(0,47,167,.06);
  backdrop-filter:blur(14px) saturate(1.2);
  -webkit-backdrop-filter:blur(14px) saturate(1.2);
}
.model-picker-summary>img{
  width:44px;
  height:44px;
  padding:6px;
  object-fit:contain;
  border:1px solid rgba(255,255,255,.8);
  border-radius:999px;
  background:rgba(255,255,255,.78);
  box-shadow:0 6px 14px rgba(15,34,69,.08);
}
.model-picker-copy{
  min-width:0;
  display:flex;
  flex-direction:column;
  gap:2px;
}
.model-picker-copy span,
.model-picker-price span{
  color:var(--muted);
  font-size:10px;
}
.model-picker-copy strong{
  overflow:hidden;
  color:var(--klein);
  font-size:13px;
  font-weight:760;
  text-overflow:ellipsis;
  white-space:nowrap;
}
.model-picker-status{
  display:flex;
  align-items:center;
  gap:6px;
  padding-right:12px;
  border-right:1px solid rgba(0,47,167,.1);
  color:#475569;
  font-size:11px;
  white-space:nowrap;
}
.model-health{
  width:7px;
  height:7px;
  border-radius:50%;
  background:#EF4444;
  box-shadow:0 0 0 3px rgba(239,68,68,.12);
}
.model-health.is-green,
.model-health.is-ok{
  background:#16A34A;
  box-shadow:0 0 0 3px rgba(22,163,74,.12);
}
.model-health.is-yellow{
  background:#EAB308;
  box-shadow:0 0 0 3px rgba(234,179,8,.12);
}
.model-health.is-orange{
  background:var(--orange);
  box-shadow:0 0 0 3px rgba(255,122,0,.14);
}
.model-picker-price{
  min-width:86px;
  display:flex;
  flex-direction:column;
  align-items:flex-end;
  gap:1px;
}
.model-picker-price strong{
  color:var(--orange);
  font-size:18px;
  line-height:1;
  font-weight:820;
}
.model-orbit-stage{
  height:228px;
  position:relative;
  overflow:hidden;
  touch-action:none;
  cursor:grab;
  user-select:none;
  background:
    radial-gradient(ellipse 70% 55% at 50% 18%, rgba(0,47,167,.07), transparent 70%),
    radial-gradient(ellipse 45% 40% at 80% 80%, rgba(255,122,0,.05), transparent 70%),
    linear-gradient(180deg, rgba(255,255,255,.18), rgba(255,255,255,.02));
}
.model-orbit-stage.is-dragging{cursor:grabbing}
.model-orbit-arc{
  position:absolute;
  left:50%;
  bottom:-148px;
  width:600px;
  height:280px;
  transform:translateX(-50%);
  border:1.5px solid rgba(0,47,167,.16);
  border-radius:50%;
  background:
    radial-gradient(ellipse at 50% 8%, rgba(255,255,255,.55), transparent 52%),
    radial-gradient(ellipse at 50% 0%, rgba(0,47,167,.05), transparent 64%);
  box-shadow:
    0 1px 0 rgba(255,255,255,.55) inset,
    0 -20px 50px rgba(0,47,167,.05);
}
.model-orbit-item{
  position:absolute;
  left:50%;
  top:24px;
  width:110px;
  display:flex;
  flex-direction:column;
  align-items:center;
  gap:8px;
  border:0;
  background:transparent;
  color:#7A8496;
  cursor:pointer;
  transition:transform .42s cubic-bezier(.2,.8,.2,1),opacity .28s ease,color .2s;
}
.is-dragging .model-orbit-item{
  transition:transform .12s linear,opacity .12s linear;
}
.model-orbit-disc{
  width:84px;
  height:84px;
  display:grid;
  place-items:center;
  overflow:hidden;
  border:1px solid rgba(255,255,255,.75);
  border-radius:999px;
  background:
    linear-gradient(160deg, rgba(255,255,255,.92), rgba(255,255,255,.55));
  box-shadow:
    0 1px 0 rgba(255,255,255,.95) inset,
    0 10px 22px rgba(15,34,69,.1);
  backdrop-filter:blur(12px) saturate(1.25);
  -webkit-backdrop-filter:blur(12px) saturate(1.25);
  transition:width .35s,height .35s,border-color .2s,box-shadow .2s,background .2s,transform .2s;
}
.model-orbit-disc img{
  width:60%;
  height:60%;
  object-fit:contain;
  pointer-events:none;
  filter:drop-shadow(0 2px 4px rgba(15,34,69,.12));
}
.model-orbit-item:hover{color:var(--klein)}
.model-orbit-item:hover .model-orbit-disc{
  border-color:rgba(0,47,167,.28);
  background:linear-gradient(160deg, rgba(255,255,255,.98), rgba(242,246,255,.75));
  transform:translateY(-2px);
}
.model-orbit-item.active{color:var(--klein)}
.model-orbit-item.active .model-orbit-disc{
  width:102px;
  height:102px;
  border:2px solid rgba(0,47,167,.85);
  background:
    linear-gradient(160deg, rgba(255,255,255,.98) 0%, rgba(240,244,255,.82) 100%);
  box-shadow:
    0 1px 0 rgba(255,255,255,.95) inset,
    0 0 0 5px rgba(0,47,167,.08),
    0 0 0 9px rgba(255,122,0,.14),
    0 16px 34px rgba(0,47,167,.18);
}
.model-orbit-name{
  max-width:120px;
  overflow:hidden;
  font-size:11px;
  font-weight:720;
  text-overflow:ellipsis;
  white-space:nowrap;
}
.model-orbit-item.active .model-orbit-name{
  color:var(--klein);
  font-weight:780;
}
.model-drag-hint{
  position:absolute;
  left:50%;
  bottom:14px;
  transform:translateX(-50%);
  display:flex;
  align-items:center;
  gap:6px;
  padding:6px 12px;
  border:1px solid rgba(255,255,255,.55);
  border-radius:999px;
  background:rgba(255,255,255,.42);
  color:#7B8798;
  font-size:10px;
  pointer-events:none;
  backdrop-filter:blur(10px);
  -webkit-backdrop-filter:blur(10px);
  box-shadow:0 1px 0 rgba(255,255,255,.7) inset;
}
.model-picker-footer{
  min-height:72px;
  padding:12px 16px 16px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:14px;
  border-top:1px solid rgba(0,47,167,.08);
  background:linear-gradient(180deg, rgba(255,255,255,.18), rgba(255,255,255,.42));
}
.model-picker-dots{
  display:flex;
  align-items:center;
  gap:6px;
  padding:8px 10px;
  border:1px solid rgba(255,255,255,.55);
  border-radius:999px;
  background:rgba(255,255,255,.4);
  backdrop-filter:blur(10px);
  -webkit-backdrop-filter:blur(10px);
}
.model-picker-dots button{
  width:6px;
  height:6px;
  padding:0;
  border:0;
  border-radius:50%;
  background:#C9D2E3;
  cursor:pointer;
  transition:width .2s,background .2s,border-radius .2s;
}
.model-picker-dots button.active{
  width:22px;
  border-radius:999px;
  background:var(--klein);
}
.model-picker-confirm{
  min-width:188px;
  height:44px;
  padding:0 16px;
  display:flex;
  align-items:center;
  justify-content:center;
  gap:8px;
  border:1px solid rgba(255,255,255,.25);
  border-radius:999px;
  background:
    linear-gradient(135deg, #1A4FD4 0%, var(--klein) 48%, var(--klein-deep) 100%);
  color:#fff;
  font-size:12px;
  font-weight:760;
  cursor:pointer;
  box-shadow:
    0 1px 0 rgba(255,255,255,.28) inset,
    0 10px 24px rgba(0,47,167,.28);
  transition:transform .15s,box-shadow .15s,filter .15s;
}
.model-picker-confirm:hover{
  filter:brightness(1.05);
  transform:translateY(-1px);
  box-shadow:
    0 1px 0 rgba(255,255,255,.34) inset,
    0 14px 28px rgba(0,47,167,.34);
}
.model-picker-confirm:disabled{
  opacity:.45;
  cursor:not-allowed;
  transform:none;
  filter:none;
  box-shadow:none;
}
@media (max-width:620px){
  .model-orbit-picker{border-radius:24px}
  .model-picker-summary{grid-template-columns:40px minmax(0,1fr) auto;margin-inline:12px}
  .model-picker-status{display:none}
  .model-picker-price{min-width:68px}
  .model-orbit-item{width:96px}
  .model-orbit-arc{width:500px}
  .model-picker-footer{padding:10px 12px 14px}
  .model-picker-confirm{min-width:150px}
}
@media (prefers-reduced-motion:reduce){
  .model-orbit-item,
  .model-orbit-disc,
  .model-picker-confirm,
  .model-picker-close{transition:none}
}
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){
  .model-orbit-picker{background:#fff}
  .model-picker-summary,
  .model-orbit-disc,
  .model-drag-hint,
  .model-picker-dots,
  .model-picker-close{background:#fff}
}
</style>
