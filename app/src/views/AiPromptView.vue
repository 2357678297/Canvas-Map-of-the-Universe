<template>
  <div class="ai-page" style="min-height:100vh;height:auto;padding-top:88px;background:linear-gradient(rgba(0,0,0,.4),rgba(0,0,0,.4)),url(/hero-bg.png) center/cover no-repeat;background-attachment:fixed">
    <div class="studio-topbar">
      <span class="studio-title" style="visibility:hidden">AI 全能参考</span>
      <div class="floating-pills">
        <router-link to="/ai-prompt" class="pill-btn active"><span class="pill-label">智能提词</span></router-link>
        <router-link to="/ai-edit" class="pill-btn"><span class="pill-label">AI编辑图片</span></router-link>
      </div>
    </div>

    <div class="studio-body">
      <!-- Left: Config Panel -->
      <div class="studio-config">
        <div class="studio-config-scroll">
          <!-- 指定产品图 -->
          <div class="config-section config-section--ghost">
            <div class="config-label">
              指定产品图
              <span v-if="hasProductImage" class="product-badge">✓ 已上传</span>
            </div>
            <div class="upload-zone upload-zone--small" :class="{ 'upload-zone--has-image': hasProductImage }" @click="$refs.productFileInput.click()" @drop.prevent="handleProductDrop" @dragover.prevent>
              <div v-if="!hasProductImage" class="upload-zone-inner">
                <svg class="upload-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <span>上传你的产品图</span>
              </div>
              <div v-else class="upload-zone-inner">
                <svg class="upload-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <span>更换产品图</span>
              </div>
              <p class="hint">用于将参考分析结果替换为你自己的产品</p>
            </div>
            <input ref="productFileInput" type="file" accept="image/*" style="display:none" @change="handleProductFile" />
            <div v-if="hasProductImage" class="preview-grid">
              <div class="preview-item preview-item--product">
                <img :src="productImage.url" :alt="productImage.name" />
                <button class="remove-btn" @click="removeProductImage">✕</button>
              </div>
            </div>
          </div>
          <div class="config-section config-section--ghost">
            <div class="config-label">目标产品图</div>
            <div class="upload-zone" @click="$refs.fileInput.click()" @drop.prevent="handleDrop" @dragover.prevent>
              <div class="upload-zone-inner">
                <svg class="upload-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                <span>目标产品图</span>
              </div>
              <p class="hint">支持 JPG/PNG，最大 10MB，建议上传 1-25 张目标产品图</p>
            </div>
            <input ref="fileInput" type="file" accept="image/*" multiple style="display:none" @change="handleFiles" />
            <div v-if="form.referenceImages.length" class="preview-grid">
              <div v-for="(img, i) in form.referenceImages" :key="i" class="preview-item">
                <img :src="img.url" :alt="img.name" />
                <button class="remove-btn" @click="removeImage(i)">✕</button>
              </div>
            </div>
          </div>

          <!-- Submit -->
          <button class="btn-generate" @click="submitAI">
            <span v-if="sending" class="spinner" style="width:20px;height:20px;border-width:2px"></span>
            <span v-else>✦</span>
            {{ sending ? '分析中...' : '分析图片' }}
          </button>
        </div>
      </div>

      <!-- Right: Output Canvas -->
      <div class="studio-canvas">
        <div v-if="!filteredHistory.length && !sending" class="canvas-empty">
          <div class="canvas-empty-icon">💬</div>
          <p>上传产品图后点击分析</p>
        </div>
        <div v-if="filteredHistory.length || sending" class="ai-output-list">
          <div v-if="sending && !filteredHistory.length" class="ai-output-wrap">
            <div class="ai-output-loading-overlay">
              <div class="ai-loader"></div>
            </div>
          </div>
          <div v-for="(item, i) in filteredHistory" :key="item.id" class="ai-output-wrap" :style="{ animationDelay: i * 0.05 + 's' }">
            <div v-if="sending && i === 0" class="ai-output-loading-overlay">
              <div class="ai-loader"></div>
            </div>
            <div class="ai-output-header">
              <span class="ai-output-title">#{{ filteredHistory.length - i }} · {{ item.time }}</span>
              <div class="ai-output-actions">
                <button v-if="hasProductImage" class="result-btn btn-replace" :class="{ 'btn-replace--loading': replacing === item.id }" :disabled="replacing === item.id" @click="repairPrompt(item)">
                  <svg v-if="replacing !== item.id" class="btn-replace-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
                  <svg v-else class="btn-replace-icon btn-replace-icon--spin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="4.93" y1="4.93" x2="7.76" y2="7.76"/><line x1="16.24" y1="16.24" x2="19.07" y2="19.07"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/><line x1="4.93" y1="19.07" x2="7.76" y2="16.24"/><line x1="16.24" y1="7.76" x2="19.07" y2="4.93"/></svg>
                  {{ replacing === item.id ? '替换中...' : '换成我的产品' }}
                </button>
                <button class="result-btn" @click="copyOutput(item.text)">📋 复制</button>
                <button v-if="editingId !== item.id" class="result-btn" @click="startEdit(item)">✏️ 编辑</button>
                <template v-else>
                  <button class="result-btn result-btn--primary" @click="saveEdit(item)">💾 保存</button>
                  <button class="result-btn" @click="cancelEdit(item)">取消</button>
                </template>
                <button class="result-btn result-btn--danger" @click="removeOutput(i)">🗑 删除</button>
              </div>
            </div>
            <pre v-if="editingId !== item.id" class="ai-output-body" :class="{ 'ai-output-body--latest': i === 0 }">{{ item.text }}</pre>
            <textarea v-else v-model="editBuffer" class="ai-output-body ai-output-body--edit" rows="8"></textarea>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
