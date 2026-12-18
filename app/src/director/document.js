import { sample, limitValue } from './curves.js'
import { applyMotion } from './motion.js'
import { planClip } from './segments.js'
import { directorVersion } from './projectSchema.js'
export { sample }

// Plain project data only. Meshes, editor selection, clocks and encoded bytes live outside this document.
export const copy = value => JSON.parse(JSON.stringify(value))
export const uid = () => crypto.randomUUID()
export const axes = ['x', 'y', 'z']
export const xyz = (x = 0, y = 0, z = 0) => ({ x, y, z })
export const clamp = (n, min, max) => Math.min(max, Math.max(min, Number.isFinite(+n) ? +n : min))
export const ratios = ['16:9', '9:16', '1:1', '4:3', '3:4', '2.39:1']
export function outputSize(ratio, longEdge = 1280) {
  const [w, h] = (ratios.includes(ratio) ? ratio : '16:9').split(':').map(Number)
  const even = n => Math.round(longEdge * n / Math.max(w, h) / 2) * 2
  return { width: even(w), height: even(h) }
}

export const actors = ['标准', '少年', '儿童', '纤瘦', '健壮', '丰腴'].flatMap((shape, i) =>
  ['男', '女'].map((sex, j) => ({ label: `${sex}性 · ${shape}`, type: 'actor',
    height: [1.8, 1.56, 1.19, 1.82, 1.84, 1.74][i] - j * .09,
    build: [1, .89, .95, .8, 1.27, 1.35][i], female: !!j, youth: i === 2 })))
export const shapes = [
  ['cube', '立方体', 1, 1, 1], ['sphere', '球体', 1, 1, 1], ['cuboid', '长方体', 1.6, 1, .8],
  ['cylinder', '圆柱体', 1, 1, 1], ['cone', '圆锥体', 1, 1, 1], ['pyramid', '四棱锥', 1, 1, 1],
  ['torus', '圆环体', 1.48, 1.48, .32], ['plane', '平面', 2, .01, 2], ['capsule', '胶囊体', .8, 2, .8],
  ['disc', '圆盘', 1, .04, 1], ['arc', '半圆弧', 1, .56, .12], ['half', '半圆柱', 1, 1, 1],
  ['human', '简化人体', .52, 1.7, .36], ['chair', '椅子', .5, .92, .5], ['table', '长桌', 1.8, .76, .85],
  ['steps', '楼梯', 1.6, 1, 2], ['wall', '墙面', 4, 3, .1], ['tree', '小树', 1.5, 3, 1.5],
].map(([type, label, x, y, z]) => ({ type, label, dimensions: xyz(x, y, z) }))
export const joints = { spine:'身体前倾', head:'头部转向', leftArm:'左臂抬起', rightArm:'右臂抬起', leftElbow:'左肘弯曲', rightElbow:'右肘弯曲', leftLeg:'左腿抬起', rightLeg:'右腿抬起', leftKnee:'左膝弯曲', rightKnee:'右膝弯曲' }
export const poses = {
  自然站立: {}, 思考: { spine: 9, head: 14, leftArm: 28, leftElbow: 128, rightArm: 14, rightElbow: 75 },
  起跳预备: { spine: 30, leftArm: -45, rightArm: -45, leftLeg: 45, rightLeg: 45, leftKnee: 85, rightKnee: 85 },
  指向: { rightArm: 90, head: -12 }, 欢呼: { leftArm: 155, rightArm: 155, spine: -10 },
  坐姿: { leftLeg: 90, rightLeg: 90, leftKnee: 90, rightKnee: 90, leftArm: 20, rightArm: 20, leftElbow: 55, rightElbow: 55 },
  敬礼: { rightArm: 48, rightElbow: 106 }, '行走 · 左脚前': { leftLeg: 25, rightLeg: -22, leftArm: -25, rightArm: 24, rightKnee: 14 },
  '行走 · 右脚前': { rightLeg: 25, leftLeg: -22, rightArm: -25, leftArm: 24, leftKnee: 14 },
}
export const actions = ['待机', '行走', '跑步', '挥手', '点头', '转身', '跳跃']
export const looks = [
  ['影棚', '#171717', '#363638', 1.05, '#ffffff', 3.4, -34, 51, '#e2edff', 2.1, '#ffffff', 1.1],
  ['柔和日光', '#b8c9cc', '#798788', 1, '#fff3df', 3, -35, 58, '#d6ecff', 2.4, '#ffffff', .8],
  ['暖色夕阳', '#3a2426', '#261c1a', .95, '#ffb36b', 4, -65, 20, '#7f8fc5', 1.2, '#ff6f59', 1.8],
  ['蓝调夜景', '#0b1320', '#101820', 1.1, '#88aaff', 1.8, -40, 45, '#567ea6', .8, '#63d9ff', 2.2],
].map(([name, background, ground, exposure, keyColor, key, azimuth, elevation, fillColor, fill, rimColor, rim]) =>
  ({ name, background, ground, exposure, keyColor, key, azimuth, elevation, fillColor, fill, rimColor, rim, shadows: true, gridVisible: true, groundVisible: true, groundOpacity: .5 }))
