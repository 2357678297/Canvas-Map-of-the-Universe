import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/auth.js';
import { normalizeCustomApiConfig, customApiError } from '../services/user-custom-api-service.js';
import { customApiRequest, customApiUpstreamError } from '../services/custom-api-http.js';
import { limitedResponse } from '../services/custom-api-media.js';
import { joinCustomApiUrl } from '../../shared/user-custom-api.js';

export function createUserCustomApiRoutes({ service, media, requestImpl = customApiRequest, confirmationGuard = (_req,_res,next) => next() }) {
  const router = Router(); router.use(requireAuth);
  const limit = rateLimit({ windowMs: 15*60*1000, limit: 40, keyGenerator: req => String(req.user.id), standardHeaders: 'draft-8', legacyHeaders: false });
  const handle = fn => async (req,res) => { try { await fn(req,res); } catch(error) { res.status(error.status || 500).json({ ok: false, code: error.code || 'CUSTOM_API_ERROR', error: error.code ? error.message : '自定义 API 请求处理失败' }); } };
  router.get('/entitlement',handle((req,res)=>res.json({ok:true,entitlement:service.entitlement(req.user.id)})));
  router.get('/config',handle((req,res)=>res.json({ok:true,card:service.card(req.user.id,req.query.sessionId)})));
  router.put('/config',limit,handle((req,res)=>res.json({ok:true,card:service.saveConfig(req.user.id,req.body,req.body.sessionId)})));
  router.put('/route-mode',limit,handle((req,res)=>res.json({ok:true,card:service.setMode(req.user.id,req.body.sessionId,req.body.routeMode,req.body.configVersion)})));
  router.post('/probe',limit,handle(async(req,res)=>{
    service.requireAccess(req.user.id);
    const config=normalizeCustomApiConfig(req.body,service.publicConfig(req.user.id));
    const key=String(req.body.apiKey || '').trim() || service.credential(service.snapshot(req.user.id,req.body.sessionId));
    if(key.length>4096 || /\s/.test(key))throw customApiError('API Key 格式错误');
    const nativeGemini=config.protocol==='gemini';
    const headers=nativeGemini?{'x-goog-api-key':key}:config.protocol==='anthropic'?{'x-api-key':key,'anthropic-version':'2023-06-01'}:{Authorization:'Bearer '+key};
    const url=joinCustomApiUrl(config.baseUrl,nativeGemini?'/v1beta/models':'/v1/models');
    const response=await requestImpl(url,{headers,signal:AbortSignal.timeout(20000)});
    if(response.status===404||response.status===405)return res.json({ok:true,models:[],capabilities:['agent','image','video'].map(kind=>({kind,model:config[kind].model,status:'requires_trial',message:'上游未提供模型目录，需要主动试调用确认'}))});
    if(!response.ok)throw customApiUpstreamError(response.status);
    const json=JSON.parse((await limitedResponse(response,2*1024*1024)).toString());
    const models=(json.data||json.models||[]).map(x=>String(x.id||x.name||'').replace(/^models\//,'')).filter(Boolean).slice(0,1500);
    res.json({ok:true,models,capabilities:['agent','image','video'].map(kind=>({kind,model:config[kind].model,status:models.includes(config[kind].model)?'listed':'requires_trial',message:models.includes(config[kind].model)?'目录已收录，接口能力需试调用':'需要试调用或修改模型'}))});
  }));
  router.get('/tasks/:taskId',handle(async(req,res)=>res.json({ok:true,task:await media.refresh(req.user.id,req.params.taskId)})));
  router.put('/tasks/:taskId',limit,handle((req,res)=>{
    const task=service.task(req.user.id,req.params.taskId);
    if(task.status!=='confirmation_required')throw customApiError('任务已提交，参数不能修改');
    const p=req.body.parameters||{};
    const next={...task,prompt:String(req.body.prompt ?? task.prompt).trim().slice(0,12000),parameters:{...task.parameters,ratio:String(p.ratio ?? task.parameters.ratio).slice(0,20),resolution:String(p.resolution ?? task.parameters.resolution).slice(0,20),count:Math.max(1,Math.min(4,Number(p.count??task.parameters.count)||1)),duration:Math.max(1,Math.min(30,Number(p.duration??task.parameters.duration)||8))}};
    if(!next.prompt)throw customApiError('缺少提示词');
    service.saveTask(next);res.json({ok:true,task:service.publicTask(next)});
  }));
  router.post('/tasks/:taskId/confirm',limit,confirmationGuard,handle((req,res)=>res.json({ok:true,task:media.confirm(req.user.id,req.params.taskId)})));
  router.post('/tasks/:taskId/cancel',handle((req,res)=>res.json({ok:true,task:media.cancel(req.user.id,req.params.taskId)})));
  return router;
}
