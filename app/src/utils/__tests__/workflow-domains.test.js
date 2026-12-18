import {it,expect} from 'vitest'
import {compilePlan,readyWorkflowStage,requestsWorkflow} from '../../../shared/workflow-planner.js'
import {workflowLink} from '../../../shared/task-workflow.js'
import {canvasWorkflowRunOrder} from '../canvasHierarchy.js'
import {sanitizeCanvasProjectDocument} from '../canvasProjectPersistence.js'
import {normalizeCanvasProjectDocument} from '../../../server/services/canvas-project-service.js'
const plan=count=>({title:'方案',count,items:Array.from({length:count},(_,i)=>({title:`方案${i}`,target:`对象${i}`,sources:[],prompt:`设计${i}`}))})
it.each([['服饰工作流，3款各输出2张',6],['教育工作流，输出2张讲义和3张练习图',5],['出版工作流，输出两张封面，再输出一张封底',3],['展览工作流，4件展品每件制作三张',12],['游戏工作流，共生成六张场景',6]])('%s',(text,n)=>{
 expect(compilePlan(plan(n),0,text).workflow.nodes).toHaveLength(n*2)
 expect(compilePlan(plan(n-1),0,text).workflow).toBeUndefined()
})
it('建筑工作流，两套方案汇合，再输出夜景，保存后依赖仍成立',()=>{
 const p=plan(4);p.items[2].dependsOn=[1,2];p.items[3].dependsOn=[3]
 const {workflow}=compilePlan(p,0,'先做两套空间方案，再融合，再做夜景')
 const nodes=workflow.nodes.map(n=>({id:n.id,groupId:'arch',workflowKind:n.kind,...(n.kind==='image_prompt'?{kind:'prompt',requiredImages:n.dependsOn.length}:{kind:'media',mediaType:'image'})}))
 const links=workflow.nodes.flatMap(n=>n.dependsOn.map(from=>({from,to:n.id,...workflowLink(workflow.nodes.find(a=>a.id===from),n)})))
 const saved=normalizeCanvasProjectDocument(sanitizeCanvasProjectDocument({nodes,links}));expect(saved.links).toHaveLength(7)
 const order=canvasWorkflowRunOrder(saved.nodes,saved.links,'arch');expect(order.ok).toBe(true)
 const lookup=id=>saved.nodes.find(c=>c.id===id),prompts=order.order.map(lookup).filter(n=>n.kind==='prompt')
 const done=new Set();const run=()=>readyWorkflowStage(prompts,saved.links,lookup,c=>done.has(c.id)).map(c=>c.id)
 expect(run()).toEqual(['task1','task2']);done.add('result1');expect(run()).toEqual(['task2']);lookup('result2').loading=true;expect(run()).toEqual([]);lookup('result2').loading=false;done.add('result2');expect(run()).toEqual(['task3']);done.add('result3');expect(run()).toEqual(['task4']);done.add('result4');expect(run()).toEqual([])
})
it('广告制作拒绝自指、前向依赖、重复及不存在的引用',()=>{for(const deps of [[1,1],[2],[3],[0],['1']]){const p=plan(2);p.items[1].dependsOn=deps;expect(()=>compilePlan(p,0)).toThrow()}})
it('咨询和缺资料不写画布',()=>{expect(requestsWorkflow('只解释这个工作流，不要创建节点')).toBe(false);expect(compilePlan({question:'先确认哪种规格？'},0).workflow).toBeUndefined()})
it('旅游工作流，六张素材合成一张，不按素材数拆分',()=>{const p=plan(1);p.items[0].sources=[1,2,3,4,5,6];expect(compilePlan(p,6,'六张照片合成一张旅行海报').workflow.nodes).toHaveLength(8)})
