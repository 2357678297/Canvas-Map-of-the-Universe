<template>
  <Teleport to="body">
    <div v-if="open" class="video-trim-backdrop" :class="theme" @mousedown.self="cancel">
      <section class="video-trim-dialog" role="dialog" aria-modal="true" aria-labelledby="video-trim-title">
        <header>
          <div>
            <strong id="video-trim-title">选择视频片段</strong>
            <span>{{ fileName }} · 原视频 {{ formatTime(duration) }}</span>
          </div>
          <button type="button" class="icon-button" title="关闭" aria-label="关闭" :disabled="busy" @click="cancel">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div class="video-trim-preview">
          <video ref="videoRef" :src="previewUrl" preload="metadata" playsinline @loadedmetadata="onMetadata" @timeupdate="onTimeUpdate"></video>
          <button v-if="!playing" type="button" class="preview-play" title="播放选段" aria-label="播放选段" @click="playSelection">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7V5Z" /></svg>
          </button>
          <div class="preview-status">{{ formatTime(currentTime) }} / {{ formatTime(duration) }}</div>
        </div>

        <div class="trim-timeline" aria-hidden="true">
          <span class="timeline-selection" :style="selectionStyle"></span>
          <i :style="playheadStyle"></i>
        </div>

        <div class="trim-controls">
          <label>
            <span>选段起点 <b>{{ formatTime(start) }}</b></span>
            <input v-model.number="start" type="range" min="0" :max="startMax" step="0.1" :disabled="busy" @input="normalizeSelection(true)" />
          </label>
          <label>
            <span>片段长度 <b>{{ length.toFixed(1) }} 秒</b></span>
            <input v-model.number="length" type="range" min="1" :max="lengthMax" step="0.1" :disabled="busy" @input="normalizeSelection(false)" />
          </label>
        </div>

        <div v-if="busy" class="trim-progress" role="status" aria-live="polite">
          <span><i :style="{ width: progressPercent + '%' }"></i></span>
          <b>正在剪辑 {{ progress.elapsed.toFixed(1) }} / {{ progress.total.toFixed(1) }} 秒</b>
        </div>
        <p v-if="error" class="trim-error" role="alert">{{ error }}</p>

        <footer>
          <span>上传片段最长 15 秒</span>
          <div>
            <button type="button" class="secondary" :disabled="busy" @click="cancel">取消</button>
            <button type="button" class="primary" :disabled="busy || !metadataReady" @click="confirm">
              <span v-if="busy" class="button-spinner"></span>
              {{ busy ? '剪辑中' : '剪辑并上传' }}
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import {
  finiteVideoDuration,
  normalizeVideoTrimSelection,
  recordVideoElementSegment,
  trimmedVideoFileName,
  VIDEO_UPLOAD_MAX_SECONDS,
} from '../utils/video-trim.js'

const props = defineProps({ theme: { type: String, default: 'dark' } })
const open = ref(false)
const busy = ref(false)
const error = ref('')
const previewUrl = ref('')
const fileName = ref('')
const duration = ref(0)
const start = ref(0)
const length = ref(VIDEO_UPLOAD_MAX_SECONDS)
const currentTime = ref(0)
const playing = ref(false)
const metadataReady = ref(false)
const progress = ref({ elapsed: 0, total: VIDEO_UPLOAD_MAX_SECONDS })
const videoRef = ref(null)
let sourceFile = null
let resolver = null

const startMax = computed(() => Math.max(0, duration.value - 1))
const lengthMax = computed(() => Math.max(1, Math.min(VIDEO_UPLOAD_MAX_SECONDS, duration.value - start.value)))
const selectionStyle = computed(() => ({
  left: `${duration.value ? (start.value / duration.value) * 100 : 0}%`,
  width: `${duration.value ? (length.value / duration.value) * 100 : 0}%`,
}))
const playheadStyle = computed(() => ({ left: `${duration.value ? (currentTime.value / duration.value) * 100 : 0}%` }))
const progressPercent = computed(() => Math.min(100, (progress.value.elapsed / Math.max(0.1, progress.value.total)) * 100))

function formatTime(value) {
  const seconds = finiteVideoDuration(value)
  const minutes = Math.floor(seconds / 60)
  const remainder = Math.floor(seconds % 60)
  return `${minutes}:${String(remainder).padStart(2, '0')}`
}

