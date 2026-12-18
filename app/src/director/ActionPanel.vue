<template>
  <h4 v-if="s.dynamic">{{seq.audition?'动作预览':selected?'编辑动作片段':`在第 ${s.frame} 帧添加动作`}}</h4>
  <template v-if="s.dynamic && selected">
    <div class="ds-row"><strong>{{selected.name}}</strong><button class="ds-secondary" @click="seq.selection=null">新动作</button></div>
    <label>起始帧<input aria-label="动作起始帧" type="number" min="0" :max="s.tl.durationFrames-1" :value="selected.startFrame" @change="changeStart"/></label>
    <label>持续帧数<input aria-label="动作持续帧数" type="number" min="1" :max="s.tl.durationFrames-selected.startFrame" :value="length" @change="changeLength"/></label>
    <label v-if="!selected.customPose">源起始帧<input aria-label="动作源起始帧" type="number" min="0" step=".25" :value="selected.sourceInFrame||0" @change="number('sourceInFrame',$event)"/></label>
    <label v-if="!selected.customPose">速度<input aria-label="片段速度" type="number" min=".25" max="4" step=".25" :value="selected.speed" @change="number('speed',$event)"/>×</label>
    <label v-if="!selected.customPose">循环动作<input type="checkbox" :checked="selected.loop!==false" @change="seq.modifyClip({loop:$event.target.checked})"/></label>
    <label v-if="selected.motion">保留原始走位<input type="checkbox" :checked="selected.locomotionMode==='embedded'" @change="seq.modifyClip({locomotionMode:$event.target.checked?'embedded':'in-place'})"/></label>
    <label>过渡帧数<input aria-label="过渡帧数" type="number" min="0" :max="length" :value="selected.transitionInFrames||0" @change="number('transitionInFrames',$event)"/></label>
    <p v-if="selected.transitionInFrames">仅与紧邻的上一段动作混合。</p>
    <div class="ds-row action-line"><input aria-label="动作模板名" v-model.trim="clipName" maxlength="40" placeholder="动作模板名"/><button class="ds-secondary" @click="saveAction">保存为动作</button></div>
    <button class="ds-wide" @click="seq.removeSelection">删除此片段</button>
  </template>
  <template v-else-if="s.dynamic">
    <label>动作<select v-model="s.clip.name" aria-label="选择动作"><option v-for="a in actions" :key="a">{{a}}</option><option value="pose">当前姿势</option><option v-for="m in compatible" :key="m.id" :value="m.id">{{m.name}}</option></select></label>
    <label>片段时长<input type="number" v-model.number="s.clip.seconds" min=".25" max="20" step=".25"/>秒</label>
    <label>速度<select v-model.number="s.clip.speed"><option v-for="v in [.5,1,1.5,2]" :key="v" :value="v">{{v}}×</option></select></label>
    <div class="ds-choices"><button @click="insert(false,true)">预览动作</button><button @click="insert(false)"><Icon name="add"/>加入时间轴</button></div>
    <template v-if="saved.length">
      <h4>已存动作</h4>
      <input type="search" class="search" aria-label="搜索已存动作" v-model.trim="query" placeholder="搜索已存动作"/>
      <div v-for="entry in saved.filter(e=>e.name.includes(query))" :key="entry.id" class="ds-row action-line">
        <input :value="entry.name" aria-label="重命名动作" maxlength="40" @change="rename(entry,$event)"/>
        <button @click="reuse(entry)">预览</button><button aria-label="移除已存动作" @click="removeSaved(entry)"><Icon name="trash"/></button>
      </div>
    </template>
    <button v-if="slot!==null && slot!==s.frame" class="ds-wide" @click="insert(true)">最近空位 · 第 {{slot}} 帧</button>
    <div v-for="c in s.tl.clips.filter(c=>c.objectId===s.item.id)" :key="c.id" class="ds-row action-line"><button @click="seq.selectClip(c)">{{c.name}} · {{ c.startFrame }}–{{ c.endFrame-1 }} 帧</button><button :aria-label="'移除动作 '+c.name" @click="seq.selectClip(c);seq.removeSelection()"><Icon name="trash"/></button></div>
    <template v-if="s.item.rig">
      <h4>我的动作</h4>
      <input hidden type="file" ref="motionFile" accept=".fbx,.json" @change="s.catalog.loadFile($event,'motion',relink)"/>
      <button class="ds-wide" @click="relink=null;motionFile.click()">导入 FBX 或动作备份</button>
      <p>动作保存在本机。换设备时可用备份重新关联。</p>
      <div v-for="m in s.doc.motions" :key="m.id" class="action-line ds-row">
        <button :title="m.name" @click="s.clip.name=m.id;s.clip.seconds=Math.min(20,Math.max(.25,m.duration))">{{m.name}}</button>
        <button v-if="s.modelState[m.id]==='missing'" @click="relink=m;motionFile.click()">重新关联</button>
        <button v-else @click="s.catalog.downloadMotion(m.id)">备份</button>
        <button :aria-label="'移除动作素材 '+m.name" @click="s.catalog.dropMotion(m.id)"><Icon name="trash"/></button>
      </div>
    </template>
  </template>
  <template v-if="!selected || selected.customPose">
    <h4>{{selected?'片段姿势':'预设姿势'}}</h4>
    <div class="ds-choices"><button v-for="(pose,name) in poses" :key="name" @click="applyPose(pose)">{{name}}</button></div>
    <h4>我的姿势</h4>
    <div class="ds-row action-line"><input placeholder="姿势名称" aria-label="姿势名称" v-model.trim="poseName" maxlength="40"/><button class="ds-secondary" :disabled="!poseName" @click="savePose">保存姿势</button></div>
    <input v-if="s.doc.poses?.length" class="search" type="search" aria-label="搜索我的姿势" v-model="filter" placeholder="搜索我的姿势"/>
    <div v-for="entry in (s.doc.poses||[]).filter(p=>p.name.includes(filter))" :key="entry.id" class="ds-row action-line">
      <button :title="entry.name" @click="applyPose(entry.pose)">{{entry.name}}</button>
      <button title="复制姿势" aria-label="复制姿势" @click="s.catalog.savePose(entry.name+' 副本',entry.pose)"><Icon name="copy"/></button>
      <button title="删除姿势" aria-label="删除姿势" @click="s.edit(()=>s.doc.poses.splice(s.doc.poses.indexOf(entry),1))"><Icon name="trash"/></button>
    </div>
    <h4>关节角度 · °</h4>
    <label v-for="(label,k) in joints" :key="k">{{label}}<input type="range" :aria-label="label" :min="k.endsWith('Knee')||k.endsWith('Elbow')?0:-90" :max="k.endsWith('Arm')?180:140" :value="currentPose[k]||0" :disabled="locked(k)" @change="applyPose({...currentPose,[k]:Number($event.target.value)})"/><output>{{currentPose[k]||0}}</output><button class="joint" :aria-label="(locked(k)?'解锁':'锁定')+label" :aria-pressed="locked(k)" @click="toggle(k)"><Icon :name="locked(k)?'lock':'unlock'"/></button></label>
  </template>
