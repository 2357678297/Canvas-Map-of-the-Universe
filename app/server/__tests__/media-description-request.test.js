import { describe, expect, it, vi } from "vitest";
import {
  materializeMediaDescriptionSource,
  mediaDescriptionSourceSummary,
  mediaDescriptionAttemptSummary,
  requestTemplateMediaDescription,
  requestMediaDescriptionWithFallback,
} from "../utils/media-description-request.js";

const inlineImage = "data:image/png;base64,QUJD";
const candidate = id => ({
  modelId: id,
  providerId: `model:${id}`,
  endpoint: "https://upstream.example?api_key=private-key",
  apiKey: "private-key",
  model: "vision-model",
  requestTemplate: {
    path: "/v1/chat/completions?token=private-token",
    body: { model: "$model", messages: "$messages" },
  },
  responseTemplate: { content: { path: "choices.0.message.content" } },
});
const jsonResponse = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers({ "x-request-id": "request-500" }),
  text: async () => JSON.stringify(payload),
});
const description = text => ({ choices: [{ message: { content: text } }] });

describe("AI description source materialization", () => {
  it.each([
    "/api/canvas/images/asset_123/preview?ref=private-token",
    "https://walangx.example/api/canvas/images/asset_123/preview?ref=private-token",
  ])("reads an owned canvas asset locally: %s", async mediaUrl => {
    const getCanvasImage = vi.fn(() => ({ id: "asset_123", userId: "user-1" }));
    const materializeImageToBase64 = vi.fn(async () => ({ base64: "QUJD", mime: "image/png" }));
    const result = await materializeMediaDescriptionSource(mediaUrl, { userId: "user-1", getCanvasImage, materializeImageToBase64 });
    expect(result).toBe(inlineImage);
    expect(getCanvasImage).toHaveBeenCalledExactlyOnceWith("asset_123");
    expect(materializeImageToBase64).toHaveBeenCalledExactlyOnceWith("/api/canvas/images/asset_123", { userId: "user-1" });
  });

  it("rejects another user's asset before reading bytes", async () => {
    const materializeImageToBase64 = vi.fn();
    await expect(materializeMediaDescriptionSource("https://walangx.example/api/canvas/images/asset_123", {
      userId: "user-1",
      getCanvasImage: () => ({ userId: "user-2" }),
      materializeImageToBase64,
    })).rejects.toMatchObject({ code: "MEDIA_DESCRIPTION_SOURCE_FORBIDDEN" });
    expect(materializeImageToBase64).not.toHaveBeenCalled();
  });

  it("rejects an expired canvas asset instead of fetching its URL", async () => {
    const materializeImageToBase64 = vi.fn();
    await expect(materializeMediaDescriptionSource("https://walangx.example/api/canvas/images/asset_123", {
      userId: "user-1", getCanvasImage: () => null, materializeImageToBase64,
    })).rejects.toMatchObject({ code: "MEDIA_DESCRIPTION_SOURCE_MISSING" });
    expect(materializeImageToBase64).not.toHaveBeenCalled();
  });

  it("reports read failures without leaking the original signed URL", async () => {
    const materializeImageToBase64 = vi.fn(async () => { throw new Error("https://media.example/a.png?token=private-token 403"); });
    await expect(materializeMediaDescriptionSource("https://media.example/a.png?token=private-token", {
      userId: "user-1", getCanvasImage: vi.fn(), materializeImageToBase64,
    })).rejects.toMatchObject({ code: "MEDIA_DESCRIPTION_SOURCE_UNAVAILABLE", message: "来源素材读取失败，请重新上传后再试" });
    expect(materializeImageToBase64).toHaveBeenCalledTimes(1);
  });

  it("treats missing materialized bytes as failure", async () => {
    await expect(materializeMediaDescriptionSource("/api/canvas/images/asset_123", {
      userId: "user-1", getCanvasImage: () => ({ userId: "user-1" }), materializeImageToBase64: async () => null,
    })).rejects.toMatchObject({ code: "MEDIA_DESCRIPTION_SOURCE_UNAVAILABLE" });
  });

  it("passes inline sources through without storage or network access", async () => {
    const getCanvasImage = vi.fn();
    const materializeImageToBase64 = vi.fn();
    expect(await materializeMediaDescriptionSource(inlineImage, { getCanvasImage, materializeImageToBase64 })).toBe(inlineImage);
    expect(getCanvasImage).not.toHaveBeenCalled();
    expect(materializeImageToBase64).not.toHaveBeenCalled();
  });
});

