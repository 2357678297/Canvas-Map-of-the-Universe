import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

let prefs
const options = ['auto', '16:9', '9:16', '1:1'].map(value => ({ value, label: value }))
const values = (mode, group, list = options) => prefs.applyOptionPrefs(mode, group, list).map(item => item.value)
beforeAll(async()=>{
  const store=new Map()
  vi.stubGlobal('localStorage',{getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value)})
  prefs=await import('../creationParamPrefs.js')
})
afterAll(()=>vi.unstubAllGlobals())
beforeEach(()=>{for(const mode of ['image','video','agent'])prefs.resetMode(mode)})

describe('创作参数的隐藏与恢复',()=>{
  it('内置选项隐藏后可从隐藏列表恢复，原顺序和值不丢失',()=>{
    prefs.hideOption('image','ratio','16:9')
    expect(values('image','ratio')).toEqual(['auto','9:16','1:1'])
    expect(prefs.readGroupPref('image','ratio').hiddenOptions).toEqual(['16:9'])
    prefs.restoreOption('image','ratio','16:9')
    expect(values('image','ratio')).toEqual(['auto','16:9','9:16','1:1'])
    expect(prefs.readGroupPref('image','ratio')).toMatchObject({hiddenOptions:[],extraOptions:[]})
  })
  it('自定义选项隐藏后能恢复到自定义列表，再次隐藏或真正移除不残留',()=>{
    expect(prefs.addOption('image','ratio','5:3')).toEqual({ok:true})
    prefs.hideOption('image','ratio','5:3')
    expect(prefs.readGroupPref('image','ratio')).toMatchObject({hiddenOptions:['5:3'],extraOptions:[]})
    prefs.restoreOption('image','ratio','5:3',{custom:true})
    expect(prefs.readGroupPref('image','ratio')).toMatchObject({hiddenOptions:[],extraOptions:['5:3']})
    expect(values('image','ratio')).toContain('5:3')
    prefs.removeOption('image','ratio','5:3')
    expect(values('image','ratio')).not.toContain('5:3')
    expect(prefs.readGroupPref('image','ratio')).toMatchObject({hiddenOptions:[],extraOptions:[]})
  })
  it('拒绝重复和非法自定义值，恢复一组默认值不影响其他模式',()=>{
    expect(prefs.addOption('image','resolution','')).toMatchObject({ok:false})
    expect(prefs.addOption('image','resolution','8K')).toEqual({ok:true})
    expect(prefs.addOption('image','resolution','8K')).toMatchObject({ok:false})
    expect(prefs.addOption('image','resolution','x'.repeat(33))).toMatchObject({ok:false})
    prefs.setGroupHidden('video','ratio',true)
    prefs.hideOption('image','ratio','1:1')
    prefs.resetMode('image')
    expect(prefs.isGroupHidden('image','ratio')).toBe(false)
    expect(prefs.readGroupPref('image','resolution').extraOptions).toEqual([])
    expect(prefs.isGroupHidden('video','ratio')).toBe(true)
  })
})
