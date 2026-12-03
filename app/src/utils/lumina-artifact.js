// 浪浪 HTML 能力基底（Artifact 渲染引擎）
//
// 机制移植自 DEEIX-Chat（Apache-2.0）的实现思路，按本项目需求重写：
//   1. 行级围栏解析：流式中未闭合代码块也立即产出 incomplete artifact；
//   2. 沙箱文档构建：viewport + 断网 CSP + 错误捕获（postMessage 回传父页）；
//   3. 渲染契约：<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" :srcdoc>，
//      绝不加 allow-same-origin、绝不用 blob:/data: 作为 iframe 的 src。
// 纯函数实现，不依赖 DOM（构建文档部分），可在组件里安全调用。

export const ARTIFACT_KINDS = ["html", "css", "js", "svg"];

const LANGUAGE_ALIASES = {
  html: "html",
  htm: "html",
  xhtml: "html",
  vue: "html", // 单文件组件片段按 html 片段渲染（不含 SFC 编译）
  css: "css",
  scss: "css",
  sass: "css",
  less: "css",
  js: "js",
  javascript: "js",
  mjs: "js",
  cjs: "js",
  jsx: "js",
  ts: "js", // 仅作源码预览；沙箱内不会做 TS 编译
  typescript: "js",
  svg: "svg",
};

const FENCE_OPEN = /^\s{0,3}(```+|~~~+)\s*([a-zA-Z0-9_-]*)\s*$/;
const FENCE_CLOSE = /^\s{0,3}(```+|~~~+)\s*$/;

let artifactSeq = 0
function nextArtifactId() {
  artifactSeq += 1
  return `artifact-${Date.now().toString(36)}-${artifactSeq}`
}

function normalizeLanguage(raw = "") {
  return LANGUAGE_ALIASES[String(raw || "").trim().toLowerCase()] || ""
}

// 无围栏时的启发式识别：整段内容像 HTML 文档/SVG 时兜底为 artifact。
export function sniffStandaloneArtifact(content = "") {
  const text = String(content || "").trim()
  if (!text) return null
  const probe = text.replace(/^<\?xml[^>]*\?>/i, "").replace(/^<!--[\s\S]*?-->/, "").trim()
  if (/^<!doctype\s+html/i.test(probe) || /^<html[\s>]/i.test(probe)) {
    return makeArtifact("html", text, true)
  }
  if (/^<svg[\s>]/i.test(probe) && /<\/svg>\s*$/i.test(text)) {
    return makeArtifact("svg", text, true)
  }
  // 富文本正文里偶发的成对 <div>/<section> 大块也允许渲染（长度门槛避免误伤普通回复）
  if (text.length > 400 && /^<(div|main|section|article|body|table|form)[\s>]/i.test(probe) && /<\/(div|main|section|article|body|table|form)>\s*$/i.test(text)) {
    return makeArtifact("html", text, true)
  }
  return null
}

function makeArtifact(kind, code, complete) {
  return {
    id: nextArtifactId(),
    kind,
    language: kind,
    title: `${kind.toUpperCase()} 预览`,
    code,
    complete: complete !== false,
    streaming: complete === false,
  }
}

/**
 * 从一条助手消息文本中提取全部 artifact。
 * 返回 { artifacts, plainText }：plainText 是去掉已识别代码块后的剩余文本（用于气泡正文展示）。
 */
export function extractArtifacts(content = "") {
  const text = String(content ?? "")
  const lines = text.split("\n")
  const artifacts = []
  const keptLines = []
  let open = null // { fenceChar, kind, buffer[] }

  for (const line of lines) {
    if (open) {
      const closeMatch = line.match(FENCE_CLOSE)
      if (closeMatch && closeMatch[1][0] === open.fenceChar[0] && closeMatch[1].length >= open.fenceChar.length) {
        artifacts.push(makeArtifact(open.kind, open.buffer.join("\n"), true))
        open = null
        keptLines.push("") // 占位，保持行数映射
        continue
      }
      open.buffer.push(line)
      continue
    }
    const openMatch = line.match(FENCE_OPEN)
    if (openMatch) {
      const kind = normalizeLanguage(openMatch[2])
      if (kind) {
        open = { fenceChar: openMatch[1], kind, buffer: [] }
        keptLines.push("")
        continue
      }
      // 未声明语言的代码块不做 artifact（多为普通代码示例），原样保留
      keptLines.push(line)
      continue
    }
    keptLines.push(line)
  }

  // 流式中未闭合的块：立即作为 incomplete artifact 预览
  if (open) {
    artifacts.push(makeArtifact(open.kind, open.buffer.join("\n"), false))
  }

  // 整条消息本身就是一段 HTML/SVG（无围栏）时兜底
  if (!artifacts.length && !text.includes("```")) {
    const standalone = sniffStandaloneArtifact(text)
    if (standalone) {
      return { artifacts: [standalone], plainText: "" }
    }
  }

  return { artifacts, plainText: keptLines.join("\n").replace(/\n{3,}/g, "\n\n").trim() }
}

