<template>
  <div
    ref="shell"
    class="lalang-mention-composer"
    :class="{ 'is-disabled': disabled }"
    :style="{ '--ln-composer-h': editorHeight + 'px' }"
  >
    <!-- 自由高度手柄：上下拖动调整输入区高度，双击恢复默认 -->
    <div
      v-if="!compact"
      class="lalang-mention-grip"
      role="separator"
      aria-orientation="horizontal"
      aria-label="拖动调整输入框高度"
      :aria-valuenow="editorHeight"
      :aria-valuemin="COMPOSER_MIN_H"
      :aria-valuemax="COMPOSER_MAX_H"
      tabindex="0"
      :title="`上下拖动调整输入框高度（${COMPOSER_MIN_H}–${COMPOSER_MAX_H}px，双击恢复默认）`"
      @pointerdown="startResize"
      @dblclick="resetHeight"
      @keydown="onGripKeydown"
    ><span aria-hidden="true"></span></div>
    <EditorContent v-if="editor" :editor="editor" class="lalang-mention-editor" />
    <div v-if="menuOpen" class="lalang-mention-menu" role="listbox" aria-label="选择聊天图片">
      <button
        v-for="(item, index) in candidates"
        :key="item.attachmentId"
        type="button"
        role="option"
        :aria-selected="index === activeIndex"
        :class="{ active: index === activeIndex }"
        @mousedown.prevent="selectMention(item)"
      >
        <img :src="item.url" alt="" />
        <span><strong>@{{ item.displayLabel }}</strong><small>{{ item.originalName || item.name }}</small></span>
      </button>
      <p v-if="!candidates.length">先拖入或上传图片</p>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { Node, mergeAttributes } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'

const props = defineProps({
  modelValue: { type: String, default: '' },
  attachments: { type: Array, default: () => [] },
  placeholder: { type: String, default: '告诉浪浪你想做什么...' },
  disabled: { type: Boolean, default: false },
  compact: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue', 'update:mentions', 'submit'])
const shell = ref(null)
const triggerRange = ref(null)
const activeIndex = ref(0)
const query = ref('')

/**
 * 输入区自由高度。
 * 原输入区 86px，整个对话框（含工具行/内边距/间距）实测约 155px；
 * 默认取 240px，使对话框整体约 309px ≈ 原来的 2 倍。用 --ln-composer-h 下发给 .tiptap。
 */
const COMPOSER_MIN_H = 86
const COMPOSER_DEFAULT_H = 240
const COMPOSER_MAX_H = 360
const COMPOSER_H_KEY = 'walangx.lalang.composer-height'
function clampHeight(value) {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return COMPOSER_DEFAULT_H
  return Math.min(COMPOSER_MAX_H, Math.max(COMPOSER_MIN_H, n))
}
function readStoredHeight() {
  try {
    const raw = localStorage.getItem(COMPOSER_H_KEY)
    return raw === null ? COMPOSER_DEFAULT_H : clampHeight(raw)
  } catch { return COMPOSER_DEFAULT_H }
}
const editorHeight = ref(readStoredHeight())
function persistHeight() {
  try { localStorage.setItem(COMPOSER_H_KEY, String(editorHeight.value)) } catch {}
}
let resizeStart = null
function startResize(event) {
  if (event.button !== undefined && event.button > 0) return
  resizeStart = { y: event.clientY, h: editorHeight.value }
  event.preventDefault()
  event.stopPropagation()
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', endResize)
  window.addEventListener('pointercancel', endResize)
}
function onResizeMove(event) {
  if (!resizeStart) return
  // 手柄在输入区上沿：向上拖动 = 变高
  editorHeight.value = clampHeight(resizeStart.h + (resizeStart.y - event.clientY))
}
function endResize() {
  if (!resizeStart) return
  resizeStart = null
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', endResize)
  window.removeEventListener('pointercancel', endResize)
  persistHeight()
}
function resetHeight() {
  editorHeight.value = COMPOSER_DEFAULT_H
  persistHeight()
}
function onGripKeydown(event) {
  const step = event.shiftKey ? 48 : 12
  if (event.key === 'ArrowUp') editorHeight.value = clampHeight(editorHeight.value + step)
  else if (event.key === 'ArrowDown') editorHeight.value = clampHeight(editorHeight.value - step)
  else if (event.key === 'Home') editorHeight.value = COMPOSER_DEFAULT_H
  else return
  event.preventDefault()
  persistHeight()
}

const MentionNode = Node.create({
  name: 'imageMention',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      mentionId: { default: '' },
      attachmentId: { default: '' },
      slotId: { default: '' },
      label: { default: '' },
    }
  },
  parseHTML() { return [{ tag: 'span[data-image-mention]' }] },
  renderHTML({ HTMLAttributes }) {
    const pending = HTMLAttributes.slotId && !HTMLAttributes.attachmentId
    return ['span', mergeAttributes(HTMLAttributes, { 'data-image-mention': '', class: `lalang-image-mention${pending ? ' is-pending' : ''}`, contenteditable: 'false' }), `@${HTMLAttributes.label}`]
  },
  renderText({ node }) { return `@${node.attrs.label}` },
})

