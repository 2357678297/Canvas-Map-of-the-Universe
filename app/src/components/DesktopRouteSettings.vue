<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { desktopFeatureLabels, MAX_ROUTE_CANDIDATES, MAX_ROUTE_RETRIES, supportsRouteFallback } from '../../shared/desktop-model-config.js'
import { moveBackup, reconcileSelection, routeModels, routePayload, routeSelection } from '../utils/desktopRouteEditor.js'
import Icon from './DesktopSettingsIcon.vue'
import DesktopRoutePicker from './DesktopRoutePicker.vue'

const props = defineProps({ state:Object, platformModels:Array, busy:Boolean, persist:Function })
const drafts = defineModel('drafts', { required:true })
const feature = defineModel('feature', { required:true })
const models = computed(() => routeModels(props.state, props.platformModels, feature.value))
const saved = computed(() => props.state.routes[feature.value])
const initial = computed(() => routeSelection(saved.value, models.value, feature.value))
const current = computed(() => {
  const draft = drafts.value[feature.value]
  return draft ? reconcileSelection(draft, models.value, feature.value) : initial.value
})
const primary = computed(() => models.value.get(current.value.primary))
const backups = computed(() => current.value.backups.map(key => models.value.get(key)))
const canFallback = computed(() => supportsRouteFallback(feature.value) && primary.value?.source === 'custom')
const canAdd = computed(() => {
  const active = new Set([current.value.primary, ...current.value.backups])
  return canFallback.value && [...models.value.values()].some(row => row.source === 'custom' && !active.has(row.key))
})
const missing = computed(() => (saved.value?.candidates.length || 0) - (saved.value ? initial.value.candidates.length : 0))
const tooMany = computed(() => current.value.candidates.length > MAX_ROUTE_CANDIDATES)
const picker = shallowRef(null), content = ref(null), queue = ref(null), add = ref(null)
const failure = ref(''), notice = ref(''), saving = ref(false)
const locked = computed(() => props.busy || saving.value)
const drag = ref(null)

function open(mode, event) {
  if (!locked.value) picker.value = { mode, anchor:event.currentTarget }
}
function update(values) {
  const next = reconcileSelection({ ...current.value, ...values }, models.value, feature.value)
  const all = { ...drafts.value }
  if (JSON.stringify(next) === JSON.stringify(initial.value)) delete all[feature.value]
  else all[feature.value] = next
  drafts.value = all
  failure.value = notice.value = ''
}
function apply(keys) {
  const mode = picker.value.mode
  picker.value = null
  if (mode === 'candidates') return update({ candidates:keys })
  const candidates = [...new Set([...current.value.candidates,...keys])]
  if (mode === 'default') update({ candidates, primary:keys[0] })
  else update({ candidates, backups:[...current.value.backups,...keys] })
}
async function save() {
  if (locked.value || tooMany.value || picker.value || !models.value.size) return
  if (missing.value && !window.confirm(`当前有 ${missing.value} 个模型不可用，保存后将从此功能的候选中移除。继续保存？`)) return
  const id = feature.value
  saving.value = true
  failure.value = notice.value = ''
  try {
    await props.persist(id, routePayload(current.value, models.value))
    const all = { ...drafts.value }
    delete all[id]
    drafts.value = all
    notice.value = '路由已保存。'
  } catch (err) { failure.value = err.message || '保存失败，请重试。' }
  finally { saving.value = false }
}
watch(feature, () => {
  failure.value = notice.value = ''
  cancelDrag()
  if (content.value) content.value.scrollTop = 0
})
function move(from, to) {
  if (locked.value) return
  const keys = moveBackup(current.value.backups, from, to)
  if (keys === current.value.backups) return
  update({ backups:keys })
  nextTick(() => queue.value?.children[to]?.scrollIntoView({block:'nearest'}))
}
function remove(index) {
  update({ backups:current.value.backups.filter((_,i) => i !== index) })
  nextTick(() => (queue.value?.children[Math.min(index,backups.value.length-1)]?.querySelector('.remove') || add.value)?.focus({preventScroll:true}))
}
function startDrag(event, index) {
  if (event.button !== 0 || !event.isPrimary || locked.value || backups.value.length < 2) return
  event.currentTarget.setPointerCapture(event.pointerId)
  drag.value = { from:index, to:index, pointer:event.pointerId }
  window.addEventListener('blur', cancelDrag)
}
function dragOver(event) {
  const state = drag.value
  if (!state || event.pointerId !== state.pointer) return
  const box = queue.value.getBoundingClientRect()
  if (event.clientY < box.top+15) queue.value.scrollTop -= 14
  else if (event.clientY > box.bottom-15) queue.value.scrollTop += 14
  const rows = queue.value.children
  const first = rows[0].getBoundingClientRect()
  state.to = Math.max(0,Math.min(rows.length-1, Math.floor((event.clientY-first.top)/first.height)))
}
function cancelDrag() {
  drag.value = null
  window.removeEventListener('blur', cancelDrag)
}
function drop(event) {
  if (drag.value?.pointer !== event.pointerId) return
  const {from,to} = drag.value
  cancelDrag()
  move(from,to)
}
onBeforeUnmount(cancelDrag)
</script>

