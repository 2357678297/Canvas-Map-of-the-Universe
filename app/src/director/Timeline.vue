<template>
  <section class="ds-timeline" aria-label="动态时间轴" :inert="!!s.path && !s.movePlan" :class="{'with-curve':curve && !folded}" @keydown="seq.keysShortcut" @pointermove="seq.drag" @pointerup="seq.end" @pointercancel="seq.cancel" @lostpointercapture="seq.cancel">
    <div class="ds-transport">
      <button :aria-label="folded?'展开时间轴':'折叠时间轴'" :title="folded?'展开时间轴':'折叠时间轴'" :aria-expanded="!folded" @click="folded=!folded">{{ folded?'▴':'▾' }}</button>
      <button title="上一帧" aria-label="上一帧" @click="s.seek(s.frame-1)"><Icon name="prev"/></button>
      <button :title="s.playing?'暂停':'播放'" :aria-label="s.playing?'暂停':'播放'" @click="s.play"><Icon :name="s.playing?'pause':'play'"/></button>
      <button title="下一帧" aria-label="下一帧" @click="s.seek(s.frame+1)"><Icon name="next"/></button>
      <button title="循环播放" aria-label="循环播放" :aria-pressed="s.tl.loop" @click="s.edit(()=>s.tl.loop=!s.tl.loop)"><Icon name="repeat"/></button>
      <output :class="{'is-scrubbing':s.keyDrag?.active}">{{ (s.frame/s.tl.fps).toFixed(2) }} s · {{s.frame}} f</output>
      <select v-model.number="s.speed" aria-label="播放倍速" :disabled="s.playing"><option v-for="v in [.25,.5,1,1.5,2]" :key="v" :value="v">{{v}}×</option></select>
      <label>时长<input type="number" aria-label="预演时长" min="1" max="20" step=".25" :disabled="s.locked" :value="+shownSeconds.toFixed(3)" @change="s.setDuration($event.target.value);$event.target.value=+shownSeconds.toFixed(3)"/>秒</label>
      <small>{{s.tl.fps}} FPS</small><div class="ds-spacer"></div>
      <button :aria-pressed="hideEmpty" :title="hideEmpty?'显示全部轨道':'隐藏无动画轨道'" @click="hideEmpty=!hideEmpty">仅动画</button>
      <div class="zoom"><button aria-label="缩小时间轴" :disabled="zoom===1" @click="scale(.5)">−</button><button aria-label="重置时间轴缩放" @click="scale(1)">{{zoom}}×</button><button aria-label="放大时间轴" :disabled="zoom===8" @click="scale(2)">＋</button></div>
      <label>插值<select v-model="s.interpolation" aria-label="新关键帧插值"><option value="smooth">平滑</option><option value="linear">线性</option><option value="hold">保持</option></select></label>
      <button :aria-pressed="curve" :disabled="s.locked" @click="curve=!curve;folded=false"><Icon name="path"/>曲线</button>
      <button class="ds-secondary" :disabled="s.locked" @click="s.cut"><Icon name="add"/>添加分镜</button>
    </div>
    <CurveEditor v-if="curve && !folded" :s="s" @close="curve=false"/>
    <div v-else-if="!folded" class="ds-track-scroll" ref="scroller">
      <div :style="{width:zoom*100+'%'}" class="ds-strips">
        <div class="ds-track"><small>时间轴</small><div class="ds-rail ds-ruler">
          <span v-for="i in Math.ceil(shownSeconds/step)" :key="i" :style="{left:pct((i-1)*s.tl.fps*step)}">{{(i-1)*step}}s</span>
          <input type="range" aria-label="播放头" min="0" :max="s.preview.timeline.durationFrames-1" :value="s.frame" @input="s.seek($event.target.value)" />
        </div></div>
        <div v-for="row in tracks" :key="row.obj.id" class="ds-track" :data-track="row.obj.id">
          <button class="ds-track-name" :title="row.obj.name" @click="s.pick(row.obj.id)"><Icon :name="row.obj.type==='camera'?'camera':row.obj.type==='actor'?'actor':'shape'"/><span>{{row.obj.name}}</span></button>
          <div class="ds-rail ds-keys" tabindex="0" :aria-label="row.obj.name+' 关键帧选区'" @click.self="!$event.shiftKey && seekAt($event)" @pointerdown.self.shift="seq.start($event,'range',row.obj.id)">
            <span v-if="s.keyDrag?.kind==='range' && s.keyDrag.objectId===row.obj.id" class="marquee" :style="{left:pct(Math.min(s.keyDrag.fromFrame,s.keyDrag.toFrame)),width:pct(Math.abs(s.keyDrag.shift))}"/>
            <button v-for="n in row.frames" :key="n" type="button" class="ds-tick" :class="{'is-dragging-origin':moving(row.obj.id,n)}" :aria-pressed="chosen(row.obj.id,n)" :data-key-object="row.obj.id" :data-key-frame="n" :style="{left:pct(n)}" :aria-label="`${row.obj.name} 第 ${n} 帧关键帧`" :title="`第 ${n} 帧 · Shift 多选 · Alt + ← / → 移动`" @click="!$event.detail && seq.selectKey(row.obj.id,n,$event.shiftKey)" @pointerdown="seq.start($event,'keys',row.obj.id,'move',n)"><Icon name="diamond"/></button>
            <template v-if="s.keyDrag?.kind==='keys' && s.keyDrag.active && s.keyDrag.objectId===row.obj.id">
              <span v-for="n in s.keyDrag.frames" :key="'moving-'+n" class="ds-tick ds-tick-moving" :style="{left:pct(n+s.keyDrag.shift)}" aria-hidden="true" :data-drag-frame="n+s.keyDrag.shift"><Icon name="diamond"/></span>
            </template>
            <i :style="{left:pct(s.frame)}"></i>
          </div>
          <template v-if="row.clips.length">
            <small class="ds-lane-name">动作</small>
            <div class="ds-rail" @click.self="seekAt">
              <button v-for="c in row.clips" :key="c.id" class="ds-segment" :data-clip-id="c.id" :class="{'ds-pending':seq.audition?.id===c.id}" :disabled="!!s.move && seq.audition?.id!==c.id" :style="span(c)" :aria-pressed="seq.selectedClip?.id===c.id" :aria-label="`动作 ${c.name} 第 ${c.startFrame} 帧`" :title="`${c.name} · ${c.startFrame}–${c.endFrame-1} 帧`" @pointerdown="seq.start($event,'clip',c,edge($event))" @click="!$event.detail && seq.selectClip(c)">
                <span data-edge="left"></span><b>{{c.name}}</b><span data-edge="right"></span>
              </button><i :style="{left:pct(s.frame)}"></i>
            </div>
          </template>
        </div>
        <div class="ds-track"><small>分镜编排</small><div class="ds-rail" @click.self="seekAt">
          <button v-for="(c,index) in displayed.cameraCutTrack" :key="index" class="ds-segment ds-cut" :disabled="!!s.move" :style="span(c)" :aria-pressed="cutIndex===index" :title="`分镜 ${index+1} · ${c.startFrame}–${c.endFrame-1} 帧`" @pointerdown="seq.start($event,'cut',index,edge($event))" @click="!$event.detail && seq.selectCut(index)">
            <span data-edge="left"></span><img v-if="thumbs[cutKey(c)]" :src="thumbs[cutKey(c)]" alt=""/><b>{{ s.scene.cameras.find(o=>o.id===c.cameraId)?.name }}</b><span data-edge="right"></span>
          </button><i :style="{left:pct(s.frame)}"></i>
        </div></div>
      </div>
    </div>
    <div v-if="!folded && !curve && seq.audition" class="ds-strip-controls ds-preview-controls" aria-label="预览时间调整">
      <template v-if="seq.selection?.kind==='keys'">
        <strong>{{s.keyDrag?.kind==='keys' && s.keyDrag.active ? '第 '+s.keyDrag.toFrame+' 帧' : '已选 '+seq.selection.frames.length+' 列'}}</strong>
      </template>
      <label v-else>动作起始帧<input aria-label="预览动作起始帧" type="number" min="0" :max="displayed.durationFrames-(seq.audition.endFrame-seq.audition.startFrame)" :value="seq.audition.startFrame" :disabled="!!s.keyDrag" @change="setPreviewStart"/></label>
      <button :disabled="!!s.keyDrag" @click="seq.moveSelection(-1)">前移一帧</button><button :disabled="!!s.keyDrag" @click="seq.moveSelection(1)">后移一帧</button>
      <span v-if="s.keyDrag?.issue" class="warning" role="status">{{s.keyDrag.issue}}</span>
      <small v-else>拖动动作条或菱形关键帧，确认加入后一起写入。</small>
    </div>
    <div v-else-if="!folded && !curve && !s.move && !seq.selection" class="ds-strip-controls">
      <small>点选关键帧或片段进行编辑，按住 Shift 可多选关键帧。</small>
      <label class="clear">时长<input type="range" aria-label="拖动调整时长" min="24" :max="s.tl.fps*20" :value="s.tl.durationFrames" :disabled="s.locked" @change="s.setDuration($event.target.valueAsNumber/s.tl.fps);$event.target.value=s.tl.durationFrames"/></label>
    </div>
    <div v-else-if="!folded && !curve && seq.selection && !s.move" class="ds-strip-controls">
      <template v-if="seq.selectedCut">
        <label>分镜 {{cutIndex+1}}<select aria-label="分镜机位" :value="seq.selectedCut.cameraId" :disabled="s.locked" @change="seq.changeCut('camera',$event.target.value)"><option v-for="c in s.scene.cameras" :value="c.id" :key="c.id">{{c.name}}</option></select></label>
        <label v-for="[field,text] in [['left','起始帧'],['right','结束帧']]" :key="field">{{text}}<input :aria-label="'分镜'+text" type="number" :disabled="s.locked" :value="cutBound(field)" @change="seq.changeCut(field,Number($event.target.value)+(field==='right'?1:0));$event.target.value=cutBound(field)"/></label>
        <button :disabled="s.locked||!cutIndex" @click="seq.moveSelection(-1)">前移分镜</button><button :disabled="s.locked||cutIndex===s.tl.cameraCutTrack.length-1" @click="seq.moveSelection(1)">后移分镜</button>
      </template>
      <template v-else-if="seq.selectedClip"><strong>{{currentClip.name}}</strong><small>{{currentClip.startFrame}}–{{currentClip.endFrame-1}} 帧 · 拖动两端裁剪</small></template>
      <template v-else-if="seq.selection.kind==='keys'"><strong>已选 {{seq.selection.frames.length}} 列</strong><small>{{s.keyDrag?.active?`移至第 ${s.keyDrag.toFrame} 帧`:'Shift 多选 · Ctrl + C / V 复制粘贴'}}</small></template>
      <template v-if="!seq.selectedCut"><button :disabled="s.locked" @click="seq.moveSelection(-1)">前移一帧</button><button :disabled="s.locked" @click="seq.moveSelection(1)">后移一帧</button></template>
      <button :disabled="s.locked" @click="seq.removeSelection">删除所选</button>
      <span v-if="s.keyDrag?.issue" class="warning" role="status">{{s.keyDrag.issue}}</span>
      <button class="clear" title="取消选择" aria-label="取消时间轴选择" :disabled="!!s.keyDrag" @click="seq.selection=null"><Icon name="close"/></button>
    </div>
  </section>
