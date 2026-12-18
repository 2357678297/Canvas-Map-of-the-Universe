import { copy, uid, createDirectorDocument, evaluateObject } from './document.js'

// A layout is a capture-free value. It never carries editor-only state or other snapshots.
export function saveLayout(doc, name, workspace=doc.workspace, frame=0) {
  const {objects,cameras,cameraId,environment,aspectRatio,timeline}=doc[workspace]
  const layout=copy({objects,cameras,cameraId,environment,aspectRatio,timeline})
  const entry={id:uid(),name:name.trim().slice(0,40),workspace,frame,layout}
  ;(doc.snapshots ||= []).push(entry)
  return entry
}

export function startEmptyPerformance(doc) {
  // Never lose a setup, even if only lighting, view or camera values changed.
  saveLayout(doc,'新建前的动态场景','performance')
  const {captures}=doc.performance
  doc.performance={...createDirectorDocument().performance,captures}
  doc.workspace='performance'
}

// Clipboard is private to one editor session and stores a pose at the sampled frame.
export function copySubject(scene,subject,frame) {
  const obj=evaluateObject(scene,subject,frame)
  delete obj.pathFacingEnabled
  return obj
}
export function pasteSubject(scene,subject) {
  const obj=copy(subject), camera=obj.type==='camera'
  const list=camera ? scene.cameras : scene.objects
  obj.id=uid();obj.locked=false
  const name=String(subject.name).slice(0,48)+' 副本'
  obj.name=name
  for(let n=2;list.some(o=>o.name===obj.name);n++) obj.name=`${name} ${n}`
  if(camera) scene.cameraId=obj.id
  else {
    const width=Math.max(.1,Math.abs(obj.dimensions?.x||.65)) * Math.abs(obj.scale.x)
    const occupied=x=>list.some(o=>Math.abs(o.position.x-x)<.001 && Math.abs(o.position.z-obj.position.z)<.001)
    for(let i=0;i<list.length && occupied(obj.position.x);i++) obj.position.x+=width+.15
  }
  list.push(obj)
  return obj.id
}