<template>
  <form class="route-editor" aria-label="功能路由" @submit.prevent="save">
    <header class="route-top">
      <div class="line">
        <h3>功能路由</h3>
        <span v-if="notice" class="success" role="status">{{ notice }}</span>
        <span v-else-if="drafts[feature]" class="muted">尚未保存</span>
        <button type="submit" class="primary" :disabled="locked || tooMany || !models.size">{{ saving ? '保存中…' : '保存路由' }}</button>
      </div>
      <p v-if="failure" class="error" role="alert">{{ failure }}</p>
      <div class="feature-strip" role="radiogroup" aria-label="选择功能">
        <label v-for="(label,id) in desktopFeatureLabels" :key="id" :class="{ on:feature===id, dirty:drafts[id] }" :title="drafts[id]?label+' · 尚未保存':label">
          <input v-model="feature" type="radio" name="route-feature" :value="id" :disabled="locked" />{{ label }}
        </label>
      </div>
    </header>
    <div ref="content" class="route-content">
      <section aria-label="默认模型设置">
        <div class="line">
          <h4>默认模型</h4>
          <button v-if="current.candidates.length && current.primary!==current.candidates[0]" type="button" class="link" :disabled="locked" @click="update({primary:current.candidates[0]})">恢复首个候选</button>
        </div>
        <button type="button" class="select-default" :aria-label="'选择默认模型，'+(primary?.full || '未选择')" aria-haspopup="dialog" :aria-expanded="picker?.mode==='default'" :title="primary?.full" :disabled="locked || !models.size" @click="open('default',$event)">
          <template v-if="primary"><Icon name="model"/><strong>{{ primary.name }}</strong><span>{{ primary.origin }}</span></template>
          <strong v-else class="muted">{{ models.size ? '选择默认模型' : '请先在「渠道」添加支持此功能的模型' }}</strong>
          <Icon name="chevron"/>
        </button>
      </section>
      <section v-if="canFallback" class="backups" aria-label="备用模型">
        <div class="line">
          <h4>备用模型</h4><span class="count">{{ backups.length }}<template v-if="backups.length > MAX_ROUTE_RETRIES"> · 仅前 {{ MAX_ROUTE_RETRIES }} 项参与回退</template></span>
          <button v-if="backups.length" type="button" class="subtle" :disabled="locked" @click="update({backups:[]})">清空备用</button>
          <button ref="add" type="button" class="action" :disabled="locked || !canAdd" aria-haspopup="dialog" @click="open('backup',$event)"><Icon name="plus"/>添加备用模型</button>
        </div>
        <ol v-if="backups.length" ref="queue" class="queue" aria-label="回退优先级">
          <li v-for="(row,i) in backups" :key="row.key" class="backup-row" :data-key="row.key"
            :class="{ dragging:drag?.from===i, before:drag?.to===i && drag.from>i, after:drag?.to===i && drag.from<i }">
            <span class="grip" title="拖动调整优先级" aria-hidden="true" @pointerdown.prevent="startDrag($event,i)" @pointermove="dragOver" @pointerup="drop" @pointercancel="cancelDrag" @lostpointercapture="cancelDrag">
              <svg viewBox="0 0 16 20" width="16" height="20"><path d="M5 5h.1M11 5h.1M5 10h.1M11 10h.1M5 15h.1M11 15h.1" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>
            </span>
            <span class="rank">{{ String(i+1).padStart(2,'0') }}</span>
            <strong :title="row.full">{{ row.name }}</strong><span class="origin" :title="row.origin">{{ row.origin }}</span>
            <div class="controls">
              <button type="button" title="上移" :aria-label="`上移 ${row.name}`" :disabled="locked || !i" @click="move(i,i-1)"><Icon name="chevron" class="up"/></button>
              <button type="button" title="下移" :aria-label="`下移 ${row.name}`" :disabled="locked || i===backups.length-1" @click="move(i,i+1)"><Icon name="chevron"/></button>
              <button type="button" class="remove" title="移出备用队列" :aria-label="`移出备用队列 ${row.name}`" :disabled="locked" @click="remove(i)"><Icon name="close"/></button>
            </div>
          </li>
        </ol>
        <p v-else class="empty">{{ canAdd ? '未添加备用模型，仅使用默认模型。' : '没有其他支持此功能的自有模型。' }}</p>
        <p v-if="backups.length" class="hint">模型不存在、限流、连接失败或上游暂时不可用（如 502）时，按顺序最多回退 {{ MAX_ROUTE_RETRIES }} 次。开始输出后不切换。跨渠道回退会发送本次对话和附件。</p>
      </section>
      <p v-else-if="supportsRouteFallback(feature) && primary" class="hint">平台积分模型不参与自有渠道回退。</p>
      <section class="candidates" aria-label="候选模型">
        <div class="line">
          <h4>候选模型</h4><span class="count">{{ current.candidates.length }} / {{ models.size }}</span>
          <button type="button" class="action" aria-haspopup="dialog" :disabled="locked || !models.size" @click="open('candidates',$event)">管理候选模型</button>
        </div>
        <p v-if="tooMany" class="error" role="alert">每个功能最多保存 {{ MAX_ROUTE_CANDIDATES }} 个候选模型，请在管理中缩小范围。</p>
        <p v-else-if="missing" class="error">有 {{ missing }} 个已配置模型当前不可用，保存将移除这些模型。</p>
        <p v-else-if="!current.candidates.length && models.size" class="hint">未选择候选模型，保存后此功能将停用。</p>
      </section>
    </div>
    <DesktopRoutePicker v-if="picker" :mode="picker.mode" :anchor="picker.anchor" :models="models" :selection="current" @apply="apply" @close="picker=null" />
  </form>
