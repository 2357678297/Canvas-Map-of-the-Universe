<template>
  <div class="rich-editor" v-if="editor">
    <!-- Toolbar -->
    <div class="editor-toolbar">
      <button class="tb-btn" :class="{ active: editor.isActive('bold') }" @click="editor.chain().focus().toggleBold().run()" title="加粗"><strong>B</strong></button>
      <button class="tb-btn" :class="{ active: editor.isActive('italic') }" @click="editor.chain().focus().toggleItalic().run()" title="斜体"><em>I</em></button>
      <button class="tb-btn" :class="{ active: editor.isActive('underline') }" @click="editor.chain().focus().toggleUnderline().run()" title="下划线"><u>U</u></button>

      <span class="tb-sep"></span>

      <select class="tb-select" :value="currentFontSize" @change="setFontSize($event.target.value)" title="字号">
        <option value="">默认</option>
        <option v-for="s in fontSizes" :key="s" :value="s">{{ s }}px</option>
      </select>

      <input type="color" class="tb-color" :value="currentColor" @input="setColor($event.target.value)" title="字体颜色" />

      <span class="tb-sep"></span>

      <button class="tb-btn" :class="{ active: editor.isActive('link') }" @click="toggleLink" title="链接">🔗</button>

      <span class="tb-sep"></span>

      <button class="tb-btn" @click="editor.chain().focus().undo().run()" :disabled="!editor.can().undo()" title="撤销">↩</button>
      <button class="tb-btn" @click="editor.chain().focus().redo().run()" :disabled="!editor.can().redo()" title="重做">↪</button>
    </div>

    <!-- Editor Content -->
    <editor-content :editor="editor" class="editor-content" />
  </div>
</template>

<script setup>
import { useEditor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import { TextStyle } from '@tiptap/extension-text-style'
import { Color } from '@tiptap/extension-color'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import { watch, ref } from 'vue'

const props = defineProps({
  modelValue: { type: String, default: '' },
  placeholder: { type: String, default: '输入公告内容...' },
})

const emit = defineEmits(['update:modelValue'])

const fontSizes = [12, 14, 16, 18, 20, 24, 28, 32]

// Custom FontSize extension
const FontSize = TextStyle.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      fontSize: {
        default: null,
        parseHTML: el => el.style.fontSize?.replace(/px$/, '') || null,
        renderHTML: attrs => {
          if (!attrs.fontSize) return {}
          return { style: `font-size: ${attrs.fontSize}px` }
        },
      },
    }
  },
  addCommands() {
    return {
      setFontSize: fontSize => ({ chain }) => {
        return chain()
          .setMark('textStyle', { fontSize: `${fontSize}` })
          .run()
      },
      unsetFontSize: () => ({ chain }) => {
        return chain()
          .setMark('textStyle', { fontSize: null })
          .removeEmptyTextStyle()
          .run()
      },
    }
  },
})

const currentFontSize = ref('')
const currentColor = ref('#000000')

const editor = useEditor({
  content: props.modelValue,
  extensions: [
    StarterKit.configure({
      heading: false,
      codeBlock: false,
      blockquote: false,
      bulletList: false,
      orderedList: false,
      code: false,
    }),
    Underline,
    TextStyle,
    Color,
    FontSize,
    Link.configure({
      openOnClick: false,
      HTMLAttributes: { rel: 'noopener noreferrer' },
    }),
    Placeholder.configure({ placeholder: props.placeholder }),
  ],
  onUpdate: ({ editor }) => {
    const html = editor.getHTML()
    emit('update:modelValue', html)
    updateCurrentStyles()
  },
  onSelectionUpdate: () => updateCurrentStyles(),
  editorProps: {
    attributes: {
      class: 'prose prose-invert max-w-none focus:outline-none min-h-[150px]',
    },
  },
})

function updateCurrentStyles() {
  if (!editor.value) return
  const $sel = editor.value.view.state.selection
  const { fontSize, color } = editor.value.getAttributes('textStyle')
  currentFontSize.value = fontSize ? fontSize.replace(/px$/, '') : ''
  currentColor.value = color || '#000000'
}

function setFontSize(val) {
  if (!editor.value) return
  if (!val) {
    editor.value.chain().focus().unsetFontSize().run()
  } else {
    editor.value.chain().focus().setFontSize(val).run()
  }
}

function setColor(val) {
  if (!editor.value) return
  editor.value.chain().focus().setColor(val).run()
}

function toggleLink() {
  if (!editor.value) return
  if (editor.value.isActive('link')) {
    editor.value.chain().focus().unsetLink().run()
  } else {
    const url = window.prompt('输入链接地址:', 'https://')
    if (url) {
      editor.value.chain().focus().setLink({ href: url }).run()
    }
  }
}

// 外部更新 modelValue 时同步到编辑器
watch(() => props.modelValue, (val) => {
  if (editor.value && val !== editor.value.getHTML()) {
    editor.value.commands.setContent(val || '', false)
  }
})
</script>

<style scoped>
.rich-editor {
  border: 1px solid rgba(124, 58, 237, 0.2);
  border-radius: 10px;
  overflow: hidden;
  background: rgba(0, 0, 0, 0.2);
}

.editor-toolbar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid rgba(124, 58, 237, 0.15);
  background: rgba(0, 0, 0, 0.15);
  flex-wrap: wrap;
}

.tb-btn {
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, 0.65);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  transition: all 0.15s;
}
.tb-btn:hover { background: rgba(124, 58, 237, 0.15); color: #fff; }
.tb-btn.active { background: rgba(124, 58, 237, 0.25); color: #a78bfa; }
.tb-btn:disabled { opacity: 0.3; cursor: not-allowed; }

.tb-sep {
  width: 1px;
  height: 20px;
  background: rgba(255, 255, 255, 0.1);
  margin: 0 4px;
}

.tb-select {
  height: 30px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.2);
  color: rgba(255, 255, 255, 0.8);
  font-size: 12px;
  padding: 0 6px;
  cursor: pointer;
  outline: none;
}
.tb-select:focus { border-color: rgba(124, 58, 237, 0.4); }

.tb-color {
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  padding: 2px;
}
.tb-color::-webkit-color-swatch-wrapper { padding: 2px; }
.tb-color::-webkit-color-swatch { border-radius: 4px; border: 1px solid rgba(255, 255, 255, 0.15); }

.editor-content {
  padding: 16px;
  min-height: 150px;
  max-height: 400px;
  overflow-y: auto;
  color: rgba(255, 255, 255, 0.85);
  font-size: 14px;
  line-height: 1.7;
}

.editor-content :deep(.ProseMirror) { outline: none; min-height: 150px; }
.editor-content :deep(.ProseMirror p) { margin: 0 0 8px; }
.editor-content :deep(.ProseMirror p.is-editor-empty:first-child::before) {
  content: attr(data-placeholder);
  float: left;
  color: rgba(255, 255, 255, 0.25);
  pointer-events: none;
  height: 0;
}
.editor-content :deep(a) { color: #a78bfa; text-decoration: underline; cursor: pointer; }
</style>