</template>
<script setup>
import {ref,computed,watch} from 'vue'
import {actions,poses,joints,copy,uid} from './document.js'
import {nearestSlot,planClip} from './segments.js'
import Icon from './Icon.vue'
const {s}=defineProps({s:Object})
const seq=s.sequence, poseName=ref(''),filter=ref(''),motionFile=ref(),relink=ref(null)
const selected=computed(()=>seq.selectedClip),currentPose=computed(()=>selected.value?.customPose||s.item?.pose||{})
const compatible=computed(()=>s.item.rig?s.doc.motions||[]:[])
const length=computed(()=>selected.value.endFrame-selected.value.startFrame)
const frames=computed(()=>Math.round(s.clip.seconds*s.tl.fps))
const slot=computed(()=>nearestSlot(s.tl,s.selected,s.frame,frames.value))
watch(()=>s.selected,()=>{if(!s.item?.rig && s.clip.name.length>40)s.clip.name='行走'},{immediate:true})
function changeStart(e){const startFrame=e.target.valueAsNumber;seq.modifyClip({startFrame,endFrame:startFrame+length.value});e.target.value=selected.value.startFrame}
function changeLength(e){seq.modifyClip({endFrame:selected.value.startFrame+e.target.valueAsNumber});e.target.value=length.value}
function number(field,e){seq.modifyClip({[field]:e.target.valueAsNumber});e.target.value=selected.value[field]||0}
const clipName=ref(''),query=ref('')
const saved=computed(()=>(s.doc.savedClips||[]).filter(c=>!c.motion || s.item.rig))
function saveAction() {
  const c=copy(selected.value), name=clipName.value||c.name
  const entry={...c,action:c.action||c.name,name,id:uid(),startFrame:0,endFrame:c.endFrame-c.startFrame}
  delete entry.objectId
  if(s.edit(()=>{(s.doc.savedClips ||= []).push(entry)})) {clipName.value='';s.notify('动作已保存，点「新动作」可再次使用。')}
}
function removeSaved(entry) {
  if([s.scene,...(s.doc.snapshots||[]).map(x=>x.layout)].some(sc=>sc.timeline?.clips.some(c=>c.templateId===entry.id))) return s.showError('请先移除引用这个动作模板的片段或快照。')
  s.edit(()=>s.doc.savedClips.splice(s.doc.savedClips.indexOf(entry),1))
}
function rename(entry,e) {
  const name=e.target.value.trim()||entry.name
  e.target.value=name;s.edit(()=>{entry.name=name})
}
function reuse(entry) {
  if(entry.motion && s.modelState[entry.motion.id]!=='ready') return s.showError('请先重新关联动作。')
  const c={...copy(entry),templateId:entry.id,id:uid(),objectId:s.selected,startFrame:s.frame,endFrame:s.frame+entry.endFrame}
  preview(c)
}
function preview(c){
  try {s.previewClip(planClip(s.tl,c),c)} catch(err){s.showError(err)}
}
function insert(nearest, audition=false) {
  const {name,speed,seconds}=s.clip, startFrame=nearest?slot.value:s.frame, endFrame=startFrame+frames.value
  if(!Number.isFinite(seconds)||seconds<.25 || endFrame>s.tl.fps*20) return s.showError('请输入至少 0.25 秒的片段时长，且结束时间须在 20 秒内。')
  const c={id:uid(),objectId:s.selected,name,startFrame,endFrame,speed,loop:true,sourceInFrame:0,transitionInFrames:0}
  if(name==='pose') Object.assign(c,{customPose:copy(s.item.pose),name:poseName.value||'自定义姿势'})
  else if(!actions.includes(name)) {
    const motion=compatible.value.find(m=>m.id===name)
    if(!motion||s.modelState[name]!=='ready') return s.showError('请先选择已关联的动作。')
    Object.assign(c,{motion:copy(motion),name:motion.name,locomotionMode:'in-place'})
  }
  if(audition) return preview(c)
  if(seq.apply(t=>planClip(t,c),s.selected)) seq.selectClip(c)
}
const locked=k=>!!currentPose.value.locks?.includes(k)
function applyPose(pose){
  const next=copy(pose),p=currentPose.value
  for(const k of p.locks||[]) next[k]=p[k]||0
  if(p.locks?.length)next.locks=p.locks
  delete next.rig
  if(selected.value) seq.modifyClip({customPose:next})
  else s.change('pose',next)
}
function toggle(k){
  const p=currentPose.value, locks=locked(k)?p.locks.filter(key=>key!==k):[...(p.locks||[]),k]
  if(selected.value)seq.modifyClip({customPose:{...p,locks}})
  else s.change('pose',{...p,locks})
}
function savePose(){if(s.catalog.savePose(poseName.value,currentPose.value))poseName.value=''}
</script>
<style scoped>
.action-line{gap:3px;min-width:0}.action-line>:first-child{flex:1;min-width:0;display:block;text-align:left;overflow:hidden;text-overflow:ellipsis}.action-line button{padding-inline:5px}.search{width:100%;margin:6px 0}.ds-shell label>button.joint{min-width:24px;min-height:24px;padding:2px}.joint svg{width:14px;height:14px}.ds-shell label:has(.joint){font-size:12px;gap:3px}.ds-shell label:has(.joint) input{min-width:28px;max-width:42%}.ds-shell label select{max-width:65%}
</style>
