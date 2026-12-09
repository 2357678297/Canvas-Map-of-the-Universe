import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import sharp from "sharp";
import { createChatImageActionStore } from "../services/chat-image-actions.js";
import { visualSpec } from "./fixtures/chat-visual-spec.js";

vi.mock("../image-gen.js", async original => ({
  ...await original(),
  requestAiEditCandidates: vi.fn(async () => ({ url: "https://fixture.test/result.png", strategy: "fixture-edit", providerId: "img-options" })),
}));
vi.mock("../utils/canvas-image-store.js", async original => ({
  ...await original(),
  persistResultImagesForUser: vi.fn(async () => [{ stored: true, url: "/api/canvas/images/fixture-result" }]),
}));

const selection = { contract: "walangx-edit-selection-v1", selectionMode: "local", feather: 0,
  annotations: [{ type: "rectangle", imageIndex: 0, x: 0.1, y: 0.1, width: 0.4, height: 0.6, instruction: "改成白色" }] };
const realFetch = globalThis.fetch;
let server, store, owner, users, token, otherToken, png, failNextSubmission = false, roundTripNextSubmission = false;
const calls = [];
function request(method, route, body, accessToken = token) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port: server.address().port, path: route, method,
      headers: { "Content-Type": "application/json", ...(accessToken ? { Authorization: "Bearer " + accessToken } : {}) } }, res => {
      let text = ""; res.on("data", chunk => text += chunk); res.on("end", () => { let value; try { value = JSON.parse(text); } catch { value = text; } resolve({ status: res.statusCode, body: value }); });
    }); req.on("error", reject); if (body !== undefined) req.write(JSON.stringify(body)); req.end();
  });
}
function actionOf(text) {
  return String(text).split("\n").filter(line => line.startsWith("data: ") && !line.includes("[DONE]")).map(line => JSON.parse(line.slice(6))).map(event => event._action).filter(Boolean).pop();
}
function draft(local = false, userId = owner.id) {
  return store.saveDraft(userId, { message: "把瓶子改成白色", images: [png], ready: true, ...(local ? { editSelection: selection } : {}) });
}
function jobsSnapshot() {
  const root = path.join(process.env.DATA_DIR, "jobs");
  return fs.existsSync(root) ? JSON.stringify(fs.readdirSync(root).sort().map(name => [name,fs.readFileSync(path.join(root,name),"utf8")])) : "absent";
}

