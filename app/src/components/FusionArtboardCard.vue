<template>
  <section ref="cardRef" class="fusion-card" :class="{ light: theme === 'light', busy }">
    <header class="fusion-head">
      <div><span>多图融合</span><strong>{{ frame?.title || '融合画板' }}</strong></div>
      <button type="button" title="在画布中选中" @click="$emit('focus')">定位</button>
    </header>

    <div class="fusion-tools" role="toolbar" aria-label="融合画板工具">
      <button type="button" :class="{ on: tool === 'select' }" @click="selectTool('select')">选择</button>
      <div class="fusion-menu-wrap">
        <button type="button" :class="{ on: tool !== 'select' }" :aria-expanded="openMenu === 'draw'" aria-haspopup="menu" @click="toggleMenu('draw')">
          {{ tool === 'eraser' ? '橡皮' : '绘画' }}<span aria-hidden="true">⌄</span>
        </button>
        <div v-if="openMenu === 'draw'" class="fusion-menu fusion-draw-menu" role="menu">
          <button type="button" role="menuitem" :class="{ on: tool === 'brush' }" @click="selectTool('brush')">画笔</button>
          <button type="button" role="menuitem" :class="{ on: tool === 'eraser' }" @click="selectTool('eraser')">橡皮</button>
          <label v-if="tool === 'brush'" class="fusion-menu-field"><span>颜色</span><input v-model="color" type="color" aria-label="画笔颜色" /></label>
          <label class="fusion-menu-field"><span>粗细</span><input v-model.number="width" type="range" min="2" max="36" step="1" aria-label="画笔粗细" /></label>
        </div>
      </div>
      <button type="button" class="fusion-icon-button" title="撤销" aria-label="撤销" :disabled="!undoStack.length" @click="undo">↶</button>
      <button type="button" class="fusion-icon-button" title="重做" aria-label="重做" :disabled="!redoStack.length" @click="redo">↷</button>
      <i></i>
      <div v-if="selectedItem" class="fusion-menu-wrap fusion-item-menu-wrap">
        <button type="button" class="fusion-icon-button" title="素材操作" aria-label="素材操作" :aria-expanded="openMenu === 'item'" aria-haspopup="menu" @click="toggleMenu('item')">⋯</button>
        <div v-if="openMenu === 'item'" class="fusion-menu fusion-item-menu" role="menu">
          <button type="button" role="menuitem" :class="{ on: selectedItem.fusionRole === 'primary' }" @click="setPrimary">设为主体</button>
          <button type="button" role="menuitem" @click="shiftLayer(1)">上移一层</button>
          <button type="button" role="menuitem" @click="shiftLayer(-1)">下移一层</button>
        </div>
      </div>
    </div>

    <p v-if="action?.instruction" class="fusion-instruction">{{ action.instruction }}</p>
    <div class="fusion-meta">
      <span><small>模型</small><b>{{ modelLabel || action?.modelId || '融合模型' }}</b></span>
      <label><small>比例</small><select :value="effectiveRatio" aria-label="画板比例" :disabled="busy || terminal" @change="changeRatio"><option v-for="option in FUSION_ARTBOARD_RATIO_OPTIONS" :key="option" :value="option">{{ option }}</option></select></label>
      <span><small>分辨率</small><b>{{ action?.resolution || '2K' }}</b></span>
      <span><small>数量</small><b>{{ action?.count || 1 }} 张</b></span>
    </div>

    <div
      ref="boardRef"
      class="fusion-board"
      :style="boardStyle"
      @pointerdown="onBoardPointerDown"
      @pointermove="onBoardPointerMove"
      @pointerup="onBoardPointerUp"
      @pointercancel="onBoardPointerUp"
    >
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="fusion-item"
        :class="{ selected: selectedId === String(item.id), primary: item.fusionRole === 'primary' }"
        :style="itemStyle(item)"
        @pointerdown.stop="beginItemMove($event, item)"
        @dblclick.stop="$emit('primary', item.id)"
      >
        <img :src="item.previewUrl || item.url" alt="" draggable="false" />
        <span>{{ item.fusionRole === 'primary' ? '主体' : item.fusionLabel || '参考' }}</span>
        <i class="fusion-resize" @pointerdown.stop.prevent="beginItemResize($event, item)"></i>
      </button>
      <svg class="fusion-drawing" :viewBox="`0 0 ${frameWidth} ${frameHeight}`" preserveAspectRatio="none" aria-hidden="true">
        <path v-for="stroke in strokes" :key="stroke.id" :d="artboardStrokePath(stroke)" :stroke="stroke.color" :stroke-width="stroke.width" />
      </svg>
    </div>

    <div v-if="error" class="fusion-error" role="alert">{{ error }}</div>
    <div v-if="busy || progress != null" class="fusion-progress" role="status">
      <span><b :style="{ width: safeProgress + '%' }"></b></span><small>{{ statusText }}</small>
    </div>
    <footer class="fusion-foot">
      <span>{{ items.length }} 张素材 · {{ ratioLabel }}</span>
      <div>
        <button v-if="!terminal" type="button" :disabled="busy" @click="$emit('cancel')">取消</button>
        <button type="button" class="primary" :disabled="busy || terminal || items.length < 2" @click="$emit('confirm')">{{ terminal ? terminalLabel : (busy ? '提交中…' : '确认生成') }}</button>
      </div>
    </footer>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  appendArtboardPoint,
  artboardStrokePath,
  createArtboardStroke,
  eraseArtboardStrokes,
  normalizeArtboardStrokes,
} from '../utils/canvasArtboard.js'
import { FUSION_ARTBOARD_RATIO_OPTIONS, fusionArtboardItemRect } from '../utils/fusionArtboard.js'

