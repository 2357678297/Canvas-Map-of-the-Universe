<template>
  <p v-if="issue" role="alert" class="ds-error">{{ issue }}</p>
  <p v-if="loading" role="status">正在读取本机记录…</p>
  <p v-else-if="!rows.length && !issue">保存一次导演台更改后，可在这里预览历史版本。</p>
  <template v-if="rows.length">
    <label>本机版本<select aria-label="选择本机历史版本" v-model="choice" @change="load">
      <option v-for="row in rows" :key="row.key" :value="row.key">修订 {{row.revision}} · {{new Date(row.savedAt).toLocaleString('zh-CN',{hour12:false})}}</option>
    </select></label>
    <template v-if="scene">
      <div class="ds-row"><strong>{{scene.timeline?'动态预演':'静态预演'}} · 只读</strong><small>{{scene.objects.length}} 个对象 · {{scene.cameras.length}} 个机位</small></div>
      <canvas ref="canvas" v-show="!issue" aria-label="历史机位预览"/>
      <label v-if="scene.timeline">预览帧<input type="range" aria-label="历史预览帧" min="0" :max="scene.timeline.durationFrames-1" v-model.number="frame" @input="render"/><output>{{frame}} f</output></label>
      <p>本机最多保留该节点最近 20 次保存，历史总容量为 64 MiB。恢复会替换编辑区中的两个工作区及素材记录，保存后才写回画布。</p>
      <footer><button @click="s.dismiss">返回</button><button class="ds-primary" :disabled="!!issue||loading" @click="s.applyHistory(document)">恢复到编辑区</button></footer>
    </template>
  </template>
</template>
<script setup>
import {ref,shallowRef,computed,onMounted,onBeforeUnmount,nextTick} from 'vue'
import {createRuntime} from './runtime.js'
import {requiredAssets} from './resources.js'
import {outputSize} from './document.js'
const {s}=defineProps({s:Object})
const rows=ref([]),choice=ref(''),document=shallowRef(),canvas=ref(),loading=ref(true),issue=ref(''),frame=ref(0)
const scene=computed(()=>document.value?.[document.value.workspace])
let run=0,closed=false, player
function render() {
  if(!canvas.value||!scene.value||closed||!player)return
  try {
    player.renderFrame(scene.value,frame.value,canvas.value,'cuts')
    issue.value=''
  } catch(e){issue.value=e.message}
}
async function load() {
  const current=++run
  loading.value=true;issue.value='';document.value=null;frame.value=0
  try {
    const data=await s.readHistory(choice.value)
    if(current!==run||closed)return
    const active=data[data.workspace]
    if(!player) {
      const surface=()=>window.document.createElement('canvas')
      player=createRuntime(surface(),surface(),{error:message=>{issue.value=message},backgroundReady:render})
    }
    for(const id of requiredAssets(active)) {
      await player.library.restore(id)
      if(current!==run || closed) return
    }
    document.value=data
    await nextTick()
    if(current!==run || closed || !canvas.value) return
    Object.assign(canvas.value,outputSize(active.aspectRatio,640))
    render()
  } catch(e){if(current===run)issue.value=e.message}
  finally {if(current===run)loading.value=false}
}
onMounted(async()=>{
  try {
    rows.value=await s.listHistory()
    if(!rows.value.length || closed)return
    choice.value=rows.value[0].key;await load()
  } catch {issue.value='本机历史读取失败，请重新打开。'}
  finally {loading.value=false}
})
onBeforeUnmount(()=>{closed=true;run++;player?.dispose()})
</script>
<style scoped>
canvas{display:block;width:100%;height:clamp(120px,26vh,240px);background:var(--ds-bg);object-fit:contain;border-radius:10px;margin:10px 0}
select{max-width:75%}.ds-row{margin-top:15px}p{margin-bottom:0}
</style>
