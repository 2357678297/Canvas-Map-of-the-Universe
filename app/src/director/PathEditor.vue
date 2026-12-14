<template>
  <aside class="ds-path-panel" aria-label="路径编辑">
    <header><h3>{{d.label}}</h3><p>{{ d.camera ? '新机位 · '+d.camera.name : d.subjectName }}</p></header>
    <div class="ds-path-content">
      <template v-if="!s.movePlan">
        <p class="ds-guide">点击地面添加路径点，按住上下拖动调整高度。用中键旋转视角，右键平移。</p>
        <div class="ds-inspect-tabs" v-if="d.mode==='free'">
          <button v-for="field in ['target','position']" :key="field" :aria-pressed="field===d.field" @click="switchField(field)">{{labels[field]}} · {{ d[field].length }}</button>
        </div>
        <div class="ds-row"><h4><i :class="d.field"></i>{{labels[d.field]}}路径</h4><small>{{pathLength(points).toFixed(2)}} 米</small></div>
        <div class="ds-points" ref="pointList">
          <button v-for="(_,i) in points" :key="i" :aria-pressed="i===d.index" :aria-label="`路径点 ${i+1}`" @click="d.index=i">{{i+1}}</button>
          <button title="添加路径点" aria-label="添加路径点" :disabled="points.length>=maxPoints" @click="s.addPoint()"><Icon name="add"/></button>
        </div>
        <div class="ds-axis"><label v-for="a in axes" :key="a">{{a.toUpperCase()}}<input type="number" :aria-label="'路径点 '+a.toUpperCase()" step=".1" :value="point[a]" @change="setAxis(a,$event)"/></label></div>
        <div class="ds-row ds-point-nav">
          <button title="前移" aria-label="路径点前移" :disabled="d.index===0" @click="reorder(-1)"><Icon name="prev"/></button>
          <button title="后移" aria-label="路径点后移" :disabled="d.index===points.length-1" @click="reorder(1)"><Icon name="next"/></button>
          <button :disabled="points.length<2" @click="removePoint"><Icon name="trash"/>删除此点</button>
        </div>
        <template v-if="d.camera && d.mode!=='free'">
          <h4><i :class="fixed"></i>固定{{ labels[fixed] }} · 米</h4>
          <div class="ds-axis"><label v-for="a in axes" :key="a">{{a.toUpperCase()}}<input type="number" :aria-label="'固定'+labels[fixed]+' '+a.toUpperCase()" step=".1" :value="d[fixed][0][a]" @change="setAxis(a,$event,true)"/></label></div>
        </template>
        <h4>时间区间 · 帧</h4>
        <div class="ds-row ds-path-range"><label>从<input type="number" aria-label="路径起始帧" :value="d.start" min="0" :max="d.end-1" @change="setFrame('start',$event)"/></label><label>到<input type="number" aria-label="路径结束帧" :value="d.end" :min="d.start+1" :max="s.tl.durationFrames-1" @change="setFrame('end',$event)"/></label></div>
        <label v-if="d.actor">动作<select v-model="d.action"><option value="">保留原动作</option><option>行走</option><option>跑步</option></select></label>
        <label v-if="!d.camera">沿路径自动转向<input type="checkbox" v-model="d.facing"/></label>
      </template>
      <template v-else>
        <h4>路径预览</h4>
        <label>时间区间<output>{{d.start}} – {{d.end}} 帧</output></label>
        <label>持续时间<output>{{((d.end-d.start+1)/s.tl.fps).toFixed(2)}} 秒</output></label>
        <label v-if="d.mode!=='fixed-camera'">{{labels.position}}路径<output>{{d.position.length}} 点 · {{pathLength(d.position).toFixed(2)}} 米</output></label>
        <label v-if="d.mode==='free'||d.mode==='fixed-camera'">注视点路径<output>{{d.target.length}} 点 · {{pathLength(d.target).toFixed(2)}} 米</output></label>
        <label v-if="d.action">动作<output>{{d.action}}</output></label>
        <p v-if="s.movePlan.replaced" class="ds-replace" role="status">会替换区间内 {{s.movePlan.replaced}} 个通道键，区间外的关键帧保留。</p>
        <p v-if="d.camera" class="ds-guide">确认后添加独立机位，原机位和分镜保留。</p>
        <button class="ds-wide" @click="s.play"><Icon :name="s.playing?'pause':'play'"/>{{s.playing?'暂停预览':'播放预览'}}</button>
        <button class="ds-wide" @click="s.resumePath">继续调整</button>
      </template>
    </div>
    <footer class="ds-row">
      <button @click="s.finishPath(false)">取消</button>
      <button class="ds-primary" v-if="s.movePlan" @click="s.finishPath(true)">{{d.camera?'创建机位并写入':'写入时间轴'}}</button>
      <button class="ds-primary" v-else-if="d.mode==='free'&&d.field==='target'&&d.position.length<2" :disabled="d.target.length<2" @click="switchField('position')">下一步 · 机位</button>
      <button class="ds-primary" v-else :disabled="points.length<2" @click="s.previewPath"><Icon name="play"/>预览路径</button>
    </footer>
  </aside>
