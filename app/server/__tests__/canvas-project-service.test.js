import { describe, expect, it } from "vitest"
import {
  collectCanvasProjectAssetIds,
  createCanvasProjectService,
  normalizeCanvasProjectDocument,
} from "../services/canvas-project-service.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

describe("canvas media edit history assets", () => {
  it("keeps the replaced media asset referenced by edit history", () => {
    const document = normalizeCanvasProjectDocument({
      nodes: [{
        id: "media-1",
        kind: "media",
        mediaType: "image",
        assetId: "asset-current",
        _aiEdit: {
          previous: {
            imageId: "asset-previous",
            originalUrl: "/api/canvas/images/asset-previous",
          },
          history: [{
            originalUrl: "/api/canvas/images/asset-history",
          }],
        },
      }],
    })
    expect(collectCanvasProjectAssetIds(document)).toEqual([
      "asset-current",
      "asset-previous",
      "asset-history",
    ])
  })
})

describe("canvas project persistence", () => {
  it("writes revisions and rejects stale saves", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-project-service-"))
    try {
      const service = createCanvasProjectService({ dataDir })
      const created = await service.create("user-1", {
        name: "测试项目",
        document: { nodes: [{ id: "prompt-1", kind: "prompt" }] },
      })
      const saved = await service.save("user-1", created.id, {
        revision: created.revision,
        document: {
          nodes: [{ id: "prompt-1", kind: "prompt", promptText: "更新" }],
          links: [{ from: "prompt-1", to: "blank-1", kind: "result-output", role: "result_output" }],
        },
      })
      expect(saved.project.revision).toBe(created.revision + 1)
      expect((await service.get("user-1", created.id)).document.links[0].role).toBe("result_output")
      await expect(service.save("user-1", created.id, {
        revision: created.revision,
        document: { nodes: [] },
      })).rejects.toMatchObject({ code: "REVISION_CONFLICT" })
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
