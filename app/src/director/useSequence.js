import { ref, computed, shallowRef, nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import { copy, uid, clamp, cutAt } from './document.js'
import { clipPreviewFrame, editClip, putClip, nearestSlot, trimCut, reorderCut, assignCut } from './segments.js'
import { moveKeyframe, collectKeys, placeKeys, eraseKeys, rangeFrames, snapFrame } from './timelineEdit.js'

// One preview, one commit, one undo step. The committed document stays unchanged while dragging.
export function useSequence({tl, scene, frame, selected, source, inspect, keyDrag, busy, move, movePlan, popup, stop, edit, notify, showError, dialog}) {
  const selection=ref(null), clipboard=shallowRef(null)
  // A pointer gesture is nested inside an action audition. Rebase each gesture on
  // the last accepted draft, never on the document or on its own previous move.
  const auditionId=computed(()=>move.value?.clipId)
  const working=computed(()=>auditionId.value ? movePlan.value?.timeline : tl.value)
  const live=computed(()=>keyDrag.value?.timeline || working.value)
  const audition=computed(()=>auditionId.value && live.value?.clips.find(c=>c.id===auditionId.value))
  const selectedClip=computed(()=>selection.value?.kind==='clip' && live.value?.clips.find(c=>c.id===selection.value.id && c.objectId===selected.value))
  const selectedCut=computed(()=>selection.value?.kind==='cut' && tl.value?.cameraCutTrack[selection.value.index])
  function blocked(kind,clipId) {
    if(busy.value || popup.value || !working.value || keyDrag.value) return true
    if(!move.value) return false
    if(!audition.value) return true
    return kind!=='keys' && kind!=='range' && !(kind==='clip' && clipId===auditionId.value)
  }
  const owner=id=>[...scene.value.objects,...scene.value.cameras].find(o=>o.id===id)
  function editable(id) {
    if(!id) return true
    const obj=owner(id)
    if(!obj || obj.locked) {showError('请先解锁对应的对象或机位。');return false}
    return true
  }
  function selectClip(c,seek=true) {
    if(blocked('clip',c.id)) return
    stop();selected.value=c.objectId;inspect.value='姿势'
    selection.value={kind:'clip',id:c.id,objectId:c.objectId}
    if(seek) frame.value=c.startFrame
  }
  function selectCut(index,seek=true) {
    if(blocked()||!tl.value.cameraCutTrack[index]) return
    stop();source.value='cuts';selection.value={kind:'cut',index}
    if(seek) frame.value=tl.value.cameraCutTrack[index].startFrame
  }
  function selectKey(id,n,toggle=false,seek=true) {
    if(blocked('keys')) return
    stop();selected.value=id;inspect.value='对象'
    const prev=selection.value
    let frames=[n]
    if(toggle && prev?.kind==='keys' && prev.objectId===id) frames=prev.frames.includes(n)?prev.frames.filter(f=>f!==n):[...prev.frames,n].sort((a,b)=>a-b)
    selection.value=frames.length?{kind:'keys',objectId:id,frames}:null
    if(seek) frame.value=n
  }
  function commit(next,id,kind,clipId,dragged=false) {
    if(blocked(kind,clipId)||!editable(id)) return false
    stop()
    if(auditionId.value) {
      const before=audition.value
      const after=next.clips.find(c=>c.id===auditionId.value)
      if(!after) return false
      if(kind==='clip' && !dragged) frame.value=clipPreviewFrame(before,after,'move',frame.value)
      movePlan.value={...movePlan.value,timeline:next}
      showError('')
      return true
    }
    return edit(()=>{scene.value.timeline=next})
  }
  function apply(fn,id,kind,clipId) {
    if(blocked(kind,clipId)||!editable(id)) return false
    try {return commit(fn(working.value),id,kind,clipId)} catch(error) {showError(error);return false}
  }
  function beginPreview(kind,id,clipId) {
    if(blocked(kind,clipId) || !editable(id)) return false
    stop();showError('')
    keyDrag.value={kind,objectId:id,clipId,base:working.value,timeline:working.value,active:false,at:frame.value}
    return true
  }
  function preview(fn) {
    const d=keyDrag.value
    if(!d) return
    try {keyDrag.value={...d,timeline:fn(d.base),active:true,issue:''}}
    catch(error) {keyDrag.value={...d,timeline:d.base,active:true,issue:error.message}}
  }
  function cancel(event) {
    const d=keyDrag.value
    if(!d || (event?.pointerId!=null && d.pointerId!==event.pointerId)) return
    keyDrag.value=null
    if(d.active && d.kind==='clip' && auditionId.value) frame.value=d.at
    if(d.active) notify(d.kind==='keys'?'已取消移动关键帧':'已取消本次调整')
  }
  function finish() {
    const d=keyDrag.value
    keyDrag.value=null
    if(!d?.active || d.base!==working.value) return false
    if(d.issue) {showError(d.issue);return false}
    if(d.base===d.timeline) return false
    const accepted=commit(d.timeline,d.objectId,d.kind,d.clipId,true)
    if(!accepted && d.kind==='clip' && auditionId.value) frame.value=d.at
    return accepted
  }
  function start(e,kind,item,op='move',n) {
    const clipId=kind==='clip'?item.id:undefined
    if(!e.isPrimary || e.button!==0 || blocked(kind,clipId)) return
    const el=e.currentTarget, rail=el.closest('.ds-rail')
    if(!rail?.clientWidth) return
    const objectId=kind==='keys' || kind==='range'?item:kind==='clip'?item.objectId:null
    if(kind==='range') {
      const rect=rail.getBoundingClientRect()
      n=clamp(Math.round((e.clientX-rect.left)/rect.width*working.value.durationFrames),0,working.value.durationFrames-1)
      if(!working.value.tracks[objectId]) return
    }
    const toggle=e.shiftKey||e.metaKey||e.ctrlKey
    const prev=selection.value
    if(kind==='keys') {
      if(!toggle && !(prev?.objectId===item && prev.frames?.includes(n))) selectKey(item,n,false,false)
    } else if(kind==='clip') selectClip(item,false)
    else if(kind==='cut') selectCut(item,false)
    if(!beginPreview(kind,objectId,clipId)) return
    e.preventDefault();e.stopPropagation();el.focus({preventScroll:true});el.setPointerCapture(e.pointerId)
    const frames=selection.value?.frames||[n]
    keyDrag.value={...keyDrag.value,node:el,pointerId:e.pointerId,startX:e.clientX,width:rail.getBoundingClientRect().width,
      fromFrame:n,toFrame:n,frames,toggle,op,item,shift:0,index:kind==='cut'?item:undefined}
  }
  function drag(e) {
    const d=keyDrag.value
    if(!d || d.pointerId!==e.pointerId || d.kind==='curve') return
    const dx=e.clientX-d.startX
    if(!d.active && Math.abs(dx)<3) return
    e.preventDefault();e.stopPropagation()
    let shift=Math.round(dx/d.width*d.base.durationFrames)
    if(d.kind==='range') {
      const toFrame=clamp(d.fromFrame+shift,0,d.base.durationFrames-1)
      keyDrag.value={...d,active:true,toFrame,shift:toFrame-d.fromFrame}
      return
    }
    if(d.kind==='keys' && e.altKey) {
      const goal=d.fromFrame+dx/d.width*d.base.durationFrames
      shift=Math.round(snapFrame(d.base,goal,frame.value,d.width))-d.fromFrame
    }
    if(d.active && d.shift===shift) return
    if(d.kind==='keys') {
      if(d.toggle) return
      shift=clamp(shift,-d.frames[0],d.base.durationFrames-1-d.frames.at(-1))
      const target=d.fromFrame+shift
      const moved=moveKeys(d.base,d.objectId,d.frames,shift)
      keyDrag.value={...d,active:true,shift,toFrame:target,...moved}
    } else if(d.kind==='clip') {
      keyDrag.value={...d,shift}
      preview(base=>editClip(base,d.item.id,d.op,shift))
      if(auditionId.value) frame.value=keyDrag.value.issue ? d.at : clipPreviewFrame(d.item,audition.value,d.op,d.at)
    } else {
      const cuts=d.base.cameraCutTrack, cut=cuts[d.item]
      const pos=cut.startFrame+shift
      const index=d.op==='move' ? Math.max(0,cuts.findLastIndex(c=>c.startFrame<=pos+(cut.endFrame-cut.startFrame)/2)) : d.item
      keyDrag.value={...d,shift,index}
      preview(base=>d.op==='move'?reorderCut(base,d.item,index):trimCut(base,d.item,d.op,d.op==='left'?pos:cut.endFrame+shift))
    }
  }
  function focusKey(id,n) {
    nextTick(()=>[...dialog.value?.querySelectorAll('[data-key-frame]')||[]].find(el=>el.dataset.keyObject===id && Number(el.dataset.keyFrame)===n)?.focus({preventScroll:true}))
  }
  function end(e) {
    if(!keyDrag.value || keyDrag.value.pointerId!==e.pointerId) return
    drag(e)
    const d=keyDrag.value
    if(!d.active) {
      keyDrag.value=null
      if(d.kind==='keys') selectKey(d.objectId,d.fromFrame,d.toggle)
      if(d.kind==='clip') selectClip(d.item)
      if(d.kind==='cut') selectCut(d.item)
      return
    }
    if(d.kind==='range') {
      keyDrag.value=null
      const frames=rangeFrames(d.base,d.objectId,d.fromFrame,d.toFrame)
      if(frames.length) {
        selectKey(d.objectId,frames[0],false,false)
        selection.value.frames=frames
        focusKey(d.objectId,frames[0])
      } else selection.value=null
      return
    }
    if(!finish()) return
    if(d.kind==='keys') {
      selection.value={kind:'keys',objectId:d.objectId,frames:d.frames.map(n=>n+d.shift)}
      focusKey(d.objectId,d.toFrame)
      if(!auditionId.value || d.replaced) notify(`关键帧已移至第 ${d.toFrame} 帧${d.replaced?'，替换该帧旧值':''}`)
    } else if(d.kind==='cut') selectCut(d.index,false)
  }
  function moveKeys(base,id,frames,shift) {
    if(frames.length===1) return moveKeyframe(base,id,frames[0],frames[0]+shift)
    return placeKeys(eraseKeys(base,id,frames),id,collectKeys(base,id,frames),frames[0]+shift)
  }
  function moveSelection(shift) {
    const {kind,objectId:id,frames,index}=selection.value || {}
    if(kind==='keys') {
      shift=clamp(shift,-frames[0],working.value.durationFrames-1-frames.at(-1))
      if(!shift) return
      if(apply(t=>moveKeys(t,id,frames,shift).timeline,id,'keys')) {
        selection.value.frames=frames.map(n=>n+shift);focusKey(id,frames[0]+shift)
      }
    } else if(selectedClip.value) shiftClip(selectedClip.value,shift)
    else if(audition.value) {
      selectClip(audition.value,false)
      shiftClip(audition.value,shift)
    } else if(selectedCut.value) {
      const next=index+Math.sign(shift)
      if(apply(t=>reorderCut(t,index,next))) selectCut(next)
    }
  }
  function shiftClip(c,shift) {
    if(!c || !Number.isInteger(shift)) return false
    return apply(t=>editClip(t,c.id,'move',shift),c.objectId,'clip',c.id)
  }
  function removeSelection() {
    const {kind,objectId:id,frames,index}=selection.value || {}
    if(kind==='keys' && apply(t=>eraseKeys(t,id,frames),id)) selection.value=null
    if(selectedClip.value && apply(t=>({...t,clips:t.clips.filter(c=>c.id!==selectedClip.value.id)}),id)) selection.value=null
    if(selectedCut.value && apply(t=>{
      const cuts=copy(t.cameraCutTrack), [removed]=cuts.splice(index,1)
      if(index) cuts[index-1].endFrame=removed.endFrame
      return {...t,cameraCutTrack:cuts}
    })) {selection.value=null;if(!tl.value.cameraCutTrack.length) source.value='camera'}
  }
  function keysShortcut(e) {
    if(e.target.closest('input:not([type=range]),select,textarea') || keyDrag.value || blocked('keys')) return
    const k=e.key.toLowerCase(), mod=e.ctrlKey||e.metaKey
    const button=e.target.closest('[data-key-frame]')
    const actionKey=['delete','backspace'].includes(k) || (e.altKey && ['arrowleft','arrowright'].includes(k)) || (mod&&['c','v','d'].includes(k))
    if(!actionKey) return
    if(auditionId.value && !(e.altKey && ['arrowleft','arrowright'].includes(k))) {e.preventDefault();e.stopPropagation();return}
    const clipButton=e.target.closest('[data-clip-id]')
    if(clipButton) {
      const c=working.value.clips.find(c=>c.id===clipButton.dataset.clipId)
      if(!c || blocked('clip',c.id)) return
      if(c.id!==selectedClip.value?.id) selectClip(c,false)
    }
    if(button && (!selection.value?.frames?.includes(+button.dataset.keyFrame)||selection.value.objectId!==button.dataset.keyObject)) selectKey(button.dataset.keyObject,+button.dataset.keyFrame,false,false)
    const {kind,objectId:id,frames}=selection.value || {}
    if(k==='delete'||k==='backspace') {e.stopPropagation();e.preventDefault();return removeSelection()}
    if(e.altKey && ['arrowleft','arrowright'].includes(k)) {
      e.stopPropagation();e.preventDefault();return moveSelection((k==='arrowleft'?-1:1)*(e.shiftKey?10:1))
    }
    if(!mod||!['c','v','d'].includes(k)) return
    e.preventDefault();e.stopPropagation()
    if(k!=='v') {
      if(kind==='keys') clipboard.value={id,keys:collectKeys(tl.value,id,frames)}
      else if(selectedClip.value) clipboard.value={id,clip:copy(selectedClip.value)}
      else return
      if(k==='c') return notify('已复制时间轴选区')
    }
    const data=clipboard.value
    if(!data || !owner(data.id)) return
    if(data.clip?.motion && !owner(data.id).rig) return showError('请选择带蒙皮的角色。')
    if(data.keys) {
      const target=k==='v'?frame.value:frames.at(-1)+1
      if(apply(t=>placeKeys(t,data.id,data.keys,target).timeline,data.id)) {
        selectKey(data.id,target);selection.value.frames=[...new Set(data.keys.map(k=>target+k.offset))].sort((a,b)=>a-b);focusKey(data.id,target)
      }
    } else {
      const clip=data.clip, len=clip.endFrame-clip.startFrame
      const start=k==='v'?frame.value:nearestSlot(tl.value,data.id,clip.endFrame,len)
      if(start==null) return showError('没有足够的空闲时间，请先延长时间轴。')
      const added={...clip,id:uid(),startFrame:start,endFrame:start+len}
      if(apply(t=>putClip(t,added),data.id)) selectClip(added)
    }
  }
  function modifyClip(patch) {
    const c=selectedClip.value
    if(c) apply(t=>putClip(t,{...c,...patch}),c.objectId)
  }
  function addCut(cameraId) {
    if(!scene.value.cameras.some(c=>c.id===cameraId)) return
    if(apply(t=>{const next={...t};cutAt(next,cameraId,frame.value);return next})) selectCut(tl.value.cameraCutTrack.findIndex(c=>c.startFrame===frame.value))
  }
  function changeCut(field,value) {
    const i=selection.value?.index
    if(selectedCut.value) apply(t=>field==='camera'?assignCut(t,i,value,scene.value.cameras):trimCut(t,i,field,value))
  }
  watch(selected,id=>{if(selection.value?.objectId && selection.value.objectId!==id) selection.value=null})
  watch(tl,t=>{
    if(!t) {selection.value=null;clipboard.value=null}
    else if(selection.value?.kind==='clip' && !selectedClip.value) selection.value=null
    else if(selection.value?.kind==='cut' && !selectedCut.value) selection.value=null
  })
  onMounted(()=>window.addEventListener('blur',cancel))
  onBeforeUnmount(()=>window.removeEventListener('blur',cancel))
  return {working,audition,shiftClip,selection,selectedClip,selectedCut,selectClip,selectCut,selectKey,apply,beginPreview,preview,finish,cancel,start,drag,end,keysShortcut,moveSelection,removeSelection,modifyClip,changeCut,addCut}
}
