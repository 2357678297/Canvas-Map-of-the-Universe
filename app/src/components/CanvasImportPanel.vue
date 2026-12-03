<template>
  <div v-if="panelOpen" class="canvas-import-panel" @pointerdown.stop @pointerup.stop @wheel.stop.prevent>
    <div class="cip-head">
      <strong>导入画布</strong>
      <button type="button" class="cip-close" title="关闭导入面板" aria-label="关闭导入面板" @click="closePanel">×</button>
    </div>

    <div v-if="isRunning" class="cip-body">
      <div class="cip-progress-row">
        <div class="cip-progress-track">
          <div class="cip-progress-fill" :style="{ width: progress + '%' }"></div>
        </div>
        <span class="cip-progress-label">{{ progress }}%</span>
      </div>
      <p class="cip-phase">{{ statusLabel }}</p>
      <p v-if="errorMessage" class="cip-error">{{ errorMessage }}</p>
      <button type="button" class="cip-btn danger" @click="cancel">取消导入</button>
    </div>

    <div v-else-if="result" class="cip-body">
      <p class="cip-done">导入完成，共 {{ result.nodes.length }} 个节点</p>
      <p v-if="warnings.length" class="cip-warning">
        <template v-for="(warning, index) in warnings" :key="index">{{ warning }}<br /></template>
      </p>
      <div class="cip-actions">
        <button type="button" class="cip-btn accent" :disabled="inserting || insertedCount > 0" @click="insertBatch">
          {{ insertedCount ? `已放入画布（${insertedCount}）` : '放入画布' }}
        </button>
        <button v-if="canUndo" type="button" class="cip-btn" @click="undoBatch">撤销本次插入</button>
        <button type="button" class="cip-btn" @click="resetResult">重新导入</button>
      </div>
      <p v-if="errorMessage" class="cip-error">{{ errorMessage }}</p>
    </div>

    <div v-else class="cip-body">
      <button type="button" class="cip-upload" @click="pickImage">
        <span class="cip-upload-icon">+</span>
        <span>上传图片导入</span>
        <small>PNG / JPEG / WebP / GIF，最大 48MB</small>
      </button>
      <input
        :key="fileInputKey"
        ref="fileInput"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        class="cip-file"
        @change="onFileChange"
      />

      <div class="cip-divider"><span>或</span></div>

      <div class="cip-shot">
        <p class="cip-shot-title">网页截图导入</p>
        <p v-if="extensionReady" class="cip-shot-hint">点击浏览器工具栏中的“WalAngX 截图导入”扩展图标，截图会自动进入导入流程。</p>
        <template v-else>
          <p class="cip-shot-hint">需要先安装“WalAngX 截图导入”扩展，截取当前网页后即可导入画布。</p>
          <button v-if="extensionInstalled" type="button" class="cip-btn" @click="refreshExtension">重试检测</button>
          <a v-else class="cip-btn accent" :href="extensionGuideUrl" target="_blank" rel="noreferrer noopener">查看安装说明</a>
        </template>
      </div>

      <p v-if="errorMessage" class="cip-error">{{ errorMessage }}</p>
      <p v-if="busy" class="cip-phase">正在上传…</p>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useCanvasImport } from '../composables/useCanvasImport.js'

const props = defineProps({
  http: { type: Function, required: true },
  uploadFile: { type: Function, default: null },
  onInsertBatch: { type: Function, default: null },
  onUndoBatch: { type: Function, default: null },
  getViewport: { type: Function, default: null },
  getCamera: { type: Function, default: null },
  getExistingIds: { type: Function, default: null },
  getZBase: { type: Function, default: null },
  getCanvasId: { type: Function, default: null },
})

const fileInput = ref(null)
const inserting = ref(false)

const ci = useCanvasImport({
  http: props.http,
  uploadFile: props.uploadFile || undefined,
  getCanvasId: props.getCanvasId || undefined,
  getViewport: props.getViewport || undefined,
  getCamera: props.getCamera || undefined,
  getExistingIds: props.getExistingIds || undefined,
  getZBase: props.getZBase || undefined,
  onInsertBatch: props.onInsertBatch || undefined,
  onUndoBatch: props.onUndoBatch || undefined,
})

const panelOpen = computed(() => ci.panelOpen.value)
const progress = computed(() => ci.progress.value)
const statusLabel = computed(() => ci.statusLabel.value)
const errorMessage = computed(() => ci.errorMessage.value)
const isRunning = computed(() => ci.isRunning.value)
const result = computed(() => ci.result.value)
const warnings = computed(() => ci.warnings.value)
const canUndo = computed(() => ci.canUndo.value)
const insertedCount = computed(() => ci.insertedCount.value)
const busy = computed(() => ci.busy.value)
const extensionReady = computed(() => ci.extensionState.value.ready)
const extensionInstalled = computed(() => ci.extensionState.value.installed)
const fileInputKey = computed(() => ci.fileInputKey.value)

