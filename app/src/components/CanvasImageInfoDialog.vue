<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="canvas-image-info"
      aria-labelledby="canvas-image-info-title"
      aria-describedby="canvas-image-info-help"
      @cancel.prevent="dismiss"
      @click.self="dismiss"
      @keydown.stop
      @keyup.stop
    >
      <div class="image-info-layout">
        <header class="image-info-header">
          <div>
            <h2 id="canvas-image-info-title">图片信息</h2>
            <p id="canvas-image-info-help">图片属性与可分享的生成参数</p>
          </div>
          <button type="button" class="image-info-close" aria-label="关闭图片信息" autofocus @click="dismiss">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
          </button>
        </header>
        <div class="image-info-fields" :aria-busy="loading">
          <p v-if="loading" class="image-info-message" role="status">正在读取原图属性…</p>
          <template v-else>
            <p v-if="!original?.width" class="image-info-message">原图属性暂不可用，以下为已知信息。</p>
            <dl v-if="rows.picture.length" class="image-info-grid">
              <div v-for="[label, value] in rows.picture" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
            </dl>
            <p v-else class="image-info-message">暂无可显示的图片属性。</p>
            <template v-if="rows.parameters.length">
              <h3>生成参数</h3>
              <dl class="image-info-grid">
                <div v-for="[label, value] in rows.parameters" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
              </dl>
            </template>
          </template>
        </div>
        <section v-if="!loading && assetId && host?.running" class="image-info-json" aria-label="本地 URL 图床">
          <div class="image-info-json-header">
            <label for="image-info-share-url">{{ host.public ? '公网临时链接' : '本机临时链接' }}</label>
            <button type="button" class="image-info-copy" :disabled="linkBusy" @click="shareLink">{{ linkBusy ? '正在生成…' : link ? '复制链接' : '生成临时链接' }}</button>
          </div>
          <input v-if="link" id="image-info-share-url" ref="linkField" aria-label="临时图片链接" :value="link" readonly @focus="$event.target.select()"/>
          <p class="image-info-message" role="status">{{ linkStatus || (host.public ? '持有链接的人可取图。' : '仅本机可取图。') + `链接有效期 ${REFERENCE_LINK_MINUTES} 分钟，关闭图床即失效。` }}</p>
        </section>
        <section v-if="!loading" class="image-info-json" aria-labelledby="canvas-image-info-json-label">
          <div class="image-info-json-header">
            <label id="canvas-image-info-json-label" for="canvas-image-info-json">脱敏 JSON</label>
            <button type="button" class="image-info-copy" @click="copyJson">复制 JSON</button>
          </div>
          <textarea id="canvas-image-info-json" ref="code" :value="jsonText" readonly spellcheck="false" rows="9" />
          <p class="image-info-copy-status" role="status">{{ copyStatus }}</p>
        </section>
      </div>
    </dialog>
  </Teleport>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { canvasImageInfo, imageInfoRows } from '../utils/canvas-image-info.js'
import { isDesktopStudio, studioRequest } from '../utils/desktopStudio.js'
import { REFERENCE_LINK_MINUTES } from '../../shared/reference-preferences.js'

const host = shallowRef(null), link = ref(''), linkField = ref(null), linkStatus = ref(''), linkBusy = ref(false)
let expires
async function shareLink() {
  if (linkBusy.value) return
  if (link.value) {
    linkField.value?.select()
    try {
      if (!document.execCommand('copy')) await navigator.clipboard.writeText(link.value)
      linkStatus.value = '已复制。' + expiryText.value
    } catch { linkStatus.value = '链接已选中，请按 Ctrl + C 复制。' }
    return
  }
  linkBusy.value = true
  try {
    const data = await studioRequest('reference-host/link', 'POST', { assetId: props.assetId })
    if (controller.signal.aborted) return
    link.value = data.url
    expiryText.value = `有效至 ${new Date(data.expiresAt).toLocaleTimeString('zh-CN',{hour12:false})}，关闭图床即失效。`
    linkStatus.value = expiryText.value
    expires = setTimeout(() => { link.value = ''; linkStatus.value = '链接已过期。' }, Math.max(0, data.expiresAt - Date.now()))
  } catch (e) { linkStatus.value = e.message }
  finally { linkBusy.value = false }
}
const expiryText = ref('')

