import { describe, expect, it } from 'vitest'
import { canvasNodeRegistry } from '../../utils/canvasNodeRegistry.js'
import { createDirectorBridge } from '../bridge.js'
import { sanitizeCanvasProjectDocument } from '../../utils/canvasProjectPersistence.js'
import { createDirectorDocument, createCamera, createObject, actors, moves, poses, outputSize, addClip, bridgeScene, cameraFor, cutAt, evaluateObject, planMove, sample, writeKey, xyz } from '../document.js'

describe('导演台', () => {
  it('preserves the registered node and independent workspaces after canvas normalization', () => {
    expect(canvasNodeRegistry.get('directorStage').title).toBe('导演台')
    const doc = createDirectorDocument()
    doc.staging.objects.push(createObject(actors[0]))
    const {nodes} = sanitizeCanvasProjectDocument({nodes:[{ id:'dir',kind:'directorStage',director:doc }]})
    expect(nodes[0].director).toEqual(doc)
    expect(nodes[0].director.performance.objects).toHaveLength(0)
  })
  it('copies layout, not static poses, and freezes the evaluated frame without clips', () => {
    const doc=createDirectorDocument(), actor=createObject(actors[1])
    actor.pose=poses.欢呼
    doc.staging.objects.push(actor)
    bridgeScene(doc,true)
    expect(doc.performance.objects[0].pose).toEqual({})
    expect(actor.pose.leftArm).toBe(155)
    const tl=doc.performance.timeline
    addClip(tl,actor,'行走',0,2,1)
    const expected=evaluateObject(doc.performance,doc.performance.objects[0],8)
    bridgeScene(doc,true,8)
    expect(doc.staging.objects[0]).toEqual(expected)
    expect(doc.staging.timeline).toBeUndefined()
    doc.staging.objects=[]
    expect(()=>bridgeScene(doc,true)).toThrow(/引用/)
    expect(doc.workspace).toBe('staging')
    bridgeScene(doc,false)
    expect(doc.performance.timeline.clips).toHaveLength(1)
  })
  it('rejects overlap on the same actor, allows adjacent clips',()=>{
    const tl=createDirectorDocument().performance.timeline, actor=createObject(actors[1])
    addClip(tl,actor,'行走',0,2,1)
    expect(()=>addClip(tl,actor,'挥手',47,1,1)).toThrow(/动作/)
    addClip(tl,actor,'挥手',48,1,1)
    expect(tl.clips).toHaveLength(2)
  })
  it('samples hold, linear and smooth curves and merges same-frame keys by channel',()=>{
    const keys=[{frame:0,value:0},{frame:4,value:8}]
    expect(sample(keys,1)).toBe(2)
    keys[0].interpolation='hold'; expect(sample(keys,1)).toBe(0)
    keys[0].interpolation='smooth'; expect(sample(keys,1)).toBe(1.25)
    const data=createDirectorDocument().performance, cam=data.cameras[0]
    writeKey(data.timeline,cam,'position',0)
    writeKey(data.timeline,{...cam,position:xyz(2,1,0)},'position',0)
    expect(data.timeline.tracks[cam.id]['position.x']).toHaveLength(1)
    expect(evaluateObject(data,cam,0).position.x).toBe(2)
  })
  it.each(moves)('previews %s without changing the document or keys outside its span', label=>{
    const data=createDirectorDocument().performance,cam=data.cameras[0]
    for(const f of [0,30,90]) writeKey(data.timeline,cam,'position',f)
    const before=JSON.stringify(data)
    const {timeline}=planMove(data,cam,label,12,72)
    expect(JSON.stringify(data)).toBe(before)
    const keys=timeline.tracks[cam.id]['position.x']
    expect([keys[0].frame,keys.at(-1).frame]).toEqual([0,90])
    const evaluated=evaluateObject({...data,timeline},cam,42)
    expect(evaluated).not.toEqual(cam)
    expect(JSON.stringify(evaluated)).not.toContain('null')
  })
  it('switches angle on the cut and respects single-camera mode',()=>{
    const scene=createDirectorDocument().performance
    const other=createCamera('反打'); scene.cameras.push(other)
    cutAt(scene.timeline,other.id,48);cutAt(scene.timeline,scene.cameraId,0)
    expect(cameraFor(scene,47).id).toBe(scene.cameraId)
    expect(cameraFor(scene,48).id).toBe(other.id)
    expect(cameraFor(scene,48,'camera').id).toBe(scene.cameraId)
  })
  it('rolls back a failed write, keeps the scene draft, and adds just one result after retry',async()=>{
    const card={id:'dir',kind:'directorStage',director:createDirectorDocument()}
    const host={activeProjectId:{value:'p'},cards:{value:[card]},canvasLinks:{value:[]},findCardById:()=>card,
      projectError:{value:'保存失败'},flushCanvasProjectSave:async()=>false,scheduleCanvasProjectSave:()=>{},
      canAdd:()=>true,findOpenCanvasNodeCenter:()=>({x:500,y:500}),captureCanvasHistoryState:()=>({}),
      recordCanvasHistory:()=>{},sequence:()=>2,canvasStoredAssetFields:()=>({}),bumpLinkGeom:()=>{}}
    const bridge=createDirectorBridge(card,host), draft=bridge.initial
    const shot={id:'s',mime:'image/png',assetId:'img',width:1280,height:720}
    draft.staging.captures.push(shot)
    await expect(bridge.save(draft,shot)).rejects.toThrow('保存失败')
    expect(host.cards.value).toEqual([card]);expect(host.canvasLinks.value).toHaveLength(0)
    expect(card.director.staging.captures).toHaveLength(0)
    expect(draft.staging.captures).toHaveLength(1)
    host.flushCanvasProjectSave=async()=>true
    await bridge.save(draft,shot); await bridge.save(draft,shot)
    expect(host.cards.value).toHaveLength(2);expect(host.canvasLinks.value).toHaveLength(1)
  })
  it('computes even output dimensions including portrait and widescreen',()=>{
    expect(outputSize('9:16',1920)).toEqual({width:1080,height:1920})
    expect(outputSize('2.39:1',1280)).toEqual({width:1280,height:536})
  })
})
