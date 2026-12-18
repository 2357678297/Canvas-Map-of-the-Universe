import * as T from 'three'

const core=['Hips','Spine','Spine1','Neck','Head', ...['Left','Right'].flatMap(side=>['Shoulder','Arm','ForeArm','Hand','UpLeg','Leg','Foot'].map(n=>side+n))]
const canonical=name=>name.split(/[|:]/).at(-1).replace(/^mixamorig\d*/i,'')
const supported=name=>/^(Hips|Spine[12]?|Neck|Head|(?:Left|Right)(?:Shoulder|Arm|ForeArm|Hand(?:Thumb[1-4]|Index[1-4]|Middle[1-4]|Ring[1-4]|Pinky[1-4])?|UpLeg|Leg|Foot|ToeBase))$/.test(name)
function boneTable(root) {
  const bones=new Map()
  root.traverse(b=>{if(b.isBone && supported(canonical(b.name))) bones.set(canonical(b.name),b)})
  return bones
}
export function inspectRig(root) {
  const bones=boneTable(root), bound=new Set(), materials=new Set()
  let meshes=0
  root.traverse(o=>{
    if(!o.isSkinnedMesh || !o.geometry.attributes.skinIndex || !o.geometry.attributes.skinWeight) return
    meshes++
    for(const b of o.skeleton.bones) bound.add(b)
    for(const m of [o.material].flat()) if(m) materials.add(m)
  })
  if(!meshes) throw Error('角色需要带蒙皮的网格。静态模型请从物体页导入。')
  const missing=core.filter(k=>!bound.has(bones.get(k)))
  if(missing.length) throw Error(`缺少 Mixamo 蒙皮骨骼 ${missing.slice(0,4).join('、')}。`)
  const hips=bones.get('Hips')
  for(const k of core.slice(1)) {
    let node=bones.get(k)
    while(node && node!==hips) node=node.parent
    if(!node) throw Error(`${k} 未连接到 Hips，请检查骨架层级。`)
  }
  return {bones:bound.size,meshes,materials:materials.size,root:hips.name}
}
// The portable file is a small numeric schema. Never instantiate arbitrary serialized Three objects.
export function validateMotion(value) {
  if(value?.kind!=='walangx-motion' || value.version!==1 || !(value.duration>0 && value.duration<=600) || !Number.isFinite(value.duration) || !Array.isArray(value.tracks) || value.tracks.length>100) throw Error('请选择工作台导出的动作备份，时长须在 10 分钟以内。')
  const seen=new Set()
  let total=0
  const tracks=value.tracks.map(({bone,field,times,values})=>{
    const key=bone+'.'+field, size=field==='quaternion'?4:3
    if(typeof bone!=='string'||!supported(bone) || seen.has(key) || (field!=='quaternion' && key!=='Hips.position')) throw Error('骨骼通道不受支持或重复。')
    seen.add(key)
    if(!Array.isArray(times)||!times.length||!Array.isArray(values)||values.length!==size*times.length || (total+=times.length)>1500000 ||
      times.some((t,i)=>!Number.isFinite(t)||t<0||t>value.duration+.001||(i && t<=times[i-1])) || values.some(v=>!Number.isFinite(v)||Math.abs(v)>1e6)) throw Error('动作的帧序列或数值异常。')
    if(size===4) for(let i=0;i<values.length;i+=4) {
      const norm=Math.hypot(...values.slice(i,i+4))
      if(Math.abs(norm-1)>.02) throw Error('动作旋转数据无效。')
    }
    return {bone,field,times,values}
  })
  if(!tracks.some(t=>t.field==='quaternion' && core.includes(t.bone))) throw Error('未找到可用的 Mixamo 旋转动画。')
  return {kind:'walangx-motion',version:1,duration:value.duration,name:String(value.name||'导入动作').slice(0,50),tracks}
}
export function packAnimation(clip) {
  if(!clip) throw Error('文件中没有动画，请选择包含动作的 FBX。')
  const tracks=[]
  for(const track of clip.tracks) {
    const [name,field]=track.name.split('.'), bone=canonical(name)
    if(!supported(bone) || !(field==='quaternion'||(field==='position'&&bone==='Hips'))) continue
    tracks.push({bone,field,times:Array.from(track.times),values:Array.from(track.values)})
  }
  return validateMotion({kind:'walangx-motion',version:1,name:clip.name,duration:clip.duration,tracks})
}
export function compileMotion(raw) {
  return raw.tracks.map(({bone,field,times,values})=>{
    const Track=field==='quaternion'?T.QuaternionKeyframeTrack:T.VectorKeyframeTrack
    const track=new Track(bone+'.'+field,times,values)
    return {bone,field,interpolant:track.createInterpolant(),origin:track.values.slice(0,3)}
  })
}
const controls={spine:['Spine','x',1],head:['Head','y',1],nod:['Head','x',1]}
for(const side of ['Left','Right']) {
  const prefix=side.toLowerCase()
  for(const [joint,bone,dir] of [['Arm','Arm',-1],['Elbow','ForeArm',-1],['Leg','UpLeg',-1],['Knee','Leg',1]]) controls[prefix+joint]=[side+bone,'x',dir]
}
// One independent rig per instance. Absolute sampling makes seeks and export order-independent.
export function rigPlayer(root,resolveMotion) {
  const bones=boneTable(root), hips=bones.get('Hips')
  const rest=[...bones.values()].map(bone=>({bone,q:bone.quaternion.clone(),tmp:bone.quaternion.clone()}))
  const origin=hips.position.clone(), previousPos=origin.clone()
  function apply(pose) {
    hips.position.copy(origin)
    for(const {bone,q} of rest) bone.quaternion.copy(q)
    if(pose?.rig?.motionId) {
      const {motionId,time,embedded}=pose.rig
      for(const track of resolveMotion(motionId)?.compiled || []) {
        const bone=bones.get(track.bone)
        if(!bone) continue
        const value=track.interpolant.evaluate(time)
        if(track.field==='quaternion') bone.quaternion.fromArray(value).normalize()
        else {
          const offset=track.origin, unit=offset[1] ? Math.abs(origin.y/offset[1]) || 1 : 1
          for(const [i,a] of ['x','y','z'].entries()) if(embedded || i===1) hips.position[a]+=(value[i]-offset[i])*unit
        }
      }
    } else {
      for(const [field,[name,axis,sign]] of Object.entries(controls)) {
        if(pose?.[field]) bones.get(name).rotation[axis]+=T.MathUtils.degToRad(pose[field]*sign)
      }
    }
  }
  return pose=>{
    const blend=pose?.rig
    if(!blend?.previous) return apply(pose)
    apply(blend.previous);previousPos.copy(hips.position)
    for(const r of rest) r.tmp.copy(r.bone.quaternion)
    apply(blend.next);hips.position.lerp(previousPos,1-blend.mix)
    for(const r of rest) r.bone.quaternion.slerp(r.tmp,1-blend.mix)
  }
}
