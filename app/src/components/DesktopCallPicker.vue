<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { builtInCallTemplates, callKinds } from '../../shared/desktop-call-templates.js'
import { studioRequest } from '../utils/desktopStudio.js'
import DesktopCallScriptEditor from './DesktopCallScriptEditor.vue'
import DesktopSettingsIcon from './DesktopSettingsIcon.vue'

const props = defineProps({ kind: String, activeId: String, modelName: String, theme: String })
const emit = defineEmits(['select', 'close', 'changed'])
const dialog = ref(null)
const list = ref(null)
const search = ref(null)
const kind = ref(props.kind || 'image')
const source = ref('all')
const query = ref('')
const library = ref({ scripts: [], hidden: [], inUse: [] })
const editing = ref(null)
const busy = ref(false)
const error = ref('')
const editorError = ref('')
const notice = ref('')
const sourceTabs = { all: '全部', builtin: '内置', plugin: '插件', custom: '自定义' }
const titleFor = row => row.displayName || row.name
const descriptionFor = row => row.displayDescription || row.description
const visibleScripts = computed(() => {
  const keywords = query.value.trim().toLowerCase()
  return [...builtInCallTemplates, ...library.value.scripts].filter(row => (
    row.kind === kind.value
    && (source.value === 'all' || row.source === source.value)
    && (row.id === props.activeId || !library.value.hidden.includes(row.id))
    && [titleFor(row), descriptionFor(row), row.name, row.description].join('\n').toLowerCase().includes(keywords)
  ))
})
watch([kind, source, query], () => {
  if (list.value) list.value.scrollTop = 0
})
const sixImageCards = computed(() => visibleScripts.value.length === 6 && visibleScripts.value.every(row => row.kind === 'image' && row.source === 'builtin'))
const hiddenScripts = computed(() => builtInCallTemplates.filter(row => row.kind === kind.value && library.value.hidden.includes(row.id)))
const emptyText = computed(() => {
  if (query.value.trim()) return '没有匹配的调用方式。'
  if (source.value === 'plugin') return '没有提供此类调用方式的插件。'
  if (source.value === 'custom') return '还没有此类自定义脚本。'
  return '没有可用的调用方式。'
})

function updateLibrary(data) {
  library.value = { scripts: data.scripts || [], hidden: data.hidden || [], inUse: data.inUse || [] }
  emit('changed', library.value)
}

async function refresh() {
  updateLibrary(await studioRequest('call-scripts'))
}

async function perform(work) {
  if (busy.value) return
  busy.value = true
  error.value = editorError.value = notice.value = ''
  try { await work() }
  catch (cause) {
    const target = editing.value ? editorError : error
    target.value = cause.message || '操作失败，请重试。'
  }
  finally { busy.value = false }
}

function dismiss() {
  if (!busy.value && !editing.value) emit('close')
}

function setType(value) {
  kind.value = value
  notice.value = ''
}

function pick(entry) {
  if (!busy.value) emit('select', entry)
}

function edit(entry, copy = false) {
  if (busy.value) return
  const id = copy ? `script_${crypto.randomUUID()}` : entry.id
  const name = copy ? `${titleFor(entry).slice(0, 114)}（自定义）` : entry.name
  editorError.value = ''
  editing.value = { ...entry, id, name, description: descriptionFor(entry), inUse: !copy && library.value.inUse.includes(id) }
}

function add() {
  const initial = builtInCallTemplates.find(row => row.kind === kind.value)
  if (!initial) return
  edit({ ...initial, id: `script_${crypto.randomUUID()}`, name: '' })
}

function save(draft) {
  const id = editing.value?.id
  if (!id) return
  return perform(async () => {
    const { script } = await studioRequest(`call-scripts/${id}`, 'PUT', draft)
    const scripts = [script, ...library.value.scripts.filter(row => row.id !== script.id)]
    updateLibrary({ ...library.value, scripts })
    editing.value = null
    kind.value = script.kind
    source.value = 'custom'
    query.value = ''
    notice.value = '脚本已保存。'
    await nextTick()
    dialog.value?.querySelector(`[data-script-id="${id}"] .call-card-pick`)?.focus()
  })
}

function remove(entry) {
  if (busy.value) return
  const builtin = entry.source === 'builtin'
  if (!window.confirm(builtin ? `从选择窗隐藏「${titleFor(entry)}」？` : `删除调用脚本「${titleFor(entry)}」？`)) return
  return perform(async () => {
    await studioRequest(`call-scripts/${entry.id}`, 'DELETE')
    await refresh()
    notice.value = builtin ? '已隐藏内置模板。' : '脚本已删除。'
    search.value?.focus()
  })
}