const props = defineProps({
  frame: { type: Object, default: null },
  items: { type: Array, default: () => [] },
  action: { type: Object, default: null },
  modelLabel: { type: String, default: '' },
  theme: { type: String, default: 'dark' },
  busy: Boolean,
  terminal: { type: String, default: '' },
  progress: { type: Number, default: null },
  statusText: { type: String, default: '正在准备融合任务' },
  error: { type: String, default: '' },
})
const emit = defineEmits(['patch-item', 'patch-frame', 'primary', 'layer', 'confirm', 'cancel', 'focus'])
const cardRef = ref(null)
const boardRef = ref(null)
const tool = ref('select')
const openMenu = ref('')
const color = ref('#ff7a00')
const width = ref(8)
const selectedId = ref('')
const undoStack = ref([])
const redoStack = ref([])
let pointer = null

const frameWidth = computed(() => Math.max(1, Number(props.frame?.w) || 960))
const frameHeight = computed(() => Math.max(1, Number(props.frame?.h) || 640))
const ratioLabel = computed(() => props.frame?.ratio && props.frame.ratio !== 'free' ? props.frame.ratio : `${Math.round(frameWidth.value)}:${Math.round(frameHeight.value)}`)
const effectiveRatio = computed(() => {
  const value = props.action?.ratio && props.action.ratio !== 'auto' ? props.action.ratio : props.frame?.ratio
  return FUSION_ARTBOARD_RATIO_OPTIONS.includes(String(value || '')) ? String(value) : '4:3'
})
const boardStyle = computed(() => {
  const ratio = frameWidth.value / frameHeight.value
  return { aspectRatio: `${frameWidth.value} / ${frameHeight.value}`, width: `min(100%, ${Math.round(330 * ratio)}px)` }
})
const strokes = computed(() => normalizeArtboardStrokes(props.frame?.strokes))
const selectedItem = computed(() => props.items.find(item => String(item.id) === selectedId.value) || null)
const safeProgress = computed(() => Math.max(0, Math.min(100, Number(props.progress) || (props.busy ? 12 : 0))))
const terminalLabel = computed(() => ({ completed: '已完成', partial: '部分完成', failed: '生成失败' })[props.terminal] || '已结束')

function toggleMenu(name) {
  openMenu.value = openMenu.value === name ? '' : name
}

function selectTool(nextTool) {
  tool.value = nextTool
  if (nextTool === 'select') openMenu.value = ''
}

function setPrimary() {
  if (!selectedItem.value) return
  emit('primary', selectedItem.value.id)
  openMenu.value = ''
}

function shiftLayer(delta) {
  if (!selectedItem.value) return
  emit('layer', { id: selectedItem.value.id, delta })
  openMenu.value = ''
}

