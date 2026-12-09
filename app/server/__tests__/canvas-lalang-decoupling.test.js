import { afterEach, describe, expect, it } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createRequire } from "node:module"
import { createCollection } from "../crypto/store.js"
import { hashPassword } from "../crypto/password.js"
import { createChatImageActionStore } from "../services/chat-image-actions.js"
import { recoverPersistedChatGenerations } from "../../src/utils/chatGenerationRecovery.js"
import app from "../server.js"

const require = createRequire(import.meta.url)
const http = require("node:http")

function request(method, route, { body, token } = {}) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const req = http.request({
        hostname: "127.0.0.1",
        port: server.address().port,
        path: route,
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      }, response => {
        let data = ""
        response.on("data", chunk => { data += chunk })
        response.on("end", () => {
          server.close()
          try { resolve({ status: response.statusCode, body: JSON.parse(data) }) }
          catch { resolve({ status: response.statusCode, body: data }) }
        })
      })
      req.on("error", error => { server.close(); reject(error) })
      if (body !== undefined) req.write(JSON.stringify(body))
      req.end()
    })
  })
}

describe("canvas and Lalang decoupling", () => {
  it("rejects legacy canvas action and fusion workspace writes", async () => {
    fs.writeFileSync(path.join(process.env.DATA_DIR, "maintenance.json"), JSON.stringify({ enabled: false }), "utf8")
    const email = `decouple-${Date.now()}@walangx.test`
    const password = "decouple-password-123!"
    const user = createCollection("users").insert({
      email,
      passwordHash: await hashPassword(password),
      name: "Decoupling Test",
      roles: ["user"],
      emailVerified: true,
      credits: 100,
      createdAt: new Date().toISOString(),
    }, { encryptFields: ["email"] })
    const login = await request("POST", "/auth/login", { body: { email, password } })
    expect(login.status).toBe(200)
    const token = login.body.accessToken
    for (const [method, route, body] of [
      ["POST", "/api/chat/canvas-suggestion", { projectId: "p" }],
      ["POST", "/api/chat/canvas-actions/draft", { projectId: "p", type: "prompt" }],
      ["PATCH", "/api/chat/canvas-actions/action-1", { sourceNodeIds: ["node-1"] }],
      ["POST", "/api/chat/canvas-actions/action-1/confirm", { submit: true }],
      ["POST", "/api/chat/canvas-actions/action-1/cancel", {}],
      ["POST", "/api/chat/image-actions/action-1/workspace", { projectId: "p", frameId: "f", operationNodeId: "n" }],
    ]) {
      const response = await request(method, route, { token, body })
      expect(response.status, `${method} ${route}`).toBe(410)
      expect(response.body.code).toBe("CANVAS_LALANG_LINK_DISABLED")
    }
    expect(user.id).toBeTruthy()
  })

  it("keeps chat image action assets but drops node provenance", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "walangx-decouple-action-"))
    const store = createChatImageActionStore(dataDir, {
      resolveAssetImage: (_userId, { assetId }) => ({ ok: true, assetId, url: `/api/canvas/images/${assetId}`, previewUrl: `/api/canvas/images/${assetId}`, originalUrl: `/api/canvas/images/${assetId}`, mimeType: "image/png", bytes: 128 }),
    })
    const action = store.saveDraft("user-1", {
      message: "把图一的背景改成白色",
      images: [{ assetId: "asset-1", url: "/api/canvas/images/asset-1", sourceNodeId: "canvas-node-1", name: "product.png" }],
    })
    expect(action.images[0].assetId).toBe("asset-1")
    expect(action.images[0].sourceNodeId).toBeUndefined()
    const preview = store.get("user-1")
    expect(preview.images[0].sourceNodeId).toBeUndefined()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  it("detaches old canvas generations instead of restoring canvas cards", () => {
    const oldCanvasMessage = {
      id: "assistant-1",
      role: "assistant",
      c: "已确认，正在生成",
      canvasAction: { id: "canvas-action-1", status: "confirmation_required" },
      generation: { source: "chat-image-action", status: "running", taskIds: ["task-1"], cardIds: ["canvas-card-1"], sourceNodeIds: ["canvas-node-1"] },
    }
    const oldActionOnlyMessage = { id: "assistant-2", role: "assistant", c: "旧动作", canvasAction: { id: "canvas-action-2" } }
    const result = recoverPersistedChatGenerations([oldCanvasMessage, oldActionOnlyMessage], {
      pendingTasks: [],
      availableCardIds: [],
    })
    expect(result.messages[0].generation).toBeNull()
    expect(result.messages[0].c).toContain("已停止等待")
    expect(result.messages[0].canvasAction).toBeNull()
    expect(result.messages[1].canvasAction).toBeNull()
  })
})
