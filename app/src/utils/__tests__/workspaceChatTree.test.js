import { describe, expect, it } from 'vitest'
import { nextChatTitle, withoutChatSession } from '../workspaceChatTree.js'

const root = { id:'root', title:'主会话', created:1 }
const parent = { id:'A', title:'分支 1', parent:'root', at:'reply1', created:2 }
const child = { id:'B', title:'分支 2', parent:'A', at:'reply2', created:3 }
const other = { id:'C', title:'会话 3', created:4 }
const stored = meta => ({ ...meta, messages:[{ id:meta.id+'-text' }], summary:meta.title, sessionId:meta.id+'-session' })

describe('工作区会话删除',()=>{
  it('删除非当前的父会话，当前分支挂到最近的祖先且不改变其他记录',()=>{
    const archives=[stored(root),stored(parent),stored(other)]
    const result=withoutChatSession(child,archives,'A')
    expect(result.current).toEqual({...child,parent:'root'})
    expect(result.archives).toEqual([stored(root),stored(other)])
    expect(result.messages).toBeUndefined()
    expect(child.parent).toBe('A');expect(archives.length).toBe(3)
  })
  it('删除当前分支，优先切回父会话而不是最近访问的无关会话',()=>{
    const result=withoutChatSession(parent,[stored(root),stored(child),stored(other)],'A')
    expect(result).toEqual({current:root,archives:[{...stored(child),parent:'root'},stored(other)],messages:stored(root).messages,summary:root.title,sessionId:'root-session'})
  })
  it('删除根会话，子分支升为根并保留独立上下文',()=>{
    const result=withoutChatSession(root,[stored(child),stored(parent)],'root')
    expect(result.current).not.toHaveProperty('parent');expect(result.current.at).toBe('reply1')
    expect(result.messages).toEqual(stored(parent).messages);expect(result.archives).toEqual([stored(child)])
  })
  it('最后一条删除后提供空白状态；重复删除过期 ID 不生效',()=>{
    expect(withoutChatSession(root,[],'root')).toEqual({current:null,archives:[],messages:[],summary:''})
    expect(withoutChatSession(root,[],'missing')).toBeNull()
  })
  it('删除产生序号空缺后避免同名',()=>{
    expect(nextChatTitle(root,[child],true)).toBe('分支 3')
    expect(nextChatTitle(root,[parent,other],false)).toBe('会话 4')
  })
})
