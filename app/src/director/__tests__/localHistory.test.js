import {describe,expect,it} from 'vitest'
import {storagePlan,DRAFT_LIMIT} from '../localHistory.js'
const row=(n,bytes=128,node='project')=>({key:'r'+n,node,bytes,touched:n})
describe('导演台本机草稿和历史预算',()=>{
  it('第 51 份草稿淘汰最久未读的副本，更新同一节点不占额外条目',()=>{
    const rows=Array.from({length:50},(_,i)=>row(i));rows[0].touched=55
    expect(storagePlan(rows,row(51))).toEqual(['r1'])
    expect(storagePlan(rows,row(8))).toEqual([])
    expect(rows).toHaveLength(50)
  })
  it('超额从最老记录淘汰，超大单份直接失败且原索引不变',()=>{
    const rows=[row(0,1),row(1,70),row(2,5)]
    expect(storagePlan(rows,row(3,40),{count:10,bytes:100})).toEqual(['r0','r1'])
    expect(()=>storagePlan(rows,row(3,DRAFT_LIMIT.bytes+1))).toThrow(/上限/)
    expect(rows).toHaveLength(3)
  })
  it('历史按节点和总容量分别限制',()=>{
    const rows=[row(1,5,'another'),row(2,4),row(3,4)]
    expect(storagePlan(rows,row(4,4),{count:10,perNode:2,bytes:30})).toEqual(['r2'])
    expect(storagePlan(rows,row(4,4),{count:10,perNode:2,bytes:10})).toEqual(['r2','r1'])
  })
})
