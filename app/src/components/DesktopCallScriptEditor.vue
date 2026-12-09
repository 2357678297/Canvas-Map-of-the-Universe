<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { audioCallScriptHelp, builtInCallTemplates, callKinds, callScriptHelp, maxCallScriptChars } from '../../shared/desktop-call-templates.js'
import DesktopSettingsIcon from './DesktopSettingsIcon.vue'

const props = defineProps({ item: { type: Object, required: true }, busy: Boolean, error: String, theme: String })
const emit = defineEmits(['save', 'close', 'changed'])
const dialog = ref(null)
const textarea = ref(null)
const markup = ref(null)
const name = ref(props.item.name)
const kind = ref(props.item.kind)
const baseAdapter = ref(props.item.baseAdapter)
const description = ref(props.item.description)
const descriptionRows = computed(() => Math.min(3, Math.max(1, description.value.split('\n').length)))
const code = ref(props.item.code)
const copyStatus = ref('')
const editorKinds = Object.entries(callKinds)
const tokenPattern = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:async|await|break|case|catch|class|const|continue|default|else|false|finally|for|function|if|let|new|null|of|return|switch|throw|true|try|typeof|undefined|var|while)\b|\b\d+(?:\.\d+)?\b)/g

const draft = computed(() => ({ name: name.value, kind: kind.value, baseAdapter: baseAdapter.value, description: description.value, code: code.value }))
const changed = computed(() => Object.keys(draft.value).some(key => draft.value[key] !== props.item[key]))
const lines = computed(() => {
  const output = [[]]
  for (const [index, text] of code.value.split(tokenPattern).entries()) {
    if (!text) continue
    const style = index % 2 === 0 ? '' : text.startsWith('/') ? 'comment' : /^["'`]/.test(text) ? 'string' : /^\d/.test(text) ? 'number' : 'keyword'
    const pieces = text.split('\n')
    for (let i = 0; i < pieces.length; i++) {
      if (i) output.push([])
      if (pieces[i]) output.at(-1).push({ text: pieces[i], style })
    }
  }
  return output
})
const gutter = computed(() => `${Math.max(3, String(lines.value.length).length) + 2}ch`)

function editKind(value) {
  if (kind.value === value) return
  const template = builtInCallTemplates.find(row => row.kind === value)
  if (!template) return
  kind.value = value
  baseAdapter.value = template.baseAdapter
}

function reset() {
  const template = builtInCallTemplates.find(row => row.id === baseAdapter.value)
  if (!template || (code.value !== template.code && !window.confirm('将脚本内容重置为初始模板？'))) return
  code.value = template.code
  textarea.value?.focus()
}

function syncScroll() {
  if (!markup.value || !textarea.value) return
  markup.value.scrollTop = textarea.value.scrollTop
  markup.value.scrollLeft = textarea.value.scrollLeft
}

async function copyInstructions() {
  const help = kind.value === 'audio' ? audioCallScriptHelp : callScriptHelp
  const text = `${help}\n\n当前适用类型：${callKinds[kind.value]}\n当前调用说明：${description.value}\n\n${code.value}`
  try {
    const temp = document.createElement('textarea')
    temp.value = text
    temp.style.position = 'absolute'
    temp.style.opacity = 0
    const focused = document.activeElement
    dialog.value.append(temp)
    let copied
    try { temp.select(); copied = document.execCommand('copy') }
    finally { temp.remove(); focused?.focus({ preventScroll: true }) }
    if (!copied) await navigator.clipboard.writeText(text)
    copyStatus.value = '说明已复制'
  } catch { copyStatus.value = '复制失败，请重试' }
}

function dismiss() {
  if (!props.busy && (!changed.value || window.confirm('放弃当前未保存的脚本修改？'))) emit('close')
}

onMounted(() => dialog.value.showModal())
onBeforeUnmount(() => { if (dialog.value?.open) dialog.value.close() })
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" :class="['call-script-editor', theme]" aria-labelledby="call-script-title" @cancel.stop.prevent="dismiss">
      <form class="script-layout" @submit.prevent="emit('save', draft)">
        <header class="script-header">
          <h3 id="call-script-title">编辑调用脚本</h3>
          <button type="button" class="script-icon" aria-label="关闭脚本编辑器" :disabled="busy" @click="dismiss"><DesktopSettingsIcon name="close" /></button>
        </header>
        <div class="script-fields">
          <label>脚本名称<input v-model.trim="name" required maxlength="120" :disabled="busy" autofocus /></label>
          <fieldset><legend>适用类型</legend>
            <div class="script-types">
              <button v-for="[value, label] in editorKinds" :key="value" type="button" :aria-pressed="kind === value" :disabled="busy || (item.inUse && value !== kind)" @click="editKind(value)">{{ label }}</button>
            </div>
          </fieldset>
          <label class="script-description">说明与调用路径<textarea v-model="description" :rows="descriptionRows" :style="{ height: `${33 + (descriptionRows - 1) * 19}px` }" maxlength="1200" :disabled="busy" /></label>
        </div>
        <section class="code-frame" aria-label="脚本源码编辑区">
          <div class="code-toolbar">
            <button type="button" :disabled="busy" @click="reset"><DesktopSettingsIcon name="code" />重置为初始模板</button>
            <div><span role="status">{{ copyStatus || '不知道怎么写？复制说明发给你的 AI，让它帮你完成脚本。' }}</span><button type="button" @click="copyInstructions"><DesktopSettingsIcon name="copy" />复制说明</button></div>
          </div>
          <div class="code-box" :style="{ '--gutter': gutter }">
            <div ref="markup" class="code-markup" aria-hidden="true">
              <div v-for="(line, index) in lines" :key="index" class="code-line"><span class="line-number">{{ index + 1 }}</span><span class="line-text"><span v-for="(segment, i) in line" :key="i" :class="segment.style">{{ segment.text }}</span></span></div>
            </div>
            <textarea ref="textarea" v-model="code" aria-label="脚本源码" class="code-input" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" :maxlength="maxCallScriptChars" :readonly="busy" required @scroll="syncScroll" />
          </div>
        </section>
        <footer class="script-footer">
          <span v-if="error" class="script-error" role="alert">{{ error }}</span>
          <span v-else>保存脚本后，绑定它的模型会在下次调用时使用最新版本。</span>
          <button type="button" class="outlined" :disabled="busy" @click="dismiss">取 消</button>
          <button type="submit" class="primary" :disabled="busy">{{ busy ? '保存中…' : '保 存' }}</button>
        </footer>
      </form>
    </dialog>
  </Teleport>
</template>

<style scoped>
.call-script-editor { --base:var(--wb-call-dialog-bg); --ink:#eae7e4; --quiet:#b8b1ad; --line:#4b4643; --input:var(--wb-call-field-bg); --code:var(--wb-call-code-bg); --code-ink:#dce4ef; --focus:#b7c5e0; --error:#f2a59a; position:fixed; inset:0; margin:0; width:100%; height:100dvh; max-width:none; max-height:none; border:0; padding:0; overflow:hidden; box-sizing:border-box; background:var(--base); color:var(--ink); font:14px/1.4 'Segoe UI','Microsoft YaHei',sans-serif; color-scheme:dark; }
.call-script-editor.light { --ink:#282421; --quiet:#514b47; --line:#a6a09a; --code-ink:#18253d; --focus:#285d98; --error:#a32c22; color-scheme:light; }
.call-script-editor::backdrop { background:var(--wb-call-scrim); }
.script-layout { height:100%; display:flex; flex-direction:column; gap:10px; min-height:0; padding:20px 24px; }
.script-header,.script-footer,.code-toolbar,.code-toolbar > div { display:flex; align-items:center; }
.script-header { justify-content:space-between; }
.script-header h3 { margin:0; font-size:16px; }
.call-script-editor button { display:inline-flex; align-items:center; justify-content:center; gap:7px; min-height:32px; padding:0 12px; border-radius:6px; border:1px solid transparent; background:transparent; color:inherit; font:inherit; cursor:pointer; white-space:nowrap; }
.call-script-editor button:hover:not(:disabled) { background:color-mix(in srgb,var(--ink) 10%,transparent); }
.call-script-editor button:disabled { opacity:.45; cursor:default; }
.call-script-editor :is(button,input,textarea):focus-visible { outline:2px solid var(--focus); outline-offset:1px; }
.call-script-editor .script-icon { width:32px; min-height:24px; padding:0; color:var(--quiet); }
.call-script-editor svg { width:16px; height:16px; flex:none; }
.script-fields { display:grid; grid-template-columns:minmax(0,1fr) max-content; gap:10px 12px; }
.script-fields label,.script-fields fieldset { display:grid; gap:4px; min-width:0; border:0; padding:0; margin:0; font-size:12px; }
.script-fields legend { margin-bottom:4px; }
.script-fields input,.script-description textarea { display:block; width:100%; background:var(--input); color:var(--ink); border:1px solid var(--line); border-radius:6px; padding:5px 10px; height:33px; font:14px/1.4 'Segoe UI','Microsoft YaHei',sans-serif; }
.script-description { grid-column:1/-1; }
.script-description textarea { resize:vertical; max-height:100px; min-height:33px; }
.script-types { display:flex; align-items:center; padding:2px; border-radius:5px; background:var(--input); }
.script-types button { min-height:28px; }
.script-types button[aria-pressed=true] { background:color-mix(in srgb,var(--ink) 12%,transparent); font-weight:650; }
.code-frame { display:flex; flex:1; min-height:0; flex-direction:column; overflow:hidden; border:1px solid color-mix(in srgb,var(--line) 65%,transparent); border-radius:9px; margin-top:6px; }
.code-toolbar { min-height:47px; flex:none; justify-content:space-between; gap:8px; padding:4px 10px 4px 15px; font-size:13px; background:var(--base); }
.code-toolbar > div { gap:6px; min-width:0; }
.code-toolbar span,.script-footer > span { color:var(--quiet); font-size:12px; }
.code-box { position:relative; flex:1; min-height:0; background:var(--code); color:var(--code-ink); font:12px/18px 'Consolas','Cascadia Mono',monospace; white-space:pre; }
.code-markup,.code-input { position:absolute; inset:0; tab-size:2; box-sizing:border-box; font:inherit; width:100%; height:100%; margin:0; border:0; padding:4px 0; }
.code-markup { overflow:hidden; pointer-events:none; }
.code-input { display:block; resize:none; white-space:pre; overflow:scroll; color:transparent; caret-color:var(--code-ink); background:transparent; padding-inline-start:var(--gutter); outline-offset:-2px !important; }
.code-input::selection { background:#6c9cf660; color:transparent; }
.code-line { display:flex; min-height:18px; }
.line-number { position:sticky; left:0; flex:none; width:var(--gutter); padding-right:1ch; color:#9ba4b3; text-align:right; background:var(--code); user-select:none; }
.line-text { display:block; }
.comment { color:#a3afc1; } .string { color:#bddc91; } .number { color:#ffcc86; } .keyword { color:#dfadf1; }
.light .line-number,.light .comment { color:#4b5c70; } .light .string { color:#3b6422; } .light .number { color:#854a14; } .light .keyword { color:#742885; }
.script-footer { flex-wrap:wrap; justify-content:flex-end; gap:8px; }
.script-footer > span { margin-inline-end:auto; }
.script-footer .script-error { color:var(--error); }
.script-footer .outlined { background:var(--input); border-color:var(--line); }
.script-footer .primary { background:var(--ink); color:var(--base); font-weight:600; }
.script-footer .primary:hover:not(:disabled) { background:color-mix(in srgb,var(--ink) 88%,var(--base)); }
@media (max-width:620px) { .script-layout { padding:12px; } .script-fields { grid-template-columns:minmax(0,1fr); gap:7px; } .code-toolbar { padding-inline:5px; } .code-toolbar span { display:none; } }
</style>