</template>

<style scoped>
.route-editor{--gutter:clamp(20px,2.4vw,36px);flex:1;min-height:0;min-width:0;display:flex;flex-direction:column;container-type:inline-size;color:var(--ink);font:inherit}
.route-top{flex:none;padding:22px var(--gutter) 0}
.line,.controls,.feature-strip,.select-default,button{display:flex;align-items:center}
.line{gap:10px;min-height:34px}
.line>:last-child:is(.action,.primary,.link),.line .subtle{margin-left:auto}
.line .subtle+.action{margin-left:0}
h3,h4,p,ol{margin:0}
h3{font-size:19px;font-weight:640;letter-spacing:.02em}h4{font-size:15px;font-weight:600}
p,.line span,.rank,.origin,.select-default span{color:var(--muted);font-size:13px;line-height:1.6}
.line .success{color:var(--success)}.error{color:var(--danger);overflow-wrap:anywhere;margin-top:8px}
.rank,.count{font-variant-numeric:tabular-nums}
button{font:inherit;font-size:13px;border-radius:var(--r-sm);border:0;justify-content:center;gap:6px;cursor:pointer;min-height:34px;background:transparent;color:inherit;padding:0 12px;white-space:nowrap}
button:focus-visible,.feature-strip label:has(:focus-visible){outline:2px solid var(--accent);outline-offset:-2px}
button:hover:not(:disabled){background:var(--field-hover)}button:disabled{opacity:.48;cursor:default}
button svg{flex:none;width:16px;height:16px}
.primary{min-height:36px;color:var(--on-primary);background:var(--primary);font-weight:550;padding-inline:20px}
.primary:hover:not(:disabled){background:var(--wb-action-hover,var(--primary))}
.action{background:color-mix(in srgb,var(--ink) 7%,transparent)}.action:hover:not(:disabled){background:color-mix(in srgb,var(--ink) 12%,transparent)}
.subtle,.link{color:var(--muted);padding:0 6px;font-size:12px}
.feature-strip{flex-wrap:wrap;gap:4px;margin-top:20px;padding-bottom:14px;border-bottom:1px solid var(--line-soft)}
.feature-strip label{cursor:pointer;position:relative;color:var(--muted);font-size:13px;line-height:34px;padding:0 13px;border-radius:20px;white-space:nowrap}
.feature-strip input{position:absolute;opacity:0;width:1px;height:1px}
.feature-strip label:hover{background:var(--field-hover);color:var(--ink)}
.feature-strip .on{background:var(--active);color:var(--accent);font-weight:600}
.feature-strip .dirty::after{content:'';position:absolute;right:4px;top:7px;width:5px;height:5px;border-radius:50%;background:var(--accent)}
.route-content{min-height:0;overflow:auto;overscroll-behavior:contain;padding:22px var(--gutter) 32px}
.route-content section+section{margin-top:28px}
.select-default{padding:0 16px;gap:12px;box-sizing:border-box;width:100%;height:52px;margin-top:8px;text-align:left;border:1px solid var(--line);background:var(--field);border-radius:var(--r-md)}
.select-default svg{color:var(--muted)}.select-default svg:first-child{width:19px;height:19px;color:var(--accent)}
.select-default strong,.select-default span,.backup-row strong,.origin{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.select-default strong{flex:1;font-weight:550;font-size:14px}.select-default span{max-width:42%}.muted{color:var(--muted)}
.queue{padding:0;margin:10px 0 0;list-style:none;max-height:min(330px,38dvh);overflow:auto;overscroll-behavior:contain}
.backup-row{position:relative;display:grid;grid-template-columns:30px 34px minmax(0,1fr) minmax(120px,28%) auto;gap:8px;align-items:center;min-height:46px;border-bottom:1px solid var(--line-soft);box-sizing:border-box}
.backup-row:hover{background:color-mix(in srgb,var(--ink) 3%,transparent)}
.backup-row strong{font-size:14px;font-weight:500}
.grip{display:grid;place-items:center;cursor:grab;color:var(--muted);touch-action:none;user-select:none;align-self:stretch}
.grip:active{cursor:grabbing}.dragging{background:var(--active)}.before{box-shadow:inset 0 2px var(--accent)}.after{box-shadow:inset 0 -2px var(--accent)}
.controls{gap:3px}.controls button{min-height:32px;width:32px;padding:0;color:var(--muted)}.controls .remove:hover{color:var(--danger)}.up{transform:rotate(180deg)}
.hint,.empty{margin-top:12px;font-size:12px}
.route-content .candidates{border-top:1px solid var(--line-soft);margin-top:26px;padding-top:20px}
@container(max-width:740px){.feature-strip{margin-top:10px;gap:2px}.feature-strip label{padding-inline:10px;font-size:12px;line-height:30px}.backup-row{grid-template-columns:26px 22px minmax(0,1fr) auto;gap:0 6px;min-height:58px}.backup-row strong{align-self:end}.origin{grid-column:3;align-self:start;font-size:12px}.rank,.grip,.controls{grid-row:1/3}.controls{grid-column:4}.select-default{gap:8px}.controls{gap:0}}
@container(max-width:480px){.route-top,.route-content{padding-inline:12px}.route-top{padding-top:10px}.route-content{padding-top:10px}.line{flex-wrap:wrap;gap:6px}.select-default{display:grid;grid-template-columns:1fr auto;gap:0 6px;height:60px}.select-default svg:first-child{display:none}.select-default span{grid-row:2;max-width:100%}.select-default svg:last-child{grid-column:2;grid-row:1/3}.select-default strong{align-self:end}.select-default span{align-self:start}.line .subtle{display:none}.line .subtle+.action{margin-left:auto}.action,.primary{padding-inline:9px}}
</style>