export const framing = ['当前视角','正面中景','正面特写','正面全景','侧面跟拍','侧面近景','背面中景','俯拍全景','45° 俯拍','低角度仰拍','低角度广角','过肩镜头','鸟瞰','荷兰角']
export const moves = ['推近','拉远','横移','上升','下降','环绕','半弧','螺旋上升','滑动变焦','倾斜镜头','镜头左摇','镜头右摇','镜头上摇','镜头下摇']
export const cameraFields = ['position', 'target', 'fov', 'roll']
export const objectFields = ['position', 'rotation', 'scale']
export function createObject(asset, index = 0) {
  return { ...copy(asset), id: uid(), name: asset.label, visible: true, locked: false,
    position: xyz((index % 3 === 0 ? 0 : index % 3 === 1 ? -1.45 : 1.45), 0, -Math.floor(index / 3) * 1.65),
    rotation: xyz(), scale: xyz(1, 1, 1), pose: {}, opacity: 1,
    color: asset.modelId || asset.type === 'local-model' ? '#ffffff' : asset.type === 'actor' ? '#c4d5d7' : ['#b3c3d3','#d39876','#9aac9d','#c9b6d5'][index % 4] }
}
export function createCamera(name = '主机位', id = uid()) {
  return { id, type: 'camera', name, position: xyz(.35, 1.25, 4), target: xyz(0, .9, 0), fov: 38, roll: 0, locked: false }
}
function blankScene() {
  return { objects: [], cameras: [createCamera('主机位', 'scene-camera')], cameraId: 'scene-camera', aspectRatio: '16:9', environment: copy(looks[0]), captures: [] }
}
export function createDirectorDocument() {
  return { kind: 'director-stage-document', version: directorVersion, workspace: 'staging', staging: blankScene(),
    performance: { ...blankScene(), timeline: { fps: 24, durationFrames: 120, loop: true, tracks: {}, clips: [], cameraCutTrack: [] } }, exports: [] }
}
export function cameraFor(scene, frame, source = 'cuts') {
  const shot = source === 'cuts' && scene.timeline?.cameraCutTrack.find(s => frame >= s.startFrame && frame < s.endFrame)
  return scene.cameras.find(c => c.id === (shot?.cameraId || scene.cameraId)) || scene.cameras[0]
}
export function channels(field) {
  return ['position','rotation','scale','target'].includes(field) ? axes.map(a => `${field}.${a}`) : [field]
}
export function hasKey(timeline, id, field, frame) {
  return channels(field).some(ch => timeline?.tracks[id]?.[ch]?.some(k => k.frame === frame))
}
export function writeKey(timeline, obj, field, frame, interpolation = 'linear', remove = false) {
  const track = timeline.tracks[obj.id] ||= {}
  for (const channel of channels(field)) {
    const axis = channel.split('.')[1]
    const keys = (track[channel] || []).filter(key => key.frame !== frame)
    const old=track[channel]?.find(k=>k.frame===frame)
    if (!remove) keys.push({ interpolation, ...old, frame, value: axis ? obj[field][axis] : obj[field] })
    if (keys.length) track[channel] = keys.sort((a,b) => a.frame - b.frame)
    else delete track[channel]
  }
  if (!Object.keys(track).length) delete timeline.tracks[obj.id]
}
export function followsPath(scene,obj) {
  const track=scene.timeline?.tracks[obj?.id]
  return !!(obj?.pathFacingEnabled && (track?.['position.x']?.length>1 || track?.['position.z']?.length>1))
}
function pathYaw(obj,track,frame) {
  const x=track['position.x'],z=track['position.z']
  const times=[...new Set([...(x||[]),...(z||[])].map(k=>k.frame))].sort((a,b)=>a-b)
  const position=t=>[sample(x,t,obj.position.x),sample(z,t,obj.position.z)]
  const origin=position(frame)
  const direction=(t,sign)=>{
    const [a,b]=position(t),dx=(a-origin[0])*sign,dz=(b-origin[1])*sign
    if(Math.hypot(dx,dz)<1e-7) return null
    const yaw=Math.atan2(dx,dz)*180/Math.PI
    return yaw+360*Math.round((obj.rotation.y-yaw)/360)
  }
  const ahead=direction(frame+.01,1)
  if(ahead!==null) return ahead
  for(let i=times.length-1;i>=0;i--) if(times[i]<frame) {
    const yaw=direction(times[i],-1)
    if(yaw!==null) return yaw
  }
  for(const t of times) if(t>frame) {
    const yaw=direction(t,1)
    if(yaw!==null) return yaw
  }
  return obj.rotation.y
}
export function changeValue(scene, obj, field, value, frame, interpolation) {
  if (obj.locked || (field==='rotation' && followsPath(scene,obj))) return
  const timeline = scene.timeline
  const keyed = timeline && channels(field).some(ch => timeline.tracks[obj.id]?.[ch]?.length)
  if (keyed) writeKey(timeline, { ...obj, [field]: value }, field, frame, interpolation)
  else obj[field] = value
}
export function evaluateObject(scene, original, frame) {
  const obj = copy(original), timeline = scene.timeline
  if (!timeline) return obj
  for (const field of obj.type === 'camera' ? cameraFields : objectFields) {
    for (const channel of channels(field)) {
      const keys = timeline.tracks[obj.id]?.[channel]
      if (!keys?.length) continue
      const axis = channel.split('.')[1]
      const value=sample(keys,frame)
      if (axis) obj[field][axis] = field==='scale' ? limitValue(channel,value) : value
      else obj[field] = field==='fov' ? limitValue(channel,value) : value
    }
  }
  if(followsPath(scene,obj)) obj.rotation.y=pathYaw(obj,timeline.tracks[obj.id],frame)
  if(obj.type==='actor') applyMotion(obj,timeline,frame)
  return obj
}
export function bridgeScene(doc, sync, frame = 0, source = 'cuts') {
  const toDynamic = doc.workspace === 'staging'
  const src = doc[doc.workspace], destination = toDynamic ? 'performance' : 'staging'
  if (sync) {
    const target = doc[destination]
    if (toDynamic) {
      const ids = new Set([...src.objects, ...src.cameras].map(o => o.id))
      const tl = target.timeline
      const refs = [...Object.keys(tl.tracks), ...tl.clips.map(c => c.objectId), ...tl.cameraCutTrack.map(c => c.cameraId)]
      if (refs.some(id => !ids.has(id))) throw Error('动态时间轴引用了静态场景中没有的对象或机位。请选择「不同步」或先移除关联轨道。')
    }
    target.environment = copy(src.environment)
    target.aspectRatio = src.aspectRatio
    target.cameraId = cameraFor(src, frame, source).id
    target.cameras = src.cameras.map(c => evaluateObject(src, c, frame))
    target.objects = src.objects.map(o => {
      const obj = evaluateObject(src, o, frame)
      if (toDynamic) obj.pose = {}
      return obj
    })
  }
  doc.workspace = destination
}
export function composeCamera(label, subject, view, foreground) {
  const cam = createCamera(label)
  if (label === '当前视角') return { ...cam, ...copy(view) }
  const height = (subject?.height || subject?.dimensions?.y || 1.7) * (subject?.scale.y || 1)
  const pos = subject?.position || xyz()
  const target = xyz(pos.x, pos.y + height*.52, pos.z)
  // Distance (in subject heights), horizontal angle, elevation, target height, FOV, roll.
  const [d, yaw, tilt, aim = .52, fov = 38, roll = 0] = ({
    正面中景:[1.13,0,0,.7], 正面特写:[.55,0,0,.87,30], 正面全景:[2,0,0], 侧面跟拍:[1.8,90,0],
    侧面近景:[.8,90,0,.78], 背面中景:[1.13,180,0,.7], 俯拍全景:[3,20,57], '45° 俯拍':[2,35,45],
    低角度仰拍:[1.6,0,-16], 低角度广角:[1.05,26,-22,.48,65], 鸟瞰:[3,0,89.9], 荷兰角:[1.8,0,0,.52,38,18],
  })[label] || [1.7, 0, 0, .78]
  target.y = pos.y + height*aim
  const a = yaw*Math.PI/180, b = tilt*Math.PI/180
  const position = xyz(target.x + height*d*Math.sin(a)*Math.cos(b), target.y + height*d*Math.sin(b), target.z + height*d*Math.cos(a)*Math.cos(b))
  if (label === '过肩镜头') {
    if (!foreground) throw Error('先添加两个角色或物体，选中拍摄主体，另一位角色将作为前景。')
    const { x, y, z } = foreground.position
    const angle = Math.atan2(x-pos.x, z-pos.z)
    position.x = x + Math.sin(angle)*.8 + Math.cos(angle)*.32
    position.z = z + Math.cos(angle)*.8 - Math.sin(angle)*.32
    position.y = y + foreground.height*foreground.scale.y*.84
  }
  return { ...cam, target, position, fov, roll }
}

