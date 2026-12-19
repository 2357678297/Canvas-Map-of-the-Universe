import {it,expect} from 'vitest'
import {compilePlan} from '../../../shared/workflow-planner.js'
import {normalizeTaskWorkflow} from '../../../shared/task-workflow.js'
const item=(target,sources=[1])=>({target,title:target,prompt:'保留文字与颜色',sources})
it('不同目标数由规划结果决定，输入可复用',()=>{
  for(const n of [1,3,10,17,24]){
    const {workflow}=compilePlan({title:'自定义',count:n,items:Array.from({length:n},(_,i)=>item('图层'+i))},1)
    expect(workflow.nodes).toHaveLength(1+2*n)
    expect(normalizeTaskWorkflow(workflow)).toEqual(workflow)
    expect(new Set(workflow.nodes.filter(n=>n.kind==='image_prompt').map(n=>n.action)).size).toBe(n)
  }
})
it('指定部分、非顺序参考、多个对象合并一张',()=>{
 const {workflow}=compilePlan({title:'合成',count:1,items:[item('上排和下排合为一张',[3,1])]},3)
 expect(workflow.nodes.map(n=>n.sourceIndex).slice(0,2)).toEqual([0,2]);expect(workflow.nodes[2].dependsOn).toEqual(['ref3','ref1'])
})
it('拦截逐项提取被错误压成一个任务，保留合并和选取意图',()=>{
 const plan={title:'图案',count:1,items:[item('整体')]}
 expect(()=>compilePlan({...plan,count:10},1)).toThrow(/数量/)
 expect(compilePlan({...plan,title:'将十个图案仅用作参照'},1).workflow.nodes).toHaveLength(3)
 expect(compilePlan(plan,1,'把十个图案合成一张').workflow.nodes).toHaveLength(3)
 expect(compilePlan(plan,1,'十个里面只取第一款').workflow.nodes).toHaveLength(3)
})
it('缺失、重复、无效目标不会产生半套结果',()=>{
 for(const items of [[item('A')],[item('A'),item('A')],[item('A'),item('B',[3])]])expect(()=>compilePlan({title:'提取',count:2,items},1)).toThrow()
 expect(compilePlan({question:'哪一排？'},1).workflow).toBeUndefined()
 expect(()=>compilePlan({title:'引用',count:1,items:[item('x',[8])]},1)).toThrow(/越界/)
})
