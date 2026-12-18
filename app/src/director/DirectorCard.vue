<template>
  <section class="director-card">
    <div class="director-cover">
      <img v-if="cover" :src="`/api/canvas/images/${encodeURIComponent(cover.assetId)}/preview`" alt="最近拍摄的镜头" draggable="false" />
      <svg v-else viewBox="0 0 352 184" aria-hidden="true" fill="none">
        <defs>
          <radialGradient :id="glow" cx=".32" cy=".72" r=".78"><stop stop-color="#49677e"/><stop offset="1" stop-color="#161d29"/></radialGradient>
          <linearGradient :id="light" x2=".88" y2=".9"><stop stop-color="#e7f4fa"/><stop offset=".57" stop-color="#96acbf"/><stop offset="1" stop-color="#46576b"/></linearGradient>
          <radialGradient :id="ball" cx=".27" cy=".2" r=".8"><stop stop-color="#ffead1"/><stop offset=".55" stop-color="#e09d69"/><stop offset="1" stop-color="#85523d"/></radialGradient>
        </defs>
        <path :fill="`url(#${glow})`" d="M0 0h352v184H0z"/>
        <g stroke="#c3e4ff" opacity=".15" stroke-width=".7"><path v-for="i in 21" :key="i" :d="`M165 63 L${(i-11)*69+176} 184`"/><path d="M0 92h352M0 100h352M0 112h352M0 128h352M0 152h352M0 181h352"/></g>
        <ellipse cx="192" cy="141" rx="88" ry="11" fill="#101a29" fill-opacity=".4"/>
        <path d="M128 126V75a35 35 0 0 1 70 0v51h-19V75a16 16 0 0 0-32 0v51z" :fill="`url(#${light})`"/>
        <path d="M162 40q49-3 49 36v46l-13 4V75q-1-31-36-35M147 126l11-4V75q0-10 8-15-18-2-19 15" fill="#455669"/>
        <ellipse cx="225" cy="116" rx="28" ry="8" fill="#d0deea"/><path d="M197 116v22a28 8 0 0 0 56 0v-22a28 8 0 0 1-56 0" :fill="`url(#${light})`"/>
        <circle cx="225" cy="92" r="23" :fill="`url(#${ball})`"/>
        <path d="m91 123 19-10 22 9-21 11z" fill="#dae5ec"/><path d="m91 123 20 10v20l-20-11z" fill="#9eb6c6"/><path d="m111 133 21-11v20l-21 11z" fill="#586a7c"/>
        <path d="M20 31V18h14m284 0h14v13M20 153v13h14m284 0h14v-13" stroke="white" stroke-opacity=".6" stroke-width="1.4"/>
      </svg>
    </div>
    <footer><div><strong>导演台</strong><small>{{ scene.objects.length ? `${scene.objects.length} 个对象 · ${scene.cameras.length} 个机位` : '布置场景，设计镜头' }}</small></div>
      <button type="button" class="director-open" aria-haspopup="dialog" @pointerdown.stop @dblclick.stop @click.stop="$emit('open')">进入导演台<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 3 5 5-5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
    </footer>
  </section>
</template>
<script setup>
import { computed, useId } from 'vue'
const props = defineProps({card:{type:Object,required:true}})
defineEmits(['open'])
const scene = computed(()=>{
  const doc=props.card.director, data=doc?.[doc?.workspace]
  return {objects:data?.objects||[],cameras:data?.cameras||[]}
})
const cover = computed(()=>{
  return ['staging','performance'].map(k=>props.card.director?.[k]?.captures?.at?.(-1)).filter(Boolean).sort((a,b)=>b.time-a.time)[0]
})
const glow = useId(), light = useId(), ball = useId()
</script>
<style scoped>
.director-card{width:100%;height:100%;display:grid;grid-template-rows:minmax(0,1fr) auto;overflow:hidden;border-radius:inherit;background:var(--canvas-float-bg);color:var(--canvas-float-text);text-align:left;cursor:grab}
.director-cover{background:#161d29;overflow:hidden;pointer-events:none}
.director-cover>*{width:100%;height:100%;object-fit:contain;display:block}
.director-card footer{display:flex;align-items:center;justify-content:space-between;padding:13px 16px;gap:10px}
.director-card footer div{display:grid;gap:4px;font-size:15px;line-height:1.4}
.director-card small{font-size:12px;color:var(--canvas-float-muted)}
.director-open{display:flex;align-items:center;gap:6px;flex:none;font:inherit;font-size:13px;font-weight:600;color:var(--canvas-float-bg);background:var(--canvas-float-text);border:0;border-radius:20px;padding:9px 12px 9px 16px;cursor:pointer}
.director-open svg{width:14px;height:14px}.director-open:hover{opacity:.86}.director-open:focus-visible{outline:2px solid var(--canvas-ui-accent);outline-offset:3px}
</style>
