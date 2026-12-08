<script setup>
import { ref, computed, onBeforeUnmount, nextTick } from 'vue'
import { depthModelCache as C } from '../utils/depthModelCache.js'

const props = defineProps({
  src: { type: String, default: '' },
  title: { type: String, default: '深度转译' },
})
const emit = defineEmits(['close', 'exported'])

/* ── 状态 ── */
const phase = ref('idle') // idle | loading | ready | analyzing | composing | done | error
const phasePct = ref(0)
const phaseLabel = ref('')
const logs = ref([])
const mode = ref('depth')
const fps = ref(12)
const cmap = ref('gray')
const smoothing = ref('light')
const bitrate = ref(8)
const poseBg = ref('black')
const gpuChip = ref('detect') // detect | ok | wasm
const modelChip = ref('idle') // idle | loading | ok | fail
const runToken = ref(0)
const durationSec = ref(0)
const resultExt = ref('mp4')
const stageView = ref('video') // video | canvas

const videoEl = ref(null)
const canvasEl = ref(null)
let ctx2d = null
let audioCtx = null
let mediaStream = null
let cancelledFlag = false
let objectUrl = ''

const busy = computed(() => phase.value === 'analyzing' || phase.value === 'composing' || phase.value === 'loading')
const canRun = computed(() => ['idle', 'ready', 'error', 'done'].includes(phase.value) && !!props.src)

function log(text, level = 'dim') {
  logs.value = [...logs.value.slice(-80), { t: new Date().toLocaleTimeString(), text, level }]
  nextTick(() => {
    const box = document.querySelector('.ds-log')
    if (box) box.scrollTop = box.scrollHeight
  })
}

function setPhase(p, pct = 0, label = '') {
  phase.value = p
  phasePct.value = Math.round(pct)
  if (label) phaseLabel.value = label
}

/* ── 模型加载 ── */
const TF_URLS = [
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1',
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/+esm',
]
const MP_JS = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/vision_bundle.mjs'
// MediaPipe 的 wasm 与模型同样走本机代理：浏览器直连 googleapis 只有几十 KB/s（9.4MB 要 3~4 分钟）
const MP_WASM = `${location.origin}/api/depth/mp-wasm`
const POSE_MODEL = `${location.origin}/api/depth/mp-model/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task`
const FACE_MODEL = `${location.origin}/api/depth/mp-model/face_landmarker/face_landmarker/float16/1/face_landmarker.task`
const DEPTH_MODEL = 'onnx-community/depth-anything-v2-small'
const DEPTH_REVISION = '4472b7362082ad9968fee890ca0f1e5aca36b93d'
// hf-mirror.com 不给浏览器返回 CORS 头、huggingface.co 在国内又被阻断，
// 因此首选本机同源代理（server.js 的 /api/depth/model-proxy），失败再退回直连。
const MODEL_PROXY = `${location.origin}/api/depth/model-proxy`
const MODEL_HOSTS = [MODEL_PROXY, 'https://hf-mirror.com', 'https://huggingface.co']
const HOST_PROBE_MS = 9000
const STALL_MS = 25000
const INIT_MS = 300000
const MP_INIT_MS = 240000
const MAX_FRAMES = 1800
const NEVER = new Promise(() => {})

let cancelGate = null

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function armCancelGate() {
  cancelGate = deferred()
  cancelGate.promise.catch(() => {})
  return cancelGate
}

function tripCancelGate() {
  if (cancelGate) { try { cancelGate.reject(new Error('__cancelled__')) } catch {} }
}

function guard() { return cancelGate ? cancelGate.promise : NEVER }

