import { describe, expect, it } from "vitest"
import {
  CAPABILITY_PROTOCOL_DEFAULTS,
  defaultProtocolForCapability,
  isEmptyRequestTemplate,
  isCapabilityDefaultTemplate,
} from "../../shared/capability-protocol-defaults.js"
import { rowsToTemplates, templateToRows, validateTemplateRefs } from "../../shared/protocol-template-sync.js"

describe("capability protocol defaults", () => {
  it("maps each capability family to a matching endpoint and body", () => {
    const image = defaultProtocolForCapability("image-generation")
    expect(image.requestTemplate.path).toBe("/v1/images/generations")
    expect(image.requestTemplate.body).toMatchObject({ model: "$model", prompt: "$prompt", size: "$size" })
    expect(image.responseTemplate.content.path).toBe("data")

    const video = defaultProtocolForCapability("video-generation")
    expect(video.requestTemplate.path).toBe("/v1/videos")
    expect(video.requestTemplate.body).toMatchObject({ aspect_ratio: "$aspectRatio", duration: "$duration" })

    const text = defaultProtocolForCapability("text-generation")
    expect(text.requestTemplate.path).toBe("/v1/chat/completions")
    expect(text.requestTemplate.body.messages).toBe("$messages")
    expect(text.responseTemplate.content.path).toBe("choices.0.message.content")

    const segmentation = defaultProtocolForCapability("segmentation")
    expect(segmentation.requestTemplate.path).toBe("/v1/images/edits")
  })

  it("falls back to the chat protocol for an unknown capability", () => {
    const fallback = defaultProtocolForCapability("not-a-profile")
    expect(fallback.requestTemplate.path).toBe("/v1/chat/completions")
    expect(fallback.label).toBe(CAPABILITY_PROTOCOL_DEFAULTS["text-generation"].label)
  })

  it("keeps every default free of unknown template refs", () => {
    for (const [profileId] of Object.entries(CAPABILITY_PROTOCOL_DEFAULTS)) {
      const { requestTemplate } = defaultProtocolForCapability(profileId)
      expect(validateTemplateRefs(requestTemplate)).toEqual([])
    }
  })

  it("round-trips defaults through the visual rows projection", () => {
    for (const profileId of Object.keys(CAPABILITY_PROTOCOL_DEFAULTS)) {
      const { requestTemplate, responseTemplate } = defaultProtocolForCapability(profileId)
      const rows = templateToRows(requestTemplate, responseTemplate)
      const compiled = rowsToTemplates(rows)
      expect(compiled.requestTemplate.path).toBe(requestTemplate.path)
      expect(compiled.requestTemplate.body).toEqual(requestTemplate.body)
      expect(templateToRows(compiled.requestTemplate, compiled.responseTemplate)).toEqual(rows)
    }
  })

  it("only treats empty or untouched templates as replaceable", () => {
    expect(isEmptyRequestTemplate(null)).toBe(true)
    expect(isEmptyRequestTemplate({})).toBe(true)
    expect(isEmptyRequestTemplate({ body: {} })).toBe(true)
    expect(isEmptyRequestTemplate({ path: "/v1/chat/completions" })).toBe(false)

    const image = defaultProtocolForCapability("image-generation").requestTemplate
    expect(isCapabilityDefaultTemplate(image, "image-generation")).toBe(true)
    expect(isCapabilityDefaultTemplate({ ...image, path: "/v1/images/edits" }, "image-generation")).toBe(false)
    expect(isCapabilityDefaultTemplate({ path: "/custom", body: { model: "$model" } }, "image-generation")).toBe(false)
  })
})
