import { describe, it, expect } from "vitest"
import {
  TEMPLATE_REFS,
  valueKindOf,
  normalizeTemplate,
  parseValueLiteral,
  templateToRows,
  rowsToTemplates,
  validateTemplateRefs,
  estimateBillingProfile,
} from "../../shared/protocol-template-sync.js"

/* ═══════════ 闭环不变量 R3：compile(import(json)) === json ═══════════ */
describe("同步规则 · R3 往返稳定（compile ∘ import = identity）", () => {
  const cases = [
    { name: "默认结构（空 body）", req: { path: "/v1/chat/completions", body: {} } },
    { name: "单 $model 引用", req: { path: "/v1/chat/completions", body: { model: "$model" } } },
    { name: "多 $ 引用 + interp", req: { path: "/v1/chat/completions", body: { model: "$model", messages: "$messages", max_tokens: "$maxTokens", stream: "$stream", note: "{{ name }}-v2" } } },
    { name: "显式 stream:true 保留", req: { path: "/v1/chat/completions", body: { model: "$model", stream: true } } },
    { name: "静态字面量整数", req: { path: "/v1/chat/completions", body: { n: 1, temperature: 0.7 } } },
    { name: "静态字面量布尔/null", req: { path: "/v1/chat/completions", body: { stream: false, logprobs: null } } },
    { name: "静态对象字面量", req: { path: "/v1/chat/completions", body: { stream_options: { include_usage: true } } } },
    { name: "GET 方法 + 自定义路径", req: { path: "/v1/models", method: "GET", body: {} } },
    { name: "$extra 透传", req: { path: "/v1/x", body: { extra: "$extra.custom" } } },
    { name: "嵌套数组静态", req: { path: "/v1/x", body: { list: [1, 2, 3] } } },
    { name: "视频模板", req: { path: "/v1/videos", body: { model: "$model", prompt: "$prompt", duration: "$duration", aspectRatio: "$aspectRatio" } } },
  ]
  for (const { name, req } of cases) {
    it(`往返：${name}`, () => {
      const rows = templateToRows({ requestTemplate: req }, null)
      const compiled = rowsToTemplates(rows)
      expect(compiled.requestTemplate).toEqual(req)
    })
  }

  it("往返（含 responseTemplate）", () => {
    const req = { path: "/v1/videos", body: { model: "$model", prompt: "$prompt" } }
    const res = { content: { path: "data.result.text" }, sse: { contentPath: "data.chunk", doneMarker: "<END>" }, error: { path: "err.msg" } }
    const rows = templateToRows({ requestTemplate: req }, { responseTemplate: res })
    const compiled = rowsToTemplates(rows)
    expect(compiled.requestTemplate).toEqual(req)
    // responseTemplate 非默认值必须全保留
    expect(compiled.responseTemplate.content.path).toBe("data.result.text")
    expect(compiled.responseTemplate.sse.contentPath).toBe("data.chunk")
    expect(compiled.responseTemplate.sse.doneMarker).toBe("<END>")
    expect(compiled.responseTemplate.error.path).toBe("err.msg")
  })

  it("responseTemplate 默认值在导入不强制写出（往返等幂）", () => {
    const req = { path: "/v1/x", body: { model: "$model" } }
    const rows = templateToRows({ requestTemplate: req }, { responseTemplate: {} })
    const compiled = rowsToTemplates(rows)
    expect(compiled.responseTemplate).toEqual({})
    // 再走一轮仍是同一结果
    const rows2 = templateToRows({ requestTemplate: compiled.requestTemplate }, { responseTemplate: compiled.responseTemplate })
    expect(rowsToTemplates(rows2)).toEqual(compiled)
  })
})

