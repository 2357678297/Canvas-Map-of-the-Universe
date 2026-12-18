import { shallowRef, ref } from 'vue'
import { copy, uid, clamp } from './document.js'
import { requiredAssets } from './resources.js'
import { saveLayout } from './sceneEdits.js'

// Catalog entries contain metadata only. The resource library owns all imported bytes.
export function useLibrary({doc,item,scene,frame,locked,busy,modelState,library,refresh,show,dismiss,add,edit,notify,showError}) {
  const pendingRig=ref(null), animationFiles=shallowRef([]), stackIndex=ref(0)
  let expectedMotion
  async function loadFile(e,kind,original) {
    const file=e.target.files[0];e.target.value=''
    if(!file || locked.value || !library()) return
    busy.value='正在导入模型'
    try {
      if(kind==='motion') {
        animationFiles.value=await library().readMotions(file)
        stackIndex.value=0;expectedMotion=original
        busy.value='';show('animation')
        return
      }
      const actor=kind==='rig' || original?.type==='actor'
      const asset=await library().load(file,original?.modelId,actor)
      modelState.value[asset.modelId]='ready';busy.value=''
      if(original) {refresh();notify('已关联原始文件');return}
      if(!actor) { add(asset);notify('模型已添加到场景');return }
      pendingRig.value={...asset,targetHeight:asset.height}
      show('character')
    } catch(err) {showError(err)} finally {busy.value=''}
  }
  function acceptRig() {
    const {targetHeight, ...asset}=copy(pendingRig.value)
    if(!asset.label.trim() || !Number.isFinite(targetHeight)||targetHeight<.1 || targetHeight>100) return showError('请填写角色名，身高范围为 0.1–100 米。')
    for(const a of ['x','y','z']) asset.dimensions[a]=+(asset.dimensions[a]*targetHeight/asset.height).toFixed(5)
    asset.height=targetHeight
    dismiss();add(asset);pendingRig.value=null
  }
  async function acceptMotion() {
    if(locked.value) return
    busy.value='正在保存动作'
    try {
      const data=animationFiles.value[stackIndex.value]
      const motion=await library().saveMotion(data,expectedMotion?.id)
      modelState.value[motion.id]='ready'; busy.value=''
      if(!doc.value.motions?.some(m=>m.id===motion.id)) edit(()=>{(doc.value.motions ||= []).push(motion)})
      animationFiles.value=[];dismiss();refresh();notify('动作已保存在本机，可在角色的动作页使用。')
    } catch(err) {showError(err)} finally {busy.value=''}
  }
  function downloadMotion(id) {
    const raw=library().get(id)?.raw
    if(!raw) return showError('本机未找到动作，请先重新关联。')
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([JSON.stringify(raw)],{type:'application/json'}))
    link.download=raw.name+'.walangx-motion.json';link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  function dropMotion(id) {
    const d=doc.value
    if([d.staging,d.performance,...(d.snapshots||[]).map(x=>x.layout)].some(sc=>requiredAssets(sc).includes(id)) || d.savedClips?.some(c=>c.motion?.id===id)) return showError('该动作仍被片段、姿势或快照使用。')
    edit(()=>{d.motions=d.motions.filter(m=>m.id!==id)})
  }
  function savePose(name,pose) {
    if(!name?.trim()) return showError('请先填写姿势名称。')
    if(item.value?.locked||!pose || pose.rig) return showError('请先调整关节再保存姿势。')
    return edit(()=>{(doc.value.poses ||= []).push({id:uid(),name:name.trim().slice(0,40),pose:copy(pose)})})
  }
  function snapshot(name) {
    if(!name.trim()) return showError('请输入场景名称。')
    return edit(()=>saveLayout(doc.value,name,doc.value.workspace,frame.value))
  }
  function recall(snapshot) {
    if(snapshot.workspace!==doc.value.workspace) return
    if(edit(()=>Object.assign(scene.value,copy(snapshot.layout)))) {
      frame.value=clamp(snapshot.frame,0,(scene.value.timeline?.durationFrames||1)-1)
      dismiss();notify('已恢复场景，可撤销。')
    }
  }
  return {pendingRig,animationFiles,stackIndex,acceptRig,acceptMotion,loadFile,downloadMotion,dropMotion,savePose,snapshot,recall}
}