function normalizeSelection(seek) {
  const normalized = normalizeVideoTrimSelection({ duration: duration.value, start: start.value, length: length.value })
  start.value = normalized.start
  length.value = normalized.length
  if (seek && videoRef.value) {
    videoRef.value.pause()
    videoRef.value.currentTime = normalized.start
    currentTime.value = normalized.start
    playing.value = false
  }
}

function onMetadata() {
  duration.value = finiteVideoDuration(videoRef.value?.duration, duration.value)
  metadataReady.value = duration.value > 0
  normalizeSelection(true)
}

function onTimeUpdate() {
  currentTime.value = Number(videoRef.value?.currentTime) || 0
  if (currentTime.value >= start.value + length.value - 0.03) {
    videoRef.value?.pause()
    playing.value = false
    if (videoRef.value) videoRef.value.currentTime = start.value
  }
}

async function playSelection() {
  const video = videoRef.value
  if (!video) return
  error.value = ''
  if (video.currentTime < start.value || video.currentTime >= start.value + length.value - 0.03) video.currentTime = start.value
  try {
    await video.play()
    playing.value = true
    video.addEventListener('pause', () => { playing.value = false }, { once: true })
  } catch {
    error.value = '无法播放预览，请重新选择视频'
  }
}

async function confirm() {
  if (!sourceFile || !videoRef.value || busy.value) return
  busy.value = true
  error.value = ''
  progress.value = { elapsed: 0, total: length.value }
  try {
    const result = await recordVideoElementSegment(videoRef.value, { start: start.value, length: length.value }, {
      onProgress: (value) => { progress.value = value },
    })
    const file = new File([result.blob], trimmedVideoFileName(sourceFile.name), {
      type: result.mime,
      lastModified: Date.now(),
    })
    settle({ file, duration: result.duration, start: start.value, originalDuration: duration.value })
  } catch (reason) {
    error.value = reason?.message || '视频剪辑失败，请重试'
    busy.value = false
  }
}

function cleanup() {
  videoRef.value?.pause()
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = ''
  sourceFile = null
  metadataReady.value = false
  playing.value = false
  busy.value = false
}

function settle(value) {
  const done = resolver
  resolver = null
  open.value = false
  cleanup()
  done?.(value)
}

function cancel() {
  if (!busy.value) settle(null)
}

async function show(file, metadata = {}) {
  if (resolver) settle(null)
  sourceFile = file
  fileName.value = file?.name || '视频'
  duration.value = finiteVideoDuration(metadata.duration)
  start.value = 0
  length.value = Math.min(VIDEO_UPLOAD_MAX_SECONDS, duration.value || VIDEO_UPLOAD_MAX_SECONDS)
  currentTime.value = 0
  progress.value = { elapsed: 0, total: length.value }
  error.value = ''
  previewUrl.value = URL.createObjectURL(file)
  open.value = true
  await nextTick()
  return new Promise((resolve) => { resolver = resolve })
}

onBeforeUnmount(() => {
  if (resolver) resolver(null)
  cleanup()
})

defineExpose({ show })
</script>

