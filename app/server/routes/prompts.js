/**
 * 提示词库路由（本地 JSON 版）
 * 数据来自 scripts/sync-prompt-library.mjs 同步的 server/data/prompt-library.json
 * GET /?page=1&pageSize=24&q=&source=&tag=
 */
import { Router } from "express";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const router = Router();

const DATA_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  "../data/prompt-library.json"
);

let db = { items: [], sources: [], tags: [], total: 0 };
try {
  db = JSON.parse(readFileSync(DATA_FILE, "utf8"));
  console.log(`[PROMPTS] loaded ${db.items.length} items`);
} catch (e) {
  console.warn("[PROMPTS] data load failed:", e.message);
}

router.get("/", (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(60, Math.max(1, parseInt(req.query.pageSize, 10) || 24));
    const q = (req.query.q || "").trim().toLowerCase();
    const source = (req.query.source || "").trim();
    const tag = (req.query.tag || "").trim();

    let items = db.items;
    if (source) items = items.filter((it) => it.sourceId === source);
    if (tag) items = items.filter((it) => Array.isArray(it.tags) && it.tags.includes(tag));
    if (q) {
      items = items.filter((it) =>
        (it.title || "").toLowerCase().includes(q) ||
        (it.prompt || "").toLowerCase().includes(q) ||
        (it.description || "").toLowerCase().includes(q) ||
        (Array.isArray(it.tags) && it.tags.some((t) => t.toLowerCase().includes(q)))
      );
    }

    const total = items.length;
    const start = (page - 1) * pageSize;
    const paged = items.slice(start, start + pageSize);

    res.json({
      items: paged,
      total,
      page,
      pageSize,
      sources: db.sources,
      tags: db.tags,
      partial: false
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
