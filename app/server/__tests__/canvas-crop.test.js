import { describe, expect, it } from "vitest"
import {
  CANVAS_CROP_MAX_AREA,
  CANVAS_CROP_MAX_DIMENSION,
  normalizeCanvasCropRect,
} from "../utils/canvas-crop.js"

describe("canvas crop limits", () => {
  it("normalizes valid integer crop coordinates", () => {
    expect(normalizeCanvasCropRect({ x: "1.4", y: "2.6", width: "120.2", height: "80.8" })).toEqual({
      ok: true,
      rect: { x: 1, y: 3, width: 120, height: 81 },
    })
  })

  it("rejects invalid and negative crop coordinates", () => {
    expect(normalizeCanvasCropRect({ x: 0, y: 0, width: 0, height: 12 }).ok).toBe(false)
    expect(normalizeCanvasCropRect({ x: -1, y: 0, width: 12, height: 12 }).ok).toBe(false)
    expect(normalizeCanvasCropRect({ x: "nope", y: 0, width: 12, height: 12 }).code).toBe("invalid")
  })

  it("rejects oversized dimensions and areas", () => {
    expect(normalizeCanvasCropRect({ x: 0, y: 0, width: CANVAS_CROP_MAX_DIMENSION + 1, height: 1 }).code).toBe("limit")
    expect(normalizeCanvasCropRect({ x: 0, y: 0, width: 8192, height: Math.ceil(CANVAS_CROP_MAX_AREA / 8192) + 1 }).code).toBe("limit")
  })
})