<style scoped>
.video-trim-backdrop { --trim-bg: var(--canvas-ui-panel, #15181d); --trim-text: var(--canvas-ui-text, #f4f6fa); --trim-muted: var(--canvas-ui-muted, #9199a6); --trim-line: var(--canvas-ui-border, rgba(255,255,255,.12)); --trim-well: var(--canvas-ui-surface, #0d0f13); --trim-scrim-default: rgba(4, 6, 9, .68); position: fixed; inset: 0; z-index: 14000; display: grid; place-items: center; padding: 20px; background: var(--wb-scrim-override, var(--trim-scrim-default)); backdrop-filter: blur(8px); color: var(--trim-text); }
.video-trim-backdrop.light { --trim-bg: var(--canvas-ui-panel, #fff); --trim-text: var(--canvas-ui-text, #20242b); --trim-muted: var(--canvas-ui-muted, #697180); --trim-line: var(--canvas-ui-border, #dfe3e8); --trim-well: var(--canvas-ui-surface, #f3f5f7); --trim-scrim-default: rgba(25, 30, 38, .28); }
.video-trim-dialog { width: min(680px, calc(100vw - 32px)); max-height: min(840px, calc(100vh - 32px)); overflow: auto; border: 1px solid var(--trim-line); border-radius: 8px; background: var(--trim-bg); box-shadow: 0 24px 72px rgba(0,0,0,.32); }
header, footer { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 18px; }
header { border-bottom: 1px solid var(--trim-line); }
header > div { min-width: 0; display: grid; gap: 4px; }
header strong { font-size: 16px; }
header span, footer > span { color: var(--trim-muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button { font: inherit; }
.icon-button { width: 34px; height: 34px; flex: 0 0 34px; display: grid; place-items: center; border: 0; border-radius: 6px; background: transparent; color: var(--trim-muted); cursor: pointer; }
.icon-button:hover { background: color-mix(in srgb, var(--trim-text) 8%, transparent); color: var(--trim-text); }
.icon-button svg, .preview-play svg { width: 19px; height: 19px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.video-trim-preview { position: relative; aspect-ratio: 16 / 9; margin: 18px 18px 10px; overflow: hidden; border-radius: 6px; background: #08090b; }
.video-trim-preview video { width: 100%; height: 100%; display: block; object-fit: contain; }
.preview-play { position: absolute; left: 50%; top: 50%; width: 48px; height: 48px; display: grid; place-items: center; transform: translate(-50%, -50%); border: 1px solid rgba(255,255,255,.24); border-radius: 50%; background: rgba(12,14,18,.7); color: white; cursor: pointer; }
.preview-play svg { width: 22px; height: 22px; margin-left: 3px; fill: currentColor; stroke: none; }
.preview-status { position: absolute; right: 10px; bottom: 10px; padding: 4px 7px; border-radius: 4px; background: rgba(9,11,14,.72); color: #fff; font: 12px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; }
.trim-timeline { position: relative; height: 22px; margin: 0 18px 12px; overflow: hidden; border-radius: 4px; background: color-mix(in srgb, var(--trim-text) 9%, transparent); }
.timeline-selection { position: absolute; inset-block: 0; min-width: 3px; background: #ff8a1f; }
.trim-timeline i { position: absolute; top: -2px; bottom: -2px; width: 2px; transform: translateX(-1px); background: var(--trim-text); }
.trim-controls { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; padding: 4px 18px 14px; }
.trim-controls label { min-width: 0; display: grid; gap: 9px; }
.trim-controls label > span { display: flex; justify-content: space-between; gap: 12px; color: var(--trim-muted); font-size: 12px; }
.trim-controls b { color: var(--trim-text); font-weight: 600; }
.trim-controls input { width: 100%; accent-color: #ff8a1f; }
.trim-progress { display: grid; gap: 8px; padding: 0 18px 14px; }
.trim-progress > span { height: 5px; overflow: hidden; border-radius: 3px; background: color-mix(in srgb, var(--trim-text) 10%, transparent); }
.trim-progress i { display: block; height: 100%; background: #ff8a1f; transition: width .08s linear; }
.trim-progress b { color: var(--trim-muted); font-size: 12px; font-weight: 500; }
.trim-error { margin: 0 18px 12px; color: #e65757; font-size: 13px; }
footer { border-top: 1px solid var(--trim-line); }
footer > div { display: flex; gap: 8px; }
footer button { height: 36px; padding: 0 14px; border-radius: 6px; cursor: pointer; }
footer button:disabled { cursor: not-allowed; opacity: .55; }
.secondary { border: 1px solid var(--trim-line); background: transparent; color: var(--trim-text); }
.primary { min-width: 112px; border: 1px solid #ff8a1f; background: #ff8a1f; color: #17120d; font-weight: 650; }
.button-spinner { display: inline-block; width: 13px; height: 13px; margin-right: 6px; vertical-align: -2px; border: 2px solid rgba(23,18,13,.3); border-top-color: #17120d; border-radius: 50%; animation: trim-spin .7s linear infinite; }
@keyframes trim-spin { to { transform: rotate(360deg); } }
@media (max-width: 620px) { .video-trim-backdrop { padding: 10px; } .video-trim-dialog { width: calc(100vw - 20px); max-height: calc(100vh - 20px); } .trim-controls { grid-template-columns: 1fr; gap: 14px; } footer { align-items: flex-end; } footer > span { white-space: normal; } }
</style>