/* ═══════════ 闭环幂等：rows → JSON → rows 幂等 ═══════════ */
describe("同步规则 · rows 幂等（editor 连续编辑不漂移）", () => {
  it("手工构造 rows 编译后再导入，语义等价（checkbox true 会显式化为 stream 行）", () => {
    const rows = {
      path: "/v1/chat/completions", method: "POST", stream: true,
      body: [
        { key: "model", kind: "ref", value: "$model" },
        { key: "messages", kind: "ref", value: "$messages" },
        { key: "max_tokens", kind: "ref", value: "$maxTokens" },
        { key: "n", kind: "static", value: "1" },
        { key: "note", kind: "interp", value: "{{ name }}-x" },
      ],
      resContentPath: "choices.0.message.content",
      sseContentPath: "choices.0.delta.content",
      sseDoneMarker: "[DONE]",
      errorPath: "error.message",
    }
    const { requestTemplate, responseTemplate } = rowsToTemplates(rows)
    // checkbox true → 注入 stream:true
    expect(requestTemplate.body.stream).toBe(true)
    const imported = templateToRows({ requestTemplate }, { responseTemplate })
    // 语义等价：checkbox 保持 true，stream 显式化为 body 行（值同为 true）
    expect(imported.stream).toBe(true)
    const streamRow = imported.body.find(row => row.key === "stream")
    expect(streamRow).toBeTruthy()
    expect(streamRow.value).toBe("true")
    // body 其他行逐一一致（按 key 匹配，忽略 stream 行）
    const byKey = Object.fromEntries(imported.body.map(row => [row.key, row]))
    expect(byKey.model).toEqual({ key: "model", kind: "ref", value: "$model" })
    expect(byKey.messages).toEqual({ key: "messages", kind: "ref", value: "$messages" })
    expect(byKey.max_tokens).toEqual({ key: "max_tokens", kind: "ref", value: "$maxTokens" })
    expect(byKey.n).toEqual({ key: "n", kind: "static", value: "1" })
    expect(byKey.note).toEqual({ key: "note", kind: "interp", value: "{{ name }}-x" })
  })

  it("空 key / 空 value 的行被跳过，不产生脏字段", () => {
    const rows = {
      path: "/v1/x", method: "POST", stream: false,
      body: [
        { key: "", kind: "ref", value: "$model" },
        { key: "model", kind: "ref", value: "   " },
        { key: "ok", kind: "ref", value: "$model" },
      ],
      resContentPath: "choices.0.message.content", sseContentPath: "choices.0.delta.content", sseDoneMarker: "[DONE]", errorPath: "error.message",
    }
    const { requestTemplate } = rowsToTemplates(rows)
    expect(requestTemplate.body).toEqual({ ok: "$model" })
  })

  it("静态行数字转数字、布尔转布尔、对象转对象（类型保留）", () => {
    const rows = {
      path: "/v1/x", method: "POST", stream: false,
      body: [
        { key: "n", kind: "static", value: "42" },
        { key: "flag", kind: "static", value: "true" },
        { key: "obj", kind: "static", value: '{"a":1}' },
      ],
      resContentPath: "choices.0.message.content", sseContentPath: "choices.0.delta.content", sseDoneMarker: "[DONE]", errorPath: "error.message",
    }
    const { requestTemplate } = rowsToTemplates(rows)
    expect(requestTemplate.body.n).toBe(42)
    expect(requestTemplate.body.flag).toBe(true)
    expect(requestTemplate.body.obj).toEqual({ a: 1 })
  })
})

