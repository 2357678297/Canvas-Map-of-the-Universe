<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { MAX_ROUTE_CANDIDATES } from '../../shared/desktop-model-config.js'
import { filterModels, groupedModels, updateMatches } from '../utils/desktopRouteEditor.js'
import Icon from './DesktopSettingsIcon.vue'

const props = defineProps({ mode:String, models:Map, selection:Object, anchor:Object })
const emit = defineEmits(['apply', 'close'])
const single = props.mode === 'default'
const adding = props.mode === 'backup'
const title = single ? '选择默认模型' : adding ? '选择备用模型' : '管理候选模型'
const titleId = useId()
const dialog = ref(null), search = ref(null), list = ref(null)
const query = ref(''), channel = ref(''), group = ref(''), selectedOnly = ref(false)
const folded = ref(new Set())
const chosen = ref(adding ? [] : props.selection.candidates.slice())
const selected = computed(() => new Set(chosen.value))
const queued = new Set(props.selection.backups)
const candidates = new Set(props.selection.candidates)
const rows = computed(() => {
  const options = [...props.models.values()].filter(row => !adding || row.source === 'custom')
  // Present configured groups first without changing the saved priority or hiding unconfigured models.
  const configured = [props.selection.primary, ...props.selection.backups, ...candidates]
  const priority = new Map()
  for (const key of configured) {
    const groupId = props.models.get(key)?.groupId
    if (groupId && !priority.has(groupId)) priority.set(groupId, priority.size)
  }
  return options.sort((a,b) => (priority.get(a.groupId) ?? priority.size) - (priority.get(b.groupId) ?? priority.size))
})
const filters = computed(() => groupedModels(rows.value))
const groups = computed(() => filters.value.filter(c => !channel.value || channel.value === c.id)
  .flatMap(c => c.groups.map(g => ({ id:g.id, name:channel.value || c.name === g.name ? g.name : `${c.name} · ${g.name}` }))))
const matches = computed(() => filterModels(rows.value, query.value, channel.value, group.value, selectedOnly.value ? selected.value : null))
const sections = computed(() => groupedModels(matches.value))
const total = computed(() => adding ? new Set([...candidates, ...chosen.value]).size : chosen.value.length)
const excess = computed(() => total.value > MAX_ROUTE_CANDIDATES)
const removingDefault = computed(() => !adding && props.selection.primary && !selected.value.has(props.selection.primary))
const removedBackups = computed(() => adding ? 0 : props.selection.backups.filter(key => !selected.value.has(key)).length)
const message = computed(() => {
  if (excess.value) return `候选上限为 ${MAX_ROUTE_CANDIDATES} 个，请减少 ${total.value - MAX_ROUTE_CANDIDATES} 个。`
  if (adding) return total.value > candidates.size ? `将同时加入 ${total.value - candidates.size} 个候选模型` : ''
  if (!chosen.value.length) return '保存后，此功能将没有可用模型。'
  return [removingDefault.value && '首个候选将成为默认模型', removedBackups.value && `移除 ${removedBackups.value} 个备用`].filter(Boolean).join('，')
})
function blocked(row) {
  if (adding) return row.key === props.selection.primary || queued.has(row.key)
  return single && !candidates.has(row.key) && candidates.size >= MAX_ROUTE_CANDIDATES
}
function pick(row) {
  if (blocked(row)) return
  if (single) return emit('apply', [row.key])
  chosen.value = updateMatches(chosen.value, [row], 'invert')
}
function bulk(action) { chosen.value = updateMatches(chosen.value, matches.value, action) }
function toggle(id) {
  if (folded.value.has(id)) folded.value.delete(id)
  else folded.value.add(id)
}
function onKeys(event) {
  if (event.isComposing || event.target.tagName === 'SELECT') return
  const fromSearch = event.target === search.value
  if (event.key === 'Enter' && fromSearch) {
    event.preventDefault()
    if (single) list.value?.querySelector('.model-choice:not(:disabled)')?.click()
    return
  }
  const inList = list.value.contains(event.target)
  if (!fromSearch && !inList) return
  if (!['ArrowUp','ArrowDown'].includes(event.key) && !(inList && ['Home','End'].includes(event.key))) return
  event.preventDefault()
  const items = [...list.value.querySelectorAll(fromSearch ? '.model-choice:not(:disabled)' : 'button:not(:disabled)')]
  const index = items.indexOf(event.target)
  const dest = event.key === 'Home' ? 0 : event.key === 'End' ? items.length-1
    : event.key === 'ArrowDown' ? index+1 : fromSearch ? items.length-1 : index-1
  const next = items[dest] || search.value
  next.focus()
}
watch([query,channel,group,selectedOnly], () => {
  folded.value.clear()
  if (list.value) list.value.scrollTop = 0
})
function place() {
  if (!single || !props.anchor?.isConnected) return
  const rect = props.anchor.getBoundingClientRect(), pad = 12
  const below = innerHeight - rect.bottom - pad - 6, above = rect.top - pad - 6
  const up = below < 280 && above > below
  const height = Math.min(416, innerHeight - 2*pad, Math.max(180, up ? above : below))
  const width = Math.min(rect.width, innerWidth - 2*pad)
  Object.assign(dialog.value.style, {
    width:`${width}px`, height:`${height}px`,
    left:`${Math.max(pad,Math.min(rect.left,innerWidth-width-pad))}px`,
    top:`${Math.max(pad, Math.min(up ? rect.top-height-6 : rect.bottom+6, innerHeight-height-pad))}px`,
  })
}
onMounted(async () => {
  place()
  dialog.value.showModal()
  window.addEventListener('resize', place)
  await nextTick()
  search.value?.focus({preventScroll:true})
  if (single) list.value?.querySelector('[aria-checked=true]')?.scrollIntoView({block:'nearest'})
})
onBeforeUnmount(() => {
  window.removeEventListener('resize',place)
  dialog.value?.close()
  props.anchor?.focus({preventScroll:true})
})
</script>

