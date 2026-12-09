import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import sharp from 'sharp';
import { buildGenerationRequestForModel, extractGenerationImagesForModel, resolveGenerationAdapterId } from '../utils/model-request-adapters.js';
import { requestAiEditCandidates, isVelApiBananaEditRoute, isGeminiImageRoute } from '../image-gen.js';
import { probeChannelConnection, imageProbeFixture } from '../services/channel-connection-probe.js';
import { createModelRoutingService, SYSTEM_PROVIDER_PRESETS } from '../services/model-routing-service.js';
import { modelProtocolPreset } from '../../shared/model-protocol-selection.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const preset=SYSTEM_PROVIDER_PRESETS['gemini-images'];
const spec={templateId:'google.nano-banana',capabilityStatus:'declared',operations:['text-to-image','image-to-image','masked-edit']};
let server,endpoint;const requests=[];let denied=false;
describe('Gemini 原生图片真实 HTTP 协议',()=>{
 beforeAll(async()=>{server=http.createServer(async(req,res)=>{const chunks=[];for await(const c of req)chunks.push(c);const body=JSON.parse(Buffer.concat(chunks));requests.push({url:req.url,key:req.headers['x-goog-api-key'],body});res.setHeader('content-type','application/json');if(denied){res.statusCode=403;res.end(JSON.stringify({error:{message:'native denied'}}));return;}const prompt=body.contents[0].parts[0].text,op=prompt.includes('masked right rectangle')?'masked-edit-result':prompt.includes('change only the left blue circle')?'image-to-image-result':'text-to-image';const fixture=await imageProbeFixture(op);res.end(JSON.stringify({candidates:[{content:{parts:[{text:'Native image result'},{inlineData:{mimeType:'image/png',data:fixture.image.toString('base64')}}]}}]}));});await new Promise(r=>server.listen(0,'127.0.0.1',r));endpoint='http://127.0.0.1:'+server.address().port;});
 afterAll(async()=>new Promise(r=>server.close(r)));
 it('图片协议在后台可选，且不会被同端口的 Gemini 文本协议折叠',()=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'gemini-image-'));
  try{const service=createModelRoutingService({dataDir,getModelStore:()=>({})});const ids=service.listAdmin().presets.map(p=>p.id);expect(ids).toContain('gemini-images');expect(ids).toContain('gemini-generate-content');expect(modelProtocolPreset({protocolPresetId:'gemini-images',capabilityProfileId:'image-generation'},{},service.presets())).toBe(preset);}finally{fs.rmSync(dataDir,{recursive:true,force:true});}
 });
 it('所选原生协议优先于旧适配器，VelAPI 上也不会强制改回 OpenAI 对话',()=>{
  const upstream={endpoint:'https://api.velapi.cc',model:'Nano-Banana-2',presetId:'gemini-images',adapterId:'google.nano-banana'};
  expect(resolveGenerationAdapterId('unknown',upstream)).toBe('google.gemini-image');expect(isGeminiImageRoute(upstream)).toBe(true);expect(isVelApiBananaEditRoute(upstream)).toBe(false);
 });
 it('三个预设传原生 contents/inlineData，鉴权与模型路径正确，效果通过',async()=>{
  for(const operation of spec.operations){const result=await probeChannelConnection({channel:{endpoint,apiKey:'native-fixture',presetId:'gemini-images'},channelModel:{upstreamModel:'gemini-image-fixture',adapterId:'google.nano-banana',capabilityProfileId:'image-generation'},capabilitySpec:spec,preset,operations:[operation]});expect(result.items[0],JSON.stringify(result)).toMatchObject({operation,ok:true,status:200});const request=requests.at(-1);expect(request.url).toBe('/v1beta/models/gemini-image-fixture:generateContent');expect(request.key).toBe('native-fixture');expect(request.body).not.toHaveProperty('model');expect(request.body).not.toHaveProperty('messages');expect(request.body.generationConfig.responseModalities).toEqual(['TEXT','IMAGE']);expect(request.body.contents[0].parts.length).toBe(operation==='text-to-image'?1:operation==='masked-edit'?3:2);if(operation==='masked-edit'){const b64=request.body.contents[0].parts.at(-1).inlineData.data;const {data,info}=await sharp(Buffer.from(b64,'base64')).removeAlpha().raw().toBuffer({resolveWithObject:true});expect(data[0]).toBe(0);expect(data[(256*info.width+350)*info.channels]).toBe(255);}}
 });
 it('实际编辑请求使用模型级路径和渠道鉴权覆盖，不重复发失败请求',async()=>{
  const fixture=await imageProbeFixture(),before=requests.length;denied=true;
  try{const result=await requestAiEditCandidates({upstreams:[{endpoint,apiKey:'override',authMode:'googleApiKey',protocol:'gemini-images',model:'image-model',requestPath:'/custom/{model}:generateContent'}],prompt:'edit',refImages:[{base64:fixture.image.toString('base64'),mime:'image/png'}]});expect(result.error.code).toBe('UPSTREAM_HTTP_403');expect(result.error.message).toBe('native denied');expect(requests.length-before).toBe(1);expect(requests.at(-1).url).toBe('/custom/image-model:generateContent');expect(requests.at(-1).key).toBe('override');}finally{denied=false;}
 });
 it('URL 参考图必须先读取字节；已读取图片不能因残留 URL 丢失 inlineData',async()=>{
  const fixture=await imageProbeFixture();const built=buildGenerationRequestForModel('google.gemini-image',{prompt:'edit',resolution:'2K',ratio:'3:4'},{endpoint:endpoint+'/v1beta',model:'image-model',apiKey:'native'},[{url:'https://unused.fixture/image.png',base64:fixture.image.toString('base64'),mime:'image/png'}]);expect(built.url).toBe(endpoint+'/v1beta/models/image-model:generateContent');expect(built.body.contents[0].parts[1].inlineData.data).toBe(fixture.image.toString('base64'));expect(built.body.generationConfig.imageConfig).toEqual({aspectRatio:'3:4',imageSize:'2K'});expect(()=>buildGenerationRequestForModel('google.gemini-image',{prompt:'edit'},{endpoint,model:'x'},[{url:'https://unread.fixture/image.png'}])).toThrow('字节');
 });
 it('解析原生多候选图片与 snake_case；只有文本或安全拦截不能冒充图片',()=>{
  expect(extractGenerationImagesForModel('google.gemini-image',{candidates:[{content:{parts:[{text:'no image'},{inline_data:{mime_type:'image/jpeg',data:'fixture'}}]}}]})).toEqual([{url:'data:image/jpeg;base64,fixture'}]);expect(extractGenerationImagesForModel('google.gemini-image',{promptFeedback:{blockReason:'SAFETY'},candidates:[{content:{parts:[{text:'blocked'}]}}]})).toEqual([]);
 });
});
