import {it,expect} from 'vitest'
import {lastMediaTurn,threadPrefix,recentMediaTasks,confirmsMedia} from '../../../shared/chat-continuation.js'
const task={id:'result',status:'completed',kind:'image'}
const row={role:'assistant',ownerUserId:'desktop',workflowProjectId:'A',customApiTasks:[task]}
it('keeps the latest task inside its project and conversation',()=>{
 const find=history=>lastMediaTurn(history,null,'desktop','','A')
 expect(find([row])).toBe(task)
 for(const patch of [{workflowProjectId:'B'},{ownerUserId:'other'},{customApiTasks:[]},{customApiTasks:[task,task]},{studioCreationThreadId:'other'}])expect(find([{...row,...patch}])).toBeNull()
 expect(find([row,{role:'assistant',c:'另一个话题'}])).toBeNull()
})
it('sees earlier outputs across intervening conversation but not other projects, threads, owners or future turns',()=>{
 const prior={...row,customApiTasks:[{...task,ownerUserId:'desktop'}]}, now={role:'user',c:'改成午夜色'}
 const chat=[prior,{...prior,ownerUserId:'other'},{...prior,workflowProjectId:'B'},{...prior,studioCreationThreadId:'t'}, {role:'assistant',c:'聊聊其他内容'},now,{role:'user',c:'未来'}]
 const prefix=threadPrefix(chat,now,'desktop','','A')
 expect(prefix).toEqual([prior,chat[4],now]);expect(recentMediaTasks(prefix,'desktop','A')).toEqual(['result'])
 expect(recentMediaTasks([now],'desktop','A')).toEqual([])
})
it('confirmation must be an explicit command',()=>{
 expect(confirmsMedia('确认生成')).toBe(true)
 for(const s of ['不要确认生成','确认生成？','确认生成两张','好'])expect(confirmsMedia(s)).toBe(false)
})
