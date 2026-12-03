/**
 * 协议端口（请求路径）公共清单
 *
 * 端口是「供应商协议之上的一个字段」：供应商渠道用协议预设决定 body 字段映射与
 * 响应提取，模型级 requestPath 只替换 path（端口），不新开协议。
 */

import { defaultProtocolForCapability } from "./capability-protocol-defaults.js"

export const PATH_PRESETS = Object.freeze([
  { value: "/v1/chat/completions", label: "Chat Completions · 会话", method: "POST" },
  { value: "/v1/responses", label: "Responses API · 新版会话", method: "POST", response: { contentPath: "output.0.content.0.text", sseContentPath: "response.output_text.delta" } },
  { value: "/v1/messages", label: "Messages · Anthropic 协议", method: "POST", response: { contentPath: "content.0.text", sseContentPath: "delta.text" } },
  { value: "/v1/completions", label: "Completions · 文本补全", method: "POST", response: { contentPath: "choices.0.text", sseContentPath: "choices.0.text" } },
  { value: "/v1/images/generations", label: "Images · 图片生成", method: "POST", response: { contentPath: "data" } },
  { value: "/v1/images/edits", label: "Images · 图片编辑", method: "POST", response: { contentPath: "data" } },
  { value: "/v1/videos", label: "Videos · 视频生成", method: "POST", response: { contentPath: "data.0.url", sseContentPath: "data" } },
  { value: "/api/v3/contents/generations/tasks", label: "火山 Seedance · 视频任务", method: "POST" },
  { value: "/v1/embeddings", label: "Embeddings · 向量", method: "POST", response: { contentPath: "data" } },
  { value: "/v1/models", label: "Models · 模型列表", method: "GET" },
])

export function pathPreset(value) {
  const target = String(value || "").trim()
  return PATH_PRESETS.find(item => item.value === target) || null
}

export function pathPresetLabel(value) {
  return pathPreset(value)?.label || ""
}

/** 能力分类对应的建议端口（模型类型只决定端口，不决定整套协议） */
export function defaultPathForCapability(profileId) {
  return defaultProtocolForCapability(profileId).requestTemplate.path
}
