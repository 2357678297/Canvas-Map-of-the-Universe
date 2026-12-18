import { ref, shallowRef, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { copy, uid, clamp, createObject, cameraFor, evaluateObject, bridgeScene, writeKey, hasKey, changeValue, composeCamera, planMove, durationLimit, outputSize, poses, xyz, followsPath, actors, shapes } from './document.js'
import { createRuntime } from './runtime.js'
import { photograph, exportMovie } from './encoder.js'
import { startPath, planPath, maxPoints } from './paths.js'
import { requiredAssets } from './resources.js'
import { useSequence } from './useSequence.js'
import { useLibrary } from './useLibrary.js'
import { startEmptyPerformance,copySubject,pasteSubject } from './sceneEdits.js'

export function useDirector(bridge, close) {
  const doc = ref(copy(bridge.initial)), original = shallowRef(JSON.stringify(doc.value))
  const dynamic = computed(()=>doc.value.workspace==='performance')
  const scene = computed(()=>doc.value[doc.value.workspace]), tl = computed(()=>scene.value.timeline)
  const frame=ref(0), selected=ref(''), playing=ref(false), view=ref('free'), tool=ref('select'), source=ref('camera')
  const dialog=ref(), canvas=ref(), monitor=ref(), panel=ref(), popup=ref(''), info=ref(''), error=ref(''), busy=ref(''), ready=ref(false)
  const tab=ref('角色'), inspect=ref('对象'), filter=ref(''), thumbs=ref({}), speed=ref(1), interpolation=ref('smooth')
  const past=shallowRef([]), future=shallowRef([]), move=ref(null), movePlan=shallowRef(null), progress=ref(0), restored=shallowRef(null)
  const keyDrag=shallowRef(null)
  const exportOptions=ref({fps:24,longEdge:1280,source:'camera',simple:false}), pendingMedia=shallowRef(null)
  const clip=ref({name:'行走',seconds:2,speed:1,loop:true,transitionInFrames:0})
  const changed=computed(()=>JSON.stringify(doc.value)!==original.value)
  const path = computed(()=>move.value?.path ? move.value : null)
  const preview=computed(()=>{
    const plan=movePlan.value, data=scene.value, drag=keyDrag.value
    const timeline=drag ? drag.timeline : plan?.timeline
    if(!timeline) return data
    const temp=plan?.camera
    const objects=plan?.facing ? data.objects.map(o=>o.id===plan.facing.id ? {...o,pathFacingEnabled:plan.facing.enabled} : o) : data.objects
    return {...data,objects,timeline,...(temp?{cameraId:temp.id,cameras:[...data.cameras,temp]}:{})}
  })
  const entries=computed(()=>[...scene.value.cameras,...scene.value.objects])
  const item=computed(()=>entries.value.find(o=>o.id===selected.value))
  const evaluated=computed(()=>item.value && evaluateObject(preview.value,item.value,frame.value))
  const facing=computed(()=>followsPath(preview.value,item.value))
  const camera=computed(()=>cameraFor(preview.value,frame.value,source.value))
  const currentShot=computed(()=>evaluateObject(preview.value,camera.value,frame.value))
  const duration=computed(()=>tl.value ? tl.value.durationFrames/tl.value.fps : 0)
  const media=computed(()=>[...doc.value.staging.captures,...doc.value.performance.captures,...doc.value.exports].sort((a,b)=>b.time-a.time))
  const locked=computed(()=>!!busy.value || playing.value || !!move.value || !!keyDrag.value)
  const shotSize=computed(()=>outputSize(scene.value.aspectRatio,exportOptions.value.longEdge))
  watch(facing,enabled=>{if(enabled && tool.value==='rotate') tool.value='select'})
  let runtime, playRequest, infoTimer, abort, disposed=false, priorFocus, lastDraft=''
  function notify(text) { info.value=text; clearTimeout(infoTimer); infoTimer=setTimeout(()=>{info.value=''},2600) }
  function showError(err) { error.value = err?.message || String(err || '') }
  function update() {
    runtime?.update({data:preview.value, frame:frame.value,id:selected.value,tool:move.value || (tool.value==='rotate' && facing.value)?'select':tool.value,view:view.value,
      playing:playing.value,source:source.value,path:path.value,previewing:!!movePlan.value})
  }
  watch([preview,frame,selected,tool,view,playing,source,path],update,{deep:true,flush:'post'})
  function storeDraft() {
    const key=JSON.stringify(doc.value)
    if (key===lastDraft) return
    lastDraft=key
    bridge.draft(doc.value).then(ok=>{if(!ok) showError('本地草稿写入失败，请使用保存。')}).catch(showError)
  }
  function edit(fn, allowBusy=false) {
    if (keyDrag.value || (!allowBusy && locked.value)) return false
    error.value=''
    const before=copy(doc.value)
    try { fn() } catch(e) { doc.value=before; showError(e); return false }
    if (JSON.stringify(before)===JSON.stringify(doc.value)) return true
    past.value=[...past.value.slice(-99),before]; future.value=[]
    storeDraft(); return true
  }
  function undo(redo=false) {
    const from=redo?future:past, to=redo?past:future
    if (locked.value || !from.value.length) return
    to.value=[...to.value,copy(doc.value)]
    doc.value=from.value.at(-1); from.value=from.value.slice(0,-1)
    frame.value=Math.min(frame.value,(tl.value?.durationFrames||1)-1)
    sequence.selection.value=null
    if (!item.value) selected.value=''
    if(!tl.value?.cameraCutTrack.length) source.value='camera'
    storeDraft()
  }
  function stop() { cancelAnimationFrame(playRequest); playing.value=false }
  function seek(n) { if(keyDrag.value) return; stop(); frame.value=Math.round(clamp(n,0,preview.value.timeline.durationFrames-1)) }
  function play() {
    if (!tl.value || busy.value || keyDrag.value || (path.value && !movePlan.value)) return
    if (playing.value) return stop()
    const audition=sequence.audition.value
    const start=audition?.startFrame ?? move.value?.start ?? 0
    const end=audition ? audition.endFrame-1 : move.value?.end ?? (tl.value.durationFrames-1)
    if (frame.value>=end || frame.value<start) frame.value=start
    const at=performance.now(), base=frame.value
    playing.value=true
    function tick(now) {
      if (!playing.value) return
      let f=base+Math.floor((now-at)*tl.value.fps*speed.value/1000)
      if (f>end && (!tl.value.loop || move.value)) { frame.value=end; stop(); return }
      frame.value=start+(f-start)%(end-start+1)
      playRequest=requestAnimationFrame(tick)
    }
    playRequest=requestAnimationFrame(tick)
  }
  function show(name) {
    if (busy.value || move.value || keyDrag.value) return
    error.value=''; stop(); priorFocus=document.activeElement
    if(name==='export') exportOptions.value.source=source.value
    popup.value=name
    nextTick(()=>{ if (panel.value && !panel.value.open) panel.value.showModal() })
  }
  function dismiss() {
    if (busy.value) return
    if (popup.value==='restore') return
    panel.value?.close(); popup.value=''; error.value=''
    if(priorFocus?.isConnected) priorFocus.focus({preventScroll:true})
  }
  function requestClose() {
    if(keyDrag.value) return sequence.cancel()
    if (busy.value) return
    if (path.value) return finishPath(false)
    if (move.value) return finishMove(false)
    if (popup.value) return dismiss()
    stop()
    if (changed.value || pendingMedia.value) show('exit')
    else { bridge.discard().catch(()=>{}); close() }
  }
  async function discard() {
    if (busy.value) return
    busy.value='正在关闭'
    try { await bridge.discard(); close() } catch(e) { showError(e) } finally {busy.value=''}
  }
  async function save(exit=false,asset=null) {
    if (busy.value || move.value || keyDrag.value) return
    stop(); busy.value='正在保存'; error.value=''
    try {
      const warning=await bridge.save(doc.value,asset)
      original.value=JSON.stringify(doc.value); lastDraft=''
      if (exit) close()
      else if(warning) showError(warning)
      else notify(asset ? '镜头已添加到画布' : '导演台已保存')
    } catch(e) { showError(e) } finally { busy.value='' }
  }
  function applyHistory(previous) {
    if(!previous || busy.value || pendingMedia.value) return showError('请先保存未入库的镜头。')
    if(!edit(()=>{doc.value=copy(previous)})) return
    selected.value='';frame.value=0;source.value='camera';view.value='free';inspect.value='对象'
    sequence.selection.value=null
    dismiss();notify('历史版本已恢复到编辑区，可撤销。')
  }
  async function recover(accept) {
    try {
      if (accept) edit(()=>{doc.value=copy(restored.value)})
      else await bridge.discard()
      restored.value=null; popup.value=''; dismiss()
    } catch(err) {showError(err)}
  }
  function switchMode(sync) {
    if(!edit(()=>sync==='empty' ? startEmptyPerformance(doc.value) : bridgeScene(doc.value,sync,frame.value,source.value))) return
    sequence.selection.value=null
    frame.value=0; selected.value=''; inspect.value='对象'; view.value='free'; source.value='camera'; tab.value='角色'
    dismiss()
  }
  function pick(id) {
    if (locked.value) return
    sequence.selection.value=null
    selected.value=id; inspect.value='对象'
    if (item.value?.type==='camera') {
      source.value='camera'
      if (scene.value.cameraId!==id) edit(()=>{scene.value.cameraId=id})
    }
  }
  function setCamera(id) { if(id==='cuts') source.value='cuts'; else pick(id) }
  function add(asset) {
    const obj=createObject(asset,scene.value.objects.length)
    if(obj.modelId) {
      const dir=obj.position.x<0?-1:1
      const occupied=scene.value.objects.filter(o=>o.visible).map(o=>evaluateObject(scene.value,o,frame.value))
      for(let pass=0;pass<occupied.length;pass++) {
        const other=occupied.find(o=>Math.abs(o.position.z-obj.position.z)<(obj.dimensions.z+(o.dimensions?.z||.4)*o.scale.z)/2+.1 && Math.abs(o.position.x-obj.position.x)<(obj.dimensions.x+(o.dimensions?.x||.6)*o.scale.x)/2+.1)
        if(!other) break
        obj.position.x=other.position.x+dir*((obj.dimensions.x+(other.dimensions?.x||.6)*other.scale.x)/2+.16)
      }
    }
    const count=scene.value.objects.filter(o=>o.label===obj.label).length
    if(count) obj.name+=' '+(count+1)
    if(edit(()=>scene.value.objects.push(obj))) { pick(obj.id); tool.value='translate'; view.value='free' }
  }
  const modelState=ref({})
  const requiredModels=computed(()=>[...new Set([...requiredAssets(scene.value),...(doc.value.motions || []).map(m=>m.id)])])
  async function restoreModels() {
    if(!runtime || disposed) return
    for(const id of requiredModels.value) {
      if (runtime.library.has(id) || modelState.value[id]==='loading') continue
      modelState.value[id]='loading'
      try { await runtime.library.restore(id); modelState.value[id]='ready' }
      catch { modelState.value[id]='missing' }
      if(disposed) return
      update()
    }
  }
  watch([ready,requiredModels],restoreModels)
  const sequence=useSequence({tl,scene,frame,selected,source,inspect,keyDrag,busy,move,movePlan,popup,stop,edit,notify,showError,dialog})
  const catalog=useLibrary({doc,item,scene,frame,locked,busy,modelState,library:()=>disposed?null:runtime?.library,refresh:update,show,dismiss,add,edit,notify,showError})
  const importModel=(event,original)=>catalog.loadFile(event,'model',original)
  function cutThumb(index) {
    if(!runtime || locked.value || !tl.value) return ''
    const cut=tl.value.cameraCutTrack[index]
    if(!cut) return ''
    const thumb=document.createElement('canvas')
    Object.assign(thumb,outputSize(scene.value.aspectRatio,96))
    try {
      if(!runtime.cutPreview(scene.value,cut.startFrame,thumb)) return ''
      return thumb.toDataURL('image/jpeg',.8)
    } catch { return '' }
  }
  function addCamera(label) {
    const subject = item.value && item.value.type!=='camera' ? evaluated.value : scene.value.objects.find(o=>o.visible)
    const fg=scene.value.objects.find(o=>o.type==='actor' && o.visible && o.id!==subject?.id)
    let cam
    if(edit(()=>{
      cam=composeCamera(label,subject,runtime.view(),fg)
      cam.name+=' '+(scene.value.cameras.length+1); scene.value.cameras.push(cam); scene.value.cameraId=cam.id
    })) pick(cam.id)
  }
  function remove() {
    const target=item.value
    if (!target || target.locked) return
    edit(()=>{
      const data=scene.value
      if (target.type==='camera') {
        if(data.cameras.length===1) throw Error('请至少保留一个机位。')
        if(tl.value?.cameraCutTrack.some(c=>c.cameraId===target.id)) throw Error('请先移除引用这个机位的分镜。')
        data.cameras=data.cameras.filter(o=>o.id!==target.id)
        if(data.cameraId===target.id) data.cameraId=data.cameras[0].id
      } else data.objects=data.objects.filter(o=>o.id!==target.id)
      if (tl.value) {
        delete tl.value.tracks[target.id]; tl.value.clips=tl.value.clips.filter(c=>c.objectId!==target.id)
      }
      selected.value=''
    })
  }
  let copiedSubject=null
  function pasteSubjectHere(obj=copiedSubject) {
    if(!obj || locked.value) return
    let id
    if(edit(()=>{id=pasteSubject(scene.value,obj)})) pick(id)
  }
  function duplicate() {
    if(item.value) pasteSubjectHere(copySubject(scene.value,item.value,frame.value))
  }
  function change(field,value) {
    if (!item.value || item.value.locked) return
    edit(()=>changeValue(scene.value,item.value,field,value,frame.value,interpolation.value))
  }
  function setAxis(field,axis,e) {
    const obj=evaluated.value
    const min = ['dimensions','scale'].includes(field) ? .01 : -1000
    const n = e.target.value === '' ? obj[field][axis] : clamp(e.target.value,min,1000)
    e.target.value=n; change(field,{...obj[field],[axis]:n})
  }
  function key(field) {
    if (item.value?.locked || (field==='rotation' && facing.value)) return
    edit(()=>writeKey(tl.value,evaluated.value,field,frame.value,interpolation.value,hasKey(tl.value,item.value.id,field,frame.value)))
  }
  function setLook(look) { edit(()=>Object.assign(scene.value.environment,copy(look))) }
  function env(field,value) { edit(()=>Object.assign(scene.value.environment,{ [field]:value, name:'自定义' })) }
  function pose(name) { change('pose',copy(poses[name])) }
  function setDuration(value) {
    edit(()=>{
      const t=tl.value, tail=t.cameraCutTrack.at(-1), extend=tail?.endFrame===t.durationFrames
      t.durationFrames=Math.max(durationLimit(t),Math.round(clamp(value,1,20)*t.fps))
      if(tail) tail.endFrame=extend?t.durationFrames:Math.min(tail.endFrame,t.durationFrames)
      frame.value=Math.min(frame.value,t.durationFrames-1)
      if(t.durationFrames/t.fps>Number(value)) notify('已为现有镜头和关键帧保留时长')
    })
  }
  function cut() { sequence.addCut(scene.value.cameraId) }
  let pendingIndex=-1, previousView
  function beginPath(mode) {
    if(!runtime || locked.value || !tl.value) return
    try {
      const draft=startPath(scene.value,item.value,mode,frame.value,source.value)
      previousView={view:view.value,source:source.value,pose:runtime.view(),frame:frame.value}
      error.value=''; info.value=''; move.value=draft
      source.value='camera'; view.value='free'
      if(mode!=='object') runtime.overhead(draft.target[0])
    } catch(e) { showError(e) }
  }
  function addPoint(point,event='button') {
    const draft=path.value
    if(!draft || movePlan.value) return
    const list=draft[draft.field]
    if(event==='start' || event==='button') {
      pendingIndex=-1
      if(list.length>=maxPoints) return showError(`每条路径最多 ${maxPoints} 个点。`)
      error.value=''
      if(!point) {
        const last=list.at(-1) || xyz()
        point={...last,x:last.x+1}
      }
      list.push(point); draft.index=list.length-1
      if(event==='start') pendingIndex=draft.index
    } else if(pendingIndex>=0) {
      if(event==='drag') list[pendingIndex]=point
      if(event==='cancel') {list.splice(pendingIndex,1); draft.index=Math.max(0,list.length-1)}
      if(event!=='drag') pendingIndex=-1
    }
  }
  function previewPath() {
    if(!path.value) return
    stop(); error.value=''
    try {
      movePlan.value=planPath(scene.value,path.value)
      frame.value=path.value.start
      view.value=path.value.camera?'shot':'free'
      play()
    } catch(e) { showError(e) }
  }
  function resumePath() {
    stop(); movePlan.value=null; view.value='free'; frame.value=path.value.start
  }
  function finishPath(apply) {
    const plan=movePlan.value, draft=path.value
    if(!draft || (apply && !plan)) return
    stop(); movePlan.value=null; move.value=null; pendingIndex=-1; error.value=''
    frame.value=apply ? draft.start : previousView.frame
    source.value=apply && plan.camera?'camera':previousView.source
    view.value=previousView.view; runtime.restoreView(previousView.pose)
    if(!apply) return
    edit(()=>{
      scene.value.timeline=plan.timeline
      if(plan.facing) scene.value.objects.find(o=>o.id===plan.facing.id).pathFacingEnabled=plan.facing.enabled
      if(plan.camera) {
        scene.value.cameras.push(plan.camera); scene.value.cameraId=plan.camera.id
        selected.value=plan.camera.id; inspect.value='对象'
      }
    })
    notify(plan.camera?'已添加机位和路径':'移动路径已写入时间轴')
  }
  function overhead() { runtime?.overhead(path.value?.target[0] || path.value?.position[0] || xyz()) }
  function previewMove(label) {
    if(!tl.value || busy.value) return
    stop()
    const start=move.value?.start ?? frame.value, end=move.value?.end ?? tl.value.durationFrames-1
    const strength=move.value?.strength ?? 1
    const target=scene.value.cameras.find(c=>c.id===scene.value.cameraId)
    try {
      movePlan.value=planMove(scene.value,target,label,start,end,strength)
      move.value={label,start,end,strength}; frame.value=start; source.value='camera'; view.value='shot'
      error.value=''; play()
    } catch(e) {showError(e)}
  }
  function previewClip(timeline,c) {
    if(locked.value || !timeline || !timeline.clips.some(clip=>clip.id===c.id)) return
    error.value='';info.value='';movePlan.value={timeline}
    move.value={clipId:c.id,returnFrame:frame.value,returnView:view.value,returnId:selected.value,
      returnInspect:inspect.value,returnSelection:sequence.selection.value}
    sequence.selectClip(c)
    play()
  }
  function finishMove(apply) {
    if(!movePlan.value || keyDrag.value || busy.value) return
    stop()
    const t=movePlan.value.timeline, plan=move.value, pending=sequence.audition.value
    if(apply && plan.clipId && !pending) return showError('预览片段已变更，请取消后重新预览。')
    frame.value=apply ? pending?.startFrame ?? plan.start : plan.returnFrame ?? plan.start
    move.value=null; movePlan.value=null; view.value=plan.returnView || 'free'
    if(plan.clipId) {
      error.value='';info.value=''
      selected.value=plan.returnId;inspect.value=plan.returnInspect
      sequence.selection.value=plan.returnSelection
    }
    if(apply && edit(()=>{scene.value.timeline=t}) && pending) sequence.selectClip(pending)
  }
  async function uploadBackground(e) {
    const file=e.target.files[0]; e.target.value=''
    if(!file || busy.value) return
    stop(); busy.value='正在保存背景'
    try {
      if(!/^image\/(png|jpeg|webp|bmp|gif)$/.test(file.type)) throw Error('请选择 PNG、JPG、WebP、BMP 或 GIF 图片。')
      const id=await bridge.store(file)
      edit(()=>{scene.value.environment.backgroundId=id},true)
    } catch(e) { showError(e) } finally {busy.value=''}
  }
  async function makeMedia(video=false, retry=false) {
    if (!ready.value || busy.value || move.value || keyDrag.value) return
    stop(); error.value=''; progress.value=0
    busy.value=video?'正在编码':'正在拍摄'
    try {
      if(!retry) {
        abort=new AbortController()
        const opts=copy(exportOptions.value)
        const blob=video ? await exportMovie(runtime,copy(scene.value),opts,abort.signal,n=>{progress.value=n}) : await photograph(runtime,scene.value,frame.value,source.value)
        abort.signal.throwIfAborted()
        const ratio=scene.value.aspectRatio, time=Date.now(), name=`导演台-${time}.${video?'mp4':'png'}`
        const meta={id:uid(),ratio,name,time,mime:blob.type,...outputSize(ratio,video?opts.longEdge:1920),
          ...(video?{fps:opts.fps,duration:duration.value}:{frame:frame.value})}
        pendingMedia.value={file:new File([blob],name,{type:blob.type}),meta,workspace:doc.value.workspace}
      }
      busy.value='正在保存素材'
      const {file,meta,workspace}=pendingMedia.value
      meta.assetId=await bridge.store(file,meta.duration)
      edit(()=>{(meta.duration?doc.value.exports:doc.value[workspace].captures).push(meta)},true)
      pendingMedia.value=null; busy.value=''
      if(popup.value) dismiss()
      show('media')
    } catch(e) { if(e.name!=='AbortError') showError(e); else notify('已取消导出') }
    finally { busy.value=''; abort=null }
  }
  function handleKey(e) {
    e.stopPropagation()
    if (e.isComposing || busy.value || popup.value) return
    const k=e.key.toLowerCase(), mod=e.ctrlKey||e.metaKey
    if(keyDrag.value){e.preventDefault();if(k==='escape')sequence.cancel();return}
    if (mod && k==='s') {
      e.preventDefault()
      if (e.target.matches('input,textarea')) e.target.blur()
      if (move.value?.clipId) return notify('请先确认加入动作，再保存导演台。')
      save(); return
    }
    if (e.target.closest('input,textarea,select,[contenteditable]')) return
    if (path.value && !movePlan.value && (k==='backspace' || k==='delete' || (mod && k==='z'))) {
      e.preventDefault()
      const draft=path.value, list=draft[draft.field]
      if(list.length>1) {list.splice(mod ? -1 : draft.index,1); draft.index=Math.min(draft.index,list.length-1)}
      return
    }
    if (mod && (k==='z'||k==='y')) {e.preventDefault(); undo(e.shiftKey||k==='y'); return}
    if (e.target.closest('.ds-timeline') && (k==='delete'||k==='backspace'|| (mod&&['c','v','d'].includes(k)))) return
    if (mod && k==='c' && item.value && !locked.value) {
      e.preventDefault();copiedSubject=copySubject(scene.value,item.value,frame.value)
      notify('已复制当前帧的对象，可在另一个预演场景粘贴。');return
    }
    if (mod && k==='v' && copiedSubject) {e.preventDefault();pasteSubjectHere();return}
    if (mod && k==='d') {e.preventDefault(); duplicate();return}
    if (mod || k==='escape') return
    if(k===' ' && tl.value && !e.target.closest('button')) {e.preventDefault(); play(); return}
    if(move.value) return
    if(tl.value && ['arrowleft','arrowright','home','end'].includes(k)) {
      e.preventDefault(); seek(k==='home'?0:k==='end'?tl.value.durationFrames:frame.value+(k==='arrowright'?1:-1)*(e.altKey?tl.value.fps:e.shiftKey?10:1));return
    }
    if(locked.value) return
    if(['delete','backspace'].includes(k)) {e.preventDefault();remove()}
    if(k==='2' && facing.value) return notify('先关闭沿路径自动转向，再手动旋转。')
    if(/^[0-3]$/.test(k)) tool.value=['select','translate','rotate','scale'][Number(k)]
    if(k==='g' && item.value && item.value.type!=='camera') change('position',{...evaluated.value.position,y:0})
    if(/^[wasdqejlik+=-]$/.test(k) && view.value!=='shot') runtime?.move(k,e.shiftKey)
  }
  function focus(id) {view.value='free';runtime?.focus(id)}
  function resetView() {view.value='free';runtime?.resetView()}
  function applyView() {
    if(item.value?.type!=='camera' || item.value.locked) return
    const pose = runtime.view()
    edit(()=>{ for(const [k,v] of Object.entries(pose)) changeValue(scene.value,item.value,k,v,frame.value,interpolation.value) })
  }
  async function drawThumbs(assets) {
    for(const asset of assets) {
      if(disposed || !ready.value || busy.value || !['角色','物体'].includes(tab.value)) return
      if(!thumbs.value[asset.label]) thumbs.value[asset.label]=runtime.thumbnail(asset)
    }
  }
  onMounted(async()=>{
    dialog.value.showModal()
    try {
      runtime=createRuntime(canvas.value,monitor.value,{pick,error:showError,point:addPoint,transform:(id,field,value)=>{if(id===selected.value)change(field,value)}})
      ready.value=true; update()
    } catch(e) { showError('3D 视口启动失败，请检查 WebGL 2 支持。'+e.message) }
    busy.value='正在检查草稿'
    const draft=await bridge.restore().catch(err=>{showError(err);return null})
    busy.value=''
    if(disposed) return
    if(ready.value) await drawThumbs(tab.value==='角色'?actors:shapes)
    if(draft && JSON.stringify(draft)!==original.value && !changed.value) {restored.value=draft; show('restore')}
  })
  onBeforeUnmount(()=>{disposed=true; abort?.abort();stop();keyDrag.value=null;clearTimeout(infoTimer); runtime?.dispose();panel.value?.close();dialog.value?.close()})
  return {listHistory:bridge.listHistory,readHistory:bridge.readHistory,applyHistory,
    modelState,importModel,path,keyDrag,sequence,catalog,cutThumb,showError,notify,beginPath,addPoint,previewPath,resumePath,finishPath,overhead,
    doc,scene,preview,tl,frame,selected,playing,view,tool,source,dialog,canvas,monitor,panel,popup,info,error,busy,ready,tab,inspect,filter,thumbs,speed,interpolation,
    past,future,move,movePlan,progress,exportOptions,pendingMedia,clip,changed,dynamic,entries,item,evaluated,facing,camera,currentShot,duration,media,locked,shotSize,
    edit,undo,seek,play,show,dismiss,requestClose,discard,save,recover,switchMode,pick,setCamera,add,addCamera,remove,duplicate,change,setAxis,key,setLook,env,pose,
    setDuration,cut,previewClip,previewMove,finishMove,uploadBackground,makeMedia,cancelExport:()=>abort?.abort(),handleKey,focus,resetView,applyView,drawThumbs}
}