defineOptions({ name: 'AiPromptView' })
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useApi } from '../composables/useApi'

const route = useRoute()
const { api, user, checkAuth } = useApi()
const aiPromptCost = 30

const form = reactive({
  referenceImages: [],
})

const OUTPUT_STORAGE_KEY = 'ai-prompt-history'
let outputIdCounter = 0
const outputHistory = ref([])
const sendingCount = ref(0)
const sending = computed(() => sendingCount.value > 0)

// 按模式过滤（始终是 extract）
const filteredHistory = computed(() => outputHistory.value)

// 从 localStorage 恢复历史
onMounted(() => {
  try {
    const saved = localStorage.getItem(OUTPUT_STORAGE_KEY)
    if (saved) outputHistory.value = JSON.parse(saved)
    outputIdCounter = outputHistory.value.length ? Math.max(...outputHistory.value.map(i => i.id), 0) : 0
  } catch { /* ignore */ }

  // 从案例跳转接收参数
  const q = route.query
  if (q.prompt) {
    form.referenceImages = []
    const timeStr = new Date().toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
    outputHistory.value.unshift({ id: ++outputIdCounter, text: q.prompt, time: timeStr + '（来自案例）' })
    window.dispatchEvent(new CustomEvent('app-toast', {
      detail: { message: '已加载案例提示词，可上传你的产品图后点击分析', type: 'info', duration: 4000 }
    }))
  }
})

// 历史变化时持久化
watch(outputHistory, (val) => {
  try { localStorage.setItem(OUTPUT_STORAGE_KEY, JSON.stringify(val)) } catch { /* ignore */ }
}, { deep: true })

const fileInput = ref(null)
const productFileInput = ref(null)

// 指定产品图
const productImage = ref(null)
const hasProductImage = computed(() => !!productImage.value)
const replacing = ref(null)

const handleProductFile = (e) => {
  const file = e.target.files?.[0]
  if (!file) return
  if (file.size > 10 * 1024 * 1024) { window.$toast('图片过大，最大 10MB', 'warning'); return }
  if (productImage.value) URL.revokeObjectURL(productImage.value.url)
  productImage.value = { name: file.name, url: URL.createObjectURL(file), file }
  e.target.value = ''
}

const handleProductDrop = (e) => {
  const file = e.dataTransfer.files?.[0]
  if (!file) return
  if (file.size > 10 * 1024 * 1024) { window.$toast('图片过大，最大 10MB', 'warning'); return }
  if (productImage.value) URL.revokeObjectURL(productImage.value.url)
  productImage.value = { name: file.name, url: URL.createObjectURL(file), file }
}

const removeProductImage = () => {
  URL.revokeObjectURL(productImage.value.url)
  productImage.value = null
}

