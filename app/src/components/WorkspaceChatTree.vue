<script setup>
import {computed,ref,nextTick} from 'vue'
const props=defineProps({current:Object,archives:Array,disabled:Boolean})
const emit=defineEmits(['select','create'])
const open=ref(false), trigger=ref(null),panel=ref(null)
const rows=computed(()=>{
  const list=[...props.archives,props.current].sort((a,b)=>a.created-b.created)
  const seen=new Set(), result=[]
  function visit(row,depth){
    if(seen.has(row.id))return
    seen.add(row.id);result.push({...row,depth})
    for(const child of list)if(child.parent===row.id)visit(child,depth+1)
  }
  for(const row of list)if(!row.parent)visit(row,0)
  for(const row of list)visit(row,0)
  return result
})
function close(){open.value=false;trigger.value?.focus()}
function choose(id){close();if(id)emit('select',id);else emit('create')}
async function toggle(){open.value=!open.value;await nextTick();panel.value?.querySelector('[aria-current]')?.focus()}
</script>
<template>
 <div class="tree" @keydown.esc.stop.prevent="close" @focusout="e=>{if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))open=false}">
  <button ref="trigger" class="capsule" type="button" :disabled="disabled" :aria-expanded="open" aria-label="切换工作区会话" @click="toggle">
   <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8v8m0-4c8 0 12 0 12-4"/><circle cx="6" cy="5" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="6" cy="19" r="3"/></svg>
   <b>{{ current.title }}</b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
  </button>
  <template v-if="open">
   <div class="cover" @pointerdown.prevent.stop="close"></div>
   <div ref="panel" class="choices" role="group" aria-label="会话树">
    <button type="button" @click="choose()">＋ 新建会话</button>
    <button v-for="row in rows" :key="row.id" type="button" :aria-current="row.id===current.id?'true':undefined" :style="{paddingLeft:(12+Math.min(5,row.depth)*14)+'px'}" :title="row.title" @click="choose(row.id)"><i v-if="row.depth">↳</i><b>{{row.title}}</b><i v-if="row.id===current.id">✓</i></button>
   </div>
  </template>
 </div>
</template>
<style scoped>
.tree{position:relative;min-width:0;max-width:65%;color:var(--tx);z-index:5}
.tree button{display:flex;align-items:center;gap:8px;padding:0 12px;min-height:36px;border:0;background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer;text-align:left;border-radius:9px;width:100%}
.tree .capsule{border-radius:22px;background:color-mix(in srgb,currentColor 8%,transparent);min-height:32px}
.tree b{font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}.tree i{font-style:normal}
.tree button:hover{background:color-mix(in srgb,currentColor 13%,transparent)}.tree button:focus-visible{outline:2px solid #659bff;outline-offset:-2px}
.tree svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;flex:none}
.cover{position:fixed;inset:0}.choices{position:absolute;top:calc(100% + 6px);left:0;background:#24272e;color:#f3f5fa;padding:6px;border-radius:15px;box-shadow:0 10px 30px #0003;width:min(288px,75vw);max-height:45vh;overflow:auto}
:global(.light) .choices{background:#fff;color:#182030}
</style>