describe("图片编辑卡请求配置端到端", () => {
  beforeAll(async () => {
    const app = (await import("../server.js")).default;
    const { createCollection } = await import("../crypto/store.js");
    const { generateAccessToken } = await import("../auth/jwt.js");
    users = createCollection("users");
    owner = users.insert({ id: "options-owner", name: "Owner", roles: ["user", "admin"], credits: 100, emailVerified: true });
    const other = users.insert({ id: "options-other", roles: ["user"], credits: 100, emailVerified: true });
    token = generateAccessToken(owner.id, owner.roles); otherToken = generateAccessToken(other.id, other.roles);
    store = createChatImageActionStore(process.env.DATA_DIR);
    png = "data:image/png;base64," + (await sharp({ create: { width: 64, height: 64, channels: 3, background: "#888" } }).png().toBuffer()).toString("base64");
    server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
    expect((await request("POST", "/api/admin/maintenance", { enabled: false })).status).toBe(200);
    expect((await request("POST", "/api/admin/provider-connections", { id: "img-options", label: "options", presetId: "openai-images", capabilityProfileId: "image-generation", endpoint: "https://fixture.test", apiKey: "fixture-image-key", enabled: true })).status).toBe(200);
    const pricing = { category: "image", mode: "per_request", amount: 1 };
    const published = await request("POST", "/api/admin/resources/supplier-flow/publish", { channelId: "img-options", models: ["Nano-Banana-2", "Nano-Banana-pro", "generate-only"].map(id => ({
      upstreamModel: id, capabilityProfileId: "image-generation", capabilitySpec: { capabilityStatus: "declared", outputs: { count: { enabled: true, type: "number", min: 1, max: 4, step: 1 } }, operations: id === "generate-only" ? ["text-to-image"] : ["text-to-image", "image-to-image", "masked-edit"] }, capabilityConfirmed: true,
      supplierPricing: pricing, userPricing: pricing, logicalModel: { id, label: id },
    })) });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    globalThis.fetch = vi.fn(async (url, init) => {
      if (!/\/api\/(ai-edit|generate\/image2)$/.test(String(url))) throw Error("Unexpected external request: " + url);
      calls.push({ url: String(url), payload: JSON.parse(init.body) });
      if (roundTripNextSubmission) {
        roundTripNextSubmission = false;
        return realFetch('http://127.0.0.1:' + server.address().port + '/api/ai-edit', init);
      }
      if (failNextSubmission) { failNextSubmission = false; return { ok: false, status: 502, json: async () => ({ error: "fixture submit failed" }) }; }
      return { ok: true, status: 200, json: async () => ({ modelId: calls.at(-1).payload.modelId, taskId: "options-task", jobId: "options-job" }) };
    });
  });
  afterAll(async () => { globalThis.fetch = realFetch; if (server) await new Promise(resolve => server.close(resolve)); });

  it("旧的局部编辑卡可配置，模型大小写匹配，候选不包含仅文生图模型", async () => {
    const action = draft(true);
    const read = await request("GET", "/api/chat/image-actions/" + action.id);
    expect(read.body.action).toMatchObject({ editable: true, modelId: "Nano-Banana-2", modelLabel: "Nano-Banana-2", modelUnavailable: false, countChoices: [1] });
    expect(read.body.action.modelChoices.map(item => item.id).sort()).toEqual(["Nano-Banana-2", "Nano-Banana-pro"]);
    expect(store.get(owner.id, action.id).modelId).toBe("nano-banana-2");
  });

  it("修改局部编辑配置无扣费和生成；刷新读取保留；确认请求使用配置和原选区", async () => {
    const action = draft(true), beforeCredits = users.findById(owner.id).credits, beforeJobs = jobsSnapshot(), beforeCalls = calls.length;
    const patch = { modelId: "Nano-Banana-pro", ratio: "3:4", resolution: "4K", count: 1 };
    const saved = await request("POST", "/api/chat/image-actions/" + action.id + "/options", patch);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.action).toMatchObject(patch);
    expect((await request("GET", "/api/chat/image-actions/" + action.id)).body.action).toMatchObject(patch);
    expect(users.findById(owner.id).credits).toBe(beforeCredits); expect(jobsSnapshot()).toBe(beforeJobs); expect(calls.length).toBe(beforeCalls);
    const confirmed = await request("POST", "/api/chat", { messages: [{ role: "user", content: "确认" }], actionId: action.id });
    expect(actionOf(confirmed.body)).toMatchObject({ status: "submitted", ...patch });
    expect(calls.length).toBe(beforeCalls + 1); expect(calls.at(-1).url).toMatch(/\/api\/ai-edit$/);
    expect(calls.at(-1).payload).toMatchObject({ ...patch, editMode: "brush", editSelection: { annotations: [expect.objectContaining({ type: "rectangle", x: 0.1 })] } });
    expect((await request("GET", "/api/chat/image-actions/" + action.id)).body.action).toMatchObject({ status: "submitted", editable: false, ...patch });
  });

  it("普通参考图编辑的四项配置保存并进入请求，更新历史卡不覆盖当前草稿", async () => {
    const action = draft(), newer = draft();
    const patch = { modelId: "Nano-Banana-pro", ratio: "16:9", resolution: "2K", count: 3 };
    expect((await request("POST", "/api/chat/image-actions/" + action.id + "/options", patch)).body.action).toMatchObject({ editable: true, ...patch });
    expect(store.get(owner.id).id).toBe(newer.id);
    const confirmed = await request("POST", "/api/chat", { messages: [{ role: "user", content: "确认" }], actionId: action.id });
    expect(actionOf(confirmed.body)).toMatchObject({ status: "submitted", ...patch });
    expect(calls.at(-1).payload).toMatchObject({ ...patch, referenceMode: true, n: 3 });
  });

  it("拒绝局部编辑多张、不适用模型、非法配置和跨账户修改", async () => {
    const action = draft(true), before = store.get(owner.id, action.id);
    for (const patch of [{count:2},{ratio:"8:7"},{resolution:"8K"},{modelId:"generate-only"},{modelId:"missing"}]) {
      expect((await request("POST", "/api/chat/image-actions/" + action.id + "/options", patch)).status).toBe(400);
      expect(store.get(owner.id, action.id)).toEqual(before);
    }
    expect((await request("POST", "/api/chat/image-actions/" + action.id + "/options", {resolution:"4K"},otherToken)).status).toBe(409);
    store.cancel(owner.id,action.id);
    expect((await request("POST", "/api/chat/image-actions/" + action.id + "/options", {resolution:"4K"})).status).toBe(409);
  });

  it("实际 AI edit 路由使用目录模型和显式分辨率，不回退旧模型或提示词的 1K", async () => {
    const { requestAiEditCandidates } = await import("../image-gen.js");
    const result = await request("POST", "/api/ai-edit", { prompt: "改成白色，原要求1K", modelId: "Nano-Banana-pro", resolution: "4K", ratio: "3:4", editMode: "brush", editSelection: selection,
      referenceImages: [{base64:png.split(",")[1]}], count:1, idempotencyKey:"options-direct-edit" });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(result.body).toMatchObject({ modelId:"Nano-Banana-pro", route:{editMode:"brush",hasMask:true} });
    expect(requestAiEditCandidates).toHaveBeenLastCalledWith(expect.objectContaining({ modelId:"Nano-Banana-pro", ratio:"3:4", imageSize:"4K", size:"4K", mask:expect.objectContaining({base64:expect.any(String)}), maskUpstreams: [expect.objectContaining({ presetId:"openai-images" })] }));
  });

  it("提交失败立即恢复可编辑卡，刷新、修改配置和再次确认可用且不重复提交", async () => {
    const action = draft(true), beforeCalls = calls.length;
    failNextSubmission = true;
    const failed = await request("POST", "/api/chat", { messages:[{role:"user",content:"确认"}],actionId:action.id });
    expect(actionOf(failed.body)).toMatchObject({ status:"confirmation_required", editable:true, error:"fixture submit failed" });
    expect(store.get(owner.id,action.id).status).toBe("ready");
    expect((await request("GET", "/api/chat/image-actions/"+action.id)).body.action.editable).toBe(true);
    const patch = { modelId:"Nano-Banana-pro",resolution:"2K",ratio:"4:3",count:1 };
    expect((await request("POST", "/api/chat/image-actions/"+action.id+"/options",patch)).body.action).toMatchObject({editable:true,...patch});
    const confirmed = await request("POST", "/api/chat", {messages:[{role:"user",content:"确认"}],actionId:action.id});
    expect(actionOf(confirmed.body)).toMatchObject({status:"submitted",...patch});
    expect(calls.length).toBe(beforeCalls+2); expect(calls.at(-1).payload).toMatchObject(patch);
    await request("POST", "/api/chat", {messages:[{role:"user",content:"确认"}],actionId:action.id});
    expect(calls.length).toBe(beforeCalls+2);
  });

  it("局部编辑等待完整上游返回，兼容模式按选区合成并持久化后才结算", async () => {
    const timeout=vi.spyOn(AbortSignal,"timeout"),action=draft(true);
    await request("POST","/api/chat",{messages:[{role:"user",content:"确认"}],actionId:action.id});
    expect(timeout).toHaveBeenCalledWith(300_000);timeout.mockRestore();
    const {requestAiEditCandidates}=await import("../image-gen.js");
    const {persistResultImagesForUser}=await import("../utils/canvas-image-store.js");
    const generated="data:image/png;base64,"+(await sharp({create:{width:64,height:64,channels:3,background:"#fff"}}).png().toBuffer()).toString("base64");
    requestAiEditCandidates.mockResolvedValueOnce({url:generated,strategy:"velapi-banana-local",providerId:"img-options"});
    const result=await request("POST","/api/ai-edit",{prompt:"白色",modelId:"Nano-Banana-pro",resolution:"1K",ratio:"1:1",editMode:"brush",editSelection:selection,referenceImages:[{base64:png.split(",")[1]}],count:1,idempotencyKey:"compat-local-composite"});
    expect(result.status,JSON.stringify(result.body)).toBe(200);expect(result.body.route.strategy).toBe("velapi-banana-local");
    const stored=persistResultImagesForUser.mock.calls.at(-1)[1][0].url;
    const {data,info}=await sharp(Buffer.from(stored.split(",")[1],"base64")).removeAlpha().raw().toBuffer({resolveWithObject:true});
    expect(info).toMatchObject({width:1024,height:1024});expect([...data.subarray(0,3)]).toEqual([136,136,136]);
    const inside=(300*info.width+300)*3;expect([...data.subarray(inside,inside+3)]).toEqual([255,255,255]);
  });
  it("同步编辑无上游 taskId 时，确认、结果读取、刷新与重复确认使用同一个已结算任务", async () => {
    const action = draft(true), beforeCalls = calls.length;
    roundTripNextSubmission = true;
    const confirmed = await request("POST", "/api/chat", { messages: [{ role: "user", content: "确认" }], actionId: action.id });
    const submitted = actionOf(confirmed.body);
    expect(submitted).toMatchObject({ status: "submitted", taskId: action.id, jobId: expect.stringMatching(/^job_/), count: 1 });
    const credits = users.findById(owner.id).credits;
    const jobsFile = path.join(process.env.DATA_DIR, "jobs.json"), jobsBefore = fs.readFileSync(jobsFile, "utf8");
    const result = await request("GET", "/api/generate/result/" + submitted.taskId);
    expect(result).toMatchObject({ status: 200, body: { status: "completed", jobId: submitted.jobId, data: [{ url: "/api/canvas/images/fixture-result" }] } });
    expect((await request("GET", "/api/chat/image-actions/" + action.id)).body.action).toMatchObject({ status: "submitted", taskId: action.id });
    expect((await request("GET", "/api/generate/result/" + action.id, undefined, otherToken)).status).toBe(403);
    expect((await request("GET", "/api/generate/result/" + action.id, undefined, "")).status).toBe(401);
    const repeated = await request("POST", "/api/chat", { messages: [{ role: "user", content: "确认" }], actionId: action.id });
    expect(actionOf(repeated.body)).toMatchObject({status:'submitted',taskId:action.id,jobId:submitted.jobId});
    expect(calls.length).toBe(beforeCalls + 1);
    expect(users.findById(owner.id).credits).toBe(credits);
    expect(fs.readFileSync(jobsFile, "utf8")).toBe(jobsBefore);
    // Reproduce the old persisted response: job exists but taskId was blank.
    store.markSubmitted(action, { jobId: submitted.jobId, modelId: action.modelId });
    expect(store.get(owner.id, action.id).taskId).toBe("");
    const recovered = await request("GET", "/api/chat/image-actions/" + action.id);
    expect(recovered.body.action).toMatchObject({ status: "submitted", taskId: action.id, jobId: submitted.jobId });
    expect((await request("GET", "/api/generate/result/" + recovered.body.action.taskId)).body.data).toEqual(result.body.data);
    expect(store.get(owner.id, action.id).taskId).toBe("");
    expect(users.findById(owner.id).credits).toBe(credits);
    expect(fs.readFileSync(jobsFile, "utf8")).toBe(jobsBefore);
    const oldRepeated = await request('POST','/api/chat',{messages:[{role:'user',content:'生成'}],actionId:action.id});
    expect(actionOf(oldRepeated.body)).toMatchObject({status:'submitted',taskId:action.id,jobId:submitted.jobId});
    expect(calls.length).toBe(beforeCalls+1);
    expect((await request('GET','/api/generate/result/'+actionOf(oldRepeated.body).taskId)).body.data).toEqual(result.body.data);
  });

  it('新编辑卡使用对应功能的默认模型，文生图配置不会覆盖编辑默认', async () => {
    const beforeCalls = calls.length;
    const modelIds = ['Nano-Banana-2', 'Nano-Banana-pro'];
    expect((await request('PUT', '/api/admin/function-routes/lalang-image', { modelIds, defaultModelId: 'Nano-Banana-2' })).status).toBe(200);
    expect((await request('PUT', '/api/admin/function-routes/image-edit', { modelIds, defaultModelId: 'Nano-Banana-pro' })).status).toBe(200);
    const result = await request('POST', '/api/chat', { messages: [{ role: 'user', content: '把瓶子改成白色', images: [png] }] });
    expect(actionOf(result.body)).toMatchObject({ modelId: 'Nano-Banana-pro', mode: 'edit' });
    expect(calls.length).toBe(beforeCalls);
  });

  it('后台多选范围同步到浪浪编辑卡，移除模型后不能保存或提交旧选择', async () => {
    const action = draft(false), beforeCalls = calls.length, credits = users.findById(owner.id).credits;
    expect((await request('PUT','/api/admin/function-routes/image-edit',{modelIds:['Nano-Banana-pro'],defaultModelId:'Nano-Banana-pro'})).status).toBe(200);
    const read = await request('GET','/api/chat/image-actions/'+action.id);
    expect(read.body.action.modelChoices.map(m=>m.id)).toEqual(['Nano-Banana-pro']);
    const rejected = await request('POST','/api/chat/image-actions/'+action.id+'/options',{modelId:'Nano-Banana-2'});
    expect(rejected.status).toBe(400);
    store.setOptions(owner.id,action.id,{modelId:'Nano-Banana-2'});
    await request('POST','/api/chat',{messages:[{role:'user',content:'确认'}],actionId:action.id});
    expect(calls.length).toBe(beforeCalls);expect(users.findById(owner.id).credits).toBe(credits);
  });
  it('省略图片二字的新人物生成请求创建新草稿，确认不再提交旧编辑素材', async () => {
    const old = draft(true);store.markSubmitted(old,{taskId:'old-edit-task',jobId:'old-edit-job'});
    const beforeCalls=calls.length,credits=users.findById(owner.id).credits;
    const created=await request('POST','/api/chat',{messages:[{role:'user',content:'生成一个哇浪美女提着酒杯'}]});
    const fresh=actionOf(created.body);expect(fresh).toMatchObject({mode:'generate',status:'confirmation_required',inputs:[]});expect(fresh.id).not.toBe(old.id);
    expect(calls.length).toBe(beforeCalls);expect(users.findById(owner.id).credits).toBe(credits);
    const confirmed=await request('POST','/api/chat',{messages:[{role:'user',content:'确认'}],actionId:fresh.id});
    expect(actionOf(confirmed.body)).toMatchObject({status:'submitted',mode:'generate',inputs:[]});
    expect(calls.length).toBe(beforeCalls+1);expect(calls.at(-1).payload.referenceImages).toBeUndefined();expect(calls.at(-1).payload.prompt).toContain('美女');
  });

  it('截图纯文本在旧任务的各种状态下创建独立文生图，确认走生图路由而不带选区', async () => {
    const beforeCalls = calls.length, credits = users.findById(owner.id).credits;
    for (const status of ['ready', 'awaiting_details', 'submitted', 'cancelled']) {
      const old = status === 'awaiting_details'
        ? store.saveDraft(owner.id, {message:'',images:[png],editSelection:selection}) : draft(true);
      if (status === 'submitted') store.markSubmitted(old,{taskId:'old-task',jobId:'old-job'});
      if (status === 'cancelled') store.cancel(owner.id,old.id);
      const before = store.get(owner.id, old.id);
      const response = await request('POST','/api/chat',{messages:[{role:'user',content:'把瓶子改成白色',images:[png]},{role:'assistant',content:'旧局部编辑任务'},{role:'user',content:visualSpec}]});
      const fresh = actionOf(response.body);
      expect(fresh).toMatchObject({mode:'generate',status:'confirmation_required',inputs:[],modelId:'Nano-Banana-2'});
      expect(fresh.id).not.toBe(old.id);expect(fresh.localEdit).toBeUndefined();
      expect(store.get(owner.id,old.id)).toEqual(before);
      expect(calls.length).toBe(beforeCalls);expect(users.findById(owner.id).credits).toBe(credits);
    }
    const fresh = store.get(owner.id);
    const confirmed = await request('POST','/api/chat',{messages:[{role:'user',content:'确认'}],actionId:fresh.id});
    expect(actionOf(confirmed.body)).toMatchObject({mode:'generate',status:'submitted',inputs:[]});
    expect(calls.length).toBe(beforeCalls+1);expect(calls.at(-1).url).toMatch(/\/api\/generate\/image2$/);
    expect(calls.at(-1).payload).toMatchObject({modelId:'Nano-Banana-2',prompt:visualSpec});
    for (const key of ['referenceImages','referenceMode','editSelection','editMode']) expect(calls.at(-1).payload[key]).toBeUndefined();
  });

  it('显式续改只更新指定的草稿，已提交任务不会被复活', async () => {
    const older = draft(true), current = draft(), beforeCalls = calls.length;
    const changed = await request('POST','/api/chat',{messages:[{role:'user',content:'主体的颜色更明亮'}],actionId:older.id});
    expect(actionOf(changed.body)).toMatchObject({id:older.id,mode:'edit',instruction:'主体的颜色更明亮'});
    expect(store.get(owner.id)).toEqual(current);
    store.markSubmitted(store.get(owner.id,older.id),{taskId:'existing-task'});
    const before = store.get(owner.id,older.id);
    const rejected = await request('POST','/api/chat',{messages:[{role:'user',content:'改成16:9'}],actionId:older.id});
    expect(actionOf(rejected.body)).toBeUndefined();expect(String(rejected.body)).toContain('不能继续修改');
    expect(store.get(owner.id,older.id)).toEqual(before);expect(calls.length).toBe(beforeCalls);
  });

  it('普通正文包含 logo 或模型名称也不会填进旧编辑草稿，包括等待详情的任务', async () => {
    const beforeCalls = calls.length;
    for (const ready of [true,false]) {
      const old = store.saveDraft(owner.id,{message:ready?'把瓶子改成白色':'',images:[png],ready,editSelection:selection});
      const before = store.get(owner.id,old.id);
      for (const content of ['logo: YouTube','GPT-Image-2 的能力介绍','背景资料中的产品文字']) {
        const response=await request('POST','/api/chat',{messages:[{role:'user',content}]});
        expect(actionOf(response.body)).toBeUndefined();
        expect(store.get(owner.id,old.id)).toEqual(before);
        expect(store.get(owner.id)).toEqual(before);
      }
    }
    expect(calls.length).toBe(beforeCalls);
  });

  it('供应商不支持3:4时，旧卡提前拦截且可修正后走文生图，不扣费或误走编辑', async () => {
    const pricing = { category: 'image', mode: 'per_request', amount: 1 };
    const published = await request('POST', '/api/admin/resources/supplier-flow/publish', {
      channelId: 'img-options', models: [{ upstreamModel: 'restricted-gpt', capabilityProfileId: 'image-generation',
        capabilitySpec: { capabilityStatus: 'declared', operations: ['text-to-image'], outputs: {
          ratio: { enabled: true, type: 'enum', values: ['auto','1:1','2:3','9:16'] },
          resolution: { enabled: true, type: 'enum', values: ['1K','2K'] },
          count: { enabled: true, type: 'number', min: 1, max: 1, step: 1 },
        } }, capabilityConfirmed: true, supplierPricing: pricing, userPricing: pricing,
        logicalModel: { id: 'restricted-gpt', label: 'restricted-gpt' } }],
    });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect((await request('PUT','/api/admin/function-routes/lalang-image',{modelIds:['restricted-gpt'],defaultModelId:'restricted-gpt'})).status).toBe(200);
    const action = store.saveGenerateDraft(owner.id, { message: '生成一张海报，3:4，2K', modelId: 'restricted-gpt' });
    const before = store.get(owner.id,action.id), beforeCalls = calls.length, credits = users.findById(owner.id).credits, jobs = jobsSnapshot();
    const read = (await request('GET','/api/chat/image-actions/'+action.id)).body.action;
    expect(read.ratioChoices).toEqual(['auto','1:1','2:3','9:16']);
    expect(read.configurationError).toContain('ratio 不支持值 3:4');
    const rejected = await request('POST','/api/chat/image-actions/'+action.id+'/options',{ratio:'3:4'});
    expect(rejected.status).toBe(400);expect(rejected.body.error).toContain('3:4');expect(store.get(owner.id,action.id)).toEqual(before);
    const failed = actionOf((await request('POST','/api/chat',{messages:[{role:'user',content:'确认'}],actionId:action.id})).body);
    expect(failed).toMatchObject({status:'confirmation_required',editable:true});expect(failed.error).toContain('3:4');
    expect(calls.length).toBe(beforeCalls);expect(users.findById(owner.id).credits).toBe(credits);expect(jobsSnapshot()).toBe(jobs);
    store.setOptions(owner.id,action.id,{resolution:'4K'});
    const partial = await request('POST','/api/chat/image-actions/'+action.id+'/options',{ratio:'2:3'});
    expect(partial.status).toBe(200);expect(partial.body.action.configurationError).toContain('4K');
    const saved = await request('POST','/api/chat/image-actions/'+action.id+'/options',{resolution:'2K'});
    expect(saved.status,JSON.stringify(saved.body)).toBe(200);expect(saved.body.action.configurationError).toBe('');
    const confirmed = actionOf((await request('POST','/api/chat',{messages:[{role:'user',content:'确认'}],actionId:action.id})).body);
    expect(confirmed).toMatchObject({status:'submitted',mode:'generate',inputs:[]});
    expect(calls.length).toBe(beforeCalls+1);expect(calls.at(-1).url).toMatch(/\/api\/generate\/image2$/);
    expect(calls.at(-1).payload).toMatchObject({modelId:'restricted-gpt',ratio:'2:3',resolution:'2K',count:1});
    expect(calls.at(-1).payload.referenceImages).toBeUndefined();
  });
});
