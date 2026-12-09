import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const upstream=vi.hoisted(()=>({calls:[],round:0}));
vi.mock('../services/custom-api-http.js',async original=>({...await original(),customApiRequest:async(url,options)=>{
 upstream.calls.push({url,options});
 if(url.includes('/chat/completions')){
  upstream.round++;
  const message=upstream.round%2===1?{tool_calls:[{id:'tool-1',function:{name:'generate_image',arguments:'{"prompt":"a cat","ratio":"1:1","resolution":"1K"}'}}]}:{content:'已准备，请确认生成'};
  return new Response(JSON.stringify({choices:[{message}]}),{headers:{'Content-Type':'application/json'}});
 }
 throw Error('Unexpected fixture API URL');
}}));
let server,users,service,media,ownerToken,otherToken,adminToken;
function call(method,path,body,token=ownerToken){return new Promise((resolve,reject)=>{
 const request=http.request({hostname:'127.0.0.1',port:server.address().port,path,method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})}},res=>{
  let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,text,json:text.startsWith('{')?JSON.parse(text):null,events:text.split('\n\n').filter(x=>x.startsWith('data: {')).map(x=>JSON.parse(x.slice(6)))}));
 });request.on('error',reject);request.end(body?JSON.stringify(body):undefined);
});}
beforeAll(async()=>{
 fs.writeFileSync(path.join(process.env.DATA_DIR,'maintenance.json'),JSON.stringify({enabled:false}));
 const app=(await import('../server.js')).default;
 const {createCollection}=await import('../crypto/store.js');const {generateAccessToken}=await import('../auth/jwt.js');
 ({userCustomApiService:service,userCustomApiMedia:media}=await import('../services/user-custom-api-runtime.js'));
 users=createCollection('users');
 users.insert({id:'custom-owner',roles:['user'],credits:73,membership:{status:'active',planId:'member_pro',expiresAt:new Date(Date.now()+31*86400000).toISOString()}});
 users.insert({id:'custom-other',roles:['user'],credits:41});users.insert({id:'custom-admin',roles:['admin'],credits:0});
 ownerToken=generateAccessToken('custom-owner',['user']);otherToken=generateAccessToken('custom-other',['user']);adminToken=generateAccessToken('custom-admin',['admin']);
 service.saveSettings({...service.settings(),enabled:true},'custom-admin');server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
});
afterAll(async()=>{if(server)await new Promise(resolve=>server.close(resolve))});
describe('production app custom API authenticated routes',()=>{
 it('serves the settings card without a model call or site charge and ignores attachment instructions',async()=>{
  const r=await call('POST','/api/chat',{messages:[{role:'user',content:'自定义api'}],sessionId:'real-session'});
  expect(r.status).toBe(200);expect(r.events[0]._customApi.entitlement.monthlyIncluded).toBe(true);expect(upstream.calls).toHaveLength(0);expect(users.findById('custom-owner').credits).toBe(73);
  expect((await call('GET','/api/me/custom-api/config',null,'')).status).toBe(401);
 });
 it('routes activation follow-ups to a real catalog for unentitled users without creating orders',async()=>{
  const body={sessionId:'activation-session',accountOperationText:'要开通',messages:[{role:'user',content:'自定义api'},{role:'assistant',content:''},{role:'user',content:'要开通'}]};
  const member=await call('POST','/api/chat',body);expect(member.status).toBe(200);expect(member.events.find(e=>e._customApi)._customApi.entitlement.eligible).toBe(true);expect(member.events.some(e=>e._recharge)).toBe(false);
  const other=await call('POST','/api/chat',{...body,stream:false},otherToken);expect(other.status).toBe(200);expect(other.json.customApi.entitlement.eligible).toBe(false);expect(other.json.recharge.selectedSkuId).toBe('custom_api_weekly');expect(other.json.recharge.autoCreate).toBe(false);expect(other.json.recharge.products.every(p=>p.type==='custom_api'||p.customApiIncluded)).toBe(true);
  const weekly=other.json.recharge.products.find(p=>p.id==='custom_api_weekly');expect(weekly.priceFen).toBe(880);expect(weekly.grant.customApiDays).toBe(7);
  expect(upstream.calls).toHaveLength(0);expect(users.findById('custom-other').credits).toBe(41);
 });
 it('keeps activation cards accessible through the real maintenance gate',async()=>{
  const file=path.join(process.env.DATA_DIR,'maintenance.json');fs.writeFileSync(file,JSON.stringify({enabled:true,allowAdmin:false,disabledActions:['model_call']}));
  try{const r=await call('POST','/api/chat',{accountOperationText:'要开通',messages:[{role:'user',content:'自定义api'},{role:'user',content:'要开通'}],stream:false},otherToken);expect(r.status).toBe(200);expect(r.json.recharge.autoCreate).toBe(false);expect(upstream.calls).toHaveLength(0);}
  finally{fs.writeFileSync(file,JSON.stringify({enabled:false}));}
 });
 it('returns the truthful closed state instead of using the model or selling unavailable access',async()=>{
  service.saveSettings({...service.settings(),enabled:false},'custom-admin');
  try {const r=await call('POST','/api/chat',{messages:[{role:'user',content:'开通自定义 API'}],stream:false},otherToken);expect(r.status).toBe(200);expect(r.json.customApi.entitlement.enabled).toBe(false);expect(r.json.content).toContain('暂未开放');expect(r.json.recharge).toBeUndefined();expect(upstream.calls).toHaveLength(0);}
  finally{service.saveSettings({...service.settings(),enabled:true},'custom-admin');}
 });
 it('saves only its owner private configuration, creates a tools card with a frozen route and never touches site credits',async()=>{
  const saved=await call('PUT','/api/me/custom-api/config',{sessionId:'real-session',apiKey:'private-fixture-key'});expect(saved.status).toBe(200);expect(saved.text).not.toContain('private-fixture-key');
  const other=await call('GET','/api/me/custom-api/config',null,otherToken);expect(other.json.card.config.keySet).toBe(false);
  const chat=await call('POST','/api/chat',{sessionId:'real-session',messages:[{role:'user',content:'生成猫图'}]});
  expect(chat.status).toBe(200);expect(chat.text).not.toContain('private-fixture-key');
  const task=chat.events.find(e=>e._customApiTask)._customApiTask;expect(task.status).toBe('confirmation_required');expect(task.model).toBe('Nano-Banana-2');
  expect((await call('GET','/api/me/custom-api/tasks/'+task.id,null,otherToken)).status).toBe(404);
  expect(users.findById('custom-owner').credits).toBe(73);expect(users.findById('custom-other').credits).toBe(41);
  expect(upstream.calls).toHaveLength(2);expect(upstream.calls[0].options.headers.Authorization).toBe('Bearer private-fixture-key');
  expect((await call('PUT','/api/me/custom-api/route-mode',{sessionId:'real-session',routeMode:'official'})).json.card.config.routeMode).toBe('official');
 });
 it('rejects unauthorized admin changes and allows safe official fallback with expired entitlement',async()=>{
  expect((await call('PUT','/api/admin/custom-api-config',{enabled:true},ownerToken)).status).toBe(403);
  users.update('custom-owner',{membership:{planId:'member_pro',status:'active',expiresAt:new Date(Date.now()-1000).toISOString()}});
  expect((await call('PUT','/api/me/custom-api/route-mode',{sessionId:'real-session',routeMode:'custom'})).status).toBe(403);
  expect((await call('PUT','/api/me/custom-api/route-mode',{sessionId:'real-session',routeMode:'official'})).status).toBe(200);
  expect((await call('GET','/api/admin/custom-api-config',null,adminToken)).json.config.weeklyPriceFen).toBe(880);
 });
});
