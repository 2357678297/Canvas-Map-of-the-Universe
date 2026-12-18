<template>
  <nav class="ds-inspect-tabs" aria-label="场景管理"><button :aria-pressed="!history" @click="history=false">已存快照</button><button :aria-pressed="history" @click="history=true">本机历史</button></nav>
  <HistoryPreview v-if="history" :s="s"/>
  <template v-else>
  <p>快照保留当前{{s.dynamic?'动态场景及时间轴':'静态场景'}}，恢复时保留已拍摄的素材。所有改动随导演台保存。</p>
  <form class="ds-row" @submit.prevent="create"><input aria-label="快照名称" maxlength="40" v-model.trim="name"/><button class="ds-primary" :disabled="!name">保存快照</button></form>
  <div v-for="(entry,i) in rows" :key="entry.id" class="entry">
    <input aria-label="重命名快照" :value="entry.name" maxlength="40" @change="rename(entry,$event)"/>
    <button title="上移" aria-label="上移快照" :disabled="i===0" @click="swap(i,i-1)">↑</button><button title="下移" aria-label="下移快照" :disabled="i===rows.length-1" @click="swap(i,i+1)">↓</button>
    <button aria-label="复制快照" title="复制" @click="duplicate(entry)"><Icon name="copy"/></button>
    <button aria-label="删除快照" title="删除" @click="s.edit(()=>s.doc.snapshots.splice(s.doc.snapshots.indexOf(entry),1))"><Icon name="trash"/></button>
    <button class="ds-secondary" @click="restore(entry)">恢复</button>
  </div>
  </template>
</template>
<script setup>
import {computed,ref} from 'vue'
import HistoryPreview from './HistoryPreview.vue'
const history=ref(false)
import {copy,uid} from './document.js'
import Icon from './Icon.vue'
const {s}=defineProps({s:Object})
const rows=computed(()=>(s.doc.snapshots||[]).filter(r=>r.workspace===s.doc.workspace))
const name=ref('场景 '+(rows.value.length+1))
function create(){if(s.catalog.snapshot(name.value)) name.value='场景 '+(rows.value.length+1)}
function rename(entry,e){const value=e.target.value.trim()||entry.name;e.target.value=value;s.edit(()=>{entry.name=value})}
function duplicate(entry){s.edit(()=>s.doc.snapshots.push({...copy(entry),name:entry.name+' 副本',id:uid()}))}
function swap(i,j){const all=s.doc.snapshots,from=all.indexOf(rows.value[i]),to=all.indexOf(rows.value[j]);s.edit(()=>{[all[from],all[to]]=[all[to],all[from]]})}
function restore(entry){s.catalog.recall(entry);s.selected='';s.source='camera';s.sequence.selection=null}
</script>
<style scoped>
.ds-inspect-tabs{padding:0 0 10px;border-bottom:1px solid var(--ds-line)}
.entry{display:flex;gap:4px;margin-top:10px;align-items:center;flex-wrap:wrap}.entry input,.ds-row input{flex:1;min-width:80px}.entry button{padding:5px}
</style>
