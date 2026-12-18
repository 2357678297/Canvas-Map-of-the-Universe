<template>
  <section class="curve-pane" aria-label="关键帧曲线" @keydown.stop="onKey">
    <div v-if="!key" class="empty">选中角色、物体或机位，在属性旁点菱形添加关键帧。<button class="ds-secondary" @click="$emit('close')">返回轨道</button></div>
    <template v-else>
      <div class="curve-tools">
        <select v-model="channel" aria-label="曲线通道" :disabled="!!s.keyDrag"><option v-for="ch in channels" :value="ch" :key="ch">{{channelLabel(ch)}}</option></select>
        <label>帧<input aria-label="曲线关键帧时间" type="number" :value="key.frame" :disabled="readonly" @change="changeNumber('frame',$event)"/></label>
        <label>值<input aria-label="曲线关键帧值" type="number" step=".1" :value="round(key.value)" :disabled="readonly" @change="changeNumber('value',$event)"/></label>
        <select aria-label="曲线段插值" :disabled="readonly" :value="key.bezier?'custom':key.interpolation" @change="interpolate($event.target.value)">
          <option value="linear">线性</option><option value="hold">保持</option><option value="smooth">平滑</option>
          <option v-for="(_,label) in easings" :key="label">{{label}}</option><option value="custom">自定义 Bézier</option>
        </select>
        <template v-if="key.bezier"><label v-for="(k,i) in ['x1','y1','x2','y2']" :key="k">{{k}}<input type="number" :aria-label="'贝塞尔 '+k" min="0" max="1" step=".05" :disabled="readonly" :value="key.bezier[i]" @change="setBezier(i,$event)"/></label></template>
        <template v-else>
          <select aria-label="切线模式" :disabled="readonly" :value="key.tangents?.mode||'flat'" @change="patch({mode:$event.target.value})"><option value="flat" disabled>水平切线</option><option value="auto">自动</option><option value="aligned">对齐</option><option value="free">自由</option></select>
          <label v-for="side in sides" :key="side">{{side==='in'?'入':'出'}}<input type="number" step=".01" :aria-label="side==='in'?'入斜率':'出斜率'" :value="round(slope(keys,index,side))" :disabled="readonly" @change="changeSlope(side,$event)"/></label>
        </template>
        <button :disabled="readonly" @click="patch({reset:true})">重置切线</button>
        <button aria-label="关闭曲线" @click="$emit('close')"><Icon name="close"/></button>
      </div>
      <div class="plot" ref="plot" @pointermove="drag" @pointerup="end" @pointercancel="cancel" @lostpointercapture="cancel">
        <svg :viewBox="`0 0 ${width} ${height}`" aria-hidden="true">
          <g v-for="i in 5" :key="i"><line class="rule" x1="48" :x2="width-16" :y1="y(v(i))" :y2="y(v(i))"/><text x="42" :y="y(v(i))+4" text-anchor="end">{{+v(i).toFixed(2)}}</text></g>
          <g v-for="i in labels" :key="'t'+i"><line class="rule" :x1="x(i)" :x2="x(i)" y1="12" :y2="height-24"/><text :x="x(i)" :y="height-5" text-anchor="middle">{{+(i/s.tl.fps).toFixed(2)}}s</text></g>
          <path class="curve" :d="path"/>
          <line class="head" :x1="x(s.frame)" :x2="x(s.frame)" y1="0" :y2="height-18"/>
          <line v-for="h in handles" :key="h.side" class="handle" :x1="x(key.frame)" :y1="y(key.value)" :x2="h.x" :y2="h.y"/>
        </svg>
        <button v-for="(k,i) in keys" :key="i" class="dot" :aria-pressed="index===i" :aria-label="'曲线点 第 '+k.frame+' 帧'" :style="pos(x(k.frame),y(k.value))" @pointerdown="begin($event,i)" @click="!$event.detail && choose(i)"/>
        <button v-for="h in handles" :key="h.side" class="dot tangent" :aria-label="h.side==='in'?'入切线手柄':'出切线手柄'" :style="pos(h.x,h.y)" @pointerdown="begin($event,index,h.side)"/>
      </div>
    </template>
  </section>
