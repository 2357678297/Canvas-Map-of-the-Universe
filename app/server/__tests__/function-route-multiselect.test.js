import {afterEach,describe,it,expect} from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createFunctionRouteService,readFunctionModelSelection} from '../services/function-route-service.js';
import {resolveLalangChatModel} from '../services/lalang-chat-model-service.js';
const dirs=[];afterEach(()=>dirs.splice(0).forEach(dir=>fs.rmSync(dir,{recursive:true,force:true})));
describe('function route multi-model compatibility',()=>{
 it('retains a legacy scalar, saves a pool atomically and resolves Lalang only within checked models',()=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'multi-function-'));dirs.push(dataDir);
  const models={first:{role:'text',active:true},second:{role:'text',active:true},outside:{role:'text',active:true}};
  let agentId='first';const preview=(id)=>({candidates:models[id]?.active!==false?[{model:id,capabilityProfileId:'text-generation',endpoint:'https://fixture.test'}]:[],skipped:[]});
  const service=createFunctionRouteService({dataDir,getModelStore:()=>models,previewRoute:preview,getLalangChatModelId:()=>agentId,saveLalangChatModelId:id=>{agentId=id;}});
  expect(service.describe('lalang-chat').configuredModelIds).toEqual(['first']);
  service.set('lalang-chat',{modelIds:['first','second'],defaultModelId:'second'},'admin');
  expect(agentId).toBe('second');expect(readFunctionModelSelection(dataDir,'lalang-chat')).toEqual({restricted:true,modelIds:['first','second'],defaultModelId:'second'});
  expect(resolveLalangChatModel({dataDir,modelStore:models,resolveRoute:preview}).id).toBe('second');
  models.second.active=false;expect(resolveLalangChatModel({dataDir,modelStore:models,resolveRoute:preview}).id).toBe('first');
  models.first.active=false;const result=resolveLalangChatModel({dataDir,modelStore:models,resolveRoute:preview});expect(result.routeReady).toBe(false);expect(result.options).toEqual([]);
  expect(()=>service.set('lalang-chat',{modelIds:['outside'],defaultModelId:'second'})).toThrow('默认模型必须');expect(agentId).toBe('second');
  expect(()=>service.set('lalang-chat',{modelIds:[]})).toThrow('必须指定');
  service.set('lalang-chat','outside');expect(readFunctionModelSelection(dataDir,'lalang-chat').restricted).toBe(false);expect(service.resolve('lalang-chat').modelId).toBe('outside');
 });
});
