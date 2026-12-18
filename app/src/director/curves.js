// Curve sampling is independent of the UI and the render clock. Slopes are units/frame.
export const easings = {
  '缓入': [.42, 0, 1, 1], '缓出': [0, 0, .58, 1], '缓入缓出': [.42, 0, .58, 1],
}
export const channelNames = {position:'位置',rotation:'旋转',scale:'缩放',target:'注视点',roll:'滚转',fov:'视野'}
export function channelLabel(channel) {
  const [field, axis] = channel.split('.')
  return (channelNames[field] || field) + (axis ? ` ${axis.toUpperCase()}` : '')
}
export function limitValue(channel, value) {
  if (!Number.isFinite(value)) throw Error('请输入有效的关键帧数值。')
  const [lo, hi] = channel.startsWith('scale.') ? [.01, 1000] : channel === 'fov' ? [10,110] : channel === 'roll' ? [-180,180] : [-1000,1000]
  return Math.max(lo, Math.min(hi, value))
}
function cubic(t, a, b) { return 3*t*(1-t)*((1-t)*a+t*b)+t*t*t }
export function bezierAt(t, controls) {
  if(t<=0 || t>=1) return t
  const [x1,y1,x2,y2]=controls
  let lo=0,hi=1
  for(let n=0;n<24;n++) {
    const u=(lo+hi)/2
    if(cubic(u,x1,x2)<t) lo=u
    else hi=u
  }
  return cubic((lo+hi)/2,y1,y2)
}
export function slope(keys, index, side) {
  const key=keys[index], handles=key.tangents
  if(!handles) return 0 // Legacy smoothstep has zero slopes at both ends.
  if(handles.mode==='auto') {
    const left=keys[index-1], right=keys[index+1]
    if(!left || !right) return 0
    const a=(key.value-left.value)/(key.frame-left.frame), b=(right.value-key.value)/(right.frame-key.frame)
    return a*b>0 ? 2*a*b/(a+b) : 0
  }
  const handle=handles[side], m=handle?.valueDelta/handle?.frameDelta
  return Number.isFinite(m) ? m : 0
}
export function sample(keys, frame, fallback) {
  if(!keys?.length) return fallback
  let lo=0,hi=keys.length
  while(lo<hi) {
    const mid=(lo+hi)>>>1
    if(keys[mid].frame<=frame) lo=mid+1
    else hi=mid
  }
  if(!lo) return keys[0].value
  const a=keys[lo-1], b=keys[lo]
  if(!b || a.frame===frame || a.interpolation==='hold') return a.value
  const span=b.frame-a.frame, t=(frame-a.frame)/span, delta=b.value-a.value
  if(a.interpolation!=='smooth') return a.value+delta*t
  if(Array.isArray(a.bezier) && a.bezier.length===4 && a.bezier.every(v=>Number.isFinite(v) && v>=0 && v<=1)) return a.value+delta*bezierAt(t,a.bezier)
  return a.value+delta*t*t*(3-2*t)+span*t*(1-t)*((1-t)*slope(keys,lo-1,'out')-t*slope(keys,lo,'in'))
}

// Edits are immutable. Only the touched channel is copied during pointer moves.
export function changeCurve(tl, id, channel, index, patch) {
  const track=tl.tracks[id], src=track?.[channel]
  if(!src?.[index]) throw Error('所选通道已变更，请重新选择关键帧。')
  const keys=src.slice(), key={...src[index]}
  keys[index]=key
  if('value' in patch) key.value=limitValue(channel,patch.value)
  if('frame' in patch) {
    if(!Number.isInteger(patch.frame)) throw Error('请输入整数帧。')
    key.frame=Math.max((keys[index-1]?.frame ?? -1)+1,Math.min(patch.frame,(keys[index+1]?.frame ?? tl.durationFrames)-1))
  }
  if('interpolation' in patch) {
    if(!['hold','linear','smooth'].includes(patch.interpolation)) throw Error('无效的插值方式。')
    key.interpolation=patch.interpolation
    delete key.bezier
  }
  if(patch.bezier) {
    if(!Array.isArray(patch.bezier) || patch.bezier.length!==4 || !patch.bezier.every(v=>Number.isFinite(v)&&v>=0&&v<=1)) throw Error('贝塞尔参数须在 0–1 之间。')
    key.interpolation='smooth'
    key.bezier=patch.bezier.slice()
  }
  if(patch.mode || patch.side) {
    const mode=patch.mode || (key.tangents?.mode==='free'?'free':'aligned')
    if(!['aligned','free','auto'].includes(mode)) throw Error('无效的切线模式。')
    const side=patch.side || 'out'
    const m=patch.slope ?? slope(src,index,side)
    if(!['in','out'].includes(side) || !Number.isFinite(m)) throw Error('切线值无效。')
    const handle=dir=>{
      const frameDelta=dir==='in' ? -1 : 1
      return {frameDelta,valueDelta:frameDelta*(dir===side || mode==='aligned' ? m : slope(src,index,dir))}
    }
    key.tangents=mode==='auto'?{mode}:{mode,in:handle('in'),out:handle('out')}
    if(!patch.side || side==='out') {key.interpolation='smooth';delete key.bezier}
    if(index && (!patch.side || side==='in' || mode==='aligned' && src[index-1].interpolation==='smooth' && !src[index-1].bezier)) {
      keys[index-1]={...src[index-1],interpolation:'smooth'}
      delete keys[index-1].bezier
    }
  }
  if(patch.reset) {delete key.tangents;delete key.bezier;key.interpolation='smooth'}
  return {...tl,tracks:{...tl.tracks,[id]:{...track,[channel]:keys}}}
}
