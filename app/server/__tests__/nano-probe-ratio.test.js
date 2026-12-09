import {describe,it,expect,vi,afterEach} from 'vitest';
import {probeChannelConnection,imageProbeFixture} from '../services/channel-connection-probe.js';
import {SYSTEM_PROVIDER_PRESETS} from '../services/model-routing-service.js';

afterEach(()=>vi.unstubAllGlobals());
async function run({protocol='openai-images',ratios=['auto','1:1'],enabled=true}={}){
 const {image}=await imageProbeFixture();const requests=[];
 vi.stubGlobal('fetch',vi.fn(async(url,init)=>{
  const body=JSON.parse(init.body);requests.push({url,body});
  const aspect=body.generationConfig?.aspectRatio||body.generationConfig?.imageConfig?.aspectRatio;
  if(aspect&&!ratios.includes(aspect))return {ok:false,status:400,json:async()=>({error:{message:'unsupported explicit image aspect ratio'}})};
  // This provider accepts automatic canvas only unless the model explicitly declares another ratio.
  if(ratios.includes('auto')&&aspect)return {ok:false,status:400,json:async()=>({error:{message:'unsupported explicit image aspect ratio'}})};
  return {ok:true,status:200,json:async()=>protocol==='gemini-images'?{candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:image.toString('base64')}}]}}]}:{data:[{b64_json:image.toString('base64')}]}};
 }));
 const result=await probeChannelConnection({channel:{endpoint:'https://api.velapi.cc',apiKey:'fixture',presetId:protocol},channelModel:{id:'candidate:velapi:nano-banana-pro',upstreamModel:'nano-banana-pro',adapterId:protocol==='gemini-images'?'google.gemini-image':'velapi-images',protocolPresetId:protocol,capabilityProfileId:'image-generation'},capabilitySpec:{templateId:'google.nano-banana',capabilityStatus:'declared',operations:['text-to-image'],outputs:{ratio:{enabled,type:'enum',values:ratios,default:ratios[0]}}},preset:SYSTEM_PROVIDER_PRESETS[protocol],operations:['text-to-image']});
 return {result,requests};
}
describe('Nano文生图探测使用模型声明的比例',()=>{
 for(const protocol of ['openai-images','gemini-images'])it(protocol+'自动画幅不发送显式比例且单次完成探测',async()=>{
  const {result,requests}=await run({protocol});expect(result.items[0],JSON.stringify(result)).toMatchObject({ok:true,requestOk:true,effectOk:true,status:200,request:{ratio:'auto'}});expect(requests).toHaveLength(1);expect(JSON.stringify(requests[0].body)).not.toContain('aspectRatio');expect(result.model).toBe('nano-banana-pro');
 });
 it('未声明自动画幅时使用可用比例，不能私自扩大能力',async()=>{
  const {result,requests}=await run({protocol:'gemini-images',ratios:['3:4']});expect(result.items[0],JSON.stringify(result)).toMatchObject({ok:true,request:{ratio:'3:4'}});expect(requests[0].body.generationConfig.imageConfig.aspectRatio).toBe('3:4');
 });
 it('关闭比例字段时验证和实际请求均不传显式比例',async()=>{
  const {result,requests}=await run({enabled:false});expect(result.items[0],JSON.stringify(result)).toMatchObject({ok:true,request:{ratio:'auto'}});expect(requests).toHaveLength(1);expect(JSON.stringify(requests[0].body)).not.toContain('aspectRatio');
 });
});
