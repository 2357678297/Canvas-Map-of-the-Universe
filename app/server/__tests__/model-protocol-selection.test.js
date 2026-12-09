import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModelRoutingService, SYSTEM_PROVIDER_PRESETS } from '../services/model-routing-service.js';
import { discoverSupplierModels, validatePricingRule } from '../services/admin-resource-workspace-service.js';
import { normalizeCapabilitySpec } from '../../shared/model-capability-schema.js';
import { modelProtocolPreset, discoveredModelProfile, suggestModelProtocolId } from '../../shared/model-protocol-selection.js';
import { renderProtocolRequest, extractResponseContent } from '../services/protocol-template-engine.js';
import { resolveProbeTarget, probeChannelConnection } from '../services/channel-connection-probe.js';
const directories=[];
afterEach(()=>{vi.unstubAllGlobals();for(const dir of directories.splice(0))fs.rmSync(dir,{recursive:true,force:true});});
function fixture(){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'walangx-model-protocol-'));directories.push(dataDir);
 const modelStore={}, options={dataDir,modelsFile:path.join(dataDir,'models.json'),getModelStore:()=>modelStore,validatePricing:validatePricingRule};
 const service=createModelRoutingService(options);
 service.saveConnection({id:'mixed',presetId:'openai-images',capabilityProfileId:'image-generation',endpoint:'https://upstream.example/v1',apiKey:'fixture',enabled:true});
 return {service,modelStore,options};
}
const chatRow=()=>({upstreamModel:'grok-4.7',capabilityProfileId:'text-generation',protocolPresetId:'openai-chat',capabilitySpec:normalizeCapabilitySpec({},{profileId:'text-generation',family:'text'}),capabilityConfirmed:true,supplierPricing:{category:'reasoning',mode:'per_token',inputPer1k:0.1,outputPer1k:0.2},userPricing:{category:'reasoning',mode:'per_token',inputPer1k:1,outputPer1k:2}});
describe('per-model protocol on mixed supplier channels',()=>{
 it('lists both native Gemini presets and publishes stale image preset selections as multimodal', () => {
  const { service, modelStore, options } = fixture();
  service.saveConnection({ id: 'gemini', presetId: 'gemini-images', capabilityProfileId: 'image-generation', endpoint: 'https://fixture.invalid', apiKey: 'fixture', enabled: true });
  const presets = service.listAdmin().presets;
  const imagePreset = presets.find(preset => preset.id === 'gemini-images');
  const contentPreset = presets.find(preset => preset.id === 'gemini-generate-content');
  expect(imagePreset.endpointPath).toEqual(contentPreset.endpointPath);
  expect(imagePreset.capabilityProfileIds).toEqual(['image-generation']);
  expect(suggestModelProtocolId(imagePreset, 'multimodal', presets)).toBe(contentPreset.id);
  expect(suggestModelProtocolId(contentPreset, 'image-generation', presets)).toBe(imagePreset.id);
  const row = {
   ...chatRow(), upstreamModel: 'gemini-4-carbon', capabilityProfileId: 'multimodal', protocolPresetId: 'gemini-images',
   adapterId: 'google.gemini-image', capabilitySpec: normalizeCapabilitySpec({}, { profileId: 'multimodal', family: 'multimodal' }),
  };
  const result = service.publishSupplierFlow({ channelId: 'gemini', models: [row] });
  expect(result.publishedCount).toBe(1);
  expect(modelStore[row.upstreamModel].role).toBe('multimodal');
  const candidate = service.resolveCandidates(row.upstreamModel).candidates[0];
  expect(candidate.presetId).toBe(contentPreset.id);
  expect(candidate.requestTemplate.dialect).toBe('gemini');
  expect(service.channelForServer('gemini').presetId).toBe(imagePreset.id);
  const file = path.join(options.dataDir, 'provider-connections.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.channels.gemini.defaultCapabilityProfileId = 'multimodal';
  const saved = Object.values(data.channelModels).find(model => model.upstreamModel === row.upstreamModel);
  saved.protocolPresetId = imagePreset.id;
  saved.adapterId = imagePreset.adapterId;
  fs.writeFileSync(file, JSON.stringify(data));
  expect(service.listAdmin().channelModels.find(model => model.id === saved.id).protocolPresetId).toBe(contentPreset.id);
  expect(service.resolveCandidates(row.upstreamModel).candidates[0].requestTemplate.dialect).toBe('gemini');
  expect(service.saveConnection({ id: 'gemini', enabled: false }).presetId).toBe(imagePreset.id);
 });
 it.each(['per_request','per_token'])('publishes multimodal with stale text pricing category (%s) and preserves price',mode=>{
  const {service,options,modelStore}=fixture();
  const price=mode==='per_request'?{amount:6}:{inputPer1k:1,outputPer1k:2,cachedPer1k:0.1};
  const row={...chatRow(),upstreamModel:'deepseek-flash',capabilityProfileId:'multimodal',capabilitySpec:normalizeCapabilitySpec({},{profileId:'multimodal',family:'multimodal'}),supplierPricing:{category:'reasoning',mode,...price},userPricing:{category:'reasoning',mode,...price}};
  const result=service.publishSupplierFlow({channelId:'mixed',models:[row]});
  expect(result.publishedCount).toBe(1);
  expect(modelStore['deepseek-flash'].resourcePricing).toEqual({category:'multimodal',mode,...price});
  const saved=createModelRoutingService(options).listAdmin().channelModels.find(m=>m.upstreamModel==='deepseek-flash');
  expect(saved.supplierPricing).toEqual({category:'multimodal',mode,...price});
 });
 it('publishes and reloads chat alongside image without changing channel defaults',()=>{
  const {service,options,modelStore}=fixture();
  const image={upstreamModel:'fixture-image',capabilityProfileId:'image-generation',capabilitySpec:normalizeCapabilitySpec({},{profileId:'image-generation'}),capabilityConfirmed:true,supplierPricing:{category:'image',mode:'per_request',amount:0.1},userPricing:{category:'image',mode:'per_request',amount:2}};
  const result=service.publishSupplierFlow({channelId:'mixed',models:[chatRow(),image]});
  expect(result.publishedCount).toBe(2);expect(modelStore['grok-4.7'].role).toBe('text');
  const reloaded=createModelRoutingService(options), candidate=reloaded.resolveCandidates('grok-4.7').candidates[0];
  expect(candidate.protocol).toBe('openai-chat');expect(candidate.requestTemplate.path).toBe('/v1/chat/completions');
  const request=renderProtocolRequest({preset:candidate,endpoint:candidate.endpoint,apiKey:candidate.apiKey,unified:{model:candidate.model,messages:[{role:'user',content:'hello'}],maxTokens:20,stream:false}});
  expect(new URL(request.url).pathname).toBe('/v1/chat/completions');expect(request.body.messages).toEqual([{role:'user',content:'hello'}]);expect(request.body).not.toHaveProperty('size');expect(request.body).not.toHaveProperty('prompt');
  expect(extractResponseContent({preset:candidate,payload:{choices:[{message:{content:'可用'}}]}})).toBe('可用');
  expect(reloaded.resolveCandidates('fixture-image').candidates[0].requestTemplate.path).toBe('/v1/images/generations');
  expect(reloaded.channelForServer('mixed').presetId).toBe('openai-images');
  const health=reloaded.healthModelStore();expect(health[candidate.channelModelId].requestTemplate.path).toBe('/v1/chat/completions');
 });
 it('saves a model protocol, retains custom chat path, and validates incompatible or missing protocols',()=>{
  const {service,options}=fixture();
  const saved=service.saveChannelModel({id:'grok',channelId:'mixed',...chatRow(),requestPath:'/gateway/chat',enabled:true});
  expect(saved.protocolPresetId).toBe('openai-chat');
  service.saveBinding('grok-4.7',{mode:'direct',channelModelId:'grok'});
  expect(createModelRoutingService(options).resolveCandidates('grok-4.7').candidates[0].requestTemplate.path).toBe('/gateway/chat');
  expect(()=>service.saveChannelModel({id:'grok',channelId:'mixed',protocolPresetId:''})).toThrow(/不支持模型类型/);
  expect(()=>service.publishSupplierFlow({channelId:'mixed',models:[{...chatRow(),protocolPresetId:'missing'}]})).toThrow(/模型协议不存在/);
  expect(()=>service.publishSupplierFlow({channelId:'mixed',models:[{...chatRow(),protocolPresetId:''}]})).toThrow(/不支持模型类型/);
  expect(()=>service.deletePreset('openai-chat')).toThrow(/模型引用/);
 });
 it('candidate probes use the same chat body and response extraction as published models',async()=>{
  const {service}=fixture(),draft=chatRow(),target=resolveProbeTarget({id:'candidate:mixed:grok-4.7',draft:{channelId:'mixed',...draft}});
  expect(target.protocolPresetId).toBe('openai-chat');
  const channel=service.channelForServer('mixed'),preset=modelProtocolPreset(target,channel,service.presets());
  const fetchMock=vi.fn(async()=>({ok:true,status:200,text:async()=>JSON.stringify({choices:[{message:{content:'可用'}}]})}));vi.stubGlobal('fetch',fetchMock);
  const result=await probeChannelConnection({channel,channelModel:target,capabilitySpec:draft.capabilitySpec,preset});
  expect(result.ok).toBe(true);expect(fetchMock).toHaveBeenCalledTimes(2);
  const [url,init]=fetchMock.mock.calls[0];expect(new URL(url).pathname).toBe('/v1/chat/completions');expect(JSON.parse(init.body).messages).toHaveLength(1);expect(JSON.parse(init.body)).not.toHaveProperty('prompt');
 });
 it('discovers grok chat distinctly from grok image/video and still requires manual confirmation',async()=>{
  const {service}=fixture(),channel=service.channelForServer('mixed');
  const fetchImpl=vi.fn(async()=>({ok:true,json:async()=>({data:[{id:'grok-4.7'},{id:'grok-imagine-image'},{id:'grok-imagine-video'}]})}));
  const found=await discoverSupplierModels({supplierId:'fixture',connections:[channel],presets:service.presets(),fetchImpl});
  const grok=found.candidates.models.find(x=>x.id==='grok-4.7');expect(grok.capabilityProfileId).toBe('text-generation');expect(grok.capabilitySpec.family).toBe('text');expect(grok.capabilityTemplateId).toBe('generic.text');expect(grok.protocolPresetId).toBe('openai-chat');expect(grok.requiresReview).toBe(true);
  expect(discoveredModelProfile('grok-imagine-image')).toBe('image-generation');expect(discoveredModelProfile('grok-imagine-video')).toBe('video-generation');
  const imported=service.importModelsFromConnection('mixed',['grok-4.7']).created[0];expect(imported.protocolPresetId).toBe('openai-chat');expect(imported.enabled).toBe(false);
 });
 it('keeps explicitly customized request/response templates above selected model protocol',()=>{
  const {service}=fixture();
  const row={...chatRow(),requestTemplate:{path:'/custom/chat',body:{model:'$model',messages:'$messages'}},responseTemplate:{content:{path:'reply'}}};
  service.publishSupplierFlow({channelId:'mixed',models:[row]});const candidate=service.resolveCandidates('grok-4.7').candidates[0];expect(candidate.requestTemplate.path).toBe('/custom/chat');expect(candidate.responseTemplate.content.path).toBe('reply');
  expect(SYSTEM_PROVIDER_PRESETS['openai-images'].requestTemplate.path).toBe('/v1/images/generations');
 });
});
