import { describe, expect, it, vi } from "vitest"
import { useAdminResourceWorkspace } from "../../src/composables/admin/useAdminResourceWorkspace.js"

function createStore() {
  const api = { request: vi.fn(async () => ({ workspace: {} })) }
  return { api, store: useAdminResourceWorkspace({ api }) }
}

describe("supplier flow model pool", () => {
  it("accumulates pushed models across channels instead of replacing the pool", async () => {
    const { api, store } = createStore()
    store.discovery.value = { channelId: "velapi", candidates: { models: [] } }
    await store.importDiscoveredModels([{ id: "Nano-Banana-2", channelId: "velapi", selectionId: "velapi:Nano-Banana-2" }])
    store.discovery.value = { channelId: "happy-horse-1.1", candidates: { models: [] } }
    await store.importDiscoveredModels([{ id: "grok-imagine-video", channelId: "happy-horse-1.1", selectionId: "happy-horse-1.1:grok-imagine-video" }])

    expect(store.flowModels.value.map(model => model.id).sort()).toEqual(["Nano-Banana-2", "grok-imagine-video"])
    expect(store.flowChannelId.value).toBe("happy-horse-1.1")
    expect(store.notice.value?.ok).toBe(true)
    expect(api.request).not.toHaveBeenCalled()
  })

  it("re-pushing the same upstream model refreshes it and resets confirmation", async () => {
    const { store } = createStore()
    store.discovery.value = { channelId: "velapi", candidates: { models: [] } }
    await store.importDiscoveredModels([{ id: "Nano-Banana-2", channelId: "velapi", capabilityProfileId: "image-generation" }])
    store.flowModels.value = store.flowModels.value.map(model => ({ ...model, capabilityConfirmed: true, label: "已确认" }))
    store.flowConfirmed.value = ["velapi:Nano-Banana-2"]
    await store.importDiscoveredModels([{ id: "Nano-Banana-2", channelId: "velapi", capabilityProfileId: "video-generation" }])

    expect(store.flowModels.value).toHaveLength(1)
    expect(store.flowModels.value[0].capabilityProfileId).toBe("video-generation")
    expect(store.flowModels.value[0].capabilityConfirmed).toBe(false)
  })

  it("rejects an empty selection", async () => {
    const { store } = createStore()
    await expect(store.importDiscoveredModels([])).rejects.toThrow(/至少选择一个上游模型/)
  })
})
