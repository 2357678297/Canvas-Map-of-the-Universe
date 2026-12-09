/**
 * Script Runner — 执行上传的 .js 或 .py 脚本
 *
 * 脚本通过 stdin 接收 JSON 格式输入，通过 stdout 返回结果。
 *
 * 输入格式（一行 JSON）：
 *   { "prompt": "...", "systemPrompt": "...", "apiKey": "...",
 *     "endpoint": "...", "model": "...", "images": [...],
 *     "mode": "...", "ratio": "...", "resolution": "..." }
 *
 * 输出格式（stdout）：
 *   直接输出结果文本（作为 AI 返回内容）
 *
 * 安全：超时 360s，超过自动 kill
 */

import { spawn } from "child_process"
import { join, dirname, extname } from "path"
import { fileURLToPath } from "url"
import fs from "fs"

const __dirname = dirname(fileURLToPath(import.meta.url))
const SCRIPTS_DIR = join(__dirname, "..", "data", "model-scripts")

export function saveScript(modelId, scriptContent, ext) {
  const dir = join(SCRIPTS_DIR, modelId)
  fs.mkdirSync(dir, { recursive: true })
  const filePath = join(dir, "script" + ext)
  fs.writeFileSync(filePath, scriptContent, "utf-8")
  return filePath
}

export function deleteScript(modelId) {
  const dir = join(SCRIPTS_DIR, modelId)
  fs.rmSync(dir, { recursive: true, force: true })
}

export function hasScript(modelId) {
  const jsPath = join(SCRIPTS_DIR, modelId, "script.js")
  const pyPath = join(SCRIPTS_DIR, modelId, "script.py")
  return fs.existsSync(jsPath) ? jsPath : fs.existsSync(pyPath) ? pyPath : null
}

export async function runScript(modelId, input) {
  const scriptPath = hasScript(modelId)
  if (!scriptPath) throw new Error("脚本不存在: " + modelId)

  const ext = extname(scriptPath)
  let command, args

  if (ext === ".js") {
    command = process.execPath
    args = [scriptPath]
  } else if (ext === ".py") {
    command = process.platform === "win32" ? "python" : "python3"
    args = [scriptPath]
  } else {
    throw new Error("不支持的脚本类型: " + ext)
  }

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
    })

    let stdout = ""
    let stderr = ""

    child.stdout.on("data", (chunk) => { stdout += chunk.toString() })
    child.stderr.on("data", (chunk) => { stderr += chunk.toString() })

    child.stdin.write(JSON.stringify(input))
    child.stdin.end()

    const timer = setTimeout(() => {
      child.kill("SIGTERM")
      reject(new Error("脚本执行超时 (360s)"))
    }, 360000)

    child.on("close", (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        const errMsg = stderr ? ` (stderr: ${stderr.substring(0, 500)})` : ""
        reject(new Error(`脚本退出码 ${code}${errMsg}`))
        return
      }
      const text = stdout.trim()
      if (!text) {
        reject(new Error("脚本输出为空" + (stderr ? ` (stderr: ${stderr.substring(0, 200)})` : "")))
        return
      }
      resolve(text)
    })

    child.on("error", (err) => {
      clearTimeout(timer)
      reject(new Error("启动脚本失败: " + err.message))
    })
  })
}