function restore(entry) {
  return perform(async () => {
    await studioRequest(`call-scripts/${entry.id}`, 'PUT', { restore: true })
    await refresh()
    notice.value = '已恢复内置模板。'
  })
}

function importBundle() {
  return perform(async () => {
    const result = await window.walangxDesktop.importCallScripts()
    if (result.canceled) return
    if (!result.ok) throw new Error(result.error || '导入脚本包失败。')
    updateLibrary(result)
    if (result.imported) {
      source.value = 'custom'
      query.value = ''
      if (!visibleScripts.value.length && result.scripts?.length) kind.value = result.scripts[0].kind
    }
    notice.value = result.imported || result.restored
      ? [result.imported && `导入 ${result.imported} 个脚本`, result.restored && `恢复 ${result.restored} 个模板`].filter(Boolean).join('，') + '。'
      : '脚本包中的模板已在库中。'
  })
}

function exportBundle(id) {
  return perform(async () => {
    const result = await window.walangxDesktop.exportCallScripts(id)
    if (result.canceled) return
    if (!result.ok) throw new Error(result.error || '导出脚本包失败。')
    notice.value = `已导出 ${result.count} 个脚本。`
  })
}

onMounted(() => {
  dialog.value.showModal()
  refresh().catch(cause => { error.value = cause.message })
})
onBeforeUnmount(() => { if (dialog.value?.open) dialog.value.close() })
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" :class="['call-picker', theme]" aria-labelledby="call-picker-title" @cancel.stop.prevent="dismiss">
      <div class="call-picker-shell">
        <header class="call-picker-head">
          <h3 id="call-picker-title">选择调用方式</h3>
          <span class="call-model-name" :title="modelName">{{ modelName }}</span>
          <div class="call-head-actions">
            <button type="button" :disabled="busy" @click="importBundle"><DesktopSettingsIcon name="import" />导入脚本包</button>
            <button type="button" :disabled="busy" @click="exportBundle()"><DesktopSettingsIcon name="export" />导出全部</button>
            <button type="button" class="icon-button close-button" aria-label="关闭调用方式" :disabled="busy" @click="dismiss"><DesktopSettingsIcon name="close" /></button>
          </div>
        </header>
        <div class="call-filters">
          <span class="filter-caption">模型类型</span>
          <div class="call-segment" role="group" aria-label="模型类型">
            <button v-for="(label, value) in callKinds" :key="value" type="button" :aria-pressed="kind === value" @click="setType(value)">{{ label }}</button>
          </div>
          <div class="call-segment" role="group" aria-label="脚本来源">
            <button v-for="(label, value) in sourceTabs" :key="value" type="button" :aria-pressed="source === value" @click="source = value">{{ label }}</button>
          </div>
          <label class="call-search"><DesktopSettingsIcon name="search" /><input ref="search" v-model="query" type="search" aria-label="搜索调用方式或说明" placeholder="搜索调用方式或说明" /></label>
        </div>
        <div ref="list" class="call-list">
          <p v-if="error" class="call-error" role="alert">{{ error }}</p>
          <div v-if="visibleScripts.length" class="call-grid" :class="{ 'call-grid-image': sixImageCards }">
            <article v-for="entry in visibleScripts" :key="entry.id" class="call-card" :data-script-id="entry.id" :class="{ current: entry.id === activeId }">
              <button type="button" class="call-card-pick" :aria-label="`使用 ${titleFor(entry)}`" :aria-pressed="entry.id === activeId" :disabled="busy" @click="pick(entry)">
                <span class="call-card-title">
                  <img v-if="entry.icon === 'openai' || entry.icon === 'gemini'" :class="entry.icon" :src="`/model-icons/${entry.icon === 'openai' ? 'openai.png' : 'gemini.svg'}`" alt="" />
                  <DesktopSettingsIcon v-else :class="['call-brand', entry.icon]" :name="entry.icon === 'agnes' || entry.icon === 'grok' ? entry.icon : 'code'" />
                  <span><strong>{{ titleFor(entry) }}</strong><small>{{ callKinds[entry.kind] }} · {{ sourceTabs[entry.source] }}</small></span>
                </span>
                <span class="call-card-description">{{ descriptionFor(entry) }}</span>
              </button>
              <footer class="call-card-actions">
                <span v-if="entry.id === activeId" class="call-card-current"><DesktopSettingsIcon name="check" />当前使用</span>
                <button type="button" :disabled="busy" :aria-label="`${entry.source === 'custom' ? '修改' : '另存修改'} ${titleFor(entry)}`" @click="edit(entry, entry.source !== 'custom')"><DesktopSettingsIcon name="edit" />{{ entry.source === 'custom' ? '修改' : '另存修改' }}</button>
                <button class="icon-button" type="button" :disabled="busy" :aria-label="`导出 ${titleFor(entry)}`" title="导出脚本" @click="exportBundle(entry.id)"><DesktopSettingsIcon name="export" /></button>
                <button class="icon-button" type="button" :disabled="busy || entry.id === activeId || library.inUse.includes(entry.id)" :aria-label="`${entry.source === 'builtin' ? '隐藏' : '删除'} ${titleFor(entry)}`" :title="library.inUse.includes(entry.id) || entry.id === activeId ? '有模型正在使用' : entry.source === 'builtin' ? '隐藏模板' : '删除脚本'" @click="remove(entry)"><DesktopSettingsIcon name="bin" /></button>
              </footer>
            </article>
          </div>
          <p v-else class="call-empty">{{ emptyText }}</p>
          <button type="button" class="call-add" :disabled="busy" @click="add"><DesktopSettingsIcon name="plus" />新增脚本</button>
          <details v-if="hiddenScripts.length && source !== 'custom' && source !== 'plugin'" class="call-restore">
            <summary>已隐藏的内置模板</summary>
            <button v-for="entry in hiddenScripts" :key="entry.id" type="button" :disabled="busy" @click="restore(entry)">恢复 {{ titleFor(entry) }}</button>
          </details>
        </div>
        <footer class="call-picker-footer">
          <span v-if="notice" role="status">{{ notice }}</span>
          <button type="button" class="cancel-button" :disabled="busy" @click="dismiss">取 消</button>
        </footer>
      </div>
    </dialog>
  </Teleport>
  <DesktopCallScriptEditor v-if="editing" :item="editing" :theme="theme" :busy="busy" :error="editorError" @save="save" @close="editing = null" />
