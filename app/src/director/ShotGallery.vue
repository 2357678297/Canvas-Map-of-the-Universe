<template>
  <p v-if="!s.media.length">拍摄图片或导出视频后，可以在这里预览并添加到画布。</p>
  <template v-else>
    <div class="ds-row batch">
      <label><input type="checkbox" aria-label="全选镜头" :checked="selected.length===s.media.length" :indeterminate="!!selected.length && selected.length<s.media.length" :disabled="!!s.busy" @change="selected=$event.target.checked?s.media.map(m=>m.id):[]"/>全选</label>
      <small role="status">{{controller?`打包中 ${done} / ${selected.length}`:`已选 ${selected.length} 项`}}</small>
      <button v-if="controller" class="ds-secondary" @click="controller.abort()">取消打包</button>
      <button v-else class="ds-secondary" :disabled="!selected.length||!!s.busy" @click="download">下载所选 ZIP</button>
      <div class="ds-spacer"></div>
      <button :disabled="index===0" title="上一条" aria-label="上一条镜头" @click="focus(index-1)"><Icon name="prev"/></button>
      <output>{{index+1}} / {{s.media.length}}</output>
      <button :disabled="index>=s.media.length-1" title="下一条" aria-label="下一条镜头" @click="focus(index+1)"><Icon name="next"/></button>
    </div>
    <div class="ds-shots" ref="list">
      <article v-for="(m,i) in s.media" :key="m.id" tabindex="0" :aria-label="`镜头 ${i+1}`" :class="{current:i===index}" @focusin="index=i" @pointerdown="index=i" @keydown.left.self.prevent="focus(i-1)" @keydown.right.self.prevent="focus(i+1)">
        <video v-if="m.duration" :src="mediaUrl(m.assetId)" controls preload="metadata"/>
        <img v-else :src="mediaUrl(m.assetId)" :alt="m.name" loading="lazy"/>
        <div class="ds-row"><label><input type="checkbox" :aria-label="`选择镜头 ${i+1}`" v-model="selected" :value="m.id" :disabled="!!s.busy"/><small>{{m.width}} × {{m.height}} · {{m.duration?m.duration.toFixed(2)+' 秒':'PNG'}}</small></label><a :href="mediaUrl(m.assetId)" :download="m.name">下载</a></div>
        <div class="ds-row"><button :disabled="!!s.busy" title="从镜头素材移除" aria-label="从镜头素材移除" @click="remove(m)"><Icon name="trash"/></button><button class="ds-secondary" :disabled="!!s.busy||!!bridge.added(m)" @click="s.save(false,m)">{{bridge.added(m)?'已添加到画布':'添加到画布'}}</button></div>
      </article>
    </div>
  </template>
</template>
<script setup>
import {ref,shallowRef,onBeforeUnmount} from 'vue'
import {mediaUrl,mediaArchive} from './mediaArchive.js'
import Icon from './Icon.vue'
const {s,bridge}=defineProps({s:Object,bridge:Object})
const index=ref(0),selected=ref([]),list=ref(),controller=shallowRef(null),done=ref(0)
function focus(i) {
  const el=list.value?.children[i]
  if(!el) return
  for(const video of list.value.querySelectorAll('video'))video.pause()
  el.focus({preventScroll:true});el.scrollIntoView({block:'nearest'})
}
function remove(m) {
  const rows=[s.doc.exports,s.doc.staging.captures,s.doc.performance.captures].find(items=>items.includes(m))
  if(rows && s.edit(()=>rows.splice(rows.indexOf(m),1))) {
    selected.value=selected.value.filter(id=>id!==m.id)
    index.value=Math.max(0,Math.min(index.value,s.media.length-1))
  }
}
async function download() {
  if(s.busy||controller.value)return
  const items=s.media.filter(m=>selected.value.includes(m.id))
  controller.value=new AbortController();done.value=0;s.busy='正在打包镜头';s.error=''
  try {
    const blob=await mediaArchive(items,controller.value.signal,n=>done.value=n)
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=`导演台镜头-${Date.now()}.zip`;link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  } catch(e){if(e.name!=='AbortError')s.showError(e)}
  finally {s.busy='';controller.value=null}
}
onBeforeUnmount(()=>controller.value?.abort())
</script>
<style scoped>
.batch{position:sticky;top:-22px;z-index:2;flex-wrap:wrap;justify-content:flex-start;gap:6px;padding-block:6px 10px;background:var(--ds-surface);margin-bottom:10px;border-bottom:1px solid var(--ds-line)}.batch label{margin-right:5px}.batch button{font-size:12px}.batch output{font-variant-numeric:tabular-nums}.ds-shots article{scroll-margin-top:82px}.ds-shots article:focus-visible{outline:2px solid var(--ds-accent);outline-offset:4px;border-radius:10px}.ds-shots article.current>:first-child{box-shadow:0 0 0 2px var(--ds-accent)}.ds-shots label{cursor:pointer}.ds-shots video,.ds-shots img{aspect-ratio:16/9;display:block}
</style>