<template>
  <dialog ref="dialog" class="route-picker" :class="{ dropdown:single }" :aria-label="single ? title : undefined"
    :aria-labelledby="single ? undefined : titleId" @cancel.prevent.stop="emit('close')" @click.self="emit('close')" @keydown.stop="onKeys">
    <div class="picker-layout">
      <header v-if="!single">
        <h3 :id="titleId">{{ title }}</h3>
        <button type="button" class="icon-btn" aria-label="关闭选择器" @click="emit('close')"><Icon name="close" /></button>
      </header>
      <div class="filters">
        <div class="search-field">
          <Icon name="search" />
          <input ref="search" v-model="query" autofocus type="text" autocomplete="off" spellcheck="false" aria-label="搜索模型" placeholder="搜索模型名称、渠道或 Key 分组" />
          <button v-if="query" type="button" class="icon-btn" aria-label="清空搜索" @click="query='';search.focus()"><Icon name="close" /></button>
        </div>
        <div v-if="!single" class="filter-row">
          <select v-model="channel" aria-label="筛选渠道" @change="group=''">
            <option value="">全部渠道</option><option v-for="c in filters" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <select v-model="group" aria-label="筛选 Key 分组">
            <option value="">全部分组</option><option v-for="g in groups" :key="g.id" :value="g.id">{{ g.name }}</option>
          </select>
          <label><input type="checkbox" v-model="selectedOnly" />仅看已选</label>
        </div>
        <div v-if="!single && !adding" class="batch">
          <span>匹配 {{ matches.length }} 项</span>
          <button v-for="[id,label] in [['all','全选'],['invert','反选'],['clear','清空']]" :key="id" type="button" :title="label+'当前筛选结果'" :disabled="!matches.length" @click="bulk(id)">{{ label }}</button>
        </div>
        <p v-if="single && candidates.size >= MAX_ROUTE_CANDIDATES && rows.length > candidates.size" class="hint">候选已满。要选其他模型，请先移除一个候选。</p>
      </div>
      <!-- One Tab stop for the catalogue. Arrow keys also reach the collapsible headers. -->
      <div ref="list" class="model-list" :aria-label="title+'，方向键浏览，Tab 跳过列表'" role="group">
        <p v-if="!matches.length" class="empty">{{ selectedOnly ? '当前筛选下没有已选模型' : '未找到匹配模型' }}</p>
        <section v-for="(c,index) in sections" :key="c.id">
          <button type="button" class="channel-head" :tabindex="index===0 ? 0 : -1" :title="c.name" :aria-expanded="!folded.has('c:'+c.id)" @click="toggle('c:'+c.id)">
            <Icon name="chevron" /><strong>{{ c.name }}</strong><small>{{ c.count }}</small>
          </button>
          <template v-if="!folded.has('c:'+c.id)">
            <div v-for="g in c.groups" :key="g.id" class="model-group">
              <button v-if="g.name !== c.name || c.groups.length > 1" type="button" class="group-head" tabindex="-1" :title="c.name+' · '+g.name" :aria-expanded="!folded.has('g:'+g.id)" @click="toggle('g:'+g.id)">
                <Icon name="chevron" /><span>{{ g.name }}</span><small>{{ g.rows.length }}</small>
              </button>
              <template v-if="!folded.has('g:'+g.id)">
                <button v-for="row in g.rows" :key="row.key" type="button" class="model-choice" tabindex="-1" :data-key="row.key" :title="row.full"
                  :role="single ? 'radio' : 'checkbox'" :aria-checked="single ? row.key===selection.primary : selected.has(row.key)" :disabled="blocked(row)" @click="pick(row)">
                  <i aria-hidden="true"><Icon v-if="single ? row.key===selection.primary : selected.has(row.key)" name="check" /></i>
                  <span>{{ row.name }}</span>
                  <small v-if="row.key===selection.primary && !single">默认模型</small>
                  <small v-else-if="queued.has(row.key)">{{ adding ? '已在队列' : '备用' }}</small>
                  <small v-else-if="single && !candidates.has(row.key)">加入候选</small>
                </button>
              </template>
            </div>
          </template>
        </section>
      </div>
      <footer v-if="!single">
        <div aria-live="polite"><strong>已选择 {{ chosen.length }} 项</strong><small v-if="message" :class="{error:excess}">{{ message }}</small></div>
        <button type="button" @click="emit('close')">取消</button>
        <button type="button" class="primary" :disabled="excess || (adding && !chosen.length)" @click="emit('apply', chosen)">{{ adding ? '确认添加' : '确认选择' }}</button>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
