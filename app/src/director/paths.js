import { axes, cameraFor, channels, copy, evaluateObject, uid, writeKey, addClip } from './document.js'

export const pathModes = [
  {id:'fixed-target', name:'固定注视点', hint:'机位沿路径移动，视线固定'},
  {id:'fixed-camera', name:'固定机位', hint:'机位不动，让视线沿路径移动'},
  {id:'free', name:'自由运镜', hint:'分别绘制注视点和机位的路径'},
]
export const maxPoints = 64
export const distance = (a,b) => Math.hypot(a.x-b.x, a.y-b.y, a.z-b.z)
export const pathLength = points => points.reduce((sum,p,i)=>i ? sum+distance(p,points[i-1]) : 0,0)

export function startPath(scene, subject, mode, start, source) {
  const moving = mode==='object'
  const original = moving ? subject : cameraFor(scene,start,source)
  if (!scene.timeline || !original || (moving && original.type==='camera')) throw Error('请选择动态预演中的角色或物体。')
  if (moving && (original.locked || !original.visible)) throw Error('请先显示并解锁该对象。')
  if (start >= scene.timeline.durationFrames-1) throw Error('请把播放头移到片尾之前。')
  const from = evaluateObject(moving?{timeline:{...scene.timeline,clips:[]}}:scene,original,start)
  const label = moving ? (from.type==='actor'?'角色走位':'移动路径') : pathModes.find(v=>v.id===mode).name
  const field = moving || mode==='fixed-target' ? 'position' : 'target'
  return {
    path:true, mode, label, start, end:scene.timeline.durationFrames-1, field, index:0,
    position:[copy(from.position)], target:moving ? [] : [copy(from.target)],
    camera:moving ? null : {...from, id:uid(), name:`${label} ${scene.cameras.length+1}`, locked:false},
    subjectId:original.id, subjectName:original.name, facing:moving && (original.pathFacingEnabled ?? (from.type==='actor')),
    action:moving && from.type==='actor' ? '行走' : '', actor:moving && from.type==='actor',
  }
}

// Reserve one frame per remaining segment, even if two points are very close.
export function framesByDistance(points,start,end) {
  if (points.length < 2) throw Error('请至少添加两个路径点。')
  if (points.length>maxPoints || points.length>end-start+1) throw Error('时间不足以容纳所有路径点，请延长区间或减少点数。')
  const cumulative=[0]
  for (let i=0; i<points.length; i++) {
    if (!axes.every(k=>Number.isFinite(points[i]?.[k]))) throw Error('路径点坐标无效。')
    if (!i) continue
    const len=distance(points[i-1],points[i])
    if (len<.001) throw Error(`第 ${i}、${i+1} 个路径点重合，请调整坐标。`)
    cumulative.push(cumulative.at(-1)+len)
  }
  let last=start-1
  return cumulative.map((d,i)=>{
    const ideal=start+Math.round((end-start)*d/cumulative.at(-1))
    last=Math.max(last+1,Math.min(ideal,end-(points.length-1-i)))
    return last
  })
}

function clearRange(track,fields,start,end) {
  let count=0
  for (const field of fields) for (const channel of channels(field)) {
    if (!track[channel]) continue
    const kept=track[channel].filter(k=>k.frame<start||k.frame>end)
    count+=track[channel].length-kept.length
    track[channel]=kept
  }
  return count
}
function headings(points,initial) {
  let prev=initial
  return points.map((a,i)=>{
    const b=points[i+1]
    if(b && Math.hypot(b.x-a.x,b.z-a.z)>.001) {
      const angle=Math.atan2(b.x-a.x,b.z-a.z)*180/Math.PI
      prev=angle+360*Math.round((prev-angle)/360)
    }
    return prev
  })
}

// Compile into ordinary timeline channels. Preview and export therefore use the same evaluator.
export function planPath(scene,draft) {
  const { start,end,mode,camera,subjectId,action,facing }=draft
  if(![start,end].every(Number.isInteger)||start<0||end<=start||end>=scene.timeline.durationFrames) throw Error('请设置有效的起止帧，结束帧须晚于起始帧。')
  const timeline=copy(scene.timeline)
  const moving=mode==='object'
  const obj=moving ? scene.objects.find(o=>o.id===subjectId) : copy(camera)
  if(!obj || obj.locked || (moving && !obj.visible)) throw Error('目标已锁定或不可见。')
  const fields=mode==='free'?['target','position']:mode==='fixed-camera'?['target']:['position']
  const track=timeline.tracks[obj.id] ||= {}
  let replaced=clearRange(track, facing ? [...fields,'rotation.y'] : fields,start,end)
  for(const field of fields) {
    const points=draft[field], frames=framesByDistance(points,start,end)
    if(!moving) obj[field]=copy(points[0])
    const angles=facing ? headings(points,obj.rotation.y) : null
    for(const [i,frame] of frames.entries()) {
      writeKey(timeline,{...obj,[field]:points[i]},field,frame,'linear')
      if(angles) {
        const yaw=track['rotation.y'] ||= []
        yaw.push({frame,value:angles[i],interpolation:'hold'})
      }
    }
    if(angles) track['rotation.y'].sort((a,b)=>a.frame-b.frame)
  }
  if(moving && obj.type==='actor' && action) {
    const duration=(end-start+1)/timeline.fps
    const stride=action==='跑步'?1.9:1.23
    if(timeline.clips.some(c=>c.objectId===obj.id && c.startFrame<=end && c.endFrame>start)) throw Error('此区间已有动作。选「保留原动作」可只添加走位。')
    const created=addClip(timeline,obj,action,start,duration,1)
    Object.assign(created,{motionUsage:'path-traversal',metersPerCycle:stride,locomotionMode:'in-place'})
  }
  if (!moving) {
    for(let f=start;f<=end;f++) {
      const pose=evaluateObject({timeline},obj,f)
      if(distance(pose.position,pose.target)<.02) throw Error(`第 ${f} 帧机位与注视点过近，请调整路径。`)
    }
  }
  return {timeline, replaced, camera:moving?null:obj, facing:moving?{id:subjectId,enabled:!!facing}:null}
}
