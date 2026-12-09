/**
 * 提示词库共享读取层。
 * 数据来自 scripts/sync-prompt-library.mjs 同步的 server/data/prompt-library.json。
 * 原先是 routes/prompts.js 内部直接读文件，这里抽出来给预设抽调复用（带 mtime 缓存，
 * 同步脚本改文件后无需重启即可生效）。
 */
import { readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const DATA_FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "prompt-library.json");
const EMPTY = Object.freeze({ items: [], sources: [], tags: [], total: 0 });

let cache = { mtimeMs: 0, data: EMPTY };

export function getPromptLibrary() {
  try {
    const { mtimeMs } = statSync(DATA_FILE);
    if (cache.data !== EMPTY && cache.mtimeMs === mtimeMs) return cache.data;
    const parsed = JSON.parse(readFileSync(DATA_FILE, "utf8"));
    const data = {
      items: Array.isArray(parsed?.items) ? parsed.items : [],
      sources: Array.isArray(parsed?.sources) ? parsed.sources : [],
      tags: Array.isArray(parsed?.tags) ? parsed.tags : [],
      total: Number(parsed?.total) || (Array.isArray(parsed?.items) ? parsed.items.length : 0),
    };
    cache = { mtimeMs, data };
    return data;
  } catch (error) {
    if (cache.data === EMPTY) console.warn("[PROMPTS] data load failed:", error?.message || error);
    return cache.data;
  }
}

export function promptLibraryFile() {
  return DATA_FILE;
}
