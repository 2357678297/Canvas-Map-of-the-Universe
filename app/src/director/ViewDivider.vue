<template>
  <div class="divider" role="separator" tabindex="0" aria-label="导演视角宽度" aria-orientation="vertical" aria-valuemin="30" aria-valuemax="70" :aria-valuenow="Math.round(model)" title="拖动调整分屏，双击等分"
    @pointerdown="start" @pointermove="resize" @pointerup="finish" @pointercancel="cancel" @lostpointercapture="finish" @dblclick="model=50"
    @keydown.left.prevent.stop="adjust(-2)" @keydown.right.prevent.stop="adjust(2)" @keydown.home.prevent.stop="model=30" @keydown.end.prevent.stop="model=70" @keydown.esc.prevent.stop="cancel" />
</template>
<script setup>
import {clamp} from './document.js'
const model=defineModel({type:Number,required:true})
let grab
function start(e){
  if(!e.isPrimary||e.button!==0)return
  e.currentTarget.setPointerCapture(e.pointerId)
  grab={id:e.pointerId,x:e.clientX,width:e.currentTarget.parentElement.clientWidth,value:model.value}
}
function resize(e){if(grab?.id===e.pointerId) model.value=clamp(grab.value+(e.clientX-grab.x)/grab.width*100,30,70)}
function finish(e){if(grab?.id===e.pointerId)grab=null}
function cancel(){if(grab)model.value=grab.value;grab=null}
function adjust(dx){model.value=clamp(model.value+dx,30,70)}
</script>
<style scoped>
.divider{position:absolute;left:var(--split);top:0;bottom:0;width:14px;transform:translateX(-50%);cursor:col-resize;touch-action:none;display:grid;place-items:center;z-index:1}
.divider::before{content:'';position:absolute;inset:0 6px;background:var(--ds-raised)}.divider::after{content:'';position:relative;width:5px;height:36px;background:var(--ds-muted);border-radius:5px}.divider:is(:focus-visible,:hover,:active)::after{background:var(--ds-accent);box-shadow:0 0 0 3px var(--ds-bg)}.divider:focus-visible{outline:2px solid var(--ds-accent)}
</style>