// ── 沙箱文档构建 ──────────────────────────────────────────────

// 防逃逸：用户内容里的闭合标签会提前终止我们的注入脚本/样式容器。
function escapeClosingTags(code = "") {
  return String(code)
    .replace(/<\/script/gi, "<\\/script")
    .replace(/<\/style/gi, "<\\/style")
}

// 断网 CSP：脚本与样式仅限内联（用户代码自身），外部请求一律拒绝。
const SANDBOX_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ")

// 注入到每个沙箱文档的错误捕获 + 控制台回传运行时。
function runtimeScript() {
  return `<script>(function () {
  var send = function (level, args) {
    try { window.parent.postMessage({ source: 'lalang-artifact-console', level: level, message: args.map(function (a) {
      try { return typeof a === 'string' ? a : JSON.stringify(a) } catch (e) { return String(a) }
    }).join(' ') }, '*') } catch (e) {}
  };
  ['log', 'info', 'warn', 'error'].forEach(function (level) {
    var original = console[level] ? console[level].bind(console) : function () {};
    console[level] = function () { send(level, [].slice.call(arguments)); original.apply(null, arguments) };
  });
  window.addEventListener('error', function (event) {
    var message = (event && event.message) || '脚本错误';
    if (event && event.filename && String(event.filename).indexOf('about:') !== 0 && event.lineno) {
      message += ' (第 ' + event.lineno + ' 行)';
    }
    send('error', [message]);
    var card = document.getElementById('__lalang_error_card__');
    if (!card) return;
    card.hidden = false;
    var list = document.getElementById('__lalang_error_list__');
    if (list) { var item = document.createElement('div'); item.textContent = message; list.appendChild(item) }
  });
  window.addEventListener('unhandledrejection', function (event) {
    send('error', ['未处理的 Promise 异常: ' + ((event && event.reason && (event.reason.message || event.reason)) || '未知')]);
  });
})();<\/script>`
}

function errorCardHtml() {
  return '<div id="__lalang_error_card__" hidden style="position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;' +
    'background:#111113;color:#f5f5f7;border-radius:12px;padding:10px 12px;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;' +
    'box-shadow:0 8px 24px rgba(0,0,0,.35);max-height:40%;overflow:auto">' +
    '<b style="display:block;margin-bottom:4px">页面脚本报错</b><div id="__lalang_error_list__"></div></div>'
}

function themeStyleBlock(themeVars = {}) {
  const entries = Object.entries(themeVars || {})
    .slice(0, 80)
    .map(([name, value]) => {
      const safeName = String(name).startsWith("--") ? String(name).replace(/[^a-zA-Z0-9-]/g, "") : ""
      const safeValue = String(value ?? "").replace(/[<>{};]/g, "").slice(0, 512)
      return safeName && safeValue ? `${safeName}:${safeValue}` : ""
    })
    .filter(Boolean)
  return entries.length ? `<style>:root{${entries.join(";")}}</style>` : ""
}

const SANDBOX_HEAD = (themeVars) => [
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
  `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">`,
  themeStyleBlock(themeVars),
  runtimeScript(),
  errorCardHtml(),
].join("")

const DEMO_RESET_STYLE = `
  html,body{margin:0;padding:0;min-height:100%}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;
       color:#1d1d1f;background:#fff;-webkit-font-smoothing:antialiased}
`

function splitFullHtmlDocument(code) {
  // 用户给出完整文档时，把注入物插进 <head>（无 head 则创建），保留其原有结构。
  const hasDoc = /<!doctype\s+html|<html[\s>]/i.test(code)
  if (!hasDoc) return null
  const injections = SANDBOX_HEAD({})
  let patched = code
  if (/<head[^>]*>/i.test(patched)) {
    patched = patched.replace(/<head([^>]*)>/i, (match, attrs) => `${match}${injections}`)
  } else if (/<html[^>]*>/i.test(patched)) {
    patched = patched.replace(/<html([^>]*)>/i, (match, attrs) => `${match}<head>${injections}</head>`)
  } else {
    patched = injections + patched
  }
  return patched
}

