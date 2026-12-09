import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import { requestAiEditCandidates, requestNanoBanana2EditCandidates } from "../image-gen.js";

const source = Buffer.from("original-image-bytes");
const maskBytes = Buffer.from("original-mask-bytes");
const refs = [{ base64: source.toString("base64"), mime: "image/png", name: "source.png" }];
const mask = { base64: maskBytes.toString("base64"), mime: "image/png", name: "mask.png" };
let server, endpoint, requests, respond;
const channel = (extra = {}) => ({ providerId: "model:velapi-Nano-Banana-pro", endpoint,
  model: "Nano-Banana-pro", apiKey: "fixture-key", protocol: "openai-images", presetId: "openai-images",
  adapterId: "qwen-image-layered", requestPath: "/v1/images/edits",
  requestTemplate: { path: "/v1/images/edits", body: { model: "$model", prompt: "$prompt", size: "$size", n: 1 } }, ...extra });
const edit = (upstreams, extra = {}) => requestAiEditCandidates({ modelId: "Nano-Banana-pro", upstreams,
  prompt: "只修改选区", ratio: "1:1", size: "1K", refImages: refs, mask, ...extra });
function fields(request) {
  return request.body.toString("utf8");
}
function expectFiles(request, withMask = true) {
  expect(request.headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
  const boundary = request.headers["content-type"].split("boundary=")[1];
  expect(request.body.includes(Buffer.from("--" + boundary))).toBe(true);
  expect(request.body.includes(source)).toBe(true);
  expect(fields(request)).toContain('name="image[]"; filename="source.png"');
  if (withMask) {
    expect(request.body.includes(maskBytes)).toBe(true);
    expect(fields(request)).toContain('name="mask"; filename="mask.png"');
  } else expect(fields(request)).not.toContain('name="mask"');
}
describe("局部编辑真实 HTTP 协议", () => {
  beforeAll(async () => {
    server = http.createServer(async (req, res) => {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const request = { path: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks) };
      requests.push(request); respond(request, res);
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    endpoint = "http://127.0.0.1:" + server.address().port;
  });
  beforeEach(() => { requests = []; respond = (_req, res) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ data: [{ url: "https://fixture.test/result.png" }] })); }; });
  afterAll(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });

  it("历史 qwen adapter 不覆盖图片编辑协议，原图、遮罩、模型和 1K 一同发送", async () => {
    const attempts = [], upstream = channel();
    const result = await edit([upstream], { maskUpstreams: [upstream], onAttempt: value => attempts.push(value) });
    expect(result).toMatchObject({ url: "https://fixture.test/result.png", strategy: "openai-mask" });
    expect(requests).toHaveLength(1); expect(requests[0].path).toBe("/v1/images/edits"); expectFiles(requests[0]);
    expect(requests[0].headers.authorization).toBe("Bearer fixture-key");
    expect(fields(requests[0])).toContain('\r\n\r\nNano-Banana-pro\r\n');
    expect(fields(requests[0])).toContain('\r\n\r\n1024x1024\r\n');
    expect(attempts.at(-1)).toMatchObject({ status: "success", protocol: "openai-images", requestPath: "/v1/images/edits", size: "1024x1024", count: 1, referenceImageCount: 1 });
  });

  it("模型端口覆盖、方法、鉴权和字段映射生效；Endpoint 的 /v1 不重复", async () => {
    const result = await edit([channel({ endpoint: endpoint + "/v1", requestPath: "/v1/custom/$model/edit",
      requestTemplate: { path: "/ignored", method: "PUT", auth: { mode: "x-api-key", header: "X-Image-Key" },
        headers: { "Content-Type": "application/json", "X-Fixture": "yes" }, body: { model: "$model", size: "$size", aspect_ratio: "$ratio", image_size: "$resolution", image: "ignore", mask: "ignore", n: 8 } } })], { ratio: "3:4", size: "4K" });
    expect(result.error).toBeNull(); expect(requests[0]).toMatchObject({ path: "/v1/custom/Nano-Banana-pro/edit", method: "PUT" });
    expectFiles(requests[0]); expect(requests[0].headers["x-image-key"]).toBe("fixture-key");
    expect(requests[0].headers.authorization).toBeUndefined(); expect(requests[0].headers["x-fixture"]).toBe("yes");
    expect(fields(requests[0])).toContain('\r\n\r\n3072x4096\r\n');
    expect(fields(requests[0])).toContain('name="aspect_ratio"\r\n\r\n3:4\r\n');
    expect(fields(requests[0])).toContain('name="image_size"\r\n\r\n4K\r\n');
    expect(fields(requests[0])).toContain('name="n"\r\n\r\n1\r\n');
  });

  it("默认 generations 路径转换为 edits；无鉴权渠道和无遮罩编辑可用", async () => {
    const result = await edit([channel({ endpoint: endpoint + "/v1", requestPath: "", apiKey: "", authMode: "none", requestTemplate: { path: "/v1/images/generations" } })], { mask: null });
    expect(result.strategy).toBe("openai-edit"); expect(requests[0].path).toBe("/v1/images/edits");
    expectFiles(requests[0], false); expect(requests[0].headers.authorization).toBeUndefined();
  });

  it("按自定义响应路径提取结果，也支持 OpenAI b64_json", async () => {
    respond = (_req, res) => res.end(JSON.stringify({ output: { images: [{ url: "https://fixture.test/custom.png" }] } }));
    expect((await edit([channel({ responseTemplate: { content: { path: "output.images" } } })])).url).toBe("https://fixture.test/custom.png");
    respond = (_req, res) => res.end(JSON.stringify({ data: [{ b64_json: "aW1hZ2U=" }] }));
    expect((await edit([channel()])).url).toBe("data:image/png;base64,aW1hZ2U=");
  });

  it("404 保留错误与路径，不再对同渠道请求 Banana generate 接口", async () => {
    respond = (_req, res) => { res.statusCode = 404; res.end(JSON.stringify({ failure: { message: "fixture route missing" } })); };
    const attempts = [], result = await edit([channel({ responseTemplate: { error: { path: "failure.message" } } })], { onAttempt: value => attempts.push(value) });
    expect(result.error).toMatchObject({ code: "UPSTREAM_HTTP_404", message: "fixture route missing" });
    expect(requests).toHaveLength(1); expect(attempts.at(-1)).toMatchObject({ status: "failed", requestPath: "/v1/images/edits", errorCode: "UPSTREAM_HTTP_404" });
  });

  it("切换下一图片编辑渠道仍携带原图和遮罩", async () => {
    respond = (req, res) => { if (req.path === "/v1/broken/images/edits") { res.statusCode = 404; res.end('{}'); } else res.end(JSON.stringify({ data: [{ url: "https://fixture.test/failover.png" }] })); };
    const result = await edit([channel({ requestPath: "/v1/broken/images/edits" }), channel({ providerId: "second" })]);
    expect(result.url).toBe("https://fixture.test/failover.png"); expect(requests).toHaveLength(2); requests.forEach(req => expectFiles(req));
    expect(requests.map(req => req.path)).toEqual(["/v1/broken/images/edits", "/v1/images/edits"]);
  });

  it("URL 原图按原始字节下载，无遮罩旧候选入口也遵循渠道协议", async () => {
    respond = (req, res) => { if (req.path === "/source.png") { res.setHeader("Content-Type", "image/png"); res.end(source); } else res.end(JSON.stringify({ data: [{ url: "https://fixture.test/url-edit.png" }] })); };
    const result = await requestNanoBanana2EditCandidates({ modelId: "Nano-Banana-pro", upstreams: [channel()], prompt: "edit", refImages: [{ url: endpoint + "/source.png", name: "source.png" }], size: "1K" });
    expect(result.url).toBe("https://fixture.test/url-edit.png"); expect(requests[0].method).toBe("GET"); expectFiles(requests[1], false);
  });
});
