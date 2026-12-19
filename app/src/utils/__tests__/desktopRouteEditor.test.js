import { describe, expect, it } from 'vitest'
import {
  filterModels, groupedModels, moveBackup, reconcileSelection, routeModels, routePayload, routeSelection, updateMatches,
} from '../desktopRouteEditor.js'

const local = modelId => ({ source:'custom', modelId })
const cloud = { source:'platform', modelId:'alpha' }
const group = (id, channelId, models) => ({ id, name:'GPT', channelId, models })
const model = (id, name, features=['agent']) => ({id, model:name, label:'展示名', capabilities:features})
const snapshot = {
  channels:[{id:'a',name:'Vel'}, {id:'b',name:'第二渠道'}],
  connections:[group('a1','a',[model('alpha','gpt-6.1-terra'),model('beta','Vision',['vision'])]),
    group('b1','b',[model('other','gpt-6.1-terra'),model('delta','alt'),model('epsilon','last')])],
}
const platform = [{source:'platform',id:'alpha',name:'平台对话',desktopFeatures:['agent']},
  {source:'platform',id:'image',desktopFeatures:['text-to-image']}]
const catalog = routeModels(snapshot, platform, 'agent')
const rows = [...catalog.values()]
const alpha = 'custom:alpha', other = 'custom:other', delta = 'custom:delta', epsilon = 'custom:epsilon'

describe('桌面功能路由与候选选择',()=>{
  it('按功能过滤，保留跨渠道同名和不同来源的同 ID 模型',()=>{
    expect([...catalog.keys()]).toEqual([alpha,other,delta,epsilon,'platform:alpha'])
    expect([...routeModels(snapshot,platform,'vision').keys()]).toEqual(['custom:beta'])
    expect(groupedModels(rows).map(c=>[c.name,c.count])).toEqual([['Vel',1],['第二渠道',3],['平台积分',1]])
  })
  it('支持实际模型名、别名、分组、渠道和混合搜索，折叠组按 ID 独立',()=>{
    expect(filterModels(rows,'ＶＥＬ GPT-6.1 展示名').map(r=>r.key)).toEqual([alpha])
    expect(filterModels(rows,'terra','b','b1').map(r=>r.key)).toEqual([other])
    expect(filterModels(rows,'GPT','','a1',new Set([other]))).toEqual([])
    expect(filterModels(rows,'第二渠道 GPT',null,null,new Set([other,delta])).length).toBe(2)
  })
  it('全选、反选、清空仅改动当前匹配项，不修改弹窗前的状态',()=>{
    const selected = [alpha,other]
    const matches = rows.slice(1,4)
    expect(updateMatches(selected,matches,'all')).toEqual([alpha,other,delta,epsilon])
    expect(updateMatches(selected,matches,'invert')).toEqual([alpha,delta,epsilon])
    expect(updateMatches(selected,matches,'clear')).toEqual([alpha]);expect(selected).toEqual([alpha,other])
  })
  it('兼容旧单备用记录；同一项只出现一次，默认和非候选自动退出备用队列',()=>{
    const initial = routeSelection({candidates:[local('alpha'),local('other'),local('alpha'),cloud],default:local('alpha'),fallback:local('other')},catalog,'agent')
    expect(initial).toEqual({candidates:[alpha,other,'platform:alpha'],primary:alpha,backups:[other]})
    const next=reconcileSelection({...initial,primary:other,backups:[delta,alpha,other,alpha,'platform:alpha']},catalog,'agent')
    expect(next.backups).toEqual([alpha])
    expect(routePayload(next,catalog)).toEqual({candidates:[local('alpha'),local('other'),cloud],default:local('other'),fallbacks:[local('alpha')]})
    expect(reconcileSelection({...next,primary:'platform:alpha'},catalog,'agent').backups).toEqual([])
    expect(reconcileSelection(next,catalog,'image-to-image').backups).toEqual([])
  })
  it('支持升降序和跨项移动，越界、删除及清空无脏引用',()=>{
    const queue = [other,delta,epsilon]
    expect(moveBackup(queue,0,2)).toEqual([delta,epsilon,other]);expect(moveBackup(queue,2,0)).toEqual([epsilon,other,delta])
    expect(moveBackup(queue,0,-1)).toBe(queue)
    const selection = {candidates:queue,primary:alpha,backups:queue}
    expect(reconcileSelection(selection,catalog,'vision')).toEqual({candidates:queue,primary:other,backups:[delta,epsilon]})
    expect(reconcileSelection({...selection,candidates:[]},catalog,'agent')).toEqual({candidates:[],primary:'',backups:[]})
  })
  it('500 个模型全选后不截断，末项可以被检索并设为默认',()=>{
    const state={channels:snapshot.channels,connections:[group('one','a',Array.from({length:500},(_,i)=>model('m'+i,'orbit-'+i)))]}
    const models=routeModels(state,[],'agent')
    const result=routeSelection(undefined,models,'agent')
    const [last]=filterModels([...models.values()],'orbit499')
    expect(routePayload({...result,primary:last.key},models).default).toEqual(local('m499'))
    expect(result.candidates.length).toBe(500)
  })
})