const handleFiles = (e) => {
  const files = e.target?.files || e.dataTransfer?.files
  if (!files?.length) return
  for (const file of files) {
    if (form.referenceImages.length >= 25) break
    if (file.size > 10 * 1024 * 1024) continue
    form.referenceImages.push({ name: file.name, url: URL.createObjectURL(file), file })
  }
  if (e.target) e.target.value = ''
}

const handleDrop = (e) => {
  handleFiles({ target: { files: e.dataTransfer.files } })
}

const removeImage = (i) => {
  const img = form.referenceImages[i]
  if (img.url.startsWith('blob:')) URL.revokeObjectURL(img.url)
  form.referenceImages.splice(i, 1)
}

const submitAI = async () => {
  sendingCount.value++
  try {
    const body = {
      mode: 'extract',
      prompt: '',
      ratio: '1:1',
      resolution: '1024x1024',
      lang: 'zh-CN',
      count: 1,
      referenceImages: [],
    }
    for (const img of form.referenceImages) {
      if (img.file) {
        const buf = await img.file.arrayBuffer()
        const bytes = new Uint8Array(buf)
        let bin = ''
        for (const b of bytes) bin += String.fromCharCode(b)
        body.referenceImages.push({ base64: btoa(bin), name: img.name })
      }
    }
    const result = await api.request('POST', '/api/ai-prompt', body)
    const text = result.text || result.content || JSON.stringify(result)
    const now = new Date()
    const timeStr = now.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
    outputHistory.value.unshift({ id: ++outputIdCounter, text, time: timeStr })

    // 扣除积分 → 刷新用户积分 + 弹出提示
    await checkAuth()
    window.dispatchEvent(new CustomEvent('app-credits-updated'))
    window.dispatchEvent(new CustomEvent('app-toast', {
      detail: { message: '积分 -' + (result.cost || aiPromptCost) + '  (剩余 ' + (user.value?.credits ?? '?') + ')', type: 'success', duration: 3000 }
    }))
  } catch (e) {
    let msg = '生成错误，请联系管理员'
    let type = 'error'

    if (e.status === 401) {
      msg = '登录已过期，请重新登录'
    } else if (e.status === 402) {
      msg = '积分不足（还需 ' + (e.needed || '?') + '，当前 ' + (e.remaining || '?') + '）'
    } else if (e.status === 0 || e.message?.includes?.('timeout')) {
      msg = '请求超时，请重试'
    } else if (e.status === 502) {
      msg = 'AI 服务暂不可用，请稍后重试'
    } else if (!navigator.onLine) {
      msg = '网络已断开，请检查连接'
    }

    window.dispatchEvent(new CustomEvent('app-toast', {
      detail: { message: msg, type, duration: 4000 }
    }))
  } finally {
    sendingCount.value = Math.max(0, sendingCount.value - 1)
  }
}

const copyOutput = async (text) => {
  try {
    await navigator.clipboard.writeText(text)
    window.dispatchEvent(new CustomEvent('app-toast', {
      detail: { message: '已复制到剪贴板', type: 'success', duration: 2000 }
    }))
  } catch {
    // fallback: 选中 textarea 手动复制
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
    window.dispatchEvent(new CustomEvent('app-toast', {
      detail: { message: '已复制到剪贴板', type: 'success', duration: 2000 }
    }))
  }
}

const removeOutput = (i) => {
  outputHistory.value.splice(i, 1)
}

// 编辑功能
const editingId = ref(null)
const editBuffer = ref('')

const startEdit = (item) => {
  editingId.value = item.id
  editBuffer.value = item.text
}
const saveEdit = (item) => {
  item.text = editBuffer.value
  editingId.value = null
  editBuffer.value = ''
}
const cancelEdit = () => {
  editingId.value = null
  editBuffer.value = ''
}