const props = defineProps({ card: { type: Object, required: true }, assetId: { type: String, default: '' } })
const emit = defineEmits(['close'])
const dialog = ref(null)
const code = ref(null)
const original = shallowRef(null)
const loading = ref(Boolean(props.assetId))
const copyStatus = ref('')
const controller = new AbortController()
const report = computed(() => canvasImageInfo(props.card, original.value))
const rows = computed(() => imageInfoRows(report.value))
const jsonText = computed(() => JSON.stringify(report.value, null, 2))

onMounted(async () => {
  dialog.value.showModal()
  if (!props.assetId) return
  if (isDesktopStudio) studioRequest('reference-host').then(state => { host.value = state }).catch(() => {})
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4000)])
    const response = await fetch(`/api/canvas/images/${encodeURIComponent(props.assetId)}/info`, { signal })
    if (response.ok) original.value = (await response.json()).image
  } catch { /* The canvas still has the decoded image dimensions in older projects or if the file was moved. */ }
  finally { loading.value = false }
})

onBeforeUnmount(() => {
  controller.abort()
  clearTimeout(expires)
  if (dialog.value?.open) dialog.value.close()
})

function dismiss() {
  emit('close')
}

async function copyJson() {
  const focused = document.activeElement
  try {
    code.value.select()
    if (!document.execCommand('copy')) await navigator.clipboard.writeText(jsonText.value)
    copyStatus.value = '已复制'
  } catch {
    copyStatus.value = '复制失败，可选中 JSON 手动复制。'
  } finally {
    focused?.focus({ preventScroll: true })
  }
}
</script>

<style scoped>
.canvas-image-info {
  position: fixed;
  inset: 0;
  margin: auto;
  box-sizing: border-box;
  width: min(540px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  padding: 0;
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--wb-float-border, var(--ui-border));
  border-radius: 18px;
  background-color: var(--ui-surface);
  background-image: linear-gradient(var(--wb-float-bg, transparent), var(--wb-float-bg, transparent));
  color: var(--ui-text);
  box-shadow: var(--wb-float-shadow);
}
.canvas-image-info::backdrop { background: var(--wb-scrim, rgba(4, 6, 10, .62)); }
.image-info-layout { display: grid; gap: 14px; padding: clamp(14px, 4vw, 20px); }
.image-info-header, .image-info-json-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.image-info-header h2 { margin: 0 0 5px; font-size: 18px; line-height: 1.4; }
.image-info-header p, .image-info-message, .image-info-copy-status { margin: 0; color: var(--ui-muted); font-size: 12px; line-height: 1.55; }
.image-info-fields { display: grid; gap: 8px; }
.image-info-fields h3 { margin: 6px 0 0; font-size: 13px; }
.image-info-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1px; margin: 0; overflow: hidden; border: 1px solid var(--ui-border); border-radius: 10px; background: var(--ui-border); }
.image-info-grid > div { min-width: 0; padding: 7px 11px; background: var(--ui-surface); }
.image-info-grid > div:last-child:nth-child(odd) { grid-column: 1 / -1; }
.image-info-grid dt { color: var(--ui-muted); font-size: 12px; line-height: 1.4; }
.image-info-grid dd { margin: 3px 0 0; font-size: 13px; font-weight: 600; line-height: 1.4; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.image-info-json { display: grid; gap: 8px; }
.image-info-json-header { align-items: center; }
.image-info-json-header label { font-size: 13px; font-weight: 600; }
.image-info-json input[readonly] { width: 100%; min-width: 0; box-sizing: border-box; border: 1px solid var(--ui-border); border-radius: 8px; padding: 8px 10px; background: var(--ui-surface); color: inherit; font-size: 13px; }
.image-info-json textarea {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: clamp(108px, 22dvh, 180px);
  padding: 10px 12px;
  resize: none;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-sunken, var(--ui-surface));
  color: inherit;
  font: 12px/1.5 var(--font-mono, ui-monospace, Consolas, monospace);
}
.image-info-copy-status:empty { display: none; }
.image-info-close, .image-info-copy {
  flex: none;
  min-height: 34px;
  padding: 0 11px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface-raised, var(--ui-surface));
  color: inherit;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.image-info-close { display: grid; place-items: center; width: 34px; padding: 0; }
.image-info-close svg { width: 17px; height: 17px; }
.image-info-close:hover, .image-info-copy:hover { background: var(--wb-hover, var(--ui-surface)); }
.canvas-image-info :focus-visible { outline: 2px solid var(--ui-focus, var(--ui-action)); outline-offset: 2px; }
</style>
