import { describe, it, expect } from "vitest"
import {
  renderProtocolRequest,
  extractResponseContent,
  extractResponseError,
  parseSseChunk,
  deepPathGet,
} from "../services/protocol-template-engine.js"

describe("protocol-template-engine（sub2api 式）", () => {
  it("渲染 OpenAI 兼容请求：字段映射 + Bearer 鉴权", () => {
    const preset = {
      defaultBaseUrl: "https://up.example.com",
      authMode: "bearer",
      requestTemplate: {
        path: "/v1/chat/completions",
        body: {
          model: "$model",
          messages: "$messages",
          max_tokens: "$maxTokens",
          stream: "$stream",
          temperature: 0.7,
        },
      },
    }
    const req = renderProtocolRequest({
      preset,
      endpoint: "",
      apiKey: "sk-test",
      unified: { model: "m1", messages: [{ role: "user", content: "hi" }], maxTokens: 2048, stream: true },
    })
    expect(req.url).toBe("https://up.example.com/v1/chat/completions")
    expect(req.headers.Authorization).toBe("Bearer sk-test")
    expect(req.body.model).toBe("m1")
    expect(req.body.messages).toEqual([{ role: "user", content: "hi" }])
    expect(req.body.max_tokens).toBe(2048)
    expect(req.body.stream).toBe(true)
    expect(req.body.temperature).toBe(0.7)
  })

  it("x-api-key 鉴权 + 自定义路径 + 静态头", () => {
    const preset = {
      authMode: "x-api-key",
      requestTemplate: {
        path: "/generate",
        headers: { "X-Custom": "1" },
        body: { prompt: "$messages" },
      },
    }
    const req = renderProtocolRequest({ preset, endpoint: "https://img.example.com", apiKey: "k2", unified: { messages: "画一只猫" } })
    expect(req.url).toBe("https://img.example.com/generate")
    expect(req.headers["x-api-key"]).toBe("k2")
    expect(req.headers["X-Custom"]).toBe("1")
    expect(req.body).toEqual({ prompt: "画一只猫" })
  })

  it("query 鉴权模式把 key 放进 URL", () => {
    const preset = { authMode: "query", requestTemplate: { body: { q: "$model" } } }
    const req = renderProtocolRequest({ preset, endpoint: "https://a.com", apiKey: "k3", unified: { model: "x" } })
    expect(req.url).toContain("api_key=k3")
  })

  it("嵌套占位符与 $extra 透传", () => {
    const preset = {
      requestTemplate: {
        body: {
          input: { model: "$model", extra: "$extra.custom" },
          list: [1, "$model", "{{model}}-v2"],
        },
      },
    }
    const req = renderProtocolRequest({
      preset,
      endpoint: "https://e.com",
      apiKey: "k",
      unified: { model: "m9", extra: { custom: "deep" } },
    })
    expect(req.body.input).toEqual({ model: "m9", extra: "deep" })
    expect(req.body.list).toEqual([1, "m9", "m9-v2"])
  })

  it("endpoint 优先于 defaultBaseUrl；path 为完整 URL 时直接用", () => {
    const preset = { defaultBaseUrl: "https://def.com", requestTemplate: { path: "https://abs.example.com/v1/x" } }
    const req = renderProtocolRequest({ preset, endpoint: "", apiKey: "k", unified: {} })
    expect(req.url).toBe("https://abs.example.com/v1/x")
    const req2 = renderProtocolRequest({ preset, endpoint: "https://ep.com/", apiKey: "k", unified: {} })
    expect(req2.url).toBe("https://abs.example.com/v1/x")
  })

  it("响应提取：content.path / SSE contentPath / error.path", () => {
    const preset = {
      responseTemplate: {
        content: { path: "result.text" },
        sse: { contentPath: "out.0.text", doneMarker: "[DONE]" },
        error: { path: "err.msg" },
      },
    }
    expect(extractResponseContent({ preset, payload: { result: { text: "你好" } } })).toBe("你好")
    expect(parseSseChunk({ preset, line: "data: {\"out\":[{\"text\":\"流式\"}]}" }).content).toBe("流式")
    expect(parseSseChunk({ preset, line: "data: [DONE]" }).done).toBe(true)
    expect(extractResponseError({ preset, payload: { err: { msg: "boom" } } })).toBe("boom")
  })

  it("兜底 OpenAI 形态：choices.0.message.content", () => {
    const preset = {}
    expect(extractResponseContent({ preset, payload: { choices: [{ message: { content: "ok" } }] } })).toBe("ok")
  })

  it("请求体模板字符串高级用法 bodyTemplate", () => {
    const preset = {
      requestTemplate: {
        path: "/v1/completions",
        bodyTemplate: '{"prompt":"{{messages}}","max_tokens":{{maxTokens}}}',
      },
    }
    const req = renderProtocolRequest({ preset, endpoint: "https://t.com", apiKey: "k", unified: { messages: "hello", maxTokens: 99 } })
    expect(req.body).toEqual({ prompt: "hello", max_tokens: 99 })
  })

  it("deepPathGet 支持数组下标", () => {
    expect(deepPathGet({ a: [{ b: 1 }] }, "a.0.b")).toBe(1)
    expect(deepPathGet({ a: 1 }, "missing")).toBeUndefined()
  })
})