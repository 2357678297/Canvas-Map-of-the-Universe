import { describe, it, expect } from 'vitest'
import { actors, addClip, createDirectorDocument, createObject, evaluateObject, shapes, writeKey, xyz } from '../document.js'
import { framesByDistance, pathModes, startPath, planPath } from '../paths.js'

const scene = () => createDirectorDocument().performance

describe('路径预演',()=>{
  it('按路程分帧，为极短段保留至少一帧',()=>{
    expect(framesByDistance([xyz(),xyz(1),xyz(4)],10,50)).toEqual([10,20,50])
    expect(framesByDistance([xyz(),xyz(.01),xyz(.02),xyz(10)],20,24)).toEqual([20,21,22,24])
    expect(()=>framesByDistance([xyz(),xyz(),xyz(1)],0,6)).toThrow(/重合/)
    expect(()=>framesByDistance([xyz(),xyz(2),xyz(3)],0,1)).toThrow(/时间/)
  })
  it.each(pathModes)('$name 只生成独立预览，固定的通道保持原值',({id})=>{
    const data=scene(), cam=data.cameras[0], before=JSON.stringify(data)
    const draft=startPath(data,null,id,12,'camera')
    if(id!=='fixed-camera') draft.position.push(xyz(1,1,4),xyz(3,1,5))
    if(id!=='fixed-target') draft.target.push(xyz(1,2,0))
    const {camera,timeline}=planPath(data,draft)
    expect(JSON.stringify(data)).toBe(before)
    expect(camera.id).not.toBe(cam.id)
    const end=evaluateObject({timeline},camera,119)
    expect(end.position).toEqual(id==='fixed-camera'?cam.position:draft.position.at(-1))
    expect(end.target).toEqual(id==='fixed-target'?cam.target:draft.target.at(-1))
  })
  it('走位可保留已有片段，方向使用连续角度，区间外其他键不丢失',()=>{
    const data=scene(), actor=createObject(actors[0]);data.objects.push(actor)
    addClip(data.timeline,actor,'挥手',0,2,1)
    for(const f of [0,30,100]) writeKey(data.timeline,actor,'position',f)
    const draft=startPath(data,actor,'object',12);draft.end=60
    draft.position.push(xyz(1,0,0),xyz(1,0,-1))
    expect(()=>planPath(data,draft)).toThrow(/保留原动作/)
    draft.action=''
    const {timeline,replaced}=planPath(data,draft)
    expect(replaced).toBe(3)
    expect(timeline.clips).toEqual(data.timeline.clips)
    expect(timeline.tracks[actor.id]['position.x'].map(k=>k.frame)).toEqual([0,12,36,60,100])
    expect(evaluateObject({timeline},actor,24).rotation.y).toBe(90)
    expect(evaluateObject({timeline},actor,40).rotation.y).toBe(180)
  })
  it('人物动作与起止帧对齐，禁止修改锁定对象',()=>{
    const data=scene(),actor=createObject(actors[1]);data.objects.push(actor)
    const draft=startPath(data,actor,'object',30);draft.position.push(xyz(3))
    expect(planPath(data,draft).timeline.clips[0]).toMatchObject({startFrame:30,endFrame:120,name:'行走'})
    actor.locked=true
    expect(()=>planPath(data,draft)).toThrow(/锁定/)
  })
  it('道具默认只产生位置轨道',()=>{
    const data=scene(),obj=createObject(shapes[0]);data.objects.push(obj)
    const draft=startPath(data,obj,'object',0);draft.position.push(xyz(2,1,3))
    const {timeline}=planPath(data,draft)
    expect(Object.keys(timeline.tracks[obj.id])).toEqual(['position.x','position.y','position.z'])
    expect(timeline.clips).toHaveLength(0)
  })
  it('机位与注视点重合时在写入前阻止预览',()=>{
    const data=scene(),draft=startPath(data,null,'fixed-target',0)
    draft.position.push(draft.target[0]); expect(()=>planPath(data,draft)).toThrow(/过近/)
  })
})
