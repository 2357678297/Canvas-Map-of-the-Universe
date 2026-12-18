import {describe,it,expect} from 'vitest'
import * as T from 'three'
import {inspectRig,rigPlayer,compileMotion,packAnimation,validateMotion} from '../rig.js'
import {createDirectorDocument,createObject,writeKey,actors,addClip,xyz} from '../document.js'
import {openDirectorDocument,checkDirectorDocument} from '../projectSchema.js'

function rig() {
  const root=new T.Group(),hips=new T.Bone(),head=new T.Bone()
  hips.name='mixamorig:Hips';hips.position.y=1;head.name='mixamorigHead';hips.add(head);root.add(hips)
  const geo=new T.BoxGeometry(),mesh=new T.SkinnedMesh(geo,new T.MeshStandardMaterial())
  root.add(mesh)
  const count=geo.attributes.position.count
  geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(count*4),4))
  geo.setAttribute('skinWeight',new T.Float32BufferAttribute(new Float32Array(count*4).map((v,i)=>i%4===0?1:0),4))
  const bones=[hips,head]
  for(const name of ['Spine','Spine1','Neck',...['Left','Right'].flatMap(side=>['Shoulder','Arm','ForeArm','Hand','UpLeg','Leg','Foot'].map(n=>side+n))]) {
    const bone=new T.Bone();bone.name='mixamorig'+name;hips.add(bone);bones.push(bone)
  }
  mesh.bind(new T.Skeleton(bones))
  return {root,hips,head}
}
const motion=()=>packAnimation(new T.AnimationClip('Wave',1,[new T.QuaternionKeyframeTrack('mixamorigHead.quaternion',[0,1],[0,0,0,1,0,1,0,0]),new T.VectorKeyframeTrack('mixamorigHips.position',[0,1],[0,100,0,50,120,0])]))

describe('角色与工程边界',()=>{
  it('验证蒙皮和躯干主要骨骼以及连通性',()=>{
    const {root,head}=rig()
    expect(inspectRig(root)).toMatchObject({bones:19,meshes:1,materials:1})
    root.add(head);expect(()=>inspectRig(root)).toThrow(/Hips/)
    expect(()=>inspectRig(new T.Group())).toThrow(/蒙皮/)
  })
  it('四元数绝对采样和根位移开关支持乱序跳转',()=>{
    const {root,hips,head}=rig(), compiled=compileMotion(motion()),play=rigPlayer(root,()=>({compiled}))
    const target={rig:{motionId:'sample',time:.5,embedded:true}}
    play(target);expect(hips.position.x).toBeCloseTo(.25);expect(hips.position.y).toBeCloseTo(1.1)
    expect(head.quaternion.y).toBeCloseTo(Math.SQRT1_2)
    play({rig:{...target.rig,embedded:false}});expect(hips.position.x).toBe(0)
    play({});expect(head.quaternion.y).toBe(0)
    play({rig:{previous:{},next:target,mix:.5}});expect(head.quaternion.y).toBeCloseTo(Math.sin(Math.PI/8))
    play(target);expect(hips.position.x).toBeCloseTo(.25)
  })
  it('动作备份要求有序数据、正确通道和单位四元数',()=>{
    const original=motion();expect(validateMotion(JSON.parse(JSON.stringify(original)))).toEqual(original)
    for(const patch of [{bone:'Unknown'},{times:[1,0]},{field:'scale'},{values:Array(8).fill(0)}]) expect(()=>validateMotion({...original,tracks:[{...original.tracks[0],...patch}]})).toThrow()
  })
  it('原工程只在副本上升级，不改变旧键、未知属性或动作区间',()=>{
    const doc=createDirectorDocument(), actor=createObject(actors[1]);doc.version=1
    doc.performance.objects.push(actor);addClip(doc.performance.timeline,actor,'行走',1,1,1)
    doc.custom='keep';const raw=JSON.stringify(doc), upgraded=openDirectorDocument(doc)
    expect(JSON.stringify(doc)).toBe(raw);expect(upgraded.version).toBe(2);expect(upgraded.custom).toBe('keep')
    expect(upgraded.performance.timeline.clips[0]).toMatchObject({startFrame:1,endFrame:25,loop:true,sourceInFrame:0,transitionInFrames:0})
    expect(openDirectorDocument(upgraded)).toEqual(upgraded)
    expect(()=>openDirectorDocument({...doc,version:999})).toThrow(/版本/)
  })
  it('拒绝失效机位、重叠片段、重复关键帧和非有限坐标',()=>{
    const doc=createDirectorDocument(), sc=doc.performance, t=sc.timeline, obj=createObject(actors[0]);sc.objects.push(obj)
    t.cameraCutTrack.push({cameraId:'invalid',startFrame:0,endFrame:1});expect(()=>checkDirectorDocument(doc)).toThrow(/分镜/);t.cameraCutTrack=[]
    addClip(t,obj,'行走',1,1,1);t.clips.push({...t.clips[0],id:'other'});expect(()=>checkDirectorDocument(doc)).toThrow(/重叠/);t.clips.pop()
    writeKey(t,obj,'position',0);const keys=t.tracks[obj.id]['position.y'];keys.push({...keys[0]});expect(()=>checkDirectorDocument(doc)).toThrow(/关键帧/);keys.pop()
    obj.position=xyz(Infinity,0,0);expect(()=>checkDirectorDocument(doc)).toThrow(/坐标/)
  })
})
