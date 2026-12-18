// Schema v2 is local to Walangx. Migrate a copy in memory, never rewrite on open.
export const directorVersion=2
const requireValue=(ok,reason)=>{if(!ok) throw Error(`导演台数据异常：${reason}。原工程未改动。`)}
const vector=v=>v && [v.x,v.y,v.z].every(Number.isFinite)
const validFrame=n=>Number.isSafeInteger(n)&&n>=0
function checkScene(scene,dynamic) {
  requireValue(Array.isArray(scene?.objects) && Array.isArray(scene?.cameras) && scene.environment,'场景结构不完整')
  const cameras=new Set(scene.cameras.map(c=>c.id)), objects=new Map(scene.objects.map(o=>[o.id,o]))
  requireValue(cameras.has(scene.cameraId) && new Set([...cameras,...objects.keys()]).size===scene.objects.length+scene.cameras.length,'机位或对象标识不一致')
  for(const o of scene.objects) requireValue(vector(o.position)&&vector(o.rotation)&&vector(o.scale)&&(!o.modelId||vector(o.dimensions)),'对象坐标或模型尺寸无效')
  for(const c of scene.cameras) requireValue(vector(c.position)&&vector(c.target)&&Number.isFinite(c.fov)&&Number.isFinite(c.roll),'机位参数无效')
  if(!dynamic) return
  const tl=scene.timeline
  requireValue(validFrame(tl?.durationFrames)&&tl.durationFrames>0&&Number.isFinite(tl.fps)&&tl.fps>0 && Array.isArray(tl.clips) && Array.isArray(tl.cameraCutTrack) && tl.tracks,'时间轴不完整')
  for(const [id,track] of Object.entries(tl.tracks)) {
    requireValue(cameras.has(id)||objects.has(id),'属性轨道引用了不存在的对象')
    for(const keys of Object.values(track)) {
      requireValue(Array.isArray(keys),'关键帧列表无效')
      let prev=-1
      for(const k of keys) {
        requireValue(validFrame(k.frame)&&k.frame>prev&&k.frame<tl.durationFrames&&Number.isFinite(k.value),'关键帧乱序、重复或超出范围')
        requireValue(!k.bezier || (Array.isArray(k.bezier)&&k.bezier.length===4&&k.bezier.every(v=>Number.isFinite(v)&&v>=0&&v<=1)),'贝塞尔参数超出范围')
        prev=k.frame
      }
    }
  }
  const range=c=>validFrame(c.startFrame)&&validFrame(c.endFrame)&&c.startFrame<c.endFrame&&c.endFrame<=tl.durationFrames
  const ends=new Map(), ids=new Set()
  for(const c of tl.clips.slice().sort((a,b)=>a.startFrame-b.startFrame)) {
    const obj=objects.get(c.objectId)
    requireValue(c.id && !ids.has(c.id) && obj?.type==='actor' && (!c.motion || obj.rig) && range(c) && Number.isFinite(c.speed) && c.speed>0,'动作引用或时长无效')
    requireValue((ends.get(c.objectId)||0)<=c.startFrame,'同一角色的动作重叠')
    ids.add(c.id);ends.set(c.objectId,c.endFrame)
  }
  let end=0
  for(const c of tl.cameraCutTrack) {
    requireValue(cameras.has(c.cameraId)&&range(c)&&c.startFrame>=end,'分镜机位、顺序或边界无效')
    end=c.endFrame
  }
}
export function checkDirectorDocument(doc) {
  requireValue(doc?.kind==='director-stage-document' && [1,directorVersion].includes(doc.version),'不支持此工程版本')
  requireValue(['staging','performance'].includes(doc.workspace) && Array.isArray(doc.exports),'工作区无效')
  for(const name of ['staging','performance']) {
    checkScene(doc[name],name==='performance')
    requireValue(Array.isArray(doc[name].captures),'镜头记录不完整')
  }
  for(const list of ['snapshots','poses','savedClips','motions']) requireValue(doc[list]===undefined || Array.isArray(doc[list]),'素材列表无效')
  for(const snap of doc.snapshots||[]) checkScene(snap.layout,snap.workspace==='performance')
}
export function openDirectorDocument(raw) {
  checkDirectorDocument(raw)
  const doc=JSON.parse(JSON.stringify(raw))
  if(doc.version===1) {
    for(const c of doc.performance.timeline.clips) {
      c.loop??=true;c.sourceInFrame??=0;c.transitionInFrames??=0
    }
    doc.version=directorVersion
  }
  return doc
}