const candidates = computed(() => {
  const needle = query.value.replace(/^图/u, '').trim()
  return props.attachments.filter(item => !needle || item.displayLabel.includes(needle) || String(item.order + 1).includes(needle))
})
const menuOpen = computed(() => Boolean(triggerRange.value))

function serializedText() {
  if (!editor.value) return ''
  return editor.value.getText({ textSerializers: { imageMention: ({ node }) => `@${node.attrs.label}` } })
}

function mentionBindings() {
  const found = []
  editor.value?.state.doc.descendants(node => {
    if (node.type.name === 'imageMention') found.push({ ...node.attrs })
  })
  return found
}

function refreshTrigger() {
  const instance = editor.value
  if (!instance || !instance.isFocused || props.disabled) { triggerRange.value = null; return }
  const from = instance.state.selection.from
  const before = instance.state.doc.textBetween(Math.max(0, from - 40), from, '\n', '\ufffc')
  const match = before.match(/@([^\s@]{0,20})$/u)
  if (!match) { triggerRange.value = null; return }
  triggerRange.value = { from: from - match[0].length, to: from }
  query.value = match[1] || ''
  activeIndex.value = Math.min(activeIndex.value, Math.max(0, candidates.value.length - 1))
}

function selectMention(item) {
  if (!editor.value || !triggerRange.value || !item) return
  const mentionId = `mention_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  editor.value.chain().focus().deleteRange(triggerRange.value).insertContent({
    type: 'imageMention',
    attrs: { mentionId, attachmentId: item.attachmentId, slotId: '', label: item.displayLabel },
  }).run()
  triggerRange.value = null
  emit('update:modelValue', serializedText())
  emit('update:mentions', mentionBindings())
}

const editor = useEditor({
  content: props.modelValue ? { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: props.modelValue }] }] } : '',
  editable: !props.disabled,
  extensions: [
    StarterKit.configure({ heading: false, codeBlock: false, blockquote: false, bulletList: false, orderedList: false, code: false }),
    MentionNode,
    Placeholder.configure({ placeholder: props.placeholder }),
  ],
  editorProps: {
    attributes: { role: 'textbox', 'aria-label': '浪浪消息输入', 'aria-multiline': 'true' },
    handleKeyDown(_view, event) {
      // DEEIX chat-input guards composition before mentions and send shortcuts.
      if (event.isComposing || _view.composing || event.key === 'Process' || event.keyCode === 229) return false
      if (menuOpen.value) {
        if (event.key === 'Escape') { triggerRange.value = null; return true }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const count = candidates.value.length
          if (count) activeIndex.value = (activeIndex.value + (event.key === 'ArrowDown' ? 1 : -1) + count) % count
          return true
        }
        if ((event.key === 'Enter' || event.key === 'Tab') && candidates.value.length) {
          selectMention(candidates.value[activeIndex.value] || candidates.value[0])
          return true
        }
      }
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); emit('submit'); return true }
      return false
    },
  },
  onUpdate() {
    emit('update:modelValue', serializedText())
    emit('update:mentions', mentionBindings())
    queueMicrotask(refreshTrigger)
  },
  onSelectionUpdate: refreshTrigger,
  onBlur() { setTimeout(() => { triggerRange.value = null }, 120) },
})

watch(() => props.disabled, value => editor.value?.setEditable(!value))
watch(() => props.modelValue, value => {
  if (!editor.value || value === serializedText()) return
  editor.value.commands.setContent(value ? { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }] } : '', false)
  emit('update:mentions', mentionBindings())
})
function reconcileAttachments() {
  if (!editor.value) return
  const attachments = props.attachments || []
  const byId = new Map(attachments.map(item => [String(item.attachmentId), item]))
  const reservedByPosition = new Map()
  const reserved = new Set()
  editor.value.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'imageMention' || !node.attrs.slotId) return
    const currentId = String(node.attrs.attachmentId || '')
    if (!byId.has(currentId) || reserved.has(currentId)) return
    reserved.add(currentId)
    reservedByPosition.set(pos, currentId)
  })
  const unreserved = attachments.filter(item => !reserved.has(String(item.attachmentId)))
  let unreservedIndex = 0
  const tr = editor.value.state.tr
  let changed = false
  editor.value.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'imageMention') return
    if (node.attrs.slotId) {
      const currentId = String(node.attrs.attachmentId || '')
      const reservedId = reservedByPosition.get(pos) || ''
      const available = reservedId ? null : unreserved[unreservedIndex++]
      const attachmentId = reservedId || (available ? String(available.attachmentId) : '')
      if (attachmentId !== currentId) { tr.setNodeMarkup(pos, undefined, { ...node.attrs, attachmentId }); changed = true }
      return
    }
    const item = byId.get(String(node.attrs.attachmentId))
    if (!item) { tr.delete(pos, pos + node.nodeSize); changed = true; return false }
    if (item.displayLabel !== node.attrs.label) { tr.setNodeMarkup(pos, undefined, { ...node.attrs, label: item.displayLabel }); changed = true }
  })
  if (changed) editor.value.view.dispatch(tr)
  else emit('update:mentions', mentionBindings())
}

watch(() => props.attachments.map(item => `${item.attachmentId}:${item.displayLabel}`).join('|'), reconcileAttachments)

function applyPreset(doc, slots = []) {
  if (!editor.value) return
  const slotLabels = new Map(slots.map(slot => [String(slot.id), slot.label]))
  const content = JSON.parse(JSON.stringify(doc || { type: 'doc', content: [{ type: 'paragraph', content: [] }] }))
  for (const block of content.content || []) {
    for (const node of block.content || []) {
      if (node.type !== 'imageMention') continue
      const slotId = String(node.attrs?.slotId || '')
      node.attrs = { mentionId: `mention_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, attachmentId: '', slotId, label: slotLabels.get(slotId) || node.attrs?.label || '图片' }
    }
  }
  editor.value.commands.setContent(content, true)
  reconcileAttachments()
  editor.value.commands.focus('end')
}

