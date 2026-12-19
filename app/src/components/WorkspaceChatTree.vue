<script setup>
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue'
import DesktopSettingsIcon from './DesktopSettingsIcon.vue'

const props = defineProps({ current:Object, archives:Array, disabled:Boolean })
const emit = defineEmits(['select', 'create', 'remove'])
const open = ref(false), trigger = ref(null), panel = ref(null)
const confirmBox = ref(null), target = ref(null)
const titleId = useId()
let anchor
const rows = computed(() => {
  const list = [...props.archives, props.current].sort((a,b) => a.created-b.created)
  const seen = new Set(), result = []
  function visit(row, depth) {
    if (seen.has(row.id)) return
    seen.add(row.id)
    result.push({ id:row.id, title:row.title, depth, hasChildren:list.some(child=>child.parent===row.id) })
    for (const child of list) if (child.parent===row.id) visit(child, depth+1)
  }
  for (const row of list) if (!row.parent) visit(row, 0)
  for (const row of list) visit(row, 0)
  return result
})
function close() {
  if (target.value) return dismiss()
  open.value = false
  trigger.value?.focus()
}
function choose(id) {
  if (props.disabled || target.value) return
  close()
  if (id) emit('select', id)
  else emit('create')
}
async function toggle() {
  open.value = !open.value
  await nextTick()
  panel.value?.querySelector('[aria-current]')?.focus()
}
function placeBubble() {
  const box = confirmBox.value
  if (!box?.open || !anchor?.isConnected) return
  const button = anchor.getBoundingClientRect()
  const gap = 8, width = box.offsetWidth, height = box.offsetHeight
  const edge = panel.value.getBoundingClientRect().right
  const fitsRight = edge + width + 2*gap <= window.innerWidth
  const x = fitsRight ? edge+gap : button.right-width
  const y = fitsRight ? button.top+(button.height-height)/2 :
    button.bottom+height+gap <= window.innerHeight ? button.bottom+gap : button.top-height-gap
  box.style.left = `${Math.max(gap,Math.min(x,window.innerWidth-width-gap))}px`
  const top = Math.max(gap,Math.min(y,window.innerHeight-height-gap))
  box.style.top = `${top}px`
  box.classList.toggle('at-right', fitsRight)
  box.style.setProperty('--pointer-y', `${button.top+button.height/2-top}px`)
}
async function askRemove(row, button) {
  if (props.disabled || target.value) return
  anchor = button
  target.value = row
  await nextTick()
  if (!confirmBox.value || !anchor?.isConnected) return dismiss()
  confirmBox.value.showModal()
  placeBubble()
  window.addEventListener('resize', placeBubble)
}
function dismiss() {
  window.removeEventListener('resize', placeBubble)
  confirmBox.value?.close()
  target.value = null
  anchor?.focus({preventScroll:true})
  anchor = null
}
function confirmRemove() {
  const id = target.value?.id
  if (!id || props.disabled) return
  dismiss()
  emit('remove', id)
  nextTick(() => panel.value?.querySelector('[aria-current]')?.focus({ preventScroll:true }))
}
function leaveTree(event) {
  if (!target.value && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) open.value = false
}
onBeforeUnmount(() => window.removeEventListener('resize', placeBubble))
</script>
<template>
 <div class="tree" @keydown.esc.stop.prevent="close" @focusout="leaveTree">
  <button ref="trigger" class="capsule" type="button" :disabled="disabled" :aria-expanded="open" aria-label="切换工作区会话" @click="toggle">
   <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8v8m0-4c8 0 12 0 12-4"/><circle cx="6" cy="5" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="6" cy="19" r="3"/></svg>
   <b>{{ current.title }}</b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
  </button>
  <template v-if="open">
   <div class="cover" @pointerdown.prevent.stop="close"></div>
   <div ref="panel" class="choices" role="group" aria-label="会话树" :aria-busy="disabled">
    <button type="button" :disabled="disabled" @click="choose()">＋ 新建会话</button>
    <div v-for="row in rows" :key="row.id" class="tree-row">
      <button type="button" class="tree-choice" :aria-current="row.id===current.id?'true':undefined" :style="{paddingLeft:(12+Math.min(5,row.depth)*14)+'px'}" :title="row.title" @click="choose(row.id)">
        <i v-if="row.depth" aria-hidden="true">↳</i><b>{{ row.title }}</b><DesktopSettingsIcon v-if="row.id===current.id" name="check" />
      </button>
      <button type="button" class="tree-remove" :disabled="disabled" :aria-label="`删除会话 ${row.title}`" title="删除会话" aria-haspopup="dialog" :aria-expanded="target?.id===row.id" @click.stop="askRemove(row,$event.currentTarget)">
        <DesktopSettingsIcon name="bin" />
      </button>
    </div>
   </div>
   <dialog ref="confirmBox" class="tree-confirm" :aria-labelledby="titleId" :aria-describedby="titleId+'-detail'" @cancel.prevent="dismiss" @click.self.stop="dismiss" @keydown.stop @pointerdown.stop>
     <section v-if="target">
       <h3 :id="titleId">删除「{{ target.title }}」？</h3>
       <p :id="titleId+'-detail'">{{ rows.length===1 ? '将打开空白会话，画布不变。' : target.hasChildren ? '保留子分支和画布内容。' : '仅删除此会话，画布不变。' }}</p>
       <footer>
         <button type="button" autofocus @click="dismiss">取消</button>
         <button type="button" class="confirm-remove" :disabled="disabled" @click="confirmRemove">删除</button>
       </footer>
     </section>
   </dialog>
  </template>
 </div>