/* ═══════════ 值类型判定 ═══════════ */
describe("同步规则 · 值类型判定", () => {
  it("valueKindOf", () => {
    expect(valueKindOf("$model")).toBe("ref")
    expect(valueKindOf("$extra.x.y")).toBe("ref")
    expect(valueKindOf("{{ model }}")).toBe("interp")
    expect(valueKindOf("hi")).toBe("static")
    expect(valueKindOf(42)).toBe("static")
    expect(valueKindOf(true)).toBe("static")
  })
  it("parseValueLiteral 保留类型与回退", () => {
    expect(parseValueLiteral("42")).toBe(42)
    expect(parseValueLiteral("true")).toBe(true)
    expect(parseValueLiteral("null")).toBe(null)
    expect(parseValueLiteral('{"a":1}')).toEqual({ a: 1 })
    expect(parseValueLiteral("hello")).toBe("hello")
    expect(parseValueLiteral("$model")).toBe("$model")
    expect(parseValueLiteral("{{ x }}")).toBe("{{ x }}")
    expect(parseValueLiteral("")).toBe("")
  })
  it("normalizeTemplate 拒非对象", () => {
    expect(normalizeTemplate(null, {})).toEqual({})
    expect(normalizeTemplate("x", {})).toEqual({})
    expect(normalizeTemplate([1], {})).toEqual({})
    expect(normalizeTemplate({ a: 1 })).toEqual({ a: 1 })
  })
})

/* ═══════════ 校验：引用白名单 ═══════════ */
describe("同步规则 · 引用白名单校验", () => {
  it("合法引用零告警", () => {
    const req = { body: { model: "$model", messages: "$messages", max_tokens: "$maxTokens", size: "$size", duration: "$duration", custom: "$extra.foo" } }
    expect(validateTemplateRefs(req)).toEqual([])
  })
  it("未知引用报错", () => {
    const req = { body: { a: "$model", b: "$unknowref", c: "$modelx" } }
    const problems = validateTemplateRefs(req)
    expect(problems.length).toBeGreaterThanOrEqual(2)
    expect(problems.some(p => p.ref === "$unknowref")).toBe(true)
  })
  it("$extra.xxx 通配合法", () => {
    expect(validateTemplateRefs({ body: { x: "$extra.xxx" } })).toEqual([])
  })
  it("TEMPLATE_REFS 白名单完整", () => {
    expect(TEMPLATE_REFS).toContain("model")
    expect(TEMPLATE_REFS).toContain("messages")
    expect(TEMPLATE_REFS).toContain("maxTokens")
    expect(TEMPLATE_REFS).toContain("extra.xxx")
  })
})

/* ═══════════ 计费维度推导（表达式同时适用于收费消耗） ═══════════ */
describe("同步规则 · 计费维度推导 estimateBillingProfile", () => {
  it("文本类：$messages/$model", () => {
    const p = estimateBillingProfile({ body: { model: "$model", messages: "$messages" } })
    expect(p.kind).toBe("text")
    expect(p.inputTokens).toBe(true)
    expect(p.imageBased).toBe(false)
    expect(p.videoBased).toBe(false)
  })
  it("图片类：$prompt + $size", () => {
    const p = estimateBillingProfile({ body: { prompt: "$prompt", size: "$size" } })
    expect(p.kind).toBe("image-with-text")
    expect(p.imageBased).toBe(true)
  })
  it("纯图片：$size 无 prompt", () => {
    const p = estimateBillingProfile({ body: { size: "$size" } })
    expect(p.kind).toBe("image")
    expect(p.imageBased).toBe(true)
  })
  it("视频类：$duration/$aspectRatio", () => {
    const p = estimateBillingProfile({ body: { duration: "$duration", aspectRatio: "$aspectRatio" } })
    expect(p.kind).toBe("video")
    expect(p.videoBased).toBe(true)
  })
  it("空模板 → text 且无任何计费维度", () => {
    const p = estimateBillingProfile({ body: {} })
    expect(p.kind).toBe("text")
    expect(p.inputTokens).toBe(false)
    expect(p.imageBased).toBe(false)
    expect(p.videoBased).toBe(false)
  })
  it("混合：messages + resolution 同时计费", () => {
    const p = estimateBillingProfile({ body: { messages: "$messages", resolution: "$resolution" } })
    expect(p.kind).toBe("image-with-text")
    expect(p.inputTokens).toBe(true)
    expect(p.imageBased).toBe(true)
  })
})