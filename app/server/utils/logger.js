/**
 * 日志工具模块
 * 提供统一的结构化日志记录功能
 */
import fs from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const LOG_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "logs");
fs.mkdirSync(LOG_DIR, { recursive: true });
const API_LOG = join(LOG_DIR, "api-calls.log");
const PROMPT_LOG = join(LOG_DIR, "prompts.log");

function appendLog(file, entry) {
  try { fs.appendFileSync(file, entry + "\n", "utf8"); } catch {}
}

export function logApiCall(tag, info) {
  const line = "[" + new Date().toISOString() + "] " + tag + " " + JSON.stringify(info);
  console.log(line);
  appendLog(API_LOG, line);
}

export function logPrompt(info) {
  const line = "[" + new Date().toISOString() + "] " + JSON.stringify(info);
  appendLog(PROMPT_LOG, line);
}
