import { copy } from './document.js'

/**
 * Move every channel key belonging to the object's displayed frame as one action.
 * The input timeline is never changed. A dropped key intentionally replaces a key
 * at the same frame on that same channel; the caller commits one undo snapshot.
 */
export function moveKeyframe(timeline, objectId, fromFrame, toFrame) {
  const total = timeline?.durationFrames
  if (!Number.isInteger(total) || total < 1) throw Error('时间轴时长无效')
  if (!Number.isInteger(fromFrame) || fromFrame < 0 || fromFrame >= total) throw Error('原关键帧超出时间轴范围')
  if (!Number.isInteger(toFrame) || toFrame < 0 || toFrame >= total) throw Error('目标帧超出时间轴范围')
  const source = timeline.tracks?.[objectId]
  if (!source) throw Error('没有找到这个对象的关键帧')
  const next = copy(timeline)
  if (toFrame === fromFrame) return { timeline: next, channels: 0, replaced: 0 }
  let channels = 0
  let replaced = 0
  for (const [channel, keys] of Object.entries(next.tracks[objectId])) {
    const moving = keys.filter(key => key.frame === fromFrame)
    if (!moving.length) continue
    const kept = keys.filter(key => key.frame !== fromFrame && key.frame !== toFrame)
    replaced += keys.length - moving.length - kept.length
    next.tracks[objectId][channel] = [...kept, ...moving.map(key => ({ ...key, frame: toFrame }))].sort((a,b) => a.frame - b.frame)
    channels += moving.length
  }
  if (!channels) throw Error('这个帧没有可移动的关键帧')
  return { timeline: next, channels, replaced }
}

export function rangeFrames(tl,id,a,b) {
  const min=Math.min(a,b),max=Math.max(a,b)
  const frames=new Set()
  for(const keys of Object.values(tl.tracks[id]||{})) for(const key of keys) {
    if(key.frame>=min && key.frame<=max) frames.add(key.frame)
  }
  return [...frames].sort((x,y)=>x-y)
}
export function snapFrame(tl,frame,playhead,railWidth) {
  const targets=[playhead,Math.round(frame/tl.fps)*tl.fps,...tl.cameraCutTrack.map(c=>c.startFrame)]
  const tolerance=8*tl.durationFrames/railWidth
  let best=frame,distance=Infinity
  for(const candidate of targets) {
    const delta=Math.abs(candidate-frame)
    if(delta<=tolerance && delta<distance && candidate<tl.durationFrames) {best=candidate;distance=delta}
  }
  return best
}
export function collectKeys(tl,id,frames) {
  const chosen=new Set(frames), start=Math.min(...frames)
  return Object.entries(tl.tracks[id]||{}).flatMap(([channel,keys])=>keys.filter(k=>chosen.has(k.frame)).map(k=>({channel,offset:k.frame-start,key:copy(k)})))
}
export function eraseKeys(tl,id,frames) {
  const chosen=new Set(frames), track={}, tracks={...tl.tracks}
  for(const [channel,keys] of Object.entries(tracks[id]||{})) {
    const kept=keys.filter(k=>!chosen.has(k.frame))
    if(kept.length) track[channel]=kept
  }
  if(Object.keys(track).length) tracks[id]=track
  else delete tracks[id]
  return {...tl,tracks}
}
export function placeKeys(tl,id,bundle,start) {
  if(!bundle.length || !Number.isInteger(start) || start<0 || bundle.some(k=>k.offset+start>=tl.durationFrames)) throw Error('时间轴剩余长度不足，请换一个起点。')
  const track={...tl.tracks[id]}
  let replaced=0
  for(const {channel,offset,key} of bundle) {
    const frame=start+offset, old=track[channel] || [], kept=old.filter(k=>k.frame!==frame)
    replaced+=old.length-kept.length
    track[channel]=[...kept,{...key,frame}].sort((a,b)=>a.frame-b.frame)
  }
  return {timeline:{...tl,tracks:{...tl.tracks,[id]:track}},replaced,channels:bundle.length}
}