function changeRatio(event) {
  const ratio = String(event?.target?.value || '')
  if (!FUSION_ARTBOARD_RATIO_OPTIONS.includes(ratio)) return
  emit('patch-frame', { ratio })
}

function closeMenusFromOutside(event) {
  if (openMenu.value && !cardRef.value?.contains(event.target)) openMenu.value = ''
}

function closeMenusFromKeyboard(event) {
  if (event.key === 'Escape') openMenu.value = ''
}

onMounted(() => {
  document.addEventListener('pointerdown', closeMenusFromOutside)
  document.addEventListener('keydown', closeMenusFromKeyboard)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closeMenusFromOutside)
  document.removeEventListener('keydown', closeMenusFromKeyboard)
})

function itemStyle(item) {
  const rect = fusionArtboardItemRect(props.frame, item)
  return { left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.w}%`, height: `${rect.h}%`, zIndex: Math.max(1, Number(item.z) || 1) }
}

function beginItemMove(event, item) {
  if (tool.value !== 'select' || event.button !== 0) return
  const board = boardRef.value?.getBoundingClientRect()
  if (!board?.width || !board?.height) return
  selectedId.value = String(item.id)
  const rect = fusionArtboardItemRect(props.frame, item)
  pointer = { mode: 'move', id: item.id, pointerId: event.pointerId, board, startX: event.clientX, startY: event.clientY, rect }
  event.currentTarget?.setPointerCapture?.(event.pointerId)
  event.preventDefault()
}

function beginItemResize(event, item) {
  if (tool.value !== 'select' || event.button !== 0) return
  const board = boardRef.value?.getBoundingClientRect()
  if (!board?.width || !board?.height) return
  selectedId.value = String(item.id)
  const rect = fusionArtboardItemRect(props.frame, item)
  pointer = { mode: 'resize', id: item.id, pointerId: event.pointerId, board, startX: event.clientX, startY: event.clientY, rect }
  event.currentTarget?.setPointerCapture?.(event.pointerId)
  event.preventDefault()
}

function pointFromEvent(event) {
  const rect = boardRef.value?.getBoundingClientRect()
  if (!rect?.width || !rect?.height) return null
  return {
    x: Math.max(0, Math.min(frameWidth.value, (event.clientX - rect.left) / rect.width * frameWidth.value)),
    y: Math.max(0, Math.min(frameHeight.value, (event.clientY - rect.top) / rect.height * frameHeight.value)),
    pressure: event.pressure > 0 ? event.pressure : 0.5,
  }
}

function snapshot() {
  return JSON.parse(JSON.stringify(strokes.value))
}

function onBoardPointerDown(event) {
  if (event.button !== 0 || tool.value === 'select') return
  const point = pointFromEvent(event)
  if (!point) return
  const before = snapshot()
  let after
  if (tool.value === 'eraser') after = eraseArtboardStrokes(before, point, Math.max(8, width.value))
  else after = [...before, createArtboardStroke(point, { color: color.value, width: width.value })]
  pointer = { mode: tool.value, pointerId: event.pointerId, strokeId: after.length ? after[after.length - 1]?.id || '' : '', before }
  emit('patch-frame', { strokes: after })
  event.currentTarget?.setPointerCapture?.(event.pointerId)
  event.preventDefault()
}

function onBoardPointerMove(event) {
  if (!pointer || pointer.pointerId !== event.pointerId) return
  if (pointer.mode === 'move' || pointer.mode === 'resize') {
    const dx = (event.clientX - pointer.startX) / pointer.board.width * 100
    const dy = (event.clientY - pointer.startY) / pointer.board.height * 100
    emit('patch-item', pointer.mode === 'resize'
      ? { id: pointer.id, w: pointer.rect.w + dx, h: pointer.rect.h + dy }
      : { id: pointer.id, x: pointer.rect.x + dx, y: pointer.rect.y + dy })
    return
  }
  const point = pointFromEvent(event)
  if (!point) return
  if (pointer.mode === 'eraser') {
    emit('patch-frame', { strokes: eraseArtboardStrokes(strokes.value, point, Math.max(8, width.value)) })
  } else {
    emit('patch-frame', {
      strokes: strokes.value.map(stroke => String(stroke.id) === String(pointer.strokeId)
        ? appendArtboardPoint(stroke, point, Math.max(0.6, width.value * 0.08))
        : stroke),
    })
  }
}

function onBoardPointerUp(event) {
  if (!pointer || pointer.pointerId !== event.pointerId) return
  if (!['move', 'resize'].includes(pointer.mode)) {
    undoStack.value.push(pointer.before)
    redoStack.value = []
  }
  pointer = null
}

function undo() {
  const previous = undoStack.value.pop()
  if (!previous) return
  redoStack.value.push(snapshot())
  emit('patch-frame', { strokes: previous })
}

function redo() {
  const next = redoStack.value.pop()
  if (!next) return
  undoStack.value.push(snapshot())
  emit('patch-frame', { strokes: next })
}
</script>

<style scoped>
.fusion-card{box-sizing:border-box;width:100%;max-width:560px;margin-top:10px;padding:10px;border:1px solid rgba(255,255,255,.12);border-radius:8px;background:rgba(255,255,255,.035);color:var(--canvas-ui-text,#f4f6fa)}
.fusion-head,.fusion-foot,.fusion-tools{display:flex;align-items:center}.fusion-head{justify-content:space-between;gap:8px}.fusion-head>div{display:flex;align-items:center;min-width:0;gap:7px}.fusion-head span{padding:2px 6px;border-radius:4px;background:#315ccc;color:#fff;font-size:9px;font-weight:800}.fusion-head strong{overflow:hidden;text-overflow:ellipsis;font-size:12px;white-space:nowrap}.fusion-head button,.fusion-tools button,.fusion-foot button{border:1px solid rgba(255,255,255,.13);border-radius:6px;background:rgba(255,255,255,.055);color:inherit;cursor:pointer}.fusion-head button{height:25px;padding:0 8px;font-size:9px}.fusion-tools{gap:4px;margin-top:8px;overflow-x:auto}.fusion-tools button{flex:0 0 auto;height:26px;padding:0 7px;font-size:9px}.fusion-tools button.on{border-color:#5278de;background:rgba(49,92,204,.24)}.fusion-tools button:disabled,.fusion-foot button:disabled{opacity:.48;cursor:default}.fusion-tools i{flex:1 0 8px}.fusion-tools label{display:flex;align-items:center;flex:0 0 auto}.fusion-tools input[type=color]{width:25px;height:25px;padding:2px;border:0;background:transparent}.fusion-width input{width:58px}.fusion-board{position:relative;min-height:190px;max-height:330px;margin-top:8px;overflow:hidden;border:1px solid rgba(255,255,255,.12);border-radius:6px;background-color:#17191e;background-image:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);background-size:18px 18px;touch-action:none}.fusion-item{position:absolute;overflow:hidden;padding:0;border:1px solid rgba(255,255,255,.18);border-radius:4px;background:#24272e;box-shadow:0 4px 14px rgba(0,0,0,.2);cursor:move;touch-action:none}.fusion-item.selected{outline:2px solid #6f96ff;outline-offset:1px}.fusion-item.primary{border-color:#ff7a00}.fusion-item img{display:block;width:100%;height:100%;object-fit:contain;pointer-events:none}.fusion-item>span{position:absolute;left:4px;top:4px;padding:2px 4px;border-radius:3px;background:rgba(0,0,0,.7);color:#fff;font-size:8px}.fusion-resize{position:absolute;right:0;bottom:0;width:16px;height:16px;border:solid #fff;border-width:0 2px 2px 0;cursor:nwse-resize}.fusion-drawing{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}.fusion-drawing path{fill:none;stroke-linecap:round;stroke-linejoin:round}.fusion-error{margin-top:8px;padding:7px 8px;border-left:3px solid #dc4c4c;background:rgba(220,76,76,.1);color:#ffaaa3;font-size:9px}.fusion-progress{display:flex;align-items:center;gap:8px;margin-top:8px}.fusion-progress>span{height:4px;flex:1;overflow:hidden;border-radius:2px;background:rgba(255,255,255,.08)}.fusion-progress b{display:block;height:100%;background:#5278de;transition:width .2s}.fusion-progress small{color:var(--canvas-ui-muted,#aeb7c5);font-size:8px}.fusion-foot{justify-content:space-between;gap:8px;margin-top:9px}.fusion-foot>span{color:var(--canvas-ui-muted,#aeb7c5);font-size:8px}.fusion-foot>div{display:flex;gap:5px}.fusion-foot button{height:28px;padding:0 10px;font-size:10px}.fusion-foot button.primary{border-color:#315ccc;background:#315ccc;color:#fff}.fusion-card.light{border-color:rgba(15,23,42,.13);background:#fff;color:#172033}.fusion-card.light .fusion-head button,.fusion-card.light .fusion-tools button,.fusion-card.light .fusion-foot button{border-color:rgba(15,23,42,.14);background:#f5f7fa}.fusion-card.light .fusion-tools button.on{border-color:#315ccc;background:#e9efff}.fusion-card.light .fusion-board{border-color:rgba(15,23,42,.14);background-color:#eef1f5;background-image:linear-gradient(rgba(15,23,42,.055) 1px,transparent 1px),linear-gradient(90deg,rgba(15,23,42,.055) 1px,transparent 1px)}.fusion-card.light .fusion-foot button.primary{border-color:#315ccc;background:#315ccc;color:#fff}
.fusion-instruction{margin:8px 0 0;padding-left:8px;border-left:2px solid rgba(82,120,222,.5);color:inherit;font-size:10px;line-height:1.45}.fusion-meta{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;margin-top:8px}.fusion-meta span{display:flex;min-width:0;flex-direction:column;padding:5px;border-radius:5px;background:rgba(255,255,255,.045)}.fusion-meta small{color:var(--canvas-ui-muted,#aeb7c5);font-size:8px}.fusion-meta b{margin-top:2px;overflow:hidden;text-overflow:ellipsis;font-size:9px;white-space:nowrap}.fusion-card.light .fusion-meta span{background:#f5f7fa}
.fusion-card{position:relative;overflow:visible}
.fusion-tools{position:relative;gap:5px;overflow:visible}
.fusion-tools>i{flex:1 1 auto}
.fusion-icon-button{width:28px;padding:0!important;font-size:14px!important}
.fusion-menu-wrap{position:relative;flex:0 0 auto}
.fusion-menu-wrap>button>span{margin-left:4px;color:var(--canvas-ui-muted,#aeb7c5)}
.fusion-menu{position:absolute;top:calc(100% + 5px);left:0;z-index:12;display:grid;min-width:128px;padding:5px;border:1px solid rgba(255,255,255,.14);border-radius:7px;background:#20232a;box-shadow:0 10px 24px rgba(0,0,0,.28)}
.fusion-draw-menu{width:168px;max-width:calc(100vw - 24px);box-sizing:border-box}
.fusion-menu button{width:100%;border:0;background:transparent;text-align:left}
.fusion-item-menu{right:0;left:auto}
.fusion-menu-field{display:grid!important;grid-template-columns:34px minmax(0,1fr);gap:7px;min-width:0;padding:6px 7px;box-sizing:border-box;color:var(--canvas-ui-muted,#aeb7c5);font-size:9px}
.fusion-menu-field input[type=color]{width:100%;height:22px}
.fusion-menu-field input[type=range]{width:100%;max-width:100%;min-width:0;margin:0}
.fusion-board{min-height:0;max-height:none;margin:8px auto 0}
.fusion-meta{grid-template-columns:repeat(2,minmax(0,1fr))}
.fusion-meta label{display:flex;min-width:0;flex-direction:column;padding:6px;border-radius:5px;background:rgba(255,255,255,.045)}
.fusion-meta select{width:100%;margin-top:2px;border:0;background:transparent;color:inherit;font-family:inherit;font-size:9px;font-weight:700;outline:none}
.fusion-meta select option{background:#20232a;color:#f4f6fa}
.fusion-card.light .fusion-menu{border-color:rgba(15,23,42,.14);background:#fff;box-shadow:0 10px 24px rgba(15,23,42,.16)}
.fusion-card.light .fusion-meta label{background:#f5f7fa}
.fusion-card.light .fusion-meta select option{background:#fff;color:#172033}
</style>