// Build an isolated preview. Only the confirmed time range replaces camera keys.
export function planMove(scene, camera, label, start, end, strength = 1) {
  if (camera.locked) throw Error('请先解锁机位。')
  if (end <= start) throw Error('请把播放头移到片尾之前。')
  const timeline = copy(scene.timeline), track = timeline.tracks[camera.id] || {}
  const from = evaluateObject(scene, camera, start)
  const fields = label.startsWith('镜头') ? ['target'] : label === '倾斜镜头' ? ['roll'] : label === '滑动变焦' ? ['position','fov'] : ['position']
  let replaced = 0
  for (const field of fields) for (const ch of channels(field)) {
    if (!track[ch]) continue
    const kept = track[ch].filter(k => k.frame < start || k.frame > end)
    replaced += track[ch].length - kept.length
    track[ch] = kept
  }
  const count = Math.min(end-start, ['环绕','半弧','螺旋上升','滑动变焦'].includes(label) ? (label === '半弧' ? 8 : 16) : 1)
  const dx = from.position.x-from.target.x, dz = from.position.z-from.target.z
  const distance = Math.max(.1, Math.hypot(dx, dz, from.position.y-from.target.y))
  for (let i=0; i<=count; i++) {
    const t = i/count*strength, a = t*Math.PI*(label === '半弧' ? 1 : 2)
    const o = copy(from), p = o.position, q = o.target
    switch (label) {
      case '推近': case '拉远': case '滑动变焦': {
        const k = 1 + (label === '拉远' ? .65 : -.45)*t
        for (const axis of axes) p[axis] = q[axis] + (p[axis]-q[axis])*k
        if (label === '滑动变焦') o.fov = clamp(360/Math.PI * Math.atan(Math.tan(from.fov*Math.PI/360)/k), 10, 110)
        break
      }
      case '横移': p.x += t*dz*.65; p.z -= t*dx*.65; break
      case '上升': case '下降': p.y += (label === '上升' ? 1 : -1)*t*distance*.35; break
      case '倾斜镜头': o.roll += t*18; break
      case '镜头左摇': case '镜头右摇': q.x += (label === '镜头左摇' ? -1 : 1)*t*dz*.45; q.z -= (label === '镜头左摇' ? -1 : 1)*t*dx*.45; break
      case '镜头上摇': case '镜头下摇': q.y += (label === '镜头上摇' ? 1 : -1)*t*distance*.35; break
      default:
        p.x = q.x + dx*Math.cos(a) + dz*Math.sin(a); p.z = q.z + dz*Math.cos(a) - dx*Math.sin(a)
        if (label === '螺旋上升') p.y += t*distance*.5
    }
    for (const field of fields) writeKey(timeline, o, field, start + Math.round((end-start)*i/count), count > 1 ? 'linear' : 'smooth')
  }
  return { timeline, replaced }
}
export function addClip(tl, object, name, startFrame, seconds, speed) {
  const endFrame = startFrame + Math.round(seconds*tl.fps)
  const clip={id:uid(),objectId:object.id,name,startFrame,endFrame,speed}
  Object.assign(tl,planClip(tl,clip))
  return tl.clips.find(c=>c.id===clip.id)
}
export function cutAt(tl, cameraId, frame) {
  if(!Number.isInteger(frame) || frame<0 || frame>=tl.durationFrames) throw Error('分镜起点超出时间轴。')
  const cuts = tl.cameraCutTrack.filter(c => c.startFrame !== frame)
  const lastEnd=tl.cameraCutTrack.at(-1)?.endFrame
  cuts.push({ startFrame: frame, cameraId })
  cuts.sort((a,b) => a.startFrame - b.startFrame)
  tl.cameraCutTrack = cuts.map((c,i) => ({ ...c, endFrame: cuts[i+1]?.startFrame ?? (lastEnd>frame ? lastEnd : tl.durationFrames) }))
}
export function durationLimit(tl) {
  return Math.max(tl.fps, ...tl.clips.map(c => c.endFrame), ...tl.cameraCutTrack.map(c => c.startFrame + 1),
    ...Object.values(tl.tracks).flatMap(t => Object.values(t).map(keys => (keys.at(-1)?.frame || 0)+1)))
}
