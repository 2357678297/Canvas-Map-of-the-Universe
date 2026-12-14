<template>
  <section class="ds-timeline" aria-label="动态时间轴" :inert="!!s.path && !s.movePlan">
    <div class="ds-transport">
      <button title="上一帧" aria-label="上一帧" @click="s.seek(s.frame-1)"><Icon name="prev"/></button>
      <button :title="s.playing?'暂停':'播放'" :aria-label="s.playing?'暂停':'播放'" @click="s.play"><Icon :name="s.playing?'pause':'play'"/></button>
      <button title="下一帧" aria-label="下一帧" @click="s.seek(s.frame+1)"><Icon name="next"/></button>
      <button title="循环播放" aria-label="循环播放" :aria-pressed="s.tl.loop" @click="s.edit(()=>s.tl.loop=!s.tl.loop)"><Icon name="repeat"/></button>
      <output>{{ (s.frame/s.tl.fps).toFixed(2) }} s · {{s.frame}} f</output>
      <select v-model.number="s.speed" aria-label="播放倍速" :disabled="s.playing"><option v-for="v in [.25,.5,1,1.5,2]" :key="v" :value="v">{{v}}×</option></select>
      <label>时长<input type="number" min="1" max="15" step=".25" :disabled="s.locked" :value="s.duration" @change="s.setDuration($event.target.value);$event.target.value=s.duration"/>秒</label>
      <small>{{s.tl.fps}} FPS</small><div class="ds-spacer"></div>
      <label>插值<select v-model="s.interpolation" aria-label="新关键帧插值"><option value="smooth">平滑</option><option value="linear">线性</option><option value="hold">保持</option></select></label>
      <button class="ds-secondary" :disabled="s.locked" @click="s.cut"><Icon name="add"/>添加分镜</button>
    </div>
    <div class="ds-track-scroll">
      <div class="ds-track"><small>时间轴</small><div class="ds-rail ds-ruler">
        <span v-for="i in Math.ceil(s.duration)" :key="i" :style="{left:pct((i-1)*s.tl.fps)}">{{i-1}}s</span>
        <input type="range" aria-label="播放头" min="0" :max="s.tl.durationFrames-1" :value="s.frame" @input="s.seek($event.target.value)" />
      </div></div>
      <div v-for="row in tracks" :key="row.obj.id" class="ds-track">
        <button class="ds-track-name" :title="row.obj.name" @click="s.pick(row.obj.id)"><Icon :name="row.obj.type==='camera'?'camera':row.obj.type==='actor'?'actor':'shape'"/><span>{{row.obj.name}}</span></button>
        <div class="ds-rail" @click.self="seekAt">
          <button v-for="c in row.clips" :key="c.id" class="ds-segment" :style="span(c)" @click="s.seek(c.startFrame);s.pick(c.objectId);s.inspect='姿势'">{{c.name}}</button>
          <button v-for="n in row.frames" :key="n" class="ds-tick" :style="{left:pct(n)}" :aria-label="`${row.obj.name} 第 ${n} 帧`" :title="`第 ${n} 帧`" @click="s.seek(n);s.pick(row.obj.id)"><Icon name="diamond"/></button>
          <i :style="{left:pct(s.frame)}"></i>
        </div>
      </div>
      <div class="ds-track"><small>分镜编排</small><div class="ds-rail" @click.self="seekAt">
        <span v-for="c in s.tl.cameraCutTrack" :key="c.startFrame" class="ds-segment ds-cut" :style="span(c)"><button @click="s.seek(c.startFrame);s.source='cuts'">{{ s.scene.cameras.find(o=>o.id===c.cameraId)?.name }}</button><button :title="'移除分镜 '+c.startFrame" :aria-label="'移除分镜 '+c.startFrame" @click="s.deleteCut(c)"><Icon name="close"/></button></span>
        <i :style="{left:pct(s.frame)}"></i>
      </div></div>
    </div>
  </section>
</template>
<script setup>
import {computed} from 'vue'
import Icon from './Icon.vue'
const {s}=defineProps({s:Object})
const pct=n=>`${n/s.tl.durationFrames*100}%`
const span=c=>({left:pct(c.startFrame),width:pct(c.endFrame-c.startFrame)})
const seekAt=e=>s.seek(e.offsetX/e.currentTarget.clientWidth*s.tl.durationFrames)
const tracks=computed(()=>[...s.preview.cameras,...s.preview.objects].map(obj=>({ obj,clips:s.preview.timeline.clips.filter(c=>c.objectId===obj.id),
  frames:[...new Set(Object.values(s.preview.timeline.tracks[obj.id]||{}).flatMap(keys=>keys.map(k=>k.frame)))].sort((a,b)=>a-b)
})).filter(r=>r.frames.length || r.clips.length || r.obj.id===s.scene.cameraId || r.obj.id===s.selected))
</script>