describe("AI description candidate failover", () => {
  it("reuses locally read bytes and advances past a template's empty 200 response", async () => {
    const materializeImageToBase64 = vi.fn(async () => ({ base64: "QUJD", mime: "image/png" }));
    const mediaUrl = await materializeMediaDescriptionSource("https://walangx.example/api/canvas/images/asset_123", {
      userId: "user-1", getCanvasImage: () => ({ userId: "user-1" }), materializeImageToBase64,
    });
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse(description("  ")))
      .mockResolvedValueOnce(jsonResponse(description("一只猴子站在森林中")));
    const onFailure = vi.fn();
    const result = await requestMediaDescriptionWithFallback([candidate("primary"), candidate("backup")], {
      requestCandidate: async route => {
        const result = await requestTemplateMediaDescription(route, { mediaUrl }, { fetchImpl });
        return description(result.text);
      },
      onFailure,
    });
    expect(result.prompt).toBe("一只猴子站在森林中");
    expect(result.candidate.modelId).toBe("backup");
    expect(materializeImageToBase64).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const [, request] of fetchImpl.mock.calls) {
      const image = JSON.parse(request.body).messages[0].content[1].image_url.url;
      expect(image).toBe(inlineImage);
    }
    expect(onFailure.mock.calls[0][1].code).toBe("MEDIA_DESCRIPTION_EMPTY_RESPONSE");
  });

  it("advances after a real HTTP 500 response and retains safe failure metadata", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { message: "upstream error: do request failed" } }, 500))
      .mockResolvedValueOnce(jsonResponse(description("图片描述")));
    const onFailure = vi.fn();
    const result = await requestMediaDescriptionWithFallback([candidate("primary"), candidate("backup")], {
      requestCandidate: async route => {
        const result = await requestTemplateMediaDescription(route, { mediaUrl: inlineImage }, { fetchImpl });
        return description(result.text);
      },
      onFailure,
    });
    expect(result.candidate.modelId).toBe("backup");
    expect(onFailure.mock.calls[0][1]).toMatchObject({ upstreamStatus: 500, upstreamRequestId: "request-500" });
  });

  it("also advances after an empty legacy response", async () => {
    const requestCandidate = vi.fn()
      .mockResolvedValueOnce(description(""))
      .mockResolvedValueOnce(description("可编辑提示词"));
    const result = await requestMediaDescriptionWithFallback([{ modelId: "legacy" }, { modelId: "backup" }], { requestCandidate });
    expect(result.prompt).toBe("可编辑提示词");
    expect(requestCandidate).toHaveBeenCalledTimes(2);
  });

  it("advances past unreadable video and removes a successful marker", async () => {
    const requestCandidate = vi.fn()
      .mockResolvedValueOnce(description("VIDEO_UNREADABLE"))
      .mockResolvedValueOnce(description("VIDEO_OK\n可见的视频画面描述"));
    const result = await requestMediaDescriptionWithFallback([{}, {}], { mediaType: "video", requestCandidate });
    expect(result.prompt).toBe("可见的视频画面描述");
    expect(requestCandidate).toHaveBeenCalledTimes(2);
  });

  it("rejects when every candidate fails so the handler can release billing", async () => {
    const firstError = new Error("first failed");
    const lastError = new Error("last failed");
    const requestCandidate = vi.fn().mockRejectedValueOnce(firstError).mockRejectedValueOnce(lastError);
    const onFailure = vi.fn();
    await expect(requestMediaDescriptionWithFallback([{}, {}], { requestCandidate, onFailure })).rejects.toBe(lastError);
    expect(onFailure).toHaveBeenCalledTimes(2);
  });
});

describe("AI description diagnostics", () => {
  it("logs source type and size without the image or signed URL", () => {
    expect(mediaDescriptionSourceSummary(inlineImage)).toEqual({ sourceKind: "inline", mime: "image/png", bytes: 3 });
    expect(mediaDescriptionSourceSummary("https://walangx.example/api/canvas/images/asset_123?token=private-token")).toEqual({ sourceKind: "canvas" });
    expect(mediaDescriptionSourceSummary("https://media.example/a.png?token=private-token")).toEqual({ sourceKind: "remote" });
  });

  it("omits credentials, URL queries and raw upstream error messages", () => {
    const summary = mediaDescriptionAttemptSummary(candidate("primary"), {
      code: "MEDIA_DESCRIPTION_UPSTREAM_ERROR", upstreamStatus: 500, upstreamRequestId: "request-500",
      message: `private-token ${inlineImage}`,
    }, 125);
    expect(summary).toMatchObject({ endpointHost: "upstream.example", requestPath: "/v1/chat/completions", upstreamStatus: 500, upstreamRequestId: "request-500", elapsedMs: 125 });
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("private-key");
    expect(serialized).not.toContain("private-token");
    expect(serialized).not.toContain("QUJD");
  });
});
