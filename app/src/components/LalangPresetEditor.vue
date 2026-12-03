<template>
  <div class="lpe-shell">
    <div v-if="slots.length" class="lpe-toolbar" aria-label="插入参考图标签">
      <span>插入标签</span>
      <button v-for="slot in slots" :key="slot.id" type="button" @click="insertSlot(slot)">@{{ slot.label }}</button>
    </div>
    <EditorContent v-if="editor" :editor="editor" class="lpe-editor" />
  </div>
</template>

<script setup>
import { onBeforeUnmount, watch } from 'vue'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { Node, mergeAttributes } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { lalangDocFromPlainPrompt } from '../../shared/lalang-preset-schema.js'

const props = defineProps({ modelValue: { type: Object, default: null }, fallbackPrompt: { type: String, default: '' }, slots: { type: Array, default: () => [] } })
const emit = defineEmits(['update:modelValue', 'update:prompt'])

const MentionNode = Node.create({
  name: 'imageMention', inline: true, group: 'inline', atom: true, selectable: true,
  addAttributes: () => ({ slotId: { default: '' }, label: { default: '' } }),
  parseHTML: () => [{ tag: 'span[data-preset-image-mention]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { 'data-preset-image-mention': '', class: 'lpe-mention', contenteditable: 'false' }), `@${HTMLAttributes.label}`],
  renderText: ({ node }) => `@${node.attrs.label}`,
})

function docText(instance) {
  return instance?.getText({ blockSeparator: '\n', textSerializers: { imageMention: ({ node }) => `@${node.attrs.label}` } }) || ''
}

const editor = useEditor({
  content: props.modelValue || lalangDocFromPlainPrompt(props.fallbackPrompt),
  extensions: [StarterKit.configure({ heading: false, codeBlock: false, blockquote: false, bulletList: false, orderedList: false, code: false }), MentionNode, Placeholder.configure({ placeholder: '输入预设内容，并插入图片槽位标签...' })],
  editorProps: { attributes: { role: 'textbox', 'aria-label': '预设富文本内容', 'aria-multiline': 'true' } },
  onUpdate: ({ editor }) => { emit('update:modelValue', editor.getJSON()); emit('update:prompt', docText(editor)) },
})

function insertSlot(slot) {
  if (!editor.value || !slot) return
  editor.value.chain().focus().insertContent({ type: 'imageMention', attrs: { slotId: slot.id, label: slot.label } }).run()
}

watch(() => props.modelValue, value => {
  if (!editor.value || !value || JSON.stringify(value) === JSON.stringify(editor.value.getJSON())) return
  editor.value.commands.setContent(value, false)
})
watch(() => props.slots.map(slot => `${slot.id}:${slot.label}`).join('|'), () => {
  if (!editor.value) return
  const labels = new Map(props.slots.map(slot => [String(slot.id), slot.label]))
  const tr = editor.value.state.tr
  let changed = false
  editor.value.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'imageMention') return
    const label = labels.get(String(node.attrs.slotId))
    if (!label) { tr.delete(pos, pos + node.nodeSize); changed = true; return false }
    if (label !== node.attrs.label) { tr.setNodeMarkup(pos, undefined, { slotId: node.attrs.slotId, label }); changed = true }
  })
  if (changed) editor.value.view.dispatch(tr)
})
onBeforeUnmount(() => editor.value?.destroy())
</script>

<style scoped>
.lpe-shell{overflow:hidden;border:1px solid #cfd7e6;border-radius:6px;background:#fff}.lpe-toolbar{display:flex;align-items:center;gap:6px;min-height:38px;padding:6px 9px;border-bottom:1px solid #dce2ec;background:#f6f8fb;flex-wrap:wrap}.lpe-toolbar span{color:#67748a;font-size:12px}.lpe-toolbar button{padding:4px 8px;border:1px solid #b9c8e8;border-radius:999px;background:#edf3ff;color:#2455a6;font-size:12px;cursor:pointer}.lpe-editor:deep(.tiptap){min-height:112px;max-height:260px;overflow:auto;padding:12px;outline:none;color:#172033;font-size:14px;line-height:1.65}.lpe-editor:deep(.tiptap p){margin:0 0 6px}.lpe-editor:deep(.lpe-mention){display:inline-flex;padding:1px 7px;margin:0 2px;border:1px solid #b9c8e8;border-radius:999px;background:#edf3ff;color:#2455a6;font-weight:700;white-space:nowrap}.lpe-editor:deep(.is-editor-empty:first-child::before){content:attr(data-placeholder);float:left;color:#94a0b2;pointer-events:none;height:0}
</style>