const extensionGuideUrl = '/docs/canvas-import-admin.html'

function openPanel() {
  ci.openPanel()
  ci.refreshExtension()
}

function closePanel() {
  ci.closePanel()
}

function resetResult() {
  ci.result.value = null
  ci.lastInsertion.value = null
  ci.errorMessage.value = ''
}

function pickImage() {
  if (fileInput.value) fileInput.value.value = ''
  fileInput.value?.click()
}

function onFileChange(event) {
  const file = event.target?.files?.[0]
  if (file) void ci.submitImage(file)
}

async function insertBatch() {
  inserting.value = true
  try {
    await ci.insertResult()
  } finally {
    inserting.value = false
  }
}

function undoBatch() {
  void ci.undoInsert()
}

let autoInsertedTaskId = ''
watch(result, async (value) => {
  const taskId = String(value?.importTaskId || '')
  if (!taskId || taskId === autoInsertedTaskId) return
  autoInsertedTaskId = taskId
  await insertBatch()
})

onMounted(() => ci.startBridge())

defineExpose({ openPanel, closePanel, insertBatch })
</script>

<style scoped>
.canvas-import-panel {
  position: absolute;
  right: 16px;
  top: 74px;
  z-index: 60;
  width: min(320px, calc(100vw - 32px));
  border-radius: 8px;
  border: 1px solid var(--be, var(--border, rgba(255, 255, 255, 0.1)));
  background: var(--panel-bg, var(--surface, rgba(20, 22, 30, 0.92)));
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
  color: var(--tx, var(--text, #fafafa));
  overflow: hidden;
  font-size: 13px;
}
.cip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--be, var(--border, rgba(255, 255, 255, 0.1)));
}
.cip-head strong { font-size: 14px; }
.cip-close {
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 8px;
  opacity: 0.7;
}
.cip-close:hover { opacity: 1; background: rgba(127, 127, 127, 0.15); }
.cip-body { padding: 14px 12px 16px; display: flex; flex-direction: column; gap: 10px; }
.cip-upload {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 18px 10px;
  border-radius: 12px;
  border: 1px dashed var(--be, var(--border, rgba(255, 255, 255, 0.2)));
  background: rgba(127, 127, 127, 0.06);
  color: inherit;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.cip-upload:hover { border-color: var(--accent, #2563eb); background: rgba(37, 99, 235, 0.08); }
.cip-upload-icon {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 18px;
  background: var(--accent, #2563eb);
  color: #fff;
}
.cip-upload small { color: var(--tx-muted, var(--text-muted, rgba(255, 255, 255, 0.5))); font-size: 11px; }
.cip-file { display: none; }
.cip-divider {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--tx-muted, var(--text-muted, rgba(255, 255, 255, 0.5)));
  font-size: 11px;
}
.cip-divider::before, .cip-divider::after { content: ''; flex: 1; height: 1px; background: var(--be, var(--border, rgba(255, 255, 255, 0.1))); }
.cip-shot { display: flex; flex-direction: column; gap: 6px; }
.cip-shot-title { font-weight: 700; margin: 0; }
.cip-shot-hint { margin: 0; color: var(--tx-muted, var(--text-muted, rgba(255, 255, 255, 0.6))); line-height: 1.5; }
.cip-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.cip-btn {
  border: 1px solid var(--be, var(--border, rgba(255, 255, 255, 0.2)));
  background: rgba(127, 127, 127, 0.1);
  color: inherit;
  padding: 7px 12px;
  border-radius: 9px;
  cursor: pointer;
  font-size: 12px;
  text-align: center;
  text-decoration: none;
}
.cip-btn.accent { background: var(--accent, #2563eb); border-color: transparent; color: #fff; }
.cip-btn.danger { background: rgba(239, 68, 68, 0.16); border-color: rgba(239, 68, 68, 0.5); color: var(--red, #ef4444); }
.cip-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.cip-progress-row { display: flex; align-items: center; gap: 8px; }
.cip-progress-track { flex: 1; height: 8px; border-radius: 999px; background: rgba(127, 127, 127, 0.2); overflow: hidden; }
.cip-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--accent, #2563eb);
  transition: width 0.3s ease;
}
.cip-progress-label { font-size: 12px; font-variant-numeric: tabular-nums; min-width: 34px; text-align: right; }
.cip-phase { margin: 0; color: var(--tx-dim, var(--text-dim, rgba(255, 255, 255, 0.7))); }
.cip-done { margin: 0; font-weight: 700; }
.cip-error { margin: 0; color: var(--red, #ef4444); line-height: 1.5; }
.cip-warning { margin: 0; color: #d97706; line-height: 1.5; font-size: 12px; }
</style>
