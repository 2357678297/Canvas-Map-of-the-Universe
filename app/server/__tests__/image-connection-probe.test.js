import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'node:http';
import sharp from 'sharp';
import { imageProbeFixture, evaluateImageProbe, probeChannelConnection } from '../services/channel-connection-probe.js';

let server,endpoint,wrong=false;const calls=[];
const spec={templateId:'openai.gpt-image',capabilityStatus:'declared',operations:['text-to-image','image-to-image','masked-edit']};
const target={id:'fixture-image',upstreamModel:'fixture-gpt',adapterId:'openai.gpt-image',capabilityProfileId:'image-generation'};
const preset={id:'openai-images',adapterId:'openai.gpt-image',authMode:'bearer',requestTemplate:{path:'/v1/images/generations',body:{model:'$model',prompt:'$prompt',size:'$size',n:'$n'}},responseTemplate:{imagesPath:'data'}};
const probe=(operation,extra={})=>probeChannelConnection({channel:{endpoint,apiKey:'fixture-key',presetId:'openai-images'},channelModel:{...target,...extra},capabilitySpec:spec,preset,operations:[operation]});

describe('图片探测：真实协议请求与效果检测',()=>{
 beforeAll(async()=>{server=http.createServer(async(req,res)=>{const chunks=[];for await(const c of req)chunks.push(c);const body=Buffer.concat(chunks).toString();calls.push({path:req.url,body,contentType:req.headers['content-type'],auth:req.headers.authorization});const operation=body.includes('masked right rectangle')?'masked-edit-result':body.includes('change only the left blue circle')?'image-to-image-result':'text-to-image';const {image}=await imageProbeFixture(wrong?'text-to-image':operation);res.setHeader('Content-Type','application/json');res.end(JSON.stringify(req.headers.authorization==='Bearer custom-key'?{result:{pictures:[{b64_json:image.toString('base64')}]}}:{data:[{b64_json:image.toString('base64')}]}));});await new Promise(r=>server.listen(0,'127.0.0.1',r));endpoint='http://127.0.0.1:'+server.address().port;});
 afterAll(async()=>{await new Promise(r=>server.close(r));});
 it('三种原始输出正确时通过，图生图带底图、局部编辑还带原生遮罩',async()=>{
  for(const operation of spec.operations){const result=await probe(operation);expect(result.items[0],JSON.stringify(result)).toMatchObject({operation,ok:true});expect(result.items[0].checks.every(c=>c.ok)).toBe(true);expect(result.items[0].previewUrl).toMatch(/^data:image\/jpeg;base64,/);expect(result.items[0].request).toMatchObject({count:1,referenceImageCount:operation==='text-to-image'?0:1,hasMask:operation==='masked-edit'});}
  expect(calls[0]).toMatchObject({path:'/v1/images/generations',auth:'Bearer fixture-key'});expect(calls[1].path).toBe('/v1/images/edits');expect(calls[1].contentType).toContain('multipart/form-data');expect(calls[1].body).toContain('filename="probe.png"');expect(calls[2].body).toContain('name="mask"');
 });
 it('200且原图原样返回：请求成功与效果失败独立，仍不能通过闸门',async()=>{wrong=true;try{for(const operation of ['image-to-image','masked-edit']){const result=await probe(operation);expect(result.ok).toBe(false);expect(result.items[0]).toMatchObject({requestOk:true,effectOk:false,ok:false});expect(result.items[0].status).toBe(0);expect(result.items[0].checks.some(c=>!c.ok)).toBe(true);}}finally{wrong=false;}});
 it('请求被拒绝时效果未检查，不能冒充效果偏差',async()=>{
  const mock=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({error:{message:'fixture denied'}}),{status:403}));
  try{const result=await probe('text-to-image');expect(result.items[0]).toMatchObject({requestOk:false,effectOk:null,ok:false,status:403});expect(result.items[0].previewUrl).toBeUndefined();}finally{mock.mockRestore();}
 });
 it('局部区域修改正确但遮罩外大幅变化也失败',async()=>{const {image}=await imageProbeFixture('masked-edit-result');const changed=await sharp(image).composite([{input:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="100" fill="black"/></svg>')}]).png().toBuffer();const result=await evaluateImageProbe(changed,'masked-edit');expect(result.ok).toBe(false);expect(result.checks.find(c=>c.label==='遮罩外区域保持不变').ok).toBe(false);});
 it('颜色正确但形状错误不会冒充预期构图',async()=>{const image=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="white"/><rect x="90" y="186" width="140" height="140" fill="#1769d1"/><rect x="302" y="184" width="100" height="144" fill="#ef4444"/></svg>')).png().toBuffer();const result=await evaluateImageProbe(image,'text-to-image');expect(result.ok).toBe(false);expect(result.checks.find(c=>c.label==='蓝色圆形').ok).toBe(false);});
 it('文生图按自身形状识别，编辑仍要求保持轮廓',async()=>{
  const image=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="white"/><circle cx="160" cy="256" r="70" fill="#1769d1"/><rect x="280" y="164" width="144" height="184" fill="#ef4444"/></svg>')).png().toBuffer();
  const result=await evaluateImageProbe(image,'text-to-image');expect(result.ok).toBe(true);expect(result.effectOk).toBe(true);expect(result.checks.find(c=>c.label==='红色矩形').ok).toBe(true);
  const edited=await evaluateImageProbe(image,'image-to-image');expect(edited.ok).toBe(false);expect(edited.checks.find(c=>c.label==='左侧圆形已变绿色').ok).toBe(false);expect(edited.checks.some(c=>c.label==='矩形轮廓与位置')).toBe(false);
 });
 it('文生图支持交换位置、大小变化及非正方形画幅',async()=>{
  for(const [w,h,cx,cy,r,x,y,rw,rh] of [[512,512,380,350,90,40,30,100,200],[800,400,100,100,65,400,150,250,170],[512,512,100,100,25,250,260,60,90]]){
   const image=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#eeeecc"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="#1769d1"/><rect x="${x}" y="${y}" width="${rw}" height="${rh}" fill="#ef4444"/></svg>`)).png().toBuffer();
   const result=await evaluateImageProbe(image,'text-to-image');expect(result.ok,JSON.stringify(result)).toBe(true);expect(result.checks.map(c=>c.label)).toEqual(['有效图片','蓝色区域','蓝色圆形','红色区域','红色矩形']);
  }
 });
 it('文生图缺少颜色或红色形状错误必须失败',async()=>{
  for(const circleColor of ['#16a34a','#1769d1']){
   const image=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="white"/><circle cx="150" cy="256" r="70" fill="${circleColor}"/><circle cx="350" cy="256" r="70" fill="#ef4444"/></svg>`)).png().toBuffer();
   const result=await evaluateImageProbe(image,'text-to-image');expect(result.ok).toBe(false);expect(result.checks.find(c=>c.label==='红色矩形').ok).toBe(false);
  }
 });
 it('端口覆盖跟随实际生成与编辑协议，不回退默认地址',async()=>{await probe('text-to-image',{requestPath:'/proxy/images/generations'});expect(calls.at(-1).path).toBe('/proxy/images/generations');await probe('image-to-image',{requestPath:'/proxy/images/generations'});expect(calls.at(-1).path).toBe('/proxy/images/edits');});
 it('未声明的预设在发请求前拒绝',async()=>{const before=calls.length;await expect(probeChannelConnection({channel:{endpoint,apiKey:'fixture-key'},channelModel:target,capabilitySpec:{...spec,operations:['text-to-image']},preset,operations:['masked-edit']})).rejects.toThrow('声明的能力');expect(calls.length).toBe(before);});
 it('空图、小图、非图片不能通过预期效果检查',async()=>{await expect(evaluateImageProbe(Buffer.from('not image'),'text-to-image')).rejects.toThrow();const tiny=await sharp({create:{width:16,height:16,channels:3,background:'white'}}).png().toBuffer();await expect(evaluateImageProbe(tiny,'text-to-image')).rejects.toThrow('尺寸不足');});
 it('生成探测沿用配置的响应提取路径',async()=>{const result=await probeChannelConnection({channel:{endpoint,apiKey:'custom-key',presetId:'openai-images'},channelModel:target,capabilitySpec:spec,preset:{...preset,responseTemplate:{content:{path:'result.pictures'}}},operations:['text-to-image']});expect(result.items[0],JSON.stringify(result)).toMatchObject({ok:true,operation:'text-to-image'});});
 it('导入模型继承非生图适配器时使用所选图片协议，而非按模型名猜测',async()=>{const result=await probe('text-to-image',{upstreamModel:'unknown-image-model',adapterId:'qwen-image-layered'});expect(result.items[0],JSON.stringify(result)).toMatchObject({ok:true,operation:'text-to-image'});expect(JSON.parse(calls.at(-1).body).model).toBe('unknown-image-model');});
 it('VelAPI Banana 三个探测使用对话协议、下载独立图片域名，局部遮罩为白改黑留',async()=>{
  let operation;const requests=[];
  const mock=vi.spyOn(globalThis,'fetch').mockImplementation(async(url,init)=>{
   if(url==='https://media.fixture.test/result.png'){const fixture=await imageProbeFixture(operation==='text-to-image'?operation:operation+'-result');return new Response(fixture.image,{headers:{'content-type':'image/png'}});}
   expect(url).toBe('https://api.velapi.cc/v1/chat/completions');const body=JSON.parse(init.body);requests.push(body);expect(body.model).toBe('Nano-Banana-2');expect(body.stream).toBe(false);
   const content=body.messages[0].content;if(operation==='masked-edit'){const mask=content.filter(x=>x.type==='image_url').at(-1).image_url.url;const {data,info}=await sharp(Buffer.from(mask.split(',')[1],'base64')).removeAlpha().raw().toBuffer({resolveWithObject:true});expect(data[0]).toBe(0);expect(data[(256*info.width+350)*info.channels]).toBe(255);}
   return new Response(JSON.stringify({choices:[{message:{content:'![result](https://media.fixture.test/result.png)'}}]}),{status:200});
  });
  try{for(operation of spec.operations){const result=await probeChannelConnection({channel:{endpoint:'https://api.velapi.cc',apiKey:'fixture-key',presetId:'velapi-images'},channelModel:{...target,upstreamModel:'Nano-Banana-2',adapterId:'qwen-image-layered',requestPath:'/v1/images/generations'},capabilitySpec:spec,preset,operations:[operation]});expect(result.items[0],JSON.stringify(result)).toMatchObject({ok:true,status:200,operation});}expect(requests).toHaveLength(3);expect(mock).toHaveBeenCalledTimes(6);}finally{mock.mockRestore();}
 });
 it('Nano 模型所选 OpenAI 图片协议优先于域名、模型名和历史适配器，三个预设均不走对话端口',async()=>{
  let operation;const paths=[];
  const mock=vi.spyOn(globalThis,'fetch').mockImplementation(async(url,init)=>{
   const path=new URL(url).pathname;paths.push(path);
   expect(path).toBe(operation==='text-to-image'?'/v1/images/generations':'/v1/images/edits');
   if(operation==='text-to-image'){const body=JSON.parse(init.body);expect(body.model).toBe('nano-banana-pro');expect(body.messages).toBeUndefined();}
   else {expect(init.body).toBeInstanceOf(FormData);expect(init.body.has('image[]')).toBe(true);expect(init.body.has('mask')).toBe(operation==='masked-edit');}
   const fixture=await imageProbeFixture(operation==='text-to-image'?operation:operation+'-result');
   return new Response(JSON.stringify({data:[{b64_json:fixture.image.toString('base64')}]}));
  });
  try{for(operation of spec.operations){const result=await probeChannelConnection({channel:{endpoint:'https://api.velapi.cc',apiKey:'fixture-key',presetId:'velapi-images'},channelModel:{...target,upstreamModel:'nano-banana-pro',protocolPresetId:'openai-images',adapterId:'google.gemini-image',requestPath:'/v1/images/generations'},capabilitySpec:spec,preset,operations:[operation]});expect(result.items[0],JSON.stringify(result)).toMatchObject({ok:true,requestOk:true,operation});}expect(paths).toHaveLength(3);}finally{mock.mockRestore();}
 });
 it('管理员API候选模型贯通底图编辑，普通账户拒绝，单个预设只发一次且无用户扣费',async()=>{
  const app=(await import('../server.js')).default;
  const {createCollection}=await import('../crypto/store.js'),{generateAccessToken}=await import('../auth/jwt.js');
  const users=createCollection('users'),admin=users.insert({id:'probe-admin',roles:['admin','user'],credits:100,emailVerified:true}),ordinary=users.insert({id:'probe-user',roles:['user'],credits:100,emailVerified:true});
  const appServer=await new Promise(resolve=>{const instance=app.listen(0,'127.0.0.1',()=>resolve(instance));});
  const call=(route,body,user=admin)=>fetch('http://127.0.0.1:'+appServer.address().port+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+generateAccessToken(user.id,user.roles)},body:JSON.stringify(body)});
  try{
   const channel=await call('/api/admin/provider-connections',{id:'probe-fixture',label:'probe',presetId:'openai-images',capabilityProfileId:'image-generation',endpoint,apiKey:'fixture-key',enabled:true});expect(channel.status).toBe(200);
   const body={channelModel:{channelId:'probe-fixture',...target},capabilitySpec:spec,operations:['image-to-image']},url='/api/admin/channel-models/candidate%3Aprobe-fixture/test-connection',before=calls.length;
   expect((await call(url,body,ordinary)).status).toBe(403);expect(calls.length).toBe(before);
   const response=await call(url,body),result=await response.json();expect(response.status,JSON.stringify(result)).toBe(200);expect(result.result.items).toHaveLength(1);expect(result.result.items[0],JSON.stringify(result)).toMatchObject({operation:'image-to-image',ok:true});expect(calls.length).toBe(before+1);expect(users.findById(admin.id).credits).toBe(100);
  }finally{await new Promise(r=>appServer.close(r));}
 });
});
