/**
 * 飞书观察者 — 完全独立于网站主流程
 * 监控 gen-cache 目录，自动将生成结果记录到多维表格
 * 不追加新行，只更新已有行的图片格子
 */

import { join, dirname } from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import { recordGenerationToBase } from "./feishu-base.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = join(__dirname, "..", "data", "gen-cache");
const processed = new Set();
let scanRunning = false;

function log(msg) { console.log("[OBSERVER]", msg); }

async function processCacheFile(filePath) {
  let data;
  try { data = JSON.parse(fs.readFileSync(filePath, "utf8")); } catch { return; }

  const { id: taskId, images: resultUrls, prompt, model, resolution, refImages, referenceMode, createdAt } = data;
  if (!taskId) return;

  log(`处理 ${taskId}`);

  await recordGenerationToBase({
    prompt,
    model,
    resolution,
    createdAt,
    refImages: referenceMode ? (refImages || []) : [],
    resultUrls,
  });

  log(`  完成`);
  // 不再立即删除缓存文件 —— 系统概览、前端轮询等模块依赖这些文件
  // 改为定期清理超过 24 小时的旧文件（见下方 cleanupOldCache）
}

async function scanCache() {
  if (scanRunning) return;
  scanRunning = true;
  try {
    const files = fs.readdirSync(CACHE_DIR).filter(f => f.endsWith(".json")).sort();
    const fileSet = new Set(files);
    // 清理已经不存在的文件记录，防止 Set 无限增长
    for (const f of processed) {
      if (!fileSet.has(f)) processed.delete(f);
    }
    for (const file of files) {
      if (processed.has(file)) continue;
      await processCacheFile(join(CACHE_DIR, file));
      processed.add(file);
    }
  } catch (e) { log(`扫描异常: ${e.message}`); }
  finally { scanRunning = false; }
}

function cleanupOldCache() {
  try {
    const files = fs.readdirSync(CACHE_DIR).filter(f => f.endsWith(".json"));
    const cutoff = Date.now() - 24 * 60 * 60 * 1000; // 24 小时
    let cleaned = 0;
    for (const f of files) {
      try {
        const fp = join(CACHE_DIR, f);
        if (fs.statSync(fp).mtimeMs < cutoff) {
          fs.unlinkSync(fp);
          processed.delete(f);
          cleaned++;
        }
      } catch {}
    }
    if (cleaned > 0) log(`清理 ${cleaned} 个过期缓存文件`);
  } catch {}
}

export function startObserver() {
  log(`启动，监控: ${CACHE_DIR}`);
  scanCache();
  setInterval(scanCache, 5000);
  // 每小时清理超过 24 小时的旧缓存
  setInterval(cleanupOldCache, 60 * 60 * 1000);
  cleanupOldCache(); // 启动时也执行一次
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startObserver();
}
