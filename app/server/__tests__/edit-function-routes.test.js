import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import { createFunctionRouteService } from '../services/function-route-service.js';
import { availableAiEditModels, selectAiEditModelId, aiEditFunctionKey } from '../../src/utils/ai-edit-model-catalog.js';
const dirs=[];afterEach(()=>{for(const dir of dirs.splice(0))fs.rmSync(dir,{recursive:true,force:true});});
function fixture(){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'edit-routes-'));dirs.push(dataDir);
 const models={'Current-Mask':{role:'generate',active:true},'full-only':{role:'generate',active:true},'inactive':{role:'generate',active:false}};
 const service=createFunctionRouteService({dataDir,getModelStore:()=>models,previewRoute:(id,request)=>({candidates:models[id]?.active!==false&&(id==='Current-Mask'||id==='full-only'&&request.operation==='image-to-image'&&request.referenceImageCount<=1)&&request.referenceImageCount<=4?[{model:id,endpoint:'https://provider.fixture.test',apiKey:'never-public'}]:[],skipped:[]})});
 return {models,service};
}
describe('live edit function routing',()=>{
 it('filters modes by route capabilities and reference count instead of a fixed name list',()=>{
  const {service}=fixture();for(const key of ['image-edit','image-local-edit','image-compose'])expect(service.definition(key).defaultModelId).toBe('');
  expect(service.describe('image-local-edit').options.filter(x=>x.eligible&&x.routeReady).map(x=>x.id)).toEqual(['Current-Mask']);
  expect(service.describe('image-compose').options.find(x=>x.id==='full-only').routeReady).toBe(false);
  expect(service.resolveRequest('image-local-edit','current-mask',1)).toBe('Current-Mask');
  expect(()=>service.resolveRequest('image-compose','Current-Mask',5)).toThrow('参考图数量');
  expect(()=>service.resolveRequest('image-local-edit','full-only')).toThrow('没有可用线路');
 });
 it('uses admin choice, blocks a retired choice and never swaps a supplied stale ID',()=>{
  const {service,models}=fixture();service.set('image-edit','Current-Mask','admin');expect(service.resolve('image-edit').modelId).toBe('Current-Mask');
  delete models['Current-Mask'];expect(service.resolve('image-edit').modelId).toBe('');expect(()=>service.resolveRequest('image-edit','Current-Mask')).toThrow('已不存在');expect(()=>service.resolveRequest('image-edit')).toThrow('后台尚未配置');
  service.set('image-edit','','admin');expect(service.resolve('image-edit').modelId).toBe('full-only');
 });
 it('supports only canonical backend options in the frontend and removes missing/disabled models',()=>{
  const models=[{id:'Current-Mask',active:true},{id:'retired',active:false},{id:'unrouted',active:true}];const route={modelId:'Current-Mask',options:[{id:'Current-Mask',label:'当前编辑模型'},{id:'retired'},{id:'missing'}]};
  expect(availableAiEditModels(models,route).map(x=>x.id)).toEqual(['Current-Mask']);expect(selectAiEditModelId('current-mask',models,route)).toBe('Current-Mask');expect(selectAiEditModelId('seedream-5.0-pro',models,route)).toBe('Current-Mask');
  expect(availableAiEditModels(models,{})).toEqual([]);expect(selectAiEditModelId('',models,{...route,modelId:''})).toBe('');
 });
 it('persists a multi-model pool, rejects unselected models and defaults only inside that pool',()=>{
  const {service,models}=fixture();
  service.set('image-edit',{modelIds:['current-mask','full-only','Current-Mask'],defaultModelId:'full-only'},'admin');
  expect(service.describe('image-edit')).toMatchObject({configuredModelIds:['Current-Mask','full-only'],configuredDefaultModelId:'full-only',effectiveModelId:'full-only',availableModelIds:['Current-Mask','full-only']});
  expect(service.destinations().filter(x=>x.usedBy.some(f=>f.key==='image-edit')).map(x=>x.id).sort()).toEqual(['Current-Mask','full-only']);
  service.set('image-edit',{modelIds:['Current-Mask'],defaultModelId:'Current-Mask'},'admin');
  expect(()=>service.resolveRequest('image-edit','full-only')).toThrow('未被后台勾选');
  expect(()=>service.set('image-edit',{modelIds:['Current-Mask'],defaultModelId:'full-only'})).toThrow('默认模型必须');
  expect(()=>service.set('image-edit',{modelIds:['Current-Mask','inactive']})).toThrow('停用');
  expect(service.describe('image-edit').configuredModelIds).toEqual(['Current-Mask']);
  delete models['Current-Mask'];expect(service.resolve('image-edit').modelId).toBe('');
  expect(service.describe('image-edit').availableModelIds).toEqual([]);
  service.set('image-edit',{modelIds:[],defaultModelId:''});expect(service.resolve('image-edit').modelId).toBe('full-only');
 });
 it('uses another checked model when the checked default is retired, never an unchecked model',()=>{
  const {service,models}=fixture();
  service.set('image-edit',{modelIds:['Current-Mask','full-only'],defaultModelId:'Current-Mask'});
  delete models['Current-Mask'];expect(service.resolve('image-edit').modelId).toBe('full-only');
  expect(service.describe('image-edit')).toMatchObject({status:'warn',availableModelIds:['full-only']});
  models['full-only'].active=false;models['outside']={role:'generate',active:true};
  expect(service.resolve('image-edit').modelId).toBe('');
 });
 it.each([['single','full','image-edit'],['single','brush','image-local-edit'],['dual','bbox','image-local-edit'],['compose','brush','image-compose']])('matches %s / %s to the right function', (workspace,mode,key)=>expect(aiEditFunctionKey(workspace,mode)).toBe(key));
});
