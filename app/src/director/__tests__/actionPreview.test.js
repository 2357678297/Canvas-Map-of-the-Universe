import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {effectScope} from 'vue'
import {actors, copy, createDirectorDocument, createObject, writeKey, xyz} from '../document.js'
import {planClip} from '../segments.js'
import {useDirector} from '../useDirector.js'

// Exercise the real editor session and undo stack without mounting a WebGL canvas.
vi.mock('vue',async original=>({...await original(),onMounted:()=>{},onBeforeUnmount:()=>{}}))
let scope
beforeEach(()=>{
  scope=effectScope()
  vi.stubGlobal('requestAnimationFrame',()=>1)
  vi.stubGlobal('cancelAnimationFrame',()=>{})
  vi.useFakeTimers()
})
afterEach(()=>{scope.stop();vi.useRealTimers();vi.unstubAllGlobals()})

function session(start=62){
  const initial=createDirectorDocument(), scene=initial.performance, tl=scene.timeline
  initial.workspace='performance';tl.durationFrames=360
  const actor=createObject(actors[1]), id=actor.id
  scene.objects.push(actor)
  for(const f of [0,62,359]) writeKey(tl,{...actor,position:xyz(f/100,0,0)},'position',f,'linear')
  writeKey(tl,actor,'rotation',62)
  const c={id:'pending',objectId:id,name:'待机',speed:1,startFrame:start,endFrame:start+48}
  tl.clips.push({...c,id:'old',name:'挥手',startFrame:160,endFrame:190})
  const draft=vi.fn(async()=>true)
  const s=scope.run(()=>useDirector({initial,draft},()=>{}))
  s.pick(id);s.inspect.value='姿势';s.seek(start)
  s.previewClip(planClip(s.tl.value,c),c)
  const seq=s.sequence
  const rail={clientWidth:1440,getBoundingClientRect:()=>({width:1440,left:0})}
  const currentTarget={closest:()=>rail,focus:()=>{},setPointerCapture:()=>{}}
  const event=clientX=>({currentTarget,clientX,button:0,isPrimary:true,pointerId:1,preventDefault:()=>{},stopPropagation:()=>{}})
  function begin(kind,delta,op='move',n=62){
    seq.start(event(0),kind,kind==='keys'?id:seq.audition.value,op,n)
    const move=event(delta*rail.clientWidth/seq.working.value.durationFrames)
    seq.drag(move)
    return ()=>seq.end(move)
  }
  const frames=t=>t.tracks[id]['position.x'].map(k=>k.frame)
  return {s,id,draft,seq,begin,frames,original:copy(tl)}
}

describe('动作预览下的时间轴编辑',()=>{
  it('移动待加入片段，保留播放进度，关键帧在固定播放头实时求值，取消全部恢复',()=>{
    const {s,seq,begin,draft,frames,original}=session()
    s.seek(70)
    const drop=begin('clip',34)
    expect(seq.audition.value).toMatchObject({startFrame:96,endFrame:144})
    expect(s.frame.value).toBe(104)
    expect(seq.working.value.clips[0].startFrame).toBe(62)
    drop();expect(s.frame.value).toBe(104)
    s.seek(37)
    const dropKey=begin('keys',-18)
    expect(s.frame.value).toBe(37)
    expect(s.evaluated.value.position.x).toBeCloseTo(.62*37/44)
    expect(frames(s.preview.value.timeline)).toEqual([0,44,359]);dropKey()
    expect(seq.audition.value.startFrame).toBe(96)
    expect(s.tl.value).toEqual(original)
    s.finishMove(false)
    expect(s.preview.value.timeline).toEqual(original)
    expect(s.frame.value).toBe(62);expect(s.inspect.value).toBe('姿势')
    expect(s.past.value).toHaveLength(0);expect(draft).not.toHaveBeenCalled()
  })
  it('交替编辑片段和关键帧，确认时只记一次撤销和一次草稿',()=>{
    const {s,id,seq,begin,draft,frames,original}=session()
    begin('keys',-14)();seq.moveSelection(1)
    begin('clip',24)();begin('clip',-4,'right')();begin('clip',2,'left')()
    expect(s.frame.value).toBe(88)
    expect(draft).not.toHaveBeenCalled()
    s.finishMove(true)
    expect(seq.audition.value).toBeFalsy()
    expect(seq.selectedClip.value).toMatchObject({startFrame:88,endFrame:130,sourceInFrame:2})
    expect(frames(s.tl.value)).toEqual([0,49,359])
    expect(s.tl.value.tracks[id]['rotation.y'][0].frame).toBe(49)
    expect(s.past.value).toHaveLength(1);expect(draft).toHaveBeenCalledTimes(1)
    const applied=copy(s.tl.value)
    s.undo();expect(s.tl.value).toEqual(original)
    s.undo(true);expect(s.tl.value).toEqual(applied)
  })
  it('重叠、手势取消和禁止的编辑都保留上一次有效预览',()=>{
    const {s,seq,begin,draft}=session()
    s.seek(37);begin('clip',18)();expect(s.frame.value).toBe(80)
    const prior=copy(seq.working.value)
    const conflict=begin('clip',60);expect(s.keyDrag.value.issue).toMatch(/重叠/);conflict()
    expect(seq.working.value).toEqual(prior);expect(s.frame.value).toBe(80)
    begin('clip',-20);expect(s.frame.value).toBe(60);seq.cancel()
    expect(s.frame.value).toBe(80);expect(seq.working.value).toEqual(prior)
    expect(seq.shiftClip(prior.clips[1],1)).toBe(false)
    seq.removeSelection();seq.addCut(s.scene.value.cameraId)
    expect(seq.working.value).toEqual(prior);expect(draft).not.toHaveBeenCalled()
  })
  it('临时延长的区间接受关键帧，取消后恢复原始时长',()=>{
    const {s,seq,begin,frames}=session(340)
    expect(seq.working.value.durationFrames).toBe(388)
    begin('keys',15,'move',359)()
    expect(frames(seq.working.value)).toEqual([0,62,374])
    s.finishMove(false);expect(s.tl.value.durationFrames).toBe(360)
    expect(frames(s.tl.value)).toEqual([0,62,359])
  })
  it('运镜与路径预览继续锁定时间轴',()=>{
    const {s,seq,id}=session();s.finishMove(false)
    for(const move of [{path:true},{label:'环绕'}]) {
      s.move.value=move;s.movePlan.value={timeline:s.tl.value}
      expect(seq.beginPreview('keys',id)).toBe(false)
      expect(seq.beginPreview('clip',id,'old')).toBe(false)
    }
  })
})
