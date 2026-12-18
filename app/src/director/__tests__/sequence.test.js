import { describe,expect,it } from 'vitest'
import { createDirectorDocument,createObject,createCamera,actors,writeKey,cutAt,cameraFor,evaluateObject,copy,xyz } from '../document.js'
import { changeCurve, sample, slope, bezierAt } from '../curves.js'
import { collectKeys, eraseKeys, placeKeys } from '../timelineEdit.js'
import { editClip, planClip, putClip, nearestSlot, trimCut, reorderCut, assignCut } from '../segments.js'
import { motionTime } from '../motion.js'
import { requiredAssets } from '../resources.js'
import { sanitizeCanvasProjectDocument } from '../../utils/canvasProjectPersistence.js'
import { useLibrary } from '../useLibrary.js'
import { saveLayout, startEmptyPerformance, copySubject, pasteSubject } from '../sceneEdits.js'
import { changeValue, followsPath } from '../document.js'
import { rangeFrames, snapFrame } from '../timelineEdit.js'

function fixture() {
  const doc=createDirectorDocument(), scene=doc.performance, actor=createObject(actors[0]), tl=scene.timeline
  scene.objects.push(actor)
  for(const f of [0,24,48]) writeKey(tl,{...actor,position:xyz(f/24,0,0)},'position',f,'smooth')
  const clip={objectId:actor.id,id:'first',name:'挥手',speed:1,startFrame:0,endFrame:24}
  return {doc,scene,actor,id:actor.id,tl,clip}
}
const channel='position.x'
describe('编辑范围和场景边界',()=>{
  it('保留手调朝向，自动转向用移动位置求值，关闭后可继续调整',()=>{
    const {scene,actor,tl}=fixture();actor.rotation.y=12;actor.pathFacingEnabled=true
    expect(followsPath(scene,actor)).toBe(true)
    expect(evaluateObject(scene,actor,6).rotation.y).toBeCloseTo(90)
    changeValue(scene,actor,'rotation',xyz(0,23,0),6,'linear');expect(actor.rotation.y).toBe(12)
    writeKey(tl,{...actor,position:xyz(1,0,1)},'position',48)
    expect(evaluateObject(scene,actor,32).rotation.y).toBeCloseTo(0)
    actor.pathFacingEnabled=false;expect(evaluateObject(scene,actor,12).rotation.y).toBe(12)
  })
  it('框选同一对象的列，按实际轨道像素吸附到秒、切点及播放头',()=>{
    const {tl,id}=fixture();cutAt(tl,'scene-camera',71)
    expect(rangeFrames(tl,id,60,20)).toEqual([24,48]);expect(rangeFrames(tl,'other',0,60)).toEqual([])
    expect(snapFrame(tl,23.4,60,1200)).toBe(24);expect(snapFrame(tl,70.4,60,1200)).toBe(71)
    expect(snapFrame(tl,59.4,60,1200)).toBe(60);expect(snapFrame(tl,58.7,60,1200)).toBe(58.7)
  })
  it('新建空白预演保留拍摄记录及旧布局，跨场景粘贴独立副本',()=>{
    const {doc,scene,actor}=fixture();scene.captures.push({id:'still'})
    const copied=copySubject(scene,actor,12);expect(copied.position.x).toBe(.5)
    const a=pasteSubject(doc.staging,copied),b=pasteSubject(doc.staging,copied)
    expect(a).not.toBe(b);expect(doc.staging.objects[1].position.x).not.toBe(.5)
    expect(saveLayout(doc,'静态布置').layout.captures).toBeUndefined()
    startEmptyPerformance(doc);expect(doc.performance.objects).toEqual([]);expect(doc.performance.captures[0].id).toBe('still')
    expect(doc.snapshots[1].layout.timeline).toEqual(scene.timeline);expect(doc.snapshots[1].layout.objects[0].id).toBe(actor.id)
  })
})
describe('曲线采样和选区',()=>{
  it('保留旧工程的平滑曲线，对齐切线连续，自由切线互不改写',()=>{
    const {tl,id}=fixture(), original=copy(tl)
    expect(sample(tl.tracks[id][channel],6)).toBe(.15625)
    let t=changeCurve(tl,id,channel,1,{mode:'aligned',side:'out',slope:.08})
    expect(slope(t.tracks[id][channel],1,'in')).toBe(.08)
    expect(sample(t.tracks[id][channel],12)).toBeCloseTo(.26)
    t=changeCurve(t,id,channel,1,{mode:'free',side:'out',slope:.13})
    expect(slope(t.tracks[id][channel],1,'in')).toBe(.08)
    expect(slope(t.tracks[id][channel],1,'out')).toBe(.13)
    t=changeCurve(t,id,channel,1,{mode:'auto'})
    expect(slope(t.tracks[id][channel],1,'in')).toBeCloseTo(1/24)
    t=changeCurve(t,id,channel,1,{reset:true})
    expect(t).toEqual(original);expect(tl).toEqual(original)
  })
  it('贝塞尔求逆、端点、越界和属性回写',()=>{
    const {tl,id,actor}=fixture(), bezier=[.42,0,1,1]
    const t=changeCurve(tl,id,channel,0,{bezier})
    expect(sample(t.tracks[id][channel],12)).toBeCloseTo(.31536,4)
    expect(bezierAt(0,bezier)).toBe(0);expect(bezierAt(1,bezier)).toBe(1)
    expect(()=>changeCurve(t,id,channel,0,{bezier:[0,0,2,1]})).toThrow()
    expect(()=>changeCurve(t,id,channel,0,{value:NaN})).toThrow()
    writeKey(t,actor,'position',0)
    expect(t.tracks[id][channel][0].bezier).toEqual(bezier)
    expect(changeCurve(t,id,channel,1,{frame:112}).tracks[id][channel][1].frame).toBe(47)
  })
  it('批量移帧先取值再合并，剪贴板保留通道和切线，越界整批拒绝',()=>{
    const {tl,id}=fixture(), t=changeCurve(tl,id,channel,1,{mode:'auto'}), bundle=collectKeys(t,id,[0,24])
    const {timeline,replaced}=placeKeys(eraseKeys(t,id,[0,24]),id,bundle,24)
    expect(replaced).toBe(3);expect(timeline.tracks[id][channel].map(k=>k.frame)).toEqual([24,48])
    expect(timeline.tracks[id][channel][1]).toMatchObject({value:1,tangents:{mode:'auto'}})
    expect(()=>placeKeys(t,id,bundle,110)).toThrow();expect(t.tracks[id][channel]).toHaveLength(3)
  })
})
describe('动作和分镜',()=>{
  it('相邻可放置，重叠不写入，最近空位按帧寻找',()=>{
    const {tl,clip,id}=fixture(), a=putClip(tl,clip), b=putClip(a,{...clip,id:'next',startFrame:30,endFrame:50})
    expect(nearestSlot(b,id,22,6)).toBe(24);expect(nearestSlot(b,id,0,12)).toBe(50)
    expect(nearestSlot(b,id,0,80)).toBeNull();expect(nearestSlot(b,'other',1,10)).toBe(1)
    expect(()=>editClip(b,clip.id,'move',7)).toThrow(/重叠/);expect(b.clips[0].startFrame).toBe(0)
    expect(editClip(b,clip.id,'right',6).clips[0].endFrame).toBe(30)
  })
  it('裁掉前端按速度推进源帧，过渡不超过实际时长',()=>{
    const {tl,clip}=fixture();const t=putClip(tl,{...clip,speed:1.5,transitionInFrames:20})
    expect(editClip(t,clip.id,'left',10).clips[0]).toMatchObject({startFrame:10,endFrame:24,sourceInFrame:15,transitionInFrames:14})
    expect(()=>putClip(t,{...clip,speed:0})).toThrow();expect(()=>putClip(t,{...clip,sourceInFrame:NaN})).toThrow()
    expect(editClip(t,clip.id,'move',999).clips[0].startFrame).toBe(96)
  })
  it('相邻姿势平滑过渡，有间隔时不混合',()=>{
    const {scene,actor,tl,clip}=fixture();const a=putClip(tl,{...clip,customPose:{head:40}})
    const next={...clip,id:'next',customPose:{head:80},transitionInFrames:8,startFrame:24,endFrame:42}
    const b=putClip(a,next);scene.timeline=b
    expect(evaluateObject(scene,actor,24).pose.head).toBe(40);expect(evaluateObject(scene,actor,28).pose.head).toBe(60)
    scene.timeline=editClip(b,'next','move',1);expect(evaluateObject(scene,actor,25).pose.head).toBe(80)
  })
  it('沿实际路程采样步频，导入动作可循环或钳制到最后一帧',()=>{
    const {actor,tl,clip}=fixture(), c={...clip,motion:{id:'wave',duration:1},metersPerCycle:1,motionUsage:'path-traversal',loop:false}
    expect(motionTime(tl,c,6,actor)).toBeCloseTo(.15625);expect(motionTime(tl,c,46,actor)).toBe(1)
    expect(motionTime(tl,{...c,loop:true},30,actor)).toBeCloseTo(.15625)
  })
  it('新片段扩展总时长，手动裁掉的末尾不误延长',()=>{
    const {clip,tl}=fixture();cutAt(tl,'cam',0)
    expect(planClip(tl,{...clip,endFrame:150}).cameraCutTrack[0].endFrame).toBe(150)
    expect(planClip(trimCut(tl,0,'right',90),{...clip,endFrame:150}).cameraCutTrack[0].endFrame).toBe(90)
    expect(()=>planClip(tl,{...clip,endFrame:481})).toThrow()
  })
  it('切机边界及重排无缝衔接、时长守恒，换机位不改其他镜头',()=>{
    const {tl,scene}=fixture(), cam=createCamera('二号机');scene.cameras.push(cam)
    cutAt(tl,scene.cameraId,0);cutAt(tl,cam.id,40)
    const trimmed=trimCut(tl,1,'left',50), reordered=reorderCut(trimmed,1,0)
    expect(trimmed.cameraCutTrack[0].endFrame).toBe(50);expect(reordered.cameraCutTrack.map(c=>[c.startFrame,c.endFrame])).toEqual([[0,70],[70,120]])
    expect(cameraFor({...scene,timeline:reordered},69.99).id).toBe(cam.id);expect(cameraFor({...scene,timeline:reordered},70).id).toBe(scene.cameraId)
    expect(assignCut(tl,0,cam.id,scene.cameras).cameraCutTrack[0].cameraId).toBe(cam.id)
    expect(()=>assignCut(tl,0,'absent',scene.cameras)).toThrow();expect(()=>trimCut(tl,0,'right',120)).toThrow()
    expect(tl.cameraCutTrack[1].startFrame).toBe(40)
  })
  it('快照保持独立，包含动作的快照保护本机动作引用，画布往返不丢失数据',()=>{
    const {doc,scene,actor,tl,clip}=fixture();doc.workspace='performance';actor.modelId='model'
    const motion={id:'wave',duration:1};doc.motions=[motion];tl.clips=[{...clip,motion}]
    let error
    const lib=useLibrary({doc:{value:doc},scene:{value:scene},frame:{value:5},showError:e=>{error=e},edit:f=>{f();return true}})
    lib.snapshot('原始场景');tl.clips=[];lib.dropMotion('wave')
    expect(error).toMatch(/快照/);expect(doc.motions).toHaveLength(1)
    expect(requiredAssets(doc.snapshots[0].layout)).toEqual(['model','wave'])
    expect(sanitizeCanvasProjectDocument({nodes:[{id:'d',kind:'directorStage',director:doc}]}).nodes[0].director).toEqual(doc)
  })
})