function htmlDocument(code, themeVars) {
  const full = splitFullHtmlDocument(code)
  if (full) return full
  return `<!doctype html><html lang="zh-CN"><head>${SANDBOX_HEAD(themeVars)}<style>${DEMO_RESET_STYLE}</style></head><body>${code}</body></html>`
}

function cssDocument(code, themeVars) {
  const safeCode = escapeClosingTags(code)
  return `<!doctype html><html lang="zh-CN"><head>${SANDBOX_HEAD(themeVars)}<style>${DEMO_RESET_STYLE}</style>` +
    `<style>.demo-stage{min-height:100vh;display:flex;flex-direction:column;gap:16px;padding:20px;box-sizing:border-box}</style>` +
    `<style>${safeCode}</style></head><body><div class="demo-stage">` +
    `<h1 style="margin:0;font-size:22px">样式演示标题</h1>` +
    `<p style="margin:0;color:#6e6e73;font-size:14px">这是套用你这段 CSS 后的演示页：卡片、按钮、排版都会跟随样式变化。</p>` +
    `<button style="padding:9px 18px;border-radius:999px;border:0;background:#0071e3;color:#fff;font-size:14px;width:max-content">主要按钮</button>` +
    `<div style="border:1px solid rgba(0,0,0,.08);border-radius:14px;padding:16px;max-width:420px"><strong>演示卡片</strong><p style="margin:6px 0 0;font-size:13px;color:#3a3a3c">用于观察圆角、阴影与间距效果。</p></div>` +
    `</div></body></html>`
}

function jsDocument(code, themeVars) {
  const safeCode = escapeClosingTags(code)
  return `<!doctype html><html lang="zh-CN"><head>${SANDBOX_HEAD(themeVars)}<style>${DEMO_RESET_STYLE}</style></head>` +
    `<body><div id="root"></div><script>try{\n${safeCode}\n}catch(error){console.error('执行异常: ' + (error && error.message || error))}<\/script></body></html>`
}

function svgDocument(code) {
  const safeCode = escapeClosingTags(code)
  return `<!doctype html><html lang="zh-CN"><head>${SANDBOX_HEAD({})}` +
    `<style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;background:` +
    `repeating-conic-gradient(#f2f2f5 0% 25%, #fff 0% 50%) 50%/24px 24px}</style></head>` +
    `<body>${safeCode}</body></html>`
}

/**
 * 构建 iframe srcdoc 文档。
 * @param artifact extractArtifacts 产出的对象（或 {kind, code}）
 * @param themeVars 可选，宿主主题变量快照（{ '--ln-blue': '#0071e3', ... }）
 */
export function buildArtifactDocument(artifact, themeVars = {}) {
  const kind = ARTIFACT_KINDS.includes(artifact?.kind) ? artifact.kind : "html"
  const code = String(artifact?.code ?? "")
  switch (kind) {
    case "css": return cssDocument(code, themeVars)
    case "js": return jsDocument(code, themeVars)
    case "svg": return svgDocument(code)
    default: return htmlDocument(code, themeVars)
  }
}

// 从宿主根元素抓取 --ln-* 主题变量快照（浅色/深色自动跟随当前生效主题）。
export function captureLalangThemeSnapshot(sourceEl = null) {
  if (typeof window === "undefined" || typeof document === "undefined") return {}
  try {
    const target = sourceEl || document.documentElement
    const computed = window.getComputedStyle(target)
    const snapshot = {}
    for (let i = 0; i < computed.length; i += 1) {
      const name = computed[i]
      if (name.startsWith("--ln-")) snapshot[name] = computed.getPropertyValue(name).trim()
    }
    return snapshot
  } catch {
    return {}
  }
}

// 工具栏动作共用：下载 / 新窗口打开（blob URL 用完即回收）。
export function downloadArtifact(artifact) {
  if (typeof document === "undefined") return
  const ext = artifact.kind === "svg" ? "svg" : artifact.kind === "html" ? "html" : artifact.kind === "css" ? "css" : "js"
  const blob = new Blob([artifact.code], { type: artifact.kind === "svg" ? "image/svg+xml" : "text/plain;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = `lalang-artifact.${ext}`
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export function openArtifactInNewWindow(artifact) {
  if (typeof window === "undefined") return
  const doc = buildArtifactDocument(artifact, {})
  const blob = new Blob([doc], { type: "text/html;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const win = window.open(url, "_blank", "noopener")
  setTimeout(() => URL.revokeObjectURL(url), 8000)
  return win
}
