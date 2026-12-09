import { spawn } from "node:child_process"

export const REFERENCE_IMAGE_MAX_BYTES = 500 * 1024

const JPEG_QUALITY_STEPS = [3, 5, 7, 9, 12, 15, 18, 22, 26, 30, 31]

export function referenceImageFfmpegArgs(quality) {
  return [
    "-hide_banner",
    "-loglevel", "error",
    "-noautorotate",
    "-i", "pipe:0",
    "-map_metadata", "-1",
    "-frames:v", "1",
    "-c:v", "mjpeg",
    "-pix_fmt", "yuvj420p",
    "-q:v", String(quality),
    "-f", "image2pipe",
    "pipe:1",
  ]
}

function encodeJpegWithFfmpeg(input, quality, { ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg" } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, referenceImageFfmpegArgs(quality), { stdio: ["pipe", "pipe", "pipe"] })
    const stdout = []
    const stderr = []
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000)

    child.stdout.on("data", chunk => stdout.push(chunk))
    child.stderr.on("data", chunk => stderr.push(chunk))
    child.on("error", error => {
      clearTimeout(timer)
      reject(new Error(`参考图压缩器不可用：${error.message}`))
    })
    child.on("close", code => {
      clearTimeout(timer)
      if (code !== 0) {
        const detail = Buffer.concat(stderr).toString("utf8").trim().slice(0, 240)
        reject(new Error(`参考图压缩失败${detail ? `：${detail}` : ""}`))
        return
      }
      const output = Buffer.concat(stdout)
      if (!output.length) {
        reject(new Error("参考图压缩失败：未生成有效图片"))
        return
      }
      resolve(output)
    })
    child.stdin.on("error", () => {})
    child.stdin.end(input)
  })
}

export async function optimizeReferenceImageBuffer(input, {
  maxBytes = REFERENCE_IMAGE_MAX_BYTES,
  encode = encodeJpegWithFfmpeg,
} = {}) {
  const source = Buffer.isBuffer(input) ? input : Buffer.from(input || [])
  if (!source.length) throw new Error("参考图为空")
  if (source.length <= maxBytes) {
    return { buffer: source, mime: "", optimized: false, originalBytes: source.length }
  }

  let smallest = null
  for (const quality of JPEG_QUALITY_STEPS) {
    const candidate = await encode(source, quality)
    if (!smallest || candidate.length < smallest.length) smallest = candidate
    if (candidate.length <= maxBytes) {
      return {
        buffer: candidate,
        mime: "image/jpeg",
        optimized: true,
        originalBytes: source.length,
        quality,
      }
    }
  }

  const actualBytes = smallest?.length || source.length
  throw new Error(`参考图在保留原始像素尺寸后仍超过 ${Math.ceil(maxBytes / 1024)}KB（当前 ${Math.ceil(actualBytes / 1024)}KB），请降低图片复杂度后重试`)
}
