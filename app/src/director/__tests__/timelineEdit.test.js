import { describe, expect, it } from 'vitest'
import { createDirectorDocument, createCamera, writeKey, evaluateObject, xyz } from '../document.js'
import { moveKeyframe } from '../timelineEdit.js'

const fixture = () => {
  const scene=createDirectorDocument().performance, cam=scene.cameras[0]
  writeKey(scene.timeline,cam,'position',12,'linear')
  writeKey(scene.timeline,cam,'fov',12,'hold')
  writeKey(scene.timeline,{...cam,position:xyz(3,2,1)},'position',60,'smooth')
  return { scene, cam }
}
describe('关键帧拖动',()=>{
  it('同一帧各通道一起移动，保持数值、插值和其他关键帧不变，且不改原件',()=>{
    const {scene,cam}=fixture(),before=JSON.stringify(scene)
    const moved=moveKeyframe(scene.timeline,cam.id,12,24)
    expect(JSON.stringify(scene)).toBe(before)
    expect(moved).toMatchObject({channels:4,replaced:0})
    for(const channel of ['position.x','position.y','position.z']) expect(moved.timeline.tracks[cam.id][channel].map(k=>k.frame)).toEqual([24,60])
    expect(moved.timeline.tracks[cam.id].fov.map(k=>k.frame)).toEqual([24])
    expect(moved.timeline.tracks[cam.id].fov[0].interpolation).toBe('hold')
    expect(moved.timeline.tracks[cam.id]['position.x'][1].interpolation).toBe('smooth')
    expect(evaluateObject({...scene,timeline:moved.timeline},cam,24).fov).toBe(cam.fov)
    expect(evaluateObject({...scene,timeline:moved.timeline},cam,42).position.x).toBeGreaterThan(cam.position.x)
    expect(evaluateObject({...scene,timeline:moved.timeline},cam,60).position.x).toBe(3)
  })
  it('穿过其他关键帧可以重排，落到同通道已有帧时由新位置替换并消除重复',()=>{
    const {scene,cam}=fixture()
    const ahead=moveKeyframe(scene.timeline,cam.id,12,84)
    expect(ahead.timeline.tracks[cam.id]['position.x'].map(k=>k.frame)).toEqual([60,84])
    const merged=moveKeyframe(scene.timeline,cam.id,12,60)
    expect(merged).toMatchObject({channels:4,replaced:3})
    expect(merged.timeline.tracks[cam.id].fov.map(k=>k.frame)).toEqual([60])
    expect(merged.timeline.tracks[cam.id]['position.x']).toHaveLength(1)
    expect(merged.timeline.tracks[cam.id]['position.x'][0]).toMatchObject({frame:60,value:cam.position.x,interpolation:'linear'})
    expect(scene.timeline.tracks[cam.id]['position.x'].map(k=>k.frame)).toEqual([12,60])
  })
  it('没有移动时返回独立副本，越界、空对象和非整数帧在写入前报错',()=>{
    const {scene,cam}=fixture(),same=moveKeyframe(scene.timeline,cam.id,12,12)
    expect(same).toMatchObject({channels:0,replaced:0});expect(same.timeline).not.toBe(scene.timeline);expect(same.timeline).toEqual(scene.timeline)
    for(const args of [[cam.id,-1,0],[cam.id,0,360],[cam.id,0,1.5],['missing',0,1],[cam.id,13,14]]) expect(()=>moveKeyframe(scene.timeline,...args)).toThrow()
    const other=createCamera('无键');expect(()=>moveKeyframe(scene.timeline,other.id,0,1)).toThrow(/没有找到/)
    const empty=createDirectorDocument().performance
    writeKey(empty.timeline,empty.cameras[0],'fov',0);expect(()=>moveKeyframe(empty.timeline,empty.cameras[0].id,1,2)).toThrow(/没有可移动/)
  })
})