.route-picker{--gutter:22px;box-sizing:border-box;position:fixed;inset:0;margin:auto;width:min(660px,calc(100vw - 32px));height:min(695px,calc(100dvh - 54px));max-width:none;max-height:none;padding:0;overflow:hidden;color:var(--ink);background:var(--panel);border:1px solid var(--line-soft);border-radius:22px;box-shadow:var(--wb-float-shadow,0 18px 68px #0005);font:inherit;font-size:14px;color-scheme:inherit}
.route-picker::backdrop{background:var(--wb-scrim,#0006)}
/* Keep the settings sheet opaque. Only the transient picker uses the selected glass material. */
@supports (backdrop-filter:blur(2px)){
  @media (prefers-reduced-transparency:no-preference) and (forced-colors:none){
    html.theme-glass:not([data-studio-glass-level="实色"]) .route-picker{
      --picker-tint:color-mix(in srgb,var(--panel) calc(100% * var(--studio-reading-glass-mask,.84)),transparent);
      --heading-fill:linear-gradient(var(--picker-tint),var(--picker-tint)),linear-gradient(var(--wb-scrim),var(--wb-scrim)),var(--bg);
      background:var(--picker-tint);
      backdrop-filter:blur(var(--studio-glass-blur,20px)) saturate(1.12);
      --muted:color-mix(in srgb,var(--ink) 82%,var(--panel));
    }
  }
}
.route-picker.dropdown{--gutter:12px;inset:auto;margin:0;border-radius:14px;border-color:var(--line);height:400px}
.dropdown::backdrop{background:transparent}
.picker-layout{height:100%;display:flex;flex-direction:column;min-height:0}
header,footer,.filter-row,.batch,.search-field,button,label{display:flex;align-items:center;gap:10px}
header,footer{flex:none;padding:14px var(--gutter)}
header{justify-content:space-between;padding-right:14px}
h3,p{margin:0}h3{font-size:17px;font-weight:620}
button,select,input{font:inherit;color:inherit;min-width:0}
button,select,.search-field{border-radius:var(--r-sm);background:none;border:1px solid transparent;min-height:34px;box-sizing:border-box;padding:0 12px}
button,label,select,input[type=checkbox]{cursor:pointer}button{justify-content:center;text-align:left}
button:hover:not(:disabled){background:var(--field-hover)}button:disabled{color:var(--muted);cursor:default}
button:focus-visible,select:focus-visible,label:has(:focus-visible){outline:2px solid var(--accent);outline-offset:-2px}
button.icon-btn{width:34px;padding:0;color:var(--muted);border-radius:50%}
.filters{flex:none;display:grid;gap:12px;padding:0 var(--gutter) 14px;border-bottom:1px solid var(--line-soft)}
.dropdown .filters{padding-block:10px}
.search-field,select{background:var(--field);border-color:var(--line);min-width:0}
.search-field{height:42px;color:var(--muted);padding-right:4px;border-radius:12px}
.search-field:focus-within{border-color:transparent;outline:2px solid var(--accent);outline-offset:-2px}
.route-picker .search-field input:focus-visible{outline:none!important;box-shadow:none!important}
.search-field input{flex:1;background:none;border:0;outline:none;color:var(--ink);padding:0;height:100%;width:100%}
.search-field input::placeholder{color:var(--placeholder)}
.filter-row{font-size:13px;gap:12px}
.filter-row select{flex:1 1 0;padding:0 8px;text-overflow:ellipsis}
.filter-row label{gap:7px;min-height:32px;white-space:nowrap;border-radius:6px;padding:0 4px}
.filter-row input{width:16px;height:16px;accent-color:var(--primary);margin:0}
.batch{gap:2px;font-size:13px;margin-block:-4px -6px}
.batch span,.hint{margin-right:auto;color:var(--muted);font-size:12px}
.batch button{min-height:30px;padding-inline:10px;color:var(--accent)}.batch button:disabled{color:var(--muted)}
.model-list{min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;padding:8px calc(var(--gutter) - 8px);scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.model-list button{width:100%;justify-content:flex-start;padding:0 10px;gap:10px}
.model-list section+section{border-top:1px solid var(--line-soft);margin-top:8px;padding-top:8px}
.model-list button[aria-expanded] svg{width:15px;height:15px;color:var(--muted)}
.model-list button[aria-expanded=false] svg{transform:rotate(-90deg)}
.model-list{scroll-padding-top:68px}
.model-list .channel-head,.model-list .group-head{position:sticky;z-index:1;top:-8px;background:var(--heading-fill,var(--panel));border-radius:0}
.dropdown .model-list button[aria-expanded]{background:var(--panel)}
.model-list .channel-head{z-index:2}
.model-list .group-head{top:26px;font-size:13px;color:var(--muted);padding-left:26px}
.model-list .model-choice{padding-left:49px;min-height:38px;font-size:13px}
.model-list button :is(span,strong){flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.model-list small{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.model-choice i{display:grid;place-items:center;width:16px;height:16px;box-sizing:border-box;border:1px solid var(--muted);border-radius:5px}
.model-choice i svg{width:14px;height:14px;stroke-width:2.5}
.model-choice[aria-checked=true] i{background:var(--primary);border-color:var(--primary);color:var(--on-primary)}
.dropdown .model-choice i{background:transparent;border-color:transparent;color:var(--accent)}
.dropdown .model-choice[aria-checked=true]{background:var(--active)}
.model-choice:disabled i{opacity:.35}
.empty{text-align:center;color:var(--muted);padding:38px 10px}
footer{border-top:1px solid var(--line-soft);gap:8px;font-size:13px}
footer>div{flex:1;min-width:0}footer small{display:block;color:var(--muted);font-size:12px;margin-top:2px}footer .error{color:var(--danger)}
footer button{flex-shrink:0;min-height:36px;padding:0 16px}
.primary{color:var(--on-primary);background:var(--primary)}.primary:hover:not(:disabled){background:var(--wb-action-hover,var(--primary))}.primary:disabled{background:var(--field-hover)}
@media(max-width:540px){.route-picker{--gutter:14px}.filter-row{flex-wrap:wrap;gap:6px}.filter-row select{flex-basis:38%}.model-list .model-choice{padding-left:28px}.model-list .group-head{padding-left:14px}footer button{padding-inline:10px}}
@media(max-height:560px){.route-picker{height:calc(100dvh - 16px)}header,footer{padding-block:6px}.filters{gap:5px;padding-bottom:6px}.search-field{height:34px}}
</style>
