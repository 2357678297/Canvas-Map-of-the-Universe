import { describe, expect, it } from "vitest";
import app from "../server.js";

async function request(path) {
  const http = await import("node:http");
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      const port = server.address().port;
      const req = http.default.request({ hostname: "127.0.0.1", port, path, method: "GET" }, (res) => {
        let data = "";
        res.on("data", (chunk) => { data += chunk; });
        res.on("end", () => {
          server.close();
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, body: data }); }
        });
      });
      req.on("error", (error) => { server.close(); reject(error); });
      req.end();
    });
  });
}

describe("提示词库 API", () => {
  it("返回分页数据、来源和标签统计", async () => {
    const res = await request("/api/prompts?page=1&pageSize=3");
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(3);
    expect(res.body.total).toBeGreaterThan(0);
    expect(res.body.sources.length).toBeGreaterThan(0);
    expect(res.body.tags.length).toBeGreaterThan(0);
    expect(res.body.prompts).toBeUndefined();
  });

  it("支持标题搜索、来源筛选和标签筛选", async () => {
    const first = await request("/api/prompts?page=1&pageSize=1");
    const item = first.body.items[0];
    const sourceId = first.body.sources[0].id;
    const tagName = first.body.tags[0].name;

    const searched = await request(`/api/prompts?page=1&pageSize=24&q=${encodeURIComponent(item.title)}`);
    expect(searched.status).toBe(200);
    expect(searched.body.items.some((entry) => entry.id === item.id)).toBe(true);

    const bySource = await request(`/api/prompts?page=1&pageSize=24&source=${encodeURIComponent(sourceId)}`);
    expect(bySource.status).toBe(200);
    expect(bySource.body.items.every((entry) => entry.sourceId === sourceId)).toBe(true);

    const byTag = await request(`/api/prompts?page=1&pageSize=24&tag=${encodeURIComponent(tagName)}`);
    expect(byTag.status).toBe(200);
    expect(byTag.body.items.every((entry) => entry.tags.includes(tagName))).toBe(true);
  });

  it("规范化非法分页参数", async () => {
    const res = await request("/api/prompts?page=0&pageSize=999");
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(60);
  });
});