</template>

<style scoped>
.call-picker { --base:var(--wb-call-dialog-bg); --card:var(--wb-call-card-bg); --ink:#eae7e4; --quiet:#bab4b0; --border:#373331; --input:var(--wb-call-field-bg); --control:var(--wb-call-active-bg); --chip:var(--wb-call-filter-bg); --focus:#b7c5e0; --error:#f2a59a; position:fixed; inset:0; width:min(886px,calc(100vw - 28px)); max-width:none; max-height:calc(100dvh - 28px); padding:0; margin:auto; overflow:hidden; color:var(--ink); background:var(--base); border:1px solid var(--border); border-radius:16px; box-shadow:0 24px 70px #0006; color-scheme:dark; font:14px/1.4 'Segoe UI','Microsoft YaHei',sans-serif; }
.call-picker.light { --ink:#292522; --quiet:#5c554f; --border:#d7d1cb; --focus:#285d98; --error:#a32c22; color-scheme:light; }
.call-picker::backdrop { background:var(--wb-call-scrim); }
.call-picker-shell { display:flex; flex-direction:column; min-height:0; max-height:calc(100dvh - 30px); padding:20px 24px 24px; }
.call-picker-head,.call-head-actions,.call-filters,.call-segment,.call-card-title,.call-card-actions,.call-card-current,.call-picker-footer { display:flex; align-items:center; }
.call-picker-head { gap:12px; margin-bottom:7px; min-width:0; }
.call-picker-head h3 { flex:none; margin:0; font-size:16px; font-weight:720; }
.call-model-name { min-width:0; overflow:hidden; color:var(--quiet); text-overflow:ellipsis; white-space:nowrap; font-size:12px; }
.call-head-actions { margin-inline-start:auto; flex:none; gap:4px; }
.call-picker button { min-height:28px; display:inline-flex; align-items:center; justify-content:center; gap:7px; padding:0 7px; border:1px solid transparent; border-radius:6px; color:inherit; background:transparent; font:inherit; cursor:pointer; white-space:nowrap; }
.call-picker button:hover:not(:disabled) { background:var(--control); }
.call-picker button:disabled { opacity:.44; cursor:default; }
.call-picker :is(button,input,summary):focus-visible { outline:2px solid var(--focus); outline-offset:1px; }
.call-picker svg { width:16px; height:16px; flex:none; }
.call-picker .icon-button { width:26px; padding:0; }
.call-picker .close-button { margin-inline-start:10px; color:var(--quiet); }
.call-filters { flex-wrap:wrap; flex:none; gap:6px 10px; min-width:0; margin-bottom:15px; }
.filter-caption { color:var(--quiet); font-size:12px; white-space:nowrap; }
.call-segment { flex:none; gap:2px; padding:2px; border-radius:5px; background:var(--chip); }
.call-segment button { min-height:20px; padding:0 6px; border:0; border-radius:4px; font-size:13px; }
.call-segment button[aria-pressed=true] { background:var(--control); font-weight:630; }
.call-search { display:flex; align-items:center; flex:1 1 150px; height:26px; gap:5px; min-width:150px; border:1px solid color-mix(in srgb,var(--border) 70%,var(--quiet)); border-radius:5px; padding-inline:7px; background:var(--input); color:var(--quiet); }
.call-search input { border:0; padding:0; background:transparent; color:var(--ink); min-width:0; width:100%; font:13px/1.4 'Segoe UI','Microsoft YaHei',sans-serif; }
.call-search:focus-within { outline:2px solid var(--focus); }
.call-search input:focus-visible { outline:none; }
.call-list { min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:1px 5px 2px; }
.call-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
.call-card { display:flex; flex-direction:column; min-width:0; min-height:187px; border:1px solid var(--border); border-radius:14px; background:var(--card); padding:0 16px 6px; }
.call-grid-image .call-card:nth-child(n+4) { min-height:207px; }
.call-card.current { background:var(--control); }
.call-picker .call-card-pick { display:flex; align-items:stretch; flex-direction:column; justify-content:flex-start; width:calc(100% + 30px); margin-inline:-15px; padding:16px 15px 10px; flex:1; text-align:left; white-space:normal; border-radius:12px 12px 0 0; }
.call-picker .call-card-pick:hover:not(:disabled) { background:color-mix(in srgb,var(--ink) 4%,transparent); }
.call-card-title { min-width:0; align-items:flex-start; gap:12px; }
.call-card-title img,.call-card-title svg { width:24px; height:24px; flex:none; object-fit:contain; margin-top:2px; }
.call-card-title img.openai { filter:grayscale(1) brightness(0) invert(1); }
.light .call-card-title img.openai { filter:grayscale(1) brightness(0); }
.call-brand.agnes { border-radius:50%; background:#080808; color:white; padding:3px; }
.call-card-title strong,.call-card-title small { display:block; overflow-wrap:anywhere; }
.call-card-title strong { font-size:14px; font-weight:700; }
.call-card-title small { color:var(--quiet); font-size:12px; margin-top:4px; }
.call-card-description { display:block; margin-top:4px; font-size:13px; line-height:1.5; color:var(--quiet); white-space:pre-wrap; overflow-wrap:anywhere; }
.call-card-actions { justify-content:flex-end; gap:0; border-top:1px solid var(--border); padding-top:5px; }
.call-card-actions .icon-button { width:25px; }
.call-card-current { margin-inline-end:auto; text-wrap:balance; gap:3px; font-size:11px; color:var(--quiet); }
.call-card-current svg { width:13px; height:13px; }
.call-card-actions svg { width:14px; height:14px; }
.call-picker .call-add { width:100%; min-height:48px; border:1px dashed var(--border); border-radius:14px; margin-top:12px; color:var(--quiet); font-size:13px; }
.call-empty { padding:35px 10px; text-align:center; color:var(--quiet); }
.call-error { padding:8px 0; color:var(--error); overflow-wrap:anywhere; }
.call-restore { padding:10px 2px 0; color:var(--quiet); font-size:12px; }
.call-restore summary { width:max-content; cursor:pointer; }
.call-picker-footer { justify-content:flex-end; gap:8px; margin-top:14px; }
.call-picker-footer > span { margin-inline-end:auto; color:var(--quiet); font-size:12px; }
.call-picker .cancel-button { min-height:32px; padding:0 13px; border-color:var(--border); background:var(--input); }
@media (max-width:760px) { .call-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } .call-grid-image .call-card:nth-child(n+4) { min-height:187px; } }
@media (max-width:490px) { .call-picker-shell { padding:12px; } .call-picker-head { flex-wrap:wrap; gap:3px 8px; } .call-head-actions { width:100%; justify-content:flex-end; } .call-grid { grid-template-columns:minmax(0,1fr); } }
</style>