</template>
<style scoped>
.tree{position:relative;min-width:0;max-width:65%;color:var(--tx);z-index:5;--tree-surface:var(--ui-surface-raised,#24272e);--tree-ink:var(--ui-text,#f3f5fa);--tree-muted:var(--ui-muted,#b6c0cf);--tree-alert:var(--ui-danger,#ffaaa4)}
.global-assistant.light .tree{--tree-surface:var(--ui-surface-raised,#fff);--tree-ink:var(--ui-text,#182030);--tree-muted:var(--ui-muted,#536173);--tree-alert:var(--ui-danger,#b42318)}
.tree button{display:flex;align-items:center;gap:8px;padding:0 12px;min-height:36px;border:0;background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer;text-align:left;border-radius:9px;width:100%}
.tree .capsule{border-radius:22px;background:color-mix(in srgb,currentColor 8%,transparent);min-height:32px}
.tree b{font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}.tree i{font-style:normal}
.tree button:hover:not(:disabled){background:color-mix(in srgb,currentColor 10%,transparent)}.tree button:focus-visible{outline:2px solid var(--ui-focus,#659bff);outline-offset:-2px}
.tree button:disabled{cursor:wait;opacity:.6}
.tree svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;flex:none}
.cover{position:fixed;inset:0}.choices,.tree-confirm{background:var(--tree-surface);color:var(--tree-ink);border-radius:15px;box-shadow:0 8px 28px #0003}
.choices{position:absolute;top:calc(100% + 6px);left:0;padding:6px;width:min(288px,75vw);max-height:45vh;overflow:auto;overscroll-behavior:contain}
.tree-row{display:flex;gap:4px;align-items:center}
.tree-row .tree-choice{flex:1;min-width:0;padding-right:4px}
.tree-row .tree-remove{width:34px;min-height:32px;justify-content:center;padding:0;color:var(--tree-muted)}
.tree-row .tree-remove:is(:hover,:focus-visible,[aria-expanded=true]){color:var(--tree-alert);background:color-mix(in srgb,currentColor 11%,transparent)}
.tree-confirm{position:fixed;inset:auto;margin:0;padding:0;border:1px solid var(--ui-border,color-mix(in srgb,currentColor 12%,transparent));width:min(224px,calc(100vw - 20px));box-sizing:border-box;max-height:calc(100dvh - 20px);font:inherit;text-align:left;overflow:visible}
.tree-confirm::backdrop{background:transparent}
.tree-confirm.at-right::before{content:'';position:absolute;left:-5px;top:clamp(15px,var(--pointer-y),calc(100% - 15px));width:8px;height:8px;transform:translateY(-50%) rotate(45deg);background:inherit;border-left:inherit;border-bottom:inherit;pointer-events:none}
.tree-confirm section{padding:14px 16px;box-sizing:border-box;max-height:calc(100dvh - 24px);overflow:auto;overscroll-behavior:contain}
.tree-confirm h3,.tree-confirm p{margin:0;line-height:1.55;overflow-wrap:anywhere}
.tree-confirm h3{font-size:14px;font-weight:600;color:inherit}
.tree-confirm p{font-size:12px;color:var(--tree-muted);margin-top:4px}
.tree-confirm footer{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}
.tree-confirm footer button{width:auto;justify-content:center;min-width:60px;min-height:32px;background:color-mix(in srgb,currentColor 8%,transparent)}
.tree-confirm footer .confirm-remove{color:#fff;background:#bb3029}
.tree-confirm footer .confirm-remove:hover:not(:disabled){background:#a52620}
</style>