function withTimeout(promise, ms, label) {
  let timer
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${label}超时（${Math.round(ms / 1000)}s）`)), ms) }),
  ])
}

async function importTF() {
  if (C.TF) return C.TF
  let lastErr = null
  for (const u of TF_URLS) {
    try { C.TF = await import(/* @vite-ignore */ u); break } catch (e) { lastErr = e; log(`transformers.js 加载失败（${u.includes('+esm') ? '镜像' : '主源'}）：${e.message}`, 'warn') }
  }
  if (!C.TF) throw lastErr || new Error('无法加载 transformers.js')
  C.TF.env.allowLocalModels = false
  try { await caches.open('ds-probe'); C.TF.env.useBrowserCache = true } catch { C.TF.env.useBrowserCache = false }
  gpuChip.value = navigator.gpu ? 'ok' : 'wasm'
  return C.TF
}

function hostLabel(host) {
  return host.startsWith(location.origin) ? '本机代理' : host.replace('https://', '')
}

async function probeHost(host) {
  const url = `${host}/${DEPTH_MODEL}/resolve/${DEPTH_REVISION}/config.json`
  const ac = new AbortController()
  const to = setTimeout(() => ac.abort(), HOST_PROBE_MS)
  try {
    const r = await fetch(url, { signal: ac.signal, cache: 'no-store' })
    return r.ok
  } catch { return false } finally { clearTimeout(to) }
}

function pickHost() {
  if (C.hostPick) return C.hostPick
  C.hostPick = (async () => {
    setPhase('loading', 0, '检测模型源…')
    for (const h of MODEL_HOSTS) {
      if (await probeHost(h)) { log(`模型源：${hostLabel(h)}`, 'dim'); return h }
    }
    log('模型源均探测失败，仍尝试本机代理', 'warn')
    return MODEL_HOSTS[0]
  })()
  return C.hostPick
}

async function loadDepth() {
  if (C.depthPipe) return
  const tf = await importTF()
  const host = await Promise.race([pickHost(), guard()])
  const combos = []
  if (navigator.gpu) combos.push({ device: 'webgpu', dtype: 'fp16' })
  if (navigator.gpu) combos.push({ device: 'webgpu', dtype: 'fp32' })
  combos.push({ device: 'wasm', dtype: 'q8' })
  let lastErr = null
  for (const c of combos) {
    if (cancelledFlag) throw new Error('__cancelled__')
    const token = ++C.depthAttempt
    const stall = deferred()
    stall.promise.catch(() => {})
    let lastAt = Date.now()
    let initing = false
    const timer = setInterval(() => {
      if (token !== C.depthAttempt) { clearInterval(timer); return }
      const limit = initing ? INIT_MS : STALL_MS
      if (Date.now() - lastAt > limit) {
        clearInterval(timer)
        stall.reject(new Error(initing
          ? `模型初始化超时（${Math.round(INIT_MS / 1000)}s）`
          : `下载停滞超过 ${Math.round(STALL_MS / 1000)}s`))
      }
    }, 3000)
    try {
      tf.env.remoteHost = host
      log(`加载深度模型：${hostLabel(host)} · ${c.device}/${c.dtype}`, 'dim')
      if (c.device === 'webgpu') log('首次初始化 WebGPU 需 40~120s（编译着色器），本次会话内只需一次', 'dim')
      const pipe = await Promise.race([
        tf.pipeline('depth-estimation', DEPTH_MODEL, {
          device: c.device, dtype: c.dtype, revision: DEPTH_REVISION,
          progress_callback: p => {
            if (token !== C.depthAttempt) return
            lastAt = Date.now()
            const fname = String(p.file || p.name || '')
            if (p.status === 'progress' && typeof p.progress === 'number') {
              phasePct.value = Math.round(p.progress)
              phaseLabel.value = `深度模型下载 ${Math.round(p.progress)}%（${c.device}）`
            } else if (p.status === 'done' && fname.includes('.onnx')) {
              initing = true
              phaseLabel.value = `模型初始化中（${c.device}/${c.dtype}）`
            } else if (p.status === 'initiate' || p.status === 'download') {
              phaseLabel.value = `深度模型准备中（${c.device}/${c.dtype}）`
            }
          },
        }),
        stall.promise,
        guard(),
      ])
      C.depthAttempt++
      C.depthPipe = pipe
      setPhase('loading', 100, '模型就绪')
      log(`深度模型就绪（${hostLabel(host)} · ${c.device}/${c.dtype}）`, 'ok')
      return
    } catch (e) {
      lastErr = e
      if (e?.message === '__cancelled__') throw e
      log(`方案失败（${c.device}/${c.dtype}）：${String(e?.message || e).slice(0, 100)}`, 'warn')
    } finally { clearInterval(timer) }
  }
  throw lastErr || new Error('深度模型加载失败')
}

function toPairs(conns) {
  return (conns || []).map(c => [c.start, c.end])
}

async function loadMP() {
  const needPose = mode.value !== 'face'
  const needFace = mode.value === 'face' || mode.value === 'all'
  if ((!needPose || C.poseLm) && (!needFace || C.faceLm)) return
  setPhase('loading', 0, '加载 MediaPipe…')
  log('加载 MediaPipe 运行时…', 'dim')
  C.MPmod = await Promise.race([withTimeout(import(/* @vite-ignore */ MP_JS), 30000, 'MediaPipe 脚本'), guard()])
  const fileset = await Promise.race([withTimeout(C.MPmod.FilesetResolver.forVisionTasks(MP_WASM), 60000, 'MediaPipe WASM'), guard()])
  C.posePairs = toPairs(C.MPmod.PoseLandmarker?.POSE_CONNECTIONS)
  const make = async (label, model, ctor) => {
    const build = delegate => C.MPmod[ctor].createFromOptions(fileset, {
      baseOptions: { modelAssetPath: model, delegate },
      runningMode: 'VIDEO', numPoses: 1,
    })
    phaseLabel.value = `${label}模型加载中…`
    log(`加载${label}模型…`, 'dim')
    try { return await Promise.race([withTimeout(build('GPU'), MP_INIT_MS, `${label}模型`), guard()]) }
    catch { return await Promise.race([withTimeout(build('CPU'), MP_INIT_MS, `${label}模型`), guard()]) }
  }
  if (needPose && !C.poseLm) C.poseLm = await make('姿态', POSE_MODEL, 'PoseLandmarker')
  if (needFace && !C.faceLm) C.faceLm = await make('面部', FACE_MODEL, 'FaceLandmarker')
}

async function ensureModels() {
  setPhase('loading', 0, '加载模型…')
  modelChip.value = 'loading'
  if (C.depthPipe) log('复用本次会话已初始化的模型', 'dim')
  try {
    await loadDepth()
    if (['pose', 'depth_pose', 'face', 'all'].includes(mode.value)) await loadMP()
    modelChip.value = 'ok'
  } catch (e) {
    modelChip.value = e?.message === '__cancelled__' ? 'idle' : 'fail'
    throw e
  }
}

/* ── 画布工具 ── */
const INFERNO = ['#000004', '#1b0c41', '#4a0c6b', '#781c6d', '#a42c60', '#cf4446', '#ed6925', '#fcffa4']
const LUT = (() => {
  const lut = new Uint8Array(256 * 3)
  for (let i = 0; i < 256; i++) {
    const tt = i / 255 * (INFERNO.length - 1)
    const a = Math.floor(tt), b = Math.min(INFERNO.length - 1, a + 1), f = tt - a
    const ca = INFERNO[a], cb = INFERNO[b]
    for (let k = 0; k < 3; k++) lut[i * 3 + k] = Math.round(parseInt(ca.slice(1 + k * 2, 3 + k * 2), 16) * (1 - f) + parseInt(cb.slice(1 + k * 2, 3 + k * 2), 16) * f)
  }
  return lut
})()

const scratchA = document.createElement('canvas')
const scratchB = document.createElement('canvas')
const scratchC = document.createElement('canvas')

function packDepth(out) {
  try {
    const raw = out?.depth
    if (!raw || !raw.data || !raw.width) return null
    const w0 = raw.width, h0 = raw.height, ch = raw.channels || 1, src = raw.data
    const MAXW = 256
    if (w0 <= MAXW && ch === 1) return { w: w0, h: h0, d: new Uint8Array(src) }
    scratchA.width = w0; scratchA.height = h0
    const actx = scratchA.getContext('2d')
    const img = actx.createImageData(w0, h0)
    const px = img.data
    for (let i = 0; i < w0 * h0; i++) { const v = src[i * ch], o = i * 4; px[o] = v; px[o + 1] = v; px[o + 2] = v; px[o + 3] = 255 }
    actx.putImageData(img, 0, 0)
    const w1 = Math.min(MAXW, w0), h1 = Math.max(1, Math.round(h0 * w1 / w0))
    scratchB.width = w1; scratchB.height = h1
    const bctx = scratchB.getContext('2d')
    bctx.imageSmoothingEnabled = true
    bctx.drawImage(scratchA, 0, 0, w1, h1)
    const got = bctx.getImageData(0, 0, w1, h1).data
    const d = new Uint8Array(w1 * h1)
    for (let i = 0; i < d.length; i++) d[i] = got[i * 4]
    return { w: w1, h: h1, d }
  } catch { return null }
}

function seekTo(v, t) {
  return new Promise(res => {
    const to = setTimeout(res, 4000)
    const h = () => { v.removeEventListener('seeked', h); clearTimeout(to); res() }
    v.addEventListener('seeked', h)
    v.currentTime = t
  })
}

// WebM 等容器没有时长头时 video.duration 是 Infinity（ffprobe 也显示 Duration: N/A），
// 直接用它算总帧数会得到 Infinity，分析循环永远跑不完。seek 到极大值可促使浏览器解析出真实时长。
async function resolveDuration(v) {
  if (Number.isFinite(v.duration) && v.duration > 0) return v.duration
  await new Promise(res => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      v.removeEventListener('durationchange', done)
      v.removeEventListener('timeupdate', done)
      res()
    }
    v.addEventListener('durationchange', done)
    v.addEventListener('timeupdate', done)
    try { v.currentTime = 1e101 } catch { done() }
    setTimeout(done, 5000)
  })
  let dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0
  if (!dur && v.seekable?.length) {
    const end = v.seekable.end(v.seekable.length - 1)
    if (Number.isFinite(end) && end > 0) dur = end
  }
  try { v.currentTime = 0 } catch { /* ignore */ }
  return dur
}

/* 画布用色统一从主题变量读（--wb-depth-*），主题/自定义主题切换后自动失效重读 */
let depthPalette = { key: '', values: null }
function themePalette() {
  const root = document.documentElement
  const key = `${root.getAttribute('data-theme') || ''}|${root.dataset.customTheme || ''}`
  if (depthPalette.key === key && depthPalette.values) return depthPalette.values
  const cs = getComputedStyle(root)
  const read = (name, fallback) => cs.getPropertyValue(name).trim() || fallback
  depthPalette = {
    key,
    values: {
      canvas: read('--wb-depth-canvas', '#0A0A0A'),
      clear: read('--wb-depth-clear', '#000000'),
      pose: read('--wb-depth-pose', '#A8C085'),
      poseOnDepth: read('--wb-depth-pose-on', 'rgba(244,255,232,.95)'),
      joint: read('--wb-depth-joint', '#F0E9DD'),
      jointOnDepth: read('--wb-depth-joint-on', '#FFB547'),
      face: read('--wb-depth-face', '#7CE0CD'),
    },
  }
  return depthPalette.values
}

function drawDepthMap(c2d, depth, W, H, colormap) {
  if (!depth) { c2d.fillStyle = themePalette().canvas; c2d.fillRect(0, 0, W, H); return }
  const { d, w, h } = depth
  const sc = scratchC
  if (sc.width !== w || sc.height !== h) { sc.width = w; sc.height = h }
  const sctx = sc.getContext('2d')
  const img = sctx.createImageData(w, h)
  const px = img.data
  for (let i = 0; i < d.length; i++) {
    const v = d[i], o = i * 4
    if (colormap === 'inferno') { px[o] = LUT[v * 3]; px[o + 1] = LUT[v * 3 + 1]; px[o + 2] = LUT[v * 3 + 2] }
    else { px[o] = v; px[o + 1] = v; px[o + 2] = v }
    px[o + 3] = 255
  }
  sctx.putImageData(img, 0, 0)
  c2d.imageSmoothingEnabled = true
  c2d.imageSmoothingQuality = 'high'
  c2d.drawImage(sc, 0, 0, w, h, 0, 0, W, H)
}

function drawPose(c2d, lm, W, H, s, onDepth) {
  if (!lm || !lm.length) return
  const pal = themePalette()
  c2d.save()
  c2d.lineCap = 'round'; c2d.lineJoin = 'round'
  c2d.strokeStyle = onDepth ? pal.poseOnDepth : pal.pose
  c2d.lineWidth = 3 * s
  c2d.shadowColor = 'rgba(0,0,0,.55)'; c2d.shadowBlur = 4 * s
  c2d.beginPath()
  for (const [a, b] of C.posePairs) {
    const pa = lm[a], pb = lm[b]
    if (!pa || !pb) continue
    if ((pa.visibility ?? 1) < .3 || (pb.visibility ?? 1) < .3) continue
    c2d.moveTo(pa.x * W, pa.y * H); c2d.lineTo(pb.x * W, pb.y * H)
  }
  c2d.stroke()
  c2d.shadowBlur = 0
  c2d.fillStyle = onDepth ? pal.jointOnDepth : pal.joint
  for (const p of lm) {
    if ((p.visibility ?? 1) < .3) continue
    c2d.beginPath(); c2d.arc(p.x * W, p.y * H, 3.2 * s, 0, 7); c2d.fill()
  }
  c2d.restore()
}

function drawFace(c2d, lm, W, H, s) {
  if (!lm || !lm.length) return
  const pal = themePalette()
  c2d.save()
  c2d.shadowColor = pal.face; c2d.shadowBlur = 5 * s
  c2d.fillStyle = pal.face
  c2d.beginPath()
  for (let i = 0; i < Math.min(468, lm.length); i++) {
    const p = lm[i]; if (!p) continue
    c2d.moveTo(p.x * W + 2 * s, p.y * H); c2d.arc(p.x * W, p.y * H, 2 * s, 0, 7)
  }
  c2d.fill()
  c2d.fillStyle = pal.jointOnDepth
  c2d.beginPath()
  for (let i = 468; i < lm.length; i++) {
    const p = lm[i]; if (!p) continue
    c2d.moveTo(p.x * W + 3 * s, p.y * H); c2d.arc(p.x * W, p.y * H, 3 * s, 0, 7)
  }
  c2d.fill()
  c2d.restore()
}

function outSize(v) {
  let W = v.videoWidth || 1280, H = v.videoHeight || 720
  const MAX = 1920
  if (Math.max(W, H) > MAX) { const k = MAX / Math.max(W, H); W = Math.round(W * k); H = Math.round(H * k) }
  return [W, H]
}

function renderFrame(frame, v, m, colormap) {
  const canvas = canvasEl.value
  if (!canvas) return
  if (!ctx2d) ctx2d = canvas.getContext('2d')
  if (!ctx2d) return
  const [W, H] = outSize(v)
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
  ctx2d.fillStyle = themePalette().clear; ctx2d.fillRect(0, 0, W, H)
  const poseBlack = m === 'pose' && poseBg.value === 'black'
  const depthBg = m === 'depth' || m === 'depth_pose' || m === 'all'
  if (depthBg) drawDepthMap(ctx2d, frame?.depth, W, H, colormap)
  else if (poseBlack) { /* 纯黑骨架：控制视频格式 */ }
  else if (v) { try { ctx2d.drawImage(v, 0, 0, W, H) } catch {} }
  const s = W / 1280
  if (m === 'pose' || m === 'depth_pose' || m === 'all') drawPose(ctx2d, frame?.pose, W, H, s, m !== 'pose')
  if (m === 'face' || m === 'all') drawFace(ctx2d, frame?.face, W, H, s)
}

/* ── Pass 1：分析 ── */
async function analyze(v, fpsValue, m, setCancelled, dur) {
  v.pause(); v.muted = true
  const total = Math.max(1, Math.round(dur * fpsValue))
  const t0 = performance.now()
  const useDepth = !!C.depthPipe
  const usePose = mode.value !== 'face' && !!C.poseLm
  const useFace = (m === 'face' || m === 'all') && !!C.faceLm
  const alpha = { off: 1, light: 0.65, strong: 0.45 }[smoothing.value] ?? 1

  const m0 = { w: v.videoWidth, h: v.videoHeight }
  const k = Math.min(1, 518 / Math.max(m0.w, m0.h))
  const fw = Math.max(32, Math.round(m0.w * k)), fh = Math.max(32, Math.round(m0.h * k))
  const feed = document.createElement('canvas'); feed.width = fw; feed.height = fh
  const fctx = feed.getContext('2d', { willReadFrequently: true })

  const frames = []
  let mpTs = performance.now()
  let smPrev = null

  for (let i = 0; i < total; i++) {
    if (setCancelled()) throw new Error('__cancelled__')
    const tt = Math.min(dur - 1e-3, i / fpsValue)
    await seekTo(v, tt)
    let depth = null, pose = null, face = null
    if (useDepth) {
      try {
        fctx.drawImage(v, 0, 0, fw, fh)
        const id = fctx.getImageData(0, 0, fw, fh)
        const out = await C.depthPipe(new C.TF.RawImage(id.data, fw, fh, 4))
        depth = packDepth(out)
        if (depth && alpha < 1) {
          if (smPrev && smPrev.w === depth.w && smPrev.h === depth.h) {
            const d = depth.d, p = smPrev.d
            for (let j = 0; j < d.length; j++) d[j] = d[j] * alpha + p[j] * (1 - alpha)
          }
          smPrev = { w: depth.w, h: depth.h, d: new Uint8Array(depth.d) }
        }
      } catch {}
    }
    if (usePose) { try { pose = C.poseLm.detectForVideo(v, mpTs + i * 40)?.landmarks?.[0] ?? null } catch {} }
    if (useFace) { try { face = C.faceLm.detectForVideo(v, mpTs + i * 40 + 1)?.faceLandmarks?.[0] ?? null } catch {} }
    frames.push({ t: tt, depth, pose, face })
    renderFrame(frames[i], v, m, cmap.value)
    if (i === 0) stageView.value = 'canvas'
    setPhase('analyzing', (i + 1) / total * 100, `分析 ${i + 1}/${total}`)
    if (i % 3 === 0) await new Promise(r => requestAnimationFrame(r))
  }
  return frames
}

/* ── Pass 2：合成导出 ── */
function pickMime() {
  const list = ['video/mp4;codecs="avc1.64001f,mp4a.40.2"', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
  for (const m of list) { try { if (MediaRecorder.isTypeSupported(m)) return m } catch {} }
  return null
}

async function compose(v, frames, fpsValue, m, setCancelled, dur) {
  const canvas = canvasEl.value
  stageView.value = 'canvas'
  renderFrame(frames[0], v, m, cmap.value)

  const stream = canvas.captureStream()
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)()
    if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {})
    if (!v._dsMediaSrc) {
      v._dsMediaSrc = audioCtx.createMediaElementSource(v)
      v._dsDest = audioCtx.createMediaStreamDestination()
      v._dsMediaSrc.connect(v._dsDest)
    }
    const aTrack = v._dsDest.stream.getAudioTracks()[0]
    if (aTrack) stream.addTrack(aTrack)
  } catch { log('原声混流不可用，导出无声视频', 'warn') }

  const mime = pickMime()
  if (!mime) throw new Error('当前浏览器不支持 MediaRecorder 视频录制')
  const ext = mime.includes('mp4') ? 'mp4' : 'webm'
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate.value * 1e6, audioBitsPerSecond: 160000 })
  const chunks = []
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data) }
  const stopped = new Promise(res => { rec.onstop = res })

  v.currentTime = 0; v.muted = false; v.volume = 1
  setPhase('composing', 0, `合成 ${mime.split(';')[0]}`)
  rec.start(600)
  try { await v.play() } catch { v.muted = true; await v.play().catch(() => {}) }

  await new Promise(done => {
    const finish = () => { v.removeEventListener('ended', finish); done() }
    v.addEventListener('ended', finish)
    const tick = () => {
      if (setCancelled() || v.ended) { finish(); return }
      const idx = Math.min(frames.length - 1, Math.max(0, Math.round(v.currentTime * fpsValue)))
      renderFrame(frames[idx], v, m, cmap.value)
      setPhase('composing', v.currentTime / (dur || 1) * 100, '合成中')
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick)
      else requestAnimationFrame(tick)
    }
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick)
    else requestAnimationFrame(tick)
  })

  v.pause(); v.muted = true
  await new Promise(r => setTimeout(r, 150))
  rec.stop()
  await stopped
  if (!chunks.length) throw new Error('录制为空')
  return { blob: new Blob(chunks, { type: mime }), ext }
}

/* ── 主流程 ── */
async function run() {
  if (busy.value || !props.src) return
  cancelledFlag = false
  armCancelGate()
  stageView.value = 'video'
  const setCancelled = () => cancelledFlag
  const v = videoEl.value
  try {
    await ensureModels()
    await new Promise((res, rej) => {
      if (v.readyState >= 2 && v.duration) { res(); return }
      v.addEventListener('loadedmetadata', res, { once: true })
      v.addEventListener('error', () => rej(new Error('视频加载失败')), { once: true })
      v.src = props.src
      v.load()
    })
    durationSec.value = Math.round((await resolveDuration(v)) * 10) / 10
    if (!durationSec.value) throw new Error('无法读取视频时长，暂不支持该视频格式')
    if (durationSec.value > 60) log(`提示：视频时长 ${durationSec.value}s，转换耗时和文件体积会明显增大`, 'warn')
    let effFps = fps.value
    if (durationSec.value * effFps > MAX_FRAMES) {
      effFps = Math.max(1, Math.floor(MAX_FRAMES / durationSec.value))
      log(`${durationSec.value}s × ${fps.value}fps 超过 ${MAX_FRAMES} 帧上限，自动降为 ${effFps} fps`, 'warn')
    }
    const frames = await analyze(v, effFps, mode.value, setCancelled, durationSec.value)
    const { blob, ext } = await compose(v, frames, effFps, mode.value, setCancelled, durationSec.value)
    resultExt.value = ext
    setPhase('done', 100, '完成')
    const filename = `depth-${mode.value}-${Date.now()}.${ext}`
    objectUrl = URL.createObjectURL(blob)
    emit('exported', { blob, ext, filename, mode: mode.value, downloadUrl: objectUrl })
    log(`导出完成：${filename}（${Math.round(blob.size / 1024)} KB）`, 'ok')
  } catch (e) {
    if (e?.message === '__cancelled__') { setPhase('ready', 0, '已取消'); log('已取消', 'warn') }
    else { setPhase('error', 0, e.message); log(`失败：${e.message}`, 'err') }
  }
}

function cancelRun() {
  if (!busy.value) return
  cancelledFlag = true
  tripCancelGate()
  log('正在取消…', 'warn')
}

function closePanel() {
  if (busy.value) {
    cancelRun()
    if (phase.value !== 'loading') return
  }
  emit('close')
}

function downloadResult() {
  if (!objectUrl) return
  const a = document.createElement('a')
  a.href = objectUrl
  a.download = `depth-${mode.value}-${Date.now()}.${resultExt.value}`
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

onBeforeUnmount(() => {
  cancelledFlag = true
  tripCancelGate()
  try { videoEl.value?.pause() } catch {}
  if (objectUrl) URL.revokeObjectURL(objectUrl)
})

defineExpose({})
</script>

<template>
  <div class="ds-overlay" @click.self="closePanel" @wheel.stop>
    <div class="ds-panel">
      <header class="ds-head">
        <div>
          <span class="ds-kicker">DEPTH STUDIO</span>
          <strong>{{ title }}</strong>
        </div>
        <div class="ds-chips">
          <span class="ds-chip" :class="'is-' + gpuChip" :title="gpuChip === 'ok' ? 'WebGPU 加速可用' : '使用 WASM（较慢）'">WebGPU</span>
          <span class="ds-chip" :class="'is-' + modelChip">{{ modelChip === 'ok' ? '模型就绪' : modelChip === 'loading' ? '模型加载中' : modelChip === 'fail' ? '模型失败' : '模型未加载' }}</span>
          <button type="button" class="ds-x" title="关闭" @click="closePanel">×</button>
        </div>
      </header>

      <div class="ds-body">
        <aside class="ds-side">
          <label class="ds-label">模式</label>
          <div class="ds-modes">
            <button type="button" :class="{ on: mode === 'depth' }" @click="mode = 'depth'">深度图</button>
            <button type="button" :class="{ on: mode === 'pose' }" @click="mode = 'pose'">姿态骨架</button>
            <button type="button" :class="{ on: mode === 'depth_pose' }" @click="mode = 'depth_pose'">深度+骨架</button>
            <button type="button" :class="{ on: mode === 'face' }" @click="mode = 'face'">面部点云</button>
            <button type="button" :class="{ on: mode === 'all' }" @click="mode = 'all'">全部叠加</button>
          </div>

          <label class="ds-label">分析帧率 <b>{{ fps }} fps</b></label>
          <input v-model.number="fps" type="range" min="6" max="30" step="1" :disabled="busy" />

          <label class="ds-label">深度渲染</label>
          <select v-model="cmap" :disabled="busy">
            <option value="gray">灰度深度图</option>
            <option value="inferno">熔岩伪彩</option>
          </select>

          <label class="ds-label">时序平滑</label>
          <select v-model="smoothing" :disabled="busy">
            <option value="off">关闭</option>
            <option value="light">轻度</option>
            <option value="strong">强力</option>
          </select>

          <label class="ds-label">码率 <b>{{ bitrate }} Mbps</b></label>
          <input v-model.number="bitrate" type="range" min="4" max="16" step="1" :disabled="busy" />

          <template v-if="mode === 'pose'">
            <label class="ds-label">骨架背景</label>
            <select v-model="poseBg" :disabled="busy">
              <option value="black">纯黑（控制视频）</option>
              <option value="video">原视频</option>
            </select>
          </template>

          <div class="ds-actions">
            <button v-if="!busy" type="button" class="ds-btn primary" :disabled="!canRun" @click="run">开始转译</button>
            <button v-else type="button" class="ds-btn danger" @click="cancelRun">取消</button>
            <button v-if="phase === 'done'" type="button" class="ds-btn" @click="downloadResult">下载 .{{ resultExt }}</button>
          </div>

          <div v-if="busy || phase === 'done'" class="ds-phase">
            <div class="ds-phase-bar"><i :style="{ width: phasePct + '%' }"></i></div>
            <span>{{ phaseLabel || phase }} · {{ phasePct }}%</span>
          </div>
          <p v-if="durationSec" class="ds-dur">时长 {{ durationSec }}s · 导出含原声</p>
        </aside>

        <main class="ds-stage">
          <video ref="videoEl" class="ds-video" :class="{ 'ds-hide': stageView !== 'video' }" :src="src" playsinline preload="auto" muted crossorigin="anonymous"></video>
          <canvas ref="canvasEl" class="ds-canvas" :class="{ 'ds-hide': stageView !== 'canvas' }"></canvas>
          <div v-if="phase === 'loading'" class="ds-stage-hint">
            <b>{{ phaseLabel || '正在加载模型…' }}</b><span>{{ phasePct }}%</span>
          </div>
          <div class="ds-log" aria-live="polite">
            <div v-for="(l, i) in logs" :key="i" class="ds-log-line" :class="'is-' + l.level">
              <span>{{ l.t }}</span>{{ l.text }}
            </div>
          </div>
        </main>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 深浅两套都跟主题走：--wb-* / --ui-* 变量，不再写死颜色 */
.ds-overlay{position:fixed;inset:0;z-index:10100;background:var(--wb-scrim-override,color-mix(in srgb,var(--wb-scrim) 94%,#000));display:flex;align-items:center;justify-content:center;padding:20px}
.ds-panel{width:min(1200px,100%);height:min(820px,100%);display:flex;flex-direction:column;border:1px solid var(--wb-border-strong);border-radius:14px;background:var(--wb-float-bg);color:var(--ui-text);overflow:hidden;box-shadow:var(--wb-float-shadow)}
.ds-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;border-bottom:1px solid var(--wb-divider)}
.ds-head strong{font-size:14px}
.ds-kicker{display:block;font-size:9px;font-weight:800;letter-spacing:.18em;color:var(--ui-subtle);margin-bottom:2px}
.ds-chips{display:flex;align-items:center;gap:8px}
.ds-chip{padding:3px 9px;border-radius:999px;border:1px solid var(--wb-border-strong);background:var(--wb-hover);color:var(--ui-muted);font-size:10px;font-weight:700}
.ds-chip.is-ok{color:var(--ui-success);border-color:color-mix(in srgb,var(--ui-success) 40%,transparent)}
.ds-chip.is-loading{color:var(--ui-warning);border-color:color-mix(in srgb,var(--ui-warning) 40%,transparent)}
.ds-chip.is-fail{color:var(--ui-danger);border-color:color-mix(in srgb,var(--ui-danger) 40%,transparent)}
.ds-x{width:30px;height:30px;border:1px solid var(--wb-border-strong);border-radius:8px;background:var(--wb-hover);color:var(--ui-text);font-size:16px;cursor:pointer}
.ds-x:hover{background:color-mix(in srgb,var(--ui-text) 14%,transparent)}
.ds-body{flex:1;display:flex;min-height:0}
.ds-side{width:250px;flex:0 0 auto;padding:14px;border-right:1px solid var(--wb-divider);display:flex;flex-direction:column;gap:9px;overflow-y:auto}
.ds-label{display:flex;justify-content:space-between;font-size:9px;font-weight:800;letter-spacing:.08em;color:var(--ui-subtle);text-transform:uppercase}
.ds-label b{color:var(--ui-text)}
.ds-modes{display:grid;gap:5px}
.ds-modes button{height:32px;padding:0 10px;border:1px solid var(--wb-border-strong);border-radius:9px;background:var(--wb-hover);color:var(--ui-muted);font-size:11px;font-weight:650;cursor:pointer;text-align:left}
.ds-modes button.on{border-color:var(--ui-action);background:var(--wb-selected);color:var(--ui-text)}
.ds-modes button:hover{background:color-mix(in srgb,var(--ui-text) 12%,transparent)}
.ds-side select,.ds-side input[type="range"]{width:100%}
.ds-side select{height:30px;border:1px solid var(--wb-border-strong);border-radius:8px;background:var(--ui-surface-sunken);color:var(--ui-text);font-size:11px}
.ds-side input[type="range"]{accent-color:var(--ui-action)}
.ds-actions{display:flex;flex-direction:column;gap:6px;margin-top:6px}
.ds-btn{height:36px;border-radius:9px;border:1px solid var(--wb-border-strong);background:var(--wb-hover);color:var(--ui-text);font-size:12px;font-weight:700;cursor:pointer}
.ds-btn.primary{background:var(--ui-action);border-color:var(--ui-action);color:var(--ui-on-action)}
.ds-btn.primary:hover{background:var(--wb-action-hover)}
.ds-btn.primary:disabled{opacity:.5;cursor:not-allowed}
.ds-btn.danger{border-color:color-mix(in srgb,var(--ui-danger) 50%,transparent);color:var(--ui-danger)}
.ds-btn:hover{filter:brightness(1.1)}
.ds-phase{margin-top:4px}
.ds-phase-bar{height:6px;border-radius:3px;background:var(--wb-hover);overflow:hidden;margin-bottom:4px}
.ds-phase-bar i{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,var(--ui-action),color-mix(in srgb,var(--ui-action) 55%,#fff));transition:width .25s}
.ds-phase span{font-size:10px;color:var(--ui-muted)}
.ds-dur{margin:2px 0 0;font-size:9px;color:var(--ui-subtle)}
.ds-stage{position:relative;flex:1;min-width:0;background:var(--wb-depth-clear);display:flex;align-items:center;justify-content:center;overflow:hidden}
.ds-video{max-width:100%;max-height:100%;object-fit:contain}
.ds-canvas{max-width:100%;max-height:100%;object-fit:contain}
.ds-hide{display:none}
.ds-stage-hint{position:absolute;top:12px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:10px;padding:6px 12px;border-radius:999px;background:color-mix(in srgb,var(--wb-scrim) 92%,transparent);border:1px solid var(--wb-border-strong);font-size:11px;color:var(--ui-muted);pointer-events:none;white-space:nowrap}
.ds-stage-hint b{color:var(--ui-warning);font-weight:700}
.ds-log{position:absolute;left:10px;bottom:10px;right:10px;max-height:110px;overflow-y:auto;padding:8px 10px;border-radius:10px;background:color-mix(in srgb,var(--wb-scrim) 96%,transparent);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10px;line-height:1.5;pointer-events:none}
.ds-log-line span{color:var(--ui-subtle);margin-right:8px}
.ds-log-line.is-ok{color:var(--ui-success)}.ds-log-line.is-warn{color:var(--ui-warning)}.ds-log-line.is-err{color:var(--ui-danger)}.ds-log-line.is-dim{color:var(--ui-muted)}.ds-log-line.is-info{color:var(--ui-link)}
@media (max-width:760px){
  .ds-body{flex-direction:column}
  .ds-side{width:100%;flex-direction:row;flex-wrap:wrap;border-right:0;border-bottom:1px solid var(--wb-divider)}
  .ds-side>*{flex:1 1 40%}
  .ds-actions{flex-direction:row}
}
</style>
