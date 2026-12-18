// All intervals are [startFrame,endFrame). Invalid previews never mutate the original timeline.
const integer=n=>Number.isInteger(n) && n>=0
function validRange(start,end,total) {
  if(!integer(start)||!integer(end)||start>=end||end>total) throw Error('片段须在时间轴内，且至少保留 1 帧。')
}
export function nearestSlot(tl,id,frame,length,except) {
  if(!integer(length)||!length) return null
  const clips=tl.clips.filter(c=>c.objectId===id && c.id!==except).sort((a,b)=>a.startFrame-b.startFrame)
  let left=0, best=null
  for(const c of [...clips,{startFrame:tl.durationFrames}]) {
    const right=c.startFrame-length
    if(right>=left) {
      const candidate=Math.max(left,Math.min(right,frame))
      if(best===null || Math.abs(candidate-frame)<Math.abs(best-frame)) best=candidate
    }
    left=c.endFrame
  }
  return best
}
export function putClip(tl, clip) {
  const {startFrame:start,endFrame:end,objectId,id}=clip
  validRange(start,end,tl.durationFrames)
  if(!id || !objectId || !Number.isFinite(clip.speed) || clip.speed<.25 || clip.speed>4) throw Error('动作速度须为 0.25–4 倍。')
  if(!Number.isFinite(clip.sourceInFrame??0) || (clip.sourceInFrame??0)<0) throw Error('动作源起点需要大于或等于 0 帧。')
  if(!integer(clip.transitionInFrames??0)) throw Error('过渡时长须为非负整数帧。')
  const clips=tl.clips.filter(c=>c.id!==id)
  if(clips.some(c=>c.objectId===objectId && c.startFrame<end && c.endFrame>start)) throw Error('与同一角色的动作重叠，已保留原位置。')
  const next={...clip}
  if(next.transitionInFrames) next.transitionInFrames=Math.min(end-start,next.transitionInFrames)
  clips.push(next)
  return {...tl,clips:clips.sort((a,b)=>a.startFrame-b.startFrame)}
}
// Appending to the end may extend a shot that was already following the tail.
export function planClip(tl,c) {
  const durationFrames=Math.max(tl.durationFrames,c.endFrame)
  if(durationFrames>Math.max(tl.durationFrames,tl.fps*20)) throw Error('片段结束时间须在 20 秒内。')
  const next=putClip({...tl,durationFrames},c)
  if(durationFrames!==tl.durationFrames) next.cameraCutTrack=tl.cameraCutTrack.map(shot=>shot.endFrame===tl.durationFrames?{...shot,endFrame:durationFrames}:shot)
  return next
}
export function editClip(tl,id,op,delta) {
  const c=tl.clips.find(c=>c.id===id)
  if(!c || !Number.isInteger(delta)) throw Error('请选择有效的动作片段。')
  const next={...c}
  if(op==='move') {
    const d=Math.max(-c.startFrame,Math.min(tl.durationFrames-c.endFrame,delta))
    next.startFrame+=d; next.endFrame+=d
  } else if(op==='left') {
    next.startFrame=Math.min(c.endFrame-1,Math.max(0,c.startFrame+delta))
    next.sourceInFrame=Math.max(0,(c.sourceInFrame||0)+(next.startFrame-c.startFrame)*c.speed)
  } else if(op==='right') next.endFrame=Math.max(c.startFrame+1,Math.min(tl.durationFrames,c.endFrame+delta))
  else throw Error('未知的片段操作。')
  return putClip(tl,next)
}
// Keep the same instant of the action visible during a move. A trim shows
// the first or last frame that will remain in the clip.
export function clipPreviewFrame(before, after, op, frame) {
  if(op==='left') return after.startFrame
  if(op==='right') return after.endFrame-1
  const offset=Math.max(0,Math.min(frame-before.startFrame,after.endFrame-after.startFrame-1))
  return after.startFrame+offset
}
export function trimCut(tl,index,side,frame) {
  const cuts=tl.cameraCutTrack.map(c=>({...c}))
  const c=cuts[index]
  if(!c || !integer(frame)) throw Error('请选择有效的分镜边界。')
  if(side==='left') {
    const prev=cuts[index-1]
    validRange(frame,c.endFrame,tl.durationFrames)
    if(prev) {validRange(prev.startFrame,frame,tl.durationFrames);prev.endFrame=frame}
    c.startFrame=frame
  } else if(side==='right') {
    const next=cuts[index+1]
    validRange(c.startFrame,frame,tl.durationFrames)
    if(next) {validRange(frame,next.endFrame,tl.durationFrames);next.startFrame=frame}
    c.endFrame=frame
  } else throw Error('请选择分镜的起点或终点。')
  return {...tl,cameraCutTrack:cuts}
}
export function reorderCut(tl,from,to) {
  const cuts=tl.cameraCutTrack.slice()
  if(!cuts[from] || !cuts[to]) throw Error('分镜序号超出范围。')
  let frame=cuts[0].startFrame
  cuts.splice(to,0,cuts.splice(from,1)[0])
  return {...tl,cameraCutTrack:cuts.map(c=>{
    const startFrame=frame
    frame+=c.endFrame-c.startFrame
    return {...c,startFrame,endFrame:frame}
  })}
}
export function assignCut(tl,index,cameraId,cameras) {
  if(!tl.cameraCutTrack[index] || !cameras.some(o=>o.id===cameraId)) throw Error('请选择场景中的机位。')
  return {...tl,cameraCutTrack:tl.cameraCutTrack.map((c,i)=>i===index ? {...c,cameraId} : c)}
}
