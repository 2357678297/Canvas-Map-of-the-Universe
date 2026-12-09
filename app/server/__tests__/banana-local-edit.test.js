import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { isOpenAiImageEditRoute, isVelApiBananaEditRoute, requestAiEditCandidates } from "../image-gen.js";
import { compositeLocalEdit } from "../utils/ai-edit-mask.js";

const upstream = { endpoint:"https://api.velapi.cc", model:"Nano-Banana-pro", providerId:"velapi-pro", protocol:"velapi-images", presetId:"velapi-images", adapterId:"qwen-image-layered", apiKey:"fixture-key", requestPath:"/v1/images/edits", requestTemplate:{path:"/v1/images/edits"} };
const image = async color => (await sharp({create:{width:4,height:4,channels:4,background:color}}).png().toBuffer()).toString("base64");
afterEach(()=>vi.restoreAllMocks());

describe("VelAPI Banana 局部编辑兼容", () => {
  it("该供应商 Banana 走图生图对话，其他供应商和 GPT 图片协议保持独立", () => {
    expect(isVelApiBananaEditRoute(upstream)).toBe(true);expect(isOpenAiImageEditRoute(upstream)).toBe(false);
    expect(isOpenAiImageEditRoute({...upstream,endpoint:"https://other.test"})).toBe(true);
    expect(isOpenAiImageEditRoute({...upstream,model:"gpt-image-2.5-c"})).toBe(true);
    expect(isVelApiBananaEditRoute({...upstream,protocol:'openai-images'})).toBe(false);
    expect(isOpenAiImageEditRoute({...upstream,protocol:'openai-images'})).toBe(true);
  });

  it("实际序列化模型、原图、遮罩参考和尺寸，并记录后台要求的 requestMeta", async () => {
    const source=await image("#777"),mask=await image("#fff"),attempts=[];
    const request=vi.spyOn(globalThis,"fetch").mockImplementation(async(url,init)=>{
      expect(url).toBe("https://api.velapi.cc/v1/chat/completions");expect(init.headers.Authorization).toBe("Bearer fixture-key");
      const body=JSON.parse(init.body);expect(body.model).toBe("Nano-Banana-pro");expect(body.stream).toBe(false);
      expect(body.messages[0].content.filter(x=>x.type==="image_url").map(x=>x.image_url.url)).toEqual(["data:image/png;base64,"+source,"data:image/png;base64,"+mask]);
      expect(body.messages[0].content[0].text).toContain("白色为修改区域");
      return new Response(JSON.stringify({data:[{url:"https://fixture.test/result.png"}]}),{status:200});
    });
    const result=await requestAiEditCandidates({upstreams:[upstream],maskUpstreams:[upstream],refImages:[{base64:source,mime:"image/png"}],mask:{base64:mask,mime:"image/png"},prompt:"把选区改成水果油",size:"1K",ratio:"1:1",onAttempt:x=>attempts.push(x)});
    expect(result.error?.message).toBeUndefined();expect(result).toMatchObject({url:"https://fixture.test/result.png",strategy:"velapi-banana-local"});expect(request).toHaveBeenCalledTimes(1);
    expect(attempts.at(-1).requestMeta).toMatchObject({providerModelId:"Nano-Banana-pro",protocol:"velapi-images",requestPath:"/v1/chat/completions",size:"1024x1024",referenceImageCount:2});
  });

  it("4K SKU 和模型级自定义路径、鉴权继续生效", async () => {
    vi.spyOn(globalThis,"fetch").mockImplementation(async(url,init)=>{
      expect(url).toBe("https://api.velapi.cc/custom/image-edit");expect(init.headers["X-Key"]).toBe("fixture-key");
      expect(JSON.parse(init.body).model).toBe("Nano-Banana-pro");return new Response('{"data":[{"url":"https://fixture.test/result.png"}]}');
    });
    const result=await requestAiEditCandidates({upstreams:[{...upstream,requestPath:"/custom/image-edit",requestTemplate:{auth:{mode:"x-api-key",header:"X-Key"}}}],refImages:[{base64:await image("#777"),mime:"image/png"}],prompt:"edit",size:"4K"});
    expect(result.error).toBeNull();expect(result.strategy).toBe("velapi-banana-edit");
  });

  it("供应商错误不重复生成，后台保留实际模型、接口与错误代码", async () => {
    const request=vi.spyOn(globalThis,"fetch").mockResolvedValue(new Response('{"error":{"message":"fixture denied"}}',{status:403})),attempts=[];
    const result=await requestAiEditCandidates({upstreams:[upstream],refImages:[{base64:await image("#777"),mime:"image/png"}],prompt:"edit",size:"1K",onAttempt:x=>attempts.push(x)});
    expect(request).toHaveBeenCalledTimes(1);expect(result.error.code).toBe("UPSTREAM_HTTP_403");
    expect(attempts.at(-1).requestMeta).toMatchObject({providerModelId:"Nano-Banana-pro",requestPath:"/v1/chat/completions"});
  });

  it("合成严格保留黑色区域，白色取生成图，灰色保留柔化边缘", async () => {
    const source=await image("#000"),generated=await image("#fff");
    const mask=Buffer.from([0,255,128,0,0,255,128,0,0,255,128,0,0,255,128,0]);
    const maskB64=(await sharp(mask,{raw:{width:4,height:4,channels:1}}).png().toBuffer()).toString("base64");
    const result=await compositeLocalEdit(source,generated,maskB64);
    const pixels=await sharp(Buffer.from(result.base64,"base64")).ensureAlpha().raw().toBuffer();
    expect([...pixels.subarray(0,16)]).toEqual([0,0,0,255,255,255,255,255,128,128,128,255,0,0,0,255]);
    expect(result).toMatchObject({width:4,height:4,mime:"image/png"});
  });

  it("输出遵循指定尺寸，保持未选区像素，损坏的结果不会被当成成功", async () => {
    const result=await compositeLocalEdit(await image("#000"),await image("#fff"),await image("#000"),{width:8,height:6});
    expect(result).toMatchObject({width:8,height:6});
    expect((await sharp(Buffer.from(result.base64,"base64")).stats()).channels[0].max).toBe(0);
    await expect(compositeLocalEdit(await image("#000"),Buffer.from("bad").toString("base64"),await image("#fff"))).rejects.toThrow();
  });
});
