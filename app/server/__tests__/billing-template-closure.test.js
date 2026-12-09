import { describe, it, expect } from "vitest"
import {
  estimateBillingFromTemplate,
  renderProtocolRequest,
  parseSseChunk,
  extractResponseContent,
  extractResponseError,
} from "../services/protocol-template-engine.js"

/* ═══════════ 计费：表达式同时适用于收费消耗 ═══════════ */
describe("计费闭环 · estimateBillingFromTemplate（模板驱动收费）", () => {
  const mkPreset = requestTemplate => ({ requestTemplate })

  it("文本模板：输入 tokens 按 messages 估算、输出按 maxTokens 封顶", () => {
    const preset = mkPreset({ path: "/v1/chat/completions", body: { model: "$model", messages: "$messages", max_tokens: "$maxTokens" } })
    const usage = estimateBillingFromTemplate({
      preset,
      unified: {
        model: "gpt-x",
        messages: [{ role: "user", content: "你好" }, { role: "assistant", content: "世界" }],
        maxTokens: 2048,
      },
      replyLength: 300,
    })
    expect(usage.templateDriven).toBe(true)
    expect(usage.inputTokens).toBeGreaterThan(0)
    expect(usage.outputTokens).toBe(2048) // maxTokens 封顶
    expect(usage.imageCount).toBe(0)
    expect(usage.videoSeconds).toBe(0)
  })

  it("文本模板无 maxTokens 引用：输出按 replyLength 估算", () => {
    const preset = mkPreset({ body: { model: "$model", messages: "$messages" } })
    const usage = estimateBillingFromTemplate({ preset, unified: { messages: [{ role: "user", content: "hi" }] }, replyLength: 99 })
    expect(usage.outputTokens).toBe(33) // 99/3
  })

  it("图片模板（$prompt+$size）：至少 1 张图", () => {
    const preset = mkPreset({ body: { model: "$model", prompt: "$prompt", size: "$size" } })
    const usage = estimateBillingFromTemplate({ preset, unified: { prompt: "一只猫", size: "1024x1024" } })
    expect(usage.imageCount).toBeGreaterThanOrEqual(1)
    expect(usage.videoSeconds).toBe(0)
  })

  it("视频模板（$duration）：按秒计费", () => {
    const preset = mkPreset({ body: { model: "$model", prompt: "$prompt", duration: "$duration" } })
    const usage = estimateBillingFromTemplate({ preset, unified: { prompt: "落日", duration: 5 } })
    expect(usage.videoSeconds).toBeGreaterThanOrEqual(1)
    expect(usage.imageCount).toBe(0)
  })

  it("消息中含图片附件：imageCount 累计", () => {
    const preset = mkPreset({ body: { model: "$model", messages: "$messages" } })
    const usage = estimateBillingFromTemplate({
      preset,
      unified: { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "x" } }] }] },
    })
    expect(usage.imageCount).toBe(1)
  })

  it("消息中含视频媒体：videoSeconds 累计", () => {
    const preset = mkPreset({ body: { model: "$model", messages: "$messages" } })
    const usage = estimateBillingFromTemplate({
      preset,
      unified: { messages: [{ role: "user", content: "v", media: { kind: "video", duration: 3 } }] },
    })
    expect(usage.videoSeconds).toBe(3)
  })

  it("与 upstream usage 合并后仍兼容（inputTokens 覆盖）", () => {
    const preset = mkPreset({ body: { model: "$model", messages: "$messages" } })
    const estimated = estimateBillingFromTemplate({ preset, unified: { messages: [] } })
    const merged = { ...estimated, inputTokens: 100, outputTokens: 50 } // 上游真实 usage 到达
    expect(merged.inputTokens).toBe(100)
    expect(merged.outputTokens).toBe(50)
  })
})

/* ═══════════ 渲染闭环：模板 → 请求体 ═══════════ */
describe("渲染闭环 · renderProtocolRequest", () => {
  it("OpenAI 默认模板渲染（含 stream_options）", () => {
    const preset = {
      defaultBaseUrl: "https://api.openai.com",
      requestTemplate: { path: "/v1/chat/completions", body: { model: "$model", messages: "$messages", max_tokens: "$maxTokens", stream: "$stream" } },
    }
    const req = renderProtocolRequest({ preset, endpoint: "", apiKey: "sk-1", unified: { model: "m", messages: [{ role: "user", content: "hi" }], maxTokens: 100, stream: true } })
    expect(req.url).toBe("https://api.openai.com/v1/chat/completions")
    expect(req.headers.Authorization).toBe("Bearer sk-1")
    expect(req.body.model).toBe("m")
    expect(req.body.messages[0].content).toBe("hi")
    expect(req.body.max_tokens).toBe(100)
    expect(req.body.stream).toBe(true)
  })
  it("GET + query 鉴权", () => {
    const preset = { authMode: "query", requestTemplate: { path: "/v1/status", method: "GET", body: {} } }
    const req = renderProtocolRequest({ preset, endpoint: "https://e.com", apiKey: "k", unified: {} })
    expect(req.method).toBe("GET")
    expect(req.url).toContain("api_key=k")
  })
  it("多候选共享模板：同模板不同 endpoint 各自渲染", () => {
    const preset = { requestTemplate: { path: "/v1/chat/completions", body: { model: "$model", messages: "$messages" } } }
    const a = renderProtocolRequest({ preset, endpoint: "https://a.com", apiKey: "k1", unified: { model: "m1", messages: [] } })
    const b = renderProtocolRequest({ preset, endpoint: "https://b.com", apiKey: "k2", unified: { model: "m1", messages: [] } })
    expect(a.url).toBe("https://a.com/v1/chat/completions")
    expect(b.url).toBe("https://b.com/v1/chat/completions")
  })
})

/* ═══════════ 响应闭环 ═══════════ */
describe("响应闭环 · extract/parse", () => {
  it("自定义 content.path 提取", () => {
    const preset = { responseTemplate: { content: { path: "result.text" } } }
    expect(extractResponseContent({ preset, payload: { result: { text: "挺好" } } })).toBe("挺好")
  })
  it("SSE 自定义 contentPath + doneMarker", () => {
    const preset = { responseTemplate: { sse: { contentPath: "out.0.text", doneMarker: "END" } } }
    expect(parseSseChunk({ preset, line: 'data: {"out":[{"text":"流"}]}' }).content).toBe("流")
    expect(parseSseChunk({ preset, line: "data: END" }).done).toBe(true)
  })
  it("自定义 error.path", () => {
    const preset = { responseTemplate: { error: { path: "err.msg" } } }
    expect(extractResponseError({ preset, payload: { err: { msg: "boom" } } })).toBe("boom")
  })
  it("无模板兜底 OpenAI", () => {
    expect(extractResponseContent({ preset: {}, payload: { choices: [{ message: { content: "ok" } }] } })).toBe("ok")
    expect(extractResponseError({ preset: {}, payload: { error: { message: "bad" } } })).toBe("bad")
  })
})