</template>
<script setup>
import {computed,ref,watch,nextTick,onBeforeUnmount} from 'vue'
import Icon from './Icon.vue'
import CurveEditor from './CurveEditor.vue'
const {s}=defineProps({s:Object})
const seq=s.sequence, zoom=ref(1), curve=ref(false), hideEmpty=ref(false), folded=ref(false), scroller=ref(), thumbs=ref({})
// Reveal the pending strip once. Seeking or dragging must never recenter the view.
let beforePreview
watch(()=>s.move?.clipId,(id,previous)=>{
  if(id) {
    const el=scroller.value
    beforePreview={curve:curve.value,folded:folded.value,zoom:zoom.value,filter:hideEmpty.value,
      left:el?.scrollLeft||0,top:el?.scrollTop||0}
    curve.value=false;folded.value=false
    nextTick(()=>{
      const strip=scroller.value?.querySelector('.ds-pending')
      strip?.scrollIntoView({block:'nearest',inline:'nearest'})
      strip?.focus({preventScroll:true})
    })
  } else if(previous && beforePreview) {
    const prior=beforePreview
    beforePreview=null
    if(s.tl?.clips.some(c=>c.id===previous)) return
    curve.value=prior.curve;folded.value=prior.folded;zoom.value=prior.zoom;hideEmpty.value=prior.filter
    nextTick(()=>scroller.value?.scrollTo(prior.left,prior.top))
  }
})
const pct=n=>`${n/s.preview.timeline.durationFrames*100}%`
const span=c=>({left:pct(c.startFrame),width:pct(c.endFrame-c.startFrame)})
const shownSeconds=computed(()=>s.preview.timeline.durationFrames/s.tl.fps)
const step=computed(()=>shownSeconds.value/zoom.value>15?2:shownSeconds.value/zoom.value>9?1:.5)
const seekAt=e=>s.seek(e.offsetX/e.currentTarget.clientWidth*s.preview.timeline.durationFrames)
function setPreviewStart(e) {
  const c=seq.audition
  if(c && Number.isInteger(e.target.valueAsNumber)) {
    seq.shiftClip(c,e.target.valueAsNumber-c.startFrame)
    if(!seq.selection) seq.selectClip(seq.audition,false)
  }
  if(seq.audition) e.target.value=seq.audition.startFrame
}
const edge=e=>e.target.dataset.edge||'move'
const displayed=computed(()=>s.preview.timeline)
const cutIndex=computed(()=>s.keyDrag?.kind==='cut'?s.keyDrag.index:seq.selectedCut?seq.selection.index:-1)
const cutBound=field=>{const c=displayed.value.cameraCutTrack[cutIndex.value];return c && (field==='left'?c.startFrame:c.endFrame-1)}
const currentClip=computed(()=>displayed.value.clips.find(c=>c.id===seq.selectedClip?.id) || seq.selectedClip)
const chosen=(id,n)=>!!(seq.selection?.objectId===id && seq.selection.frames?.includes(n))
const moving=(id,n)=>s.keyDrag?.active && s.keyDrag.kind==='keys' && chosen(id,n)
const tracks=computed(()=>{
  const shown=s.keyDrag ? s.keyDrag.base : displayed.value
  return [...s.preview.cameras,...s.preview.objects].map(obj=>({obj,clips:displayed.value.clips.filter(c=>c.objectId===obj.id),
    frames:[...new Set(Object.values(shown.tracks[obj.id]||{}).flatMap(keys=>keys.map(k=>k.frame)))].sort((a,b)=>a-b)
  })).filter(r=>!hideEmpty.value || r.frames.length || r.clips.length)
})
function scale(multiplier) {
  zoom.value=multiplier===1?1:zoom.value*multiplier
  nextTick(()=>{const el=scroller.value;if(el) el.scrollLeft=el.scrollWidth*s.frame/s.preview.timeline.durationFrames-el.clientWidth/2})
}
const cutKey=c=>`${c.startFrame}-${c.cameraId}`
let timer
watch(()=>[s.scene,s.ready,s.locked,s.modelState],()=>{
  clearTimeout(timer)
  if(!s.ready||s.locked) return
  if(!s.tl) return
  const pending=s.tl.cameraCutTrack.slice()
  let i=0
  const fresh={}
  function next() {
    if(i>=pending.length) {thumbs.value=fresh;return}
    fresh[cutKey(pending[i])]=s.cutThumb(i)
    i++
    timer=setTimeout(next,50)
  }
  timer=setTimeout(next,250)
},{deep:true,immediate:true})
onBeforeUnmount(()=>clearTimeout(timer))
</script>
<style scoped>
.marquee{position:absolute;inset-block:0;border:1px solid var(--ds-accent);background:color-mix(in srgb,var(--ds-accent) 24%,transparent);border-radius:4px;pointer-events:none}.ds-keys:focus-visible{outline:2px solid var(--ds-accent);outline-offset:1px}
.ds-timeline.with-curve{max-height:46vh}.ds-transport{flex-wrap:nowrap;overflow:auto}.ds-transport>*{flex:none;white-space:nowrap}.ds-spacer{flex:1}.zoom{display:flex;align-items:center;background:var(--ds-bg);border-radius:8px;padding:2px}.zoom button{min-height:26px;padding:3px 7px}
.ds-track-scroll{padding-top:1px}.ds-track{row-gap:1px}.ds-track>:is(button,small){position:sticky;left:0;z-index:6;background:var(--ds-surface);align-self:stretch;display:flex;align-items:center}.ds-lane-name{padding-left:30px!important;height:28px}
.ds-rail .ds-segment{justify-content:flex-start;touch-action:none;cursor:grab;gap:4px;padding:0 10px;border:0;border-right:1px solid var(--ds-bg);min-width:0}.ds-segment:active{cursor:grabbing}.ds-segment b{overflow:hidden;text-overflow:ellipsis;font-weight:500}.ds-rail button.ds-segment[aria-pressed=true]{background:var(--ds-accent);color:var(--ds-on)}.ds-segment img{width:36px;height:22px;object-fit:contain;background:#141518;pointer-events:none}.ds-segment span{position:absolute;inset-block:0;width:9px;cursor:ew-resize}.ds-segment span:after{content:'';position:absolute;top:6px;bottom:6px;left:4px;background:currentColor;width:2px;opacity:.65;border-radius:3px}.ds-segment [data-edge=left]{left:0}.ds-segment [data-edge=right]{right:0}
.ds-rail .ds-tick[aria-pressed=true]{color:var(--ds-on);background:var(--ds-accent)}.ds-strip-controls{display:flex;height:40px;gap:10px;align-items:center;font-size:12px;overflow:auto;white-space:nowrap;flex:none;padding:4px var(--ds-pad);border-top:1px solid var(--ds-line)}.ds-strip-controls>*{flex:none}.ds-strip-controls label{margin:0}.ds-strip-controls select{max-width:180px}.ds-strip-controls button,.ds-strip-controls input,.ds-strip-controls select{min-height:28px;padding:3px 7px}.ds-strip-controls .clear{margin-left:auto}.warning{color:var(--ds-error)}
.ds-rail button[data-clip-id]{padding-inline:0;scroll-margin-inline-start:164px}
.ds-rail button[data-clip-id] b{padding-inline:10px;pointer-events:none}
.ds-rail button[data-clip-id] [data-edge]{width:min(9px,22%)}
.ds-rail button[data-clip-id] [data-edge]:after{left:50%;transform:translateX(-50%)}
.ds-rail button.ds-segment.ds-pending{background:var(--ds-accent);color:var(--ds-on);font-variant-numeric:tabular-nums}
.ds-rail button.ds-pending:focus-visible{outline-color:var(--ds-on);outline-offset:-3px}
.ds-rail button.ds-segment:disabled,.ds-rail button.ds-segment:disabled [data-edge]{cursor:default}
.ds-preview-controls strong{font-weight:600;color:var(--ds-accent)}.ds-preview-controls label{color:var(--ds-text)}.ds-preview-controls small{margin-left:8px}
</style>