</template>
<script setup>
import { computed, ref, watch, nextTick } from 'vue'
import { axes, clamp } from './document.js'
import { maxPoints, pathLength } from './paths.js'
import Icon from './Icon.vue'
const {s}=defineProps({s:Object})
const d=computed(()=>s.path)
const labels=computed(()=>({position:d.value.camera?'机位':'移动',target:'注视点'}))
const fixed=computed(()=>d.value.field==='target'?'position':'target')
const points=computed(()=>d.value[d.value.field])
const point=computed(()=>points.value[d.value.index])
const pointList=ref()
watch(()=>d.value?.index,()=>nextTick(()=>pointList.value?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'})))
function switchField(field) {
  d.value.field=field; d.value.index=points.value.length-1;s.error=''
}
function setFrame(field,e) {
  const n=Math.round(clamp(e.target.value,+e.target.min,+e.target.max))
  d.value[field]=n; e.target.value=n; s.error=''
}
function setAxis(a,e,anchor=false) {
  const pos=anchor?d.value[fixed.value][0]:point.value
  const n=e.target.value===''?pos[a]:clamp(e.target.value,-1000,1000)
  pos[a]=n; e.target.value=n; s.error=''
  if(anchor) d.value.camera[fixed.value]={...pos}
}
function reorder(delta) {
  const i=d.value.index
  points.value.splice(i+delta,0,points.value.splice(i,1)[0]);d.value.index+=delta;s.error=''
}
function removePoint() {
  points.value.splice(d.value.index,1); d.value.index=Math.min(points.value.length-1,d.value.index);s.error=''
}
</script>
<style scoped>
.ds-path-panel{display:flex;flex-direction:column;min-height:0;min-width:0;background:var(--ds-surface);font-size:13px}
.ds-path-panel header,.ds-path-panel footer{padding:var(--ds-pad);flex:none}.ds-path-panel header p{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:4px}
.ds-path-panel footer{border-top:1px solid var(--ds-line);gap:4px}.ds-path-panel footer button{min-height:36px}
.ds-path-content{overflow:auto;padding:0 var(--ds-pad) var(--ds-pad);flex:1;scrollbar-gutter:stable}
.ds-path-content p{line-height:1.7}.ds-path-content .ds-wide{margin:10px 0 0}.ds-path-content .ds-wide+.ds-wide{margin-top:7px}.ds-path-content .ds-inspect-tabs{padding:12px 0 0;gap:4px}
.ds-path-content h4{display:flex;align-items:center;gap:7px;margin:14px 0 8px}.ds-path-content .ds-row h4{margin-block:14px}
.ds-path-content i{background:#ffc260;width:9px;height:9px;border-radius:50%;border:1px solid #0004}.ds-path-content i.target{background:#62d9fb}
.ds-points{display:flex;flex-wrap:wrap;gap:5px;max-height:104px;overflow:auto;margin-bottom:6px}
.ds-points button{padding:4px;width:30px;min-height:30px;background:var(--ds-raised);font-variant-numeric:tabular-nums}
.ds-points button[aria-pressed=true]{background:var(--ds-accent);color:var(--ds-on)}.ds-point-nav{justify-content:flex-start;gap:4px}.ds-point-nav button:last-child{margin-left:auto;font-size:12px}
.ds-path-range label{margin:0 0 6px;gap:5px}.ds-path-range input[type=number]{width:64px}.ds-path-content .ds-replace{color:var(--ds-error);margin:12px 0}
</style>