function bindSlot(slotId, attachmentId) {
  if (!editor.value || !slotId) return false
  const targetSlotId = String(slotId)
  const targetAttachmentId = String(attachmentId || '')
  const tr = editor.value.state.tr
  let changed = false
  editor.value.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'imageMention' || !node.attrs.slotId) return
    const nodeSlotId = String(node.attrs.slotId)
    const currentAttachmentId = String(node.attrs.attachmentId || '')
    const nextAttachmentId = nodeSlotId === targetSlotId
      ? targetAttachmentId
      : (targetAttachmentId && currentAttachmentId === targetAttachmentId ? '' : currentAttachmentId)
    if (nextAttachmentId === currentAttachmentId) return
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, attachmentId: nextAttachmentId })
    changed = true
  })
  if (changed) editor.value.view.dispatch(tr)
  return changed
}

/** 插入一个真实 @图N 芯片（供大图查看器框选后回填输入区使用） */
function insertMention({ attachmentId, label, before = '', after = '' } = {}) {
  if (!editor.value || !attachmentId) return false
  const content = []
  if (before) content.push({ type: 'text', text: before })
  content.push({
    type: 'imageMention',
    attrs: {
      mentionId: `mention_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      attachmentId: String(attachmentId),
      slotId: '',
      label: String(label || '图片'),
    },
  })
  if (after) content.push({ type: 'text', text: after })
  editor.value.chain().focus('end').insertContent(content).run()
  emit('update:modelValue', serializedText())
  emit('update:mentions', mentionBindings())
  return true
}

defineExpose({
  focus: () => editor.value?.commands.focus(),
  clear: () => editor.value?.commands.clearContent(true),
  getMentions: mentionBindings,
  applyPreset,
  bindSlot,
  insertMention,
})
onBeforeUnmount(() => { endResize(); editor.value?.destroy() })
</script>

<style scoped>
.lalang-mention-composer{position:relative;width:100%;min-width:0;color:var(--canvas-ui-text,#f5f7fa)}.lalang-mention-editor:deep(.tiptap){min-height:var(--ln-composer-h,240px);max-height:var(--ln-composer-h,240px);overflow-y:auto;padding:9px 6px 46px;outline:none;color:var(--canvas-ui-text,#f5f7fa);caret-color:var(--canvas-ui-text,#f5f7fa);font-size:13px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}.lalang-mention-editor:deep(.tiptap p){margin:0}.lalang-mention-editor:deep(.tiptap p.is-editor-empty:first-child::before){content:attr(data-placeholder);float:left;color:var(--canvas-ui-muted,#8f9bad);pointer-events:none;height:0}.lalang-mention-editor:deep(.lalang-image-mention){display:inline-flex;align-items:center;max-width:110px;padding:1px 7px;margin:0 2px;border:1px solid color-mix(in srgb,var(--canvas-ui-accent,#2563eb) 38%,transparent);border-radius:999px;background:var(--canvas-ui-accent-soft,rgba(37,99,235,.18));color:var(--canvas-ui-accent,#2563eb);font-weight:700;vertical-align:baseline;white-space:nowrap}.lalang-mention-menu{position:absolute;left:6px;right:6px;bottom:calc(100% + 8px);z-index:1800;display:grid;gap:4px;max-height:220px;overflow:auto;padding:6px;border:1px solid var(--canvas-ui-border,rgba(203,213,225,.16));border-radius:8px;background:var(--canvas-ui-surface,#1a1d24);color:var(--canvas-ui-text,#f5f7fa);box-shadow:0 14px 40px rgba(0,0,0,.28)}.lalang-mention-menu button{display:grid;grid-template-columns:34px minmax(0,1fr);align-items:center;gap:8px;width:100%;padding:6px;border:0;border-radius:6px;background:transparent;color:var(--canvas-ui-text,#f5f7fa);text-align:left;cursor:pointer}.lalang-mention-menu button.active,.lalang-mention-menu button:hover{background:var(--canvas-ui-accent-soft,rgba(37,99,235,.18))}.lalang-mention-menu img{width:34px;height:34px;border-radius:5px;object-fit:cover}.lalang-mention-menu span{display:grid;min-width:0}.lalang-mention-menu strong{font-size:12px}.lalang-mention-menu small{overflow:hidden;color:var(--canvas-ui-muted,#8f9bad);font-size:10px;text-overflow:ellipsis;white-space:nowrap}.lalang-mention-menu p{margin:6px;color:var(--canvas-ui-muted,#8f9bad);font-size:11px}.is-disabled{opacity:.65;pointer-events:none}
.lalang-mention-editor:deep(.lalang-image-mention.is-pending){border-style:dashed;background:var(--canvas-ui-surface-raised,#22262e);color:var(--canvas-ui-text-soft,#cbd5e1)}
/* ── 自由高度手柄：位于输入区上沿，上下拖动改高度 ── */
.lalang-mention-grip{display:flex;align-items:center;justify-content:center;height:12px;margin:0 0 2px;cursor:ns-resize;touch-action:none;-webkit-user-select:none;user-select:none;outline:none}
.lalang-mention-grip>span{width:44px;height:4px;border-radius:999px;background:var(--canvas-ui-border,rgba(203,213,225,.32));transition:background .15s ease,width .15s ease}
.lalang-mention-grip:hover>span,.lalang-mention-grip:focus-visible>span{width:76px;background:var(--canvas-ui-accent,#2563eb)}
.lalang-mention-grip:active>span{width:76px;background:var(--canvas-ui-accent,#2563eb)}
/* ── 触控设备（手机 / 平板）：手柄要有可抓握的高度，输入区底部留出更大的按钮区 ── */
@media (max-width:1024px){
  .lalang-mention-grip{height:32px;margin:0 0 4px}
  .lalang-mention-grip>span{width:72px;height:6px}
  .lalang-mention-editor:deep(.tiptap){padding:10px 8px 60px}
}
/* ── 手机横屏等矮视口：输入区高度按视口收敛，避免把消息区压到看不见 ── */
@media (orientation:landscape) and (max-height:560px){
  /* 手柄保持可抓握高度，空间靠输入区本身收敛，不靠缩小拖拽目标 */
  .lalang-mention-grip{height:32px;margin:0 0 2px}
  .lalang-mention-editor:deep(.tiptap){
    min-height:clamp(56px,16vh,var(--ln-composer-h,240px));
    max-height:clamp(56px,16vh,var(--ln-composer-h,240px));
    /* 44px 按钮 + 12px 下边距需要 46px 净空，48 刚好够且不多占消息区 */
    padding:8px 8px 48px;
  }
}
</style>
