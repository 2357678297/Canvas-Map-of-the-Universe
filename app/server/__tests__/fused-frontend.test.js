import { describe, expect, it } from "vitest";
import { setDistCacheHeaders, shouldServeSpaFallback } from "../server.js";

function request(method, path, acceptsHtml = true) {
  return {
    method,
    path,
    accepts(type) {
      return type === "html" && acceptsHtml ? "html" : false;
    },
  };
}

function responseHeaders() {
  const headers = {};
  return {
    headers,
    setHeader(name, value) { headers[name] = value; },
  };
}

describe("fused frontend delivery contract", () => {
  it("falls back only for HTML navigation outside protected prefixes", () => {
    expect(shouldServeSpaFallback(request("GET", "/arch-preview"))).toBe(true);
    expect(shouldServeSpaFallback(request("HEAD", "/prompts"))).toBe(true);
    expect(shouldServeSpaFallback(request("GET", "/api/unknown"))).toBe(false);
    expect(shouldServeSpaFallback(request("GET", "/auth/unknown"))).toBe(false);
    expect(shouldServeSpaFallback(request("GET", "/assets/missing.js"))).toBe(false);
    expect(shouldServeSpaFallback(request("POST", "/arch-preview"))).toBe(false);
    expect(shouldServeSpaFallback(request("GET", "/arch-preview", false))).toBe(false);
  });

  it("keeps index HTML uncached and hashed assets immutable", () => {
    const index = responseHeaders();
    const asset = responseHeaders();
    const publicFile = responseHeaders();
    setDistCacheHeaders(index, "H:/release/dist/index.html");
    setDistCacheHeaders(asset, "H:/release/dist/assets/app-AbCd1234.js");
    setDistCacheHeaders(publicFile, "H:/release/dist/agent/lalang/expressions/happy.png");
    expect(index.headers["Cache-Control"]).toBe("no-store");
    expect(asset.headers["Cache-Control"]).toBe("public, max-age=31536000, immutable");
    expect(publicFile.headers["Cache-Control"]).toBe("public, max-age=300");
  });
});
