import { sample } from './curves.js'

// Random access for playback, scrubbing, stills and encoding. No incremental clock.
const periods = { 待机: 2*Math.PI, 行走:1/1.1, 跑步:1/1.9, 转身:3, 跳跃:1/2.2 }
function distanceAlong(obj, tracks, start, end) {
  const axis=['x','y','z']
  const points=new Set([start,end])
  for(const a of axis) for(const k of tracks?.['position.'+a] || []) if(k.frame>start && k.frame<end) points.add(k.frame)
  let distance=0, prev
  for(const f of Array.from(points).sort((a,b)=>a-b)) {
    const p=axis.map(a=>sample(tracks?.['position.'+a],f,obj.position[a]))
    if(prev) distance+=Math.hypot(...p.map((x,i)=>x-prev[i]))
    prev=p
  }
  return distance
}
export function motionTime(tl, clip, frame, obj) {
  const name=clip.action || clip.name
  const period=clip.motion?.duration || periods[name] || 1/1.1
  const elapsed=clip.motionUsage==='path-traversal' && clip.metersPerCycle>0
    ? distanceAlong(obj,tl.tracks[obj.id],clip.startFrame,frame)/clip.metersPerCycle*period
    : (frame-clip.startFrame)/tl.fps
  const sec=(clip.sourceInFrame || 0)/tl.fps+Math.max(0,elapsed)*clip.speed
  // Existing procedural turns are unwrapped, so the inspector still shows accumulated degrees.
  return clip.loop===false ? Math.min(period,sec) : clip.motion ? sec%period : sec
}
function poseAt(obj,tl,c,frame) {
  const name=c.action || c.name, t=motionTime(tl,c,frame,obj)
  const swing=Math.sin(t*Math.PI*2*(name==='跑步'?1.9:1.1))
  const pose={...obj.pose}, result={pose,dy:0,yaw:0}
  delete pose.rig
  if(c.customPose) return {...result,pose:{...c.customPose}}
  if(c.motion) {
    pose.rig={motionId:c.motion.id,time:t,embedded:c.locomotionMode==='embedded'}
    return result
  }
  switch(name) {
    case '行走': case '跑步': {
      const a=name==='跑步'?50:28
      pose.leftLeg=swing*a;pose.rightLeg=-swing*a
      pose.leftArm=-swing*a;pose.rightArm=swing*a
      pose.leftKnee=Math.max(0,-swing)*a;pose.rightKnee=Math.max(0,swing)*a
      pose.leftElbow=pose.rightElbow=a-10;pose.spine=a/5
      break
    }
    case '挥手': pose.rightArm=123;pose.rightElbow=24+22*swing;pose.head=swing*7;break
    case '点头': pose.nod=12*swing;break
    case '转身': result.yaw=t*120;break
    case '跳跃': result.dy=Math.abs(swing)*.45;pose.leftArm=pose.rightArm=Math.abs(swing)*94;break
    default: pose.spine=Math.sin(t*3)*2;pose.head=Math.sin(t)*6
  }
  return result
}
export function applyMotion(obj,tl,frame) {
  const clip=tl.clips.find(c=>c.objectId===obj.id && c.startFrame<=frame && frame<c.endFrame)
  if(!clip) return
  const next=poseAt(obj,tl,clip,frame)
  const n=Math.min(clip.transitionInFrames || 0,clip.endFrame-clip.startFrame)
  const previous=n && frame-clip.startFrame<n && tl.clips.find(c=>c.objectId===obj.id && c.endFrame===clip.startFrame)
  if(previous) {
    const a=poseAt(obj,tl,previous,previous.endFrame-1), t=(frame-clip.startFrame)/n
    const mix=(x=0,y=0)=>x+(y-x)*t
    const b=next.pose, pose={}
    for(const k of new Set([...Object.keys(a.pose),...Object.keys(b)])) {
      if(typeof a.pose[k]==='number'||typeof b[k]==='number') pose[k]=mix(a.pose[k],b[k])
    }
    if(a.pose.rig || b.rig) pose.rig={previous:a.pose,next:b,mix:t}
    next.pose=pose; next.dy=mix(a.dy,next.dy); next.yaw=mix(a.yaw,next.yaw)
  }
  obj.pose=next.pose
  obj.position.y+=next.dy;obj.rotation.y+=next.yaw
}