// 换成我的产品（repairPrompt）
const repairPrompt = async (item) => {
  if (!productImage.value) return
  replacing.value = item.id
  try {
    const file = productImage.value.file
    const buf = await file.arrayBuffer()
    const bytes = new Uint8Array(buf)
    let bin = ''
    for (const b of bytes) bin += String.fromCharCode(b)
    const productBase64 = btoa(bin)
    const result = await api.request('POST', '/api/ai-prompt', {
      mode: 'replace',
      prompt: item.text,
      ratio: '1:1',
      resolution: '1024x1024',
      lang: 'zh-CN',
      count: 1,
      referenceImages: [{ base64: productBase64, name: file.name }],
    })
    const text = result.text || result.content || JSON.stringify(result)
    const now = new Date()
    const timeStr = now.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
    outputHistory.value.unshift({ id: ++outputIdCounter, text, time: timeStr })
    // 扣积分
    await checkAuth()
    window.dispatchEvent(new CustomEvent('app-credits-updated'))
    window.dispatchEvent(new CustomEvent('app-toast', {
      detail: { message: '积分 -' + (result.cost || aiPromptCost) + '  (剩余 ' + (user.value?.credits ?? '?') + ')', type: 'success', duration: 3000 }
    }))
  } catch (e) {
    let msg = '替换失败，请稍后重试'

    if (e.status === 401) {
      msg = '登录已过期，请重新登录'
    } else if (e.status === 402) {
      msg = '积分不足（还需 ' + (e.needed || '?') + '，当前 ' + (e.remaining || '?') + '）'
    } else if (e.status === 0 || e.message?.includes?.('timeout')) {
      msg = '替换请求超时，请重试'
    } else if (e.status === 502) {
      msg = '替换服务暂不可用，请稍后重试'
    }

    window.dispatchEvent(new CustomEvent('app-toast', {
      detail: { message: msg, type: 'error', duration: 4000 }
    }))
  } finally {
    replacing.value = null
  }
}
</script>

<style scoped>
/* ─── 2-column layout ─── */
.studio-body { display: flex; gap: 20px; max-width: 1400px; margin: 0 auto; padding: 16px 24px; min-height: calc(100vh - 90px); }
.studio-config { width: 40%; min-width: 300px; max-width: 560px; flex-shrink: 0; }
.studio-config-scroll { display: flex; flex-direction: column; gap: 20px; width: 100%; }
.studio-canvas { flex: 1; min-width: 0; max-width: 75%; }

/* ─── Output panel ─── */
.ai-output-wrap { flex: 1; display: flex; flex-direction: column; }
.ai-output-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.ai-output-title { font-size: 14px; font-weight: 600; color: var(--text-dim); }
.ai-output-actions { display: flex; gap: 8px; }
.ai-output-body {
  flex: 1; background: rgba(0,0,0,.3); border: 1px solid rgba(124,58,237,.2); border-radius: 12px;
  padding: 20px; font-size: 14px; line-height: 1.7; color: rgba(255,255,255,.85);
  white-space: pre-wrap; word-break: break-word; overflow-y: auto; min-height: 300px; max-height: 600px;
  margin: 0; font-family: inherit;
}
.ai-output-body--latest {
  background: rgba(0,0,0,.6) !important;
}
.ai-output-body--edit {
  background: rgba(0,0,0,.5) !important;
  border: 1px solid rgba(124,58,237,.4) !important;
  resize: vertical;
  font-family: inherit;
  outline: none;
  color: rgba(255,255,255,.85);
  line-height: 1.7;
}