</template>
<script setup>
import {ref,computed,watch,onBeforeUnmount} from 'vue'
import {channelLabel,slope,sample,easings,changeCurve} from './curves.js'
import Icon from './Icon.vue'
const {s}=defineProps({s:Object})
defineEmits(['close'])
const seq=s.sequence,channel=ref(''),index=ref(0),plot=ref(),width=ref(800),height=ref(174)
const channels=computed(()=>Object.keys(s.tl.tracks[s.selected]||{}).filter(ch=>s.tl.tracks[s.selected][ch].length && !(s.facing && ch.startsWith('rotation.'))))
const keys=computed(()=>s.preview.timeline.tracks[s.selected]?.[channel.value]||[])
const key=computed(()=>keys.value[index.value]),readonly=computed(()=>s.locked||s.item?.locked)
const observer=new ResizeObserver(([entry])=>{width.value=Math.max(140,entry.contentRect.width);height.value=Math.max(100,entry.contentRect.height)})
watch(plot,el=>{observer.disconnect();if(el) observer.observe(el)})
onBeforeUnmount(()=>{observer.disconnect();if(s.keyDrag?.kind==='curve')seq.cancel()})
watch([channels,()=>s.selected],()=>{if(!channels.value.includes(channel.value)) channel.value=channels.value[0]||''},{immediate:true})
watch([channel,()=>s.selected,()=>keys.value.length],()=>{index.value=Math.max(0,keys.value.findLastIndex(k=>k.frame<=s.frame))},{immediate:true})
const extent=computed(()=>{
  const original=s.tl.tracks[s.selected]?.[channel.value]||[],values=original.map(k=>k.value)
  for(let i=1;i<original.length;i++) for(let j=1;j<10;j++)values.push(sample(original,original[i-1].frame+(original[i].frame-original[i-1].frame)*j/10))
  const low=Math.min(...values),high=Math.max(...values),margin=(high-low)*.2||1
  return [low-margin,high+margin]
})
const v=i=>extent.value[0]+(i-1)*(extent.value[1]-extent.value[0])/4
const dx=computed(()=>(width.value-68)/(s.tl.durationFrames-1)), dy=computed(()=>(height.value-38)/(v(5)-v(1)))
const x=f=>48+dx.value*f,y=n=>14+(v(5)-n)*dy.value
const pos=(a,b)=>({left:a+'px',top:b+'px'}),round=n=>+n.toFixed(4)
const labels=computed(()=>{const gap=Math.max(1,Math.ceil(60/dx.value/(s.tl.fps/2)))*s.tl.fps/2;return Array.from({length:Math.ceil(s.tl.durationFrames/gap)},(_,i)=>i*gap)})
const path=computed(()=>{
  let d=`M48 ${y(keys.value[0].value)}`
  for(let i=0;i<keys.value.length;i++) {
    const a=keys.value[i],b=keys.value[i+1]
    d+=` L${x(a.frame)} ${y(a.value)}`
    if(!b) return d+` H${width.value-20}`
    if(a.interpolation==='hold') d+=` H${x(b.frame)}`
    else if(a.interpolation==='smooth') for(let j=1;j<64;j++) {
      const f=a.frame+(b.frame-a.frame)*j/64
      d+=` L${x(f)} ${y(sample(keys.value,f))}`
    }
  }
  return d
})
const sides=computed(()=>[...(index.value?['in']:[]),...(index.value<keys.value.length-1?['out']:[])])
const handles=computed(()=>sides.value.filter(side=>{
  const k=side==='out'?key.value:keys.value[index.value-1]
  return k.interpolation==='smooth' && !k.bezier
}).map(side=>{
  const sign=side==='in'?-1:1, m=slope(keys.value,index.value,side)
  const delta=sign*Math.min(70/dx.value,Math.abs(keys.value[index.value+sign].frame-key.value.frame)*.4,Math.max(8,(height.value-45)*.24)/(Math.abs(m)*dy.value||.0001))
  return {side,x:x(key.value.frame+delta),y:y(key.value.value+delta*m)}
}))
function patch(p){seq.apply(t=>changeCurve(t,s.selected,channel.value,index.value,p),s.selected)}
function changeNumber(field,e){patch({[field]:e.target.valueAsNumber});e.target.value=round(key.value[field])}
function changeSlope(side,e){patch({side,slope:e.target.valueAsNumber});e.target.value=round(slope(keys.value,index.value,side))}
function interpolate(value) {if(easings[value]||value==='custom')patch({bezier:easings[value]||[.25,.1,.25,1]});else patch({interpolation:value})}
function setBezier(i,e){const b=key.value.bezier.slice();b[i]=e.target.valueAsNumber;patch({bezier:b});e.target.value=key.value.bezier[i]}
function choose(i){index.value=i;s.seek(keys.value[i].frame)}
let grab
function begin(e,i,side) {
  if(e.button!==0||readonly.value||!seq.beginPreview('curve',s.selected))return
  e.preventDefault();e.stopPropagation();index.value=i;e.currentTarget.setPointerCapture(e.pointerId)
  grab={i,side,id:e.pointerId,x:e.clientX,y:e.clientY,original:key.value,rect:plot.value.getBoundingClientRect()}
}
function drag(e){
  if(!grab||s.keyDrag?.kind!=='curve'||e.pointerId!==grab.id)return
  const {i,side,original:k,rect}=grab,ox=e.clientX-grab.x,oy=e.clientY-grab.y
  if(!s.keyDrag.active && Math.hypot(ox,oy)<3)return
  const delta=(e.clientX-rect.left-x(k.frame))/dx.value
  const p=side?{side,slope:round((y(k.value)-e.clientY+rect.top)/dy.value/(side==='in'?Math.min(-.1,delta):Math.max(.1,delta)))}:{frame:k.frame+Math.round(ox/dx.value),value:round(k.value-oy/dy.value)}
  seq.preview(t=>changeCurve(t,s.selected,channel.value,i,p))
}
function end(e){if(grab?.id!==e.pointerId)return;e.stopPropagation();if(s.keyDrag?.kind==='curve'){drag(e);const active=s.keyDrag.active;seq.finish();if(!active) choose(grab.i)}grab=null}
function cancel(){if(grab){grab=null;if(s.keyDrag?.kind==='curve')seq.cancel()}}
function onKey(e){if(s.keyDrag && e.key==='Escape'){e.preventDefault();cancel();return} s.handleKey(e)}
</script>
<style scoped>
.curve-pane{min-height:0;display:flex;flex-direction:column;padding:0 16px 10px}.curve-tools,.empty{display:flex;align-items:center;gap:12px;flex:none;overflow:auto;white-space:nowrap;font-size:12px}.empty{padding:16px 0;justify-content:center}.curve-tools>*{flex:none}.curve-tools label{margin:7px 0}.curve-tools input[type=number]{width:65px}.plot{height:clamp(115px,22vh,236px);position:relative;overflow:hidden;background:var(--ds-bg);border-radius:9px;min-height:100px;touch-action:none}.plot svg{display:block;width:100%;height:100%;pointer-events:none}.plot text{fill:var(--ds-muted);font-size:11px}.rule{stroke:var(--ds-line)}.curve{stroke:var(--ds-accent);stroke-width:2;fill:none}.head{stroke:var(--ds-text);stroke-dasharray:3 4}.handle{stroke:var(--ds-muted)}.plot .dot{position:absolute;width:24px;height:24px;min-height:24px;transform:translate(-50%,-50%);background:transparent;padding:0;cursor:move;touch-action:none}.dot:before{content:'';width:10px;height:10px;transform:rotate(45deg);background:var(--ds-bg);border:2px solid var(--ds-accent);box-sizing:border-box}.dot[aria-pressed=true]:before{background:var(--ds-accent);outline:1px solid var(--ds-text);outline-offset:2px}.tangent:before{border-radius:50%;background:var(--ds-text);border-color:var(--ds-bg);width:12px;height:12px}.dot:hover:before{outline:2px solid var(--ds-muted);outline-offset:2px}
</style>