/* ─── Topbar pills ─── */
.studio-topbar { display: flex; align-items: center; justify-content: center; padding: 12px 24px; }
.floating-pills { display: flex; gap: 12px; width: 100%; max-width: 520px; }
.pill-btn { flex: 1; text-align: center; padding: 8px 12px; border-radius: 9999px; border: 1px solid rgba(255,255,255,.1); background: rgba(0,0,0,.25); color: var(--text-dim); font-size: 13px; cursor: pointer; transition: all .3s; white-space: nowrap; text-decoration: none; display: block; }
.pill-btn.active { background: linear-gradient(135deg, rgba(124,58,237,.4), rgba(124,58,237,.15)); border-color: rgba(124,58,237,.4); color: #fff; font-weight: 600; }
.pill-btn:hover:not(.active) { border-color: rgba(255,255,255,.2); color: var(--text-dim); }

/* ─── Output list ─── */
.ai-output-list { display: flex; flex-direction: column; gap: 12px; }
.ai-output-wrap { animation: fadeIn .35s var(--ease-out-expo) both; position: relative; }
.ai-output-loading-overlay {
  position: absolute; inset: 0; z-index: 10;
  background: rgba(0,0,0,.5); border-radius: 12px;
  display: flex; align-items: center; justify-content: center;
}
.ai-loader {
  width: 36px; height: 36px;
  border: 3px solid rgba(255,255,255,.15);
  border-top-color: #fff;
  border-radius: 50%;
  animation: aiSpin .7s linear infinite;
}
@keyframes aiSpin { to { transform: rotate(360deg) } }

/* ─── Form elements ─── */
.config-section { background: rgba(0,0,0,.25); border: 1px solid rgba(124,58,237,.15); border-radius: 16px; padding: 16px; }
.config-section--ghost { background: transparent !important; border: none !important; padding: 0 !important; }
.config-label { font-size: 13px; font-weight: 600; color: var(--text-muted); margin-bottom: 10px; }

/* ─── Upload zone ─── */
.upload-zone { padding: 24px; border: 2px dashed rgba(124,58,237,.3); border-radius: 14px; text-align: center; cursor: pointer; background: rgba(124,58,237,.04); transition: all .3s; }
.upload-zone--small { padding: 16px; }
.upload-zone:hover { border-color: rgba(124,58,237,.6); background: rgba(124,58,237,.08); }
.upload-zone-inner { display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 12px; }
.upload-icon { opacity: .5; flex-shrink: 0; }
.hint { font-size: 11px; color: rgba(255,255,255,.25); margin-top: 10px; }
.preview-grid { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.preview-item { position: relative; width: 72px; height: 72px; border-radius: 10px; overflow: hidden; border: 1px solid rgba(255,255,255,.1); }
.preview-item--product { width: 88px; height: 88px; border-color: var(--accent2); box-shadow: 0 0 12px rgba(124,58,237,.2); }
.preview-item img { width: 100%; height: 100%; object-fit: cover; }
.remove-btn { position: absolute; top: 2px; right: 2px; width: 20px; height: 20px; border-radius: 50%; background: rgba(0,0,0,.6); border: none; color: #fff; font-size: 11px; cursor: pointer; display: flex; align-items: center; justify-content: center; }

/* ─── Buttons ─── */
.btn-generate { width: 100%; padding: 12px; border-radius: 12px; border: none; background: linear-gradient(135deg, rgba(124,58,237,.5), rgba(124,58,237,.2)); color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; transition: all .3s; display: flex; align-items: center; justify-content: center; gap: 8px; }
.btn-generate:hover { background: linear-gradient(135deg, rgba(124,58,237,.65), rgba(124,58,237,.3)); transform: translateY(-1px); }
.result-btn { padding: 6px 14px; border-radius: 8px; border: 1px solid rgba(255,255,255,.1); background: rgba(0,0,0,.3); color: var(--text-dim); font-size: 12px; cursor: pointer; transition: all .2s; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.result-btn:hover { border-color: rgba(124,58,237,.4); color: #fff; }
.result-btn--danger { border-color: rgba(239,68,68,.3); color: rgba(239,68,68,.7); }
.result-btn--danger:hover { border-color: rgba(239,68,68,.6); color: #ef4444; background: rgba(239,68,68,.1); }
.result-btn--primary { border-color: rgba(124,58,237,.5); color: var(--accent2); font-weight: 500; }
.result-btn--primary:hover { background: rgba(124,58,237,.15); border-color: var(--accent2); }

/* 产品替换按钮 */
.btn-replace { border-color: rgba(124,58,237,.4); color: var(--accent2); background: rgba(124,58,237,.08); font-weight: 500; }
.btn-replace:hover:not(:disabled) { border-color: var(--accent2); background: rgba(124,58,237,.18); box-shadow: 0 0 16px rgba(124,58,237,.15); }
.btn-replace:disabled { opacity: .5; cursor: not-allowed; }
.btn-replace--loading { border-color: rgba(124,58,237,.3); }
.btn-replace-icon { flex-shrink: 0; opacity: .8; }
.btn-replace:hover .btn-replace-icon { opacity: 1; }
.btn-replace-icon--spin { animation: iconSpin .8s linear infinite; }
@keyframes iconSpin { to { transform: rotate(360deg) } }

/* 产品图区域 */
.product-badge { display: inline-block; font-size: 11px; font-weight: 500; color: #22c55e; margin-left: 6px; }
.upload-zone--small { padding: 16px; }
.upload-zone--has-image { border-color: rgba(34,197,94,.3); background: rgba(34,197,94,.04); }
.upload-zone--has-image:hover { border-color: rgba(34,197,94,.5); }

/* ─── Canvas empty state ─── */
.canvas-empty { flex: 1; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 16px; animation: fadeIn .6s var(--ease-out-expo); text-align: center; }
.canvas-empty-icon { font-size: 48px; opacity: .4; margin-bottom: 4px; }

/* ─── Spinner ─── */
.spinner { width: 20px; height: 20px; border: 2px solid rgba(255,255,255,.15); border-top-color: rgba(124,58,237,.8); border-radius: 50%; animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg) } }
@keyframes fadeIn { from { opacity:0;transform:translateY(10px) } to { opacity:1;transform:translateY(0) } }

/* ─── Responsive ─── */
@media (max-width: 900px) {
  .studio-body { flex-direction: column; }
  .studio-config { width: 100%; min-width: 0; }
}

/* 极简白模式 */
[data-theme="light"] .hint { color: rgba(0,0,0,0.25) !important; }
[data-theme="light"] .pill-btn { color: rgba(0,0,0,0.45) !important; border-color: rgba(0,0,0,0.08) !important; background: rgba(255,255,255,0.4) !important; }
[data-theme="light"] .pill-btn.active { color: #6c5ce7 !important; background: rgba(108,92,231,0.08) !important; border-color: rgba(108,92,231,0.2) !important; }

@media (max-width: 768px) { .ai-param-grid { grid-template-columns: 1fr !important; } }

/* Theme contract bridge for the prompt workspace. */
.ai-page .ai-output-body,.ai-page .config-section{border-color:color-mix(in srgb,var(--ui-border,#354258) 70%,transparent)}
.ai-page .pill-btn.active{background:color-mix(in srgb,var(--ui-action,#2563EB) 22%,var(--ui-surface,#111827));border-color:var(--ui-action,#2563EB);color:var(--ui-link,#8AB4FF)}
.ai-page .model-tier-btn.active{background:color-mix(in srgb,var(--ui-action,#2563EB) 22%,var(--ui-surface,#111827));border-color:var(--ui-action,#2563EB);color:var(--ui-link,#8AB4FF)}
.ai-page .model-tier-btn:hover:not(.active),.ai-page .result-btn--primary:hover,.ai-page .upload-zone:hover,.ai-page .btn-replace:hover:not(:disabled){border-color:color-mix(in srgb,var(--ui-action,#2563EB) 55%,transparent);background:color-mix(in srgb,var(--ui-action,#2563EB) 8%,transparent)}
.ai-page .form-input:focus,.ai-page .form-textarea:focus{border-color:var(--ui-focus,#8AB4FF);box-shadow:0 0 0 3px color-mix(in srgb,var(--ui-focus,#8AB4FF) 20%,transparent)}
.ai-page .upload-zone{border-color:color-mix(in srgb,var(--ui-action,#2563EB) 42%,transparent);background:color-mix(in srgb,var(--ui-action,#2563EB) 4%,transparent)}
.ai-page .btn-generate{background:var(--ui-action,#2563EB);color:var(--ui-on-action,#fff)}
.ai-page .btn-generate:hover{background:color-mix(in srgb,var(--ui-action,#2563EB) 82%,var(--ui-text,#172033))}
.ai-page .result-btn--primary,.ai-page .btn-replace{border-color:color-mix(in srgb,var(--ui-action,#2563EB) 50%,transparent);color:var(--ui-link,var(--ui-action,#2563EB))}
.ai-page .spinner{border-top-color:var(--ui-action,#2563EB)}
:global([data-theme="light"]) .ai-page .hint{color:var(--ui-muted,#536173)!important}
:global([data-theme="light"]) .ai-page .pill-btn{color:var(--ui-muted,#536173)!important;border-color:var(--ui-border,#D7DDE6)!important;background:var(--ui-surface,#fff)!important}
:global([data-theme="light"]) .ai-page .pill-btn.active{color:var(--ui-link,#1D4ED8)!important;background:color-mix(in srgb,var(--ui-action,#2563EB) 9%,#fff)!important;border-color:color-mix(in srgb,var(--ui-action,#2563EB) 35%,transparent)!important}
:global([data-theme="light"]) .ai-page .form-input,
:global([data-theme="light"]) .ai-page .form-textarea{color:var(--ui-text,#172033)!important;background:var(--ui-surface,#fff)!important;border-color:var(--ui-border,#D7DDE6)}
:global([data-theme="light"]) .ai-page .form-textarea::placeholder{color:var(--ui-subtle,#5C687A)!important}
</style>
