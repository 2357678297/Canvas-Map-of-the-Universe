<template>
  <div class="ai-page" style="min-height:100vh;height:auto;padding-top:88px;background:linear-gradient(rgba(0,0,0,.4),rgba(0,0,0,.4)),url(/hero-bg.png) center/cover no-repeat;background-attachment:fixed">
    <div class="studio-topbar">
      <span class="studio-title" style="visibility:hidden">AI 全能参考</span>
      <div class="floating-pills">
        <router-link to="/arch-preview" class="pill-btn"><span class="pill-label">工作台</span></router-link>
        <router-link to="/ai-edit" class="pill-btn active"><span class="pill-label">AI编辑图片</span></router-link>
      </div>
    </div>

    <div class="studio-body">
      <!-- Left: Config Panel -->
      <div class="studio-config">
        <div class="studio-config-scroll">
          <!-- 参数设置 -->
            <div class="config-label">参数设置</div>
            <div class="ai-param-grid">
              <div class="config-field">
                <span class="field-label">比例</span>
                <select v-model="form.ratio" class="form-input">
                  <option value="1:1">1:1</option>
                  <option value="4:3">4:3</option>
                  <option value="3:4">3:4</option>
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                </select>
              </div>
              <div class="config-field">
                <span class="field-label">分辨率</span>
                <select v-model="form.resolution" class="form-input">
                  <option value="1024x1024">1024×1024</option>
                  <option value="2048x2048">2048×2048</option>
                  <option value="1024x768">1024×768</option>
                  <option value="768x1024">768×1024</option>
                  <option value="1792x1024">1792×1024</option>
                  <option value="1024x1792">1024×1792</option>
                </select>
              </div>
            </div>

          <!-- 目标产品图 -->
            <div class="config-label">目标产品图</div>
            <div class="upload-zone" @click="$refs.fileInput.click()" @drop.prevent="handleDrop" @dragover.prevent>
              <div class="upload-zone-inner">
                <svg class="upload-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <span>点击或拖拽上传目标产品图</span>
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

          <!-- 编辑指令 -->
            <div class="config-label">编辑指令</div>
            <textarea v-model="form.inputText" placeholder="描述你想如何修改图片..." class="form-textarea" rows="6"></textarea>

          <!-- 模型选择 + 增强分辨率 -->
          <div class="model-section">
            <div class="config-label">模型选择</div>
            <div class="model-tier-group">
              <button v-for="t in editModelTiers" :key="t.key" class="model-tier-btn" :class="{ active: selectedTier === t.key, dimmed: useStandardModel }" @click="selectedTier = t.key" :disabled="useStandardModel">
                <span class="tier-name">{{ t.label }}</span>
                <span class="tier-sub">{{ t.subLabel }}</span>
              </button>
            </div>
            <div class="enhance-toggle" style="margin-top:8px;display:flex;align-items:center;gap:8px">
              <label class="toggle-switch">
                <input type="checkbox" v-model="enhanceResolution" />
                <span class="toggle-slider"></span>
              </label>
              <span class="toggle-label">增强分辨率</span>
            </div>
            <div class="enhance-toggle" style="margin-top:8px;display:flex;align-items:center;gap:8px">
              <label class="toggle-switch">
                <input type="checkbox" v-model="useStandardModel" />
                <span class="toggle-slider"></span>
              </label>
              <span class="toggle-label">标准模型</span>
            </div>
            <p class="model-note" style="margin-top:4px">逻辑更强，和快速模型各有千秋</p>
          </div>

          <!-- Submit -->
          <button class="btn-generate" @click="submitAI" :disabled="sending">
            <span v-if="sending" class="spinner" style="width:20px;height:20px;border-width:2px"></span>
            <span v-else>✦</span>
            {{ sending ? '处理中...' : '提交' }}
          </button>
        </div>
      </div>

      <!-- Right: Output Canvas -->
      <div class="studio-canvas">
        <div v-if="!outputHistory.length && !sending" class="canvas-empty">
          <div class="canvas-empty-icon">🖼</div>
          <p>配置参数后点击提交</p>
        </div>
        <div v-if="outputHistory.length || sending" class="ai-output-list">
          <div v-if="sending && !outputHistory.length" class="ai-output-wrap">
            <div class="ai-output-loading-overlay">
              <div class="ai-loader"></div>
            </div>
          </div>
          <div v-for="(item, i) in outputHistory" :key="item.id" class="ai-output-wrap" :style="{ animationDelay: i * 0.05 + 's' }">
            <div v-if="sending && i === 0" class="ai-output-loading-overlay">
              <div class="ai-loader"></div>
            </div>
            <div class="ai-output-header">
              <span class="ai-output-title">#{{ outputHistory.length - i }} · {{ item.time }}</span>
              <div class="ai-output-actions">
                <button class="result-btn" @click="copyOutput(item.text)">📋 复制</button>
                <button v-if="editingId !== item.id" class="result-btn" @click="startEdit(item)">✏️ 编辑</button>
                <template v-else>
                  <button class="result-btn result-btn--primary" @click="saveEdit(item)">💾 保存</button>
                  <button class="result-btn" @click="cancelEdit(item)">取消</button>
                </template>
                <button class="result-btn" @click="downloadOutput(i)">⬇ 下载</button>
                <button class="result-btn result-btn--danger" @click="removeOutput(i)">🗑 删除</button>
              </div>
            </div>
            <div v-if="item.imgUrl" class="ai-output-image-wrap">
              <img :src="item.imgUrl" alt="生成结果" class="ai-output-image" />
            </div>
            <pre v-if="editingId !== item.id && !item.imgUrl" class="ai-output-body" :class="{ 'ai-output-body--latest': i === 0 }">{{ item.text }}</pre>
            <textarea v-if="editingId === item.id" v-model="editBuffer" class="ai-output-body ai-output-body--edit" rows="8" placeholder="修改提示词后点击保存..."></textarea>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
defineOptions({ name: 'AiEditView' })
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useApi } from '../composables/useApi'
import { compressImage } from '../utils/compress-image'

const route = useRoute()
const { api, user, checkAuth } = useApi()
const aiPromptCost = 80

const editModelTiers = ref([])
const selectedTier = ref('')
const enhanceResolution = ref(false)
const useStandardModel = ref(false)
watch(enhanceResolution, (val) => {
  if (val) { 
    if (editModelTiers.value.length) selectedTier.value = editModelTiers.value[editModelTiers.value.length - 1].key
    form.resolution = '3840x3840' 
  }
  else if (form.resolution === '3840x3840') { form.resolution = '1024x1024' }
})

// 从 model-presets 加载可用模型（保证拿到正确的 Langx 梯度和 API Key）
onMounted(async () => {
  try {
    const r = await api.request('GET', '/api/admin/model-presets')
    if (Array.isArray(r.presets) && r.presets.length) {
      editModelTiers.value = r.presets.map((p, i) => ({ ...p, key: p.key || 'm' + i }))
      selectedTier.value = editModelTiers.value[0]?.key || ''
    }
  } catch {}
})

const form = reactive({
  ratio: '1:1',
  resolution: '1024x1024',
  lang: 'zh-CN',
  count: 1,
  referenceImages: [],
  inputText: '',
})

const OUTPUT_STORAGE_KEY = 'ai-edit-history'
let outputIdCounter = 0
const outputHistory = ref([])
const sending = ref(false)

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
    form.inputText = q.prompt
    window.dispatchEvent(new CustomEvent('app-toast', {
      detail: { message: '已加载案例提示词，上传你的产品图后进行编辑', type: 'info', duration: 4000 }
    }))
  }
})

// 历史变化时持久化
watch(outputHistory, (val) => {
  try { localStorage.setItem(OUTPUT_STORAGE_KEY, JSON.stringify(val)) } catch { /* ignore */ }
}, { deep: true })

const fileInput = ref(null)

const handleFiles = async (e) => {
  const files = e.target?.files || e.dataTransfer?.files
  if (!files?.length) return
  for (const file of files) {
    if (form.referenceImages.length >= 25) break
    if (file.size > 10 * 1024 * 1024) continue
    const compressed = await compressImage(file)
    form.referenceImages.push({ name: compressed.name, url: URL.createObjectURL(compressed), file: compressed })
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
  sending.value = true
  try {
    const body = {
      mode: 'edit',
      prompt: form.inputText,
      ratio: form.ratio,
      resolution: form.resolution,
      lang: form.lang,
      count: form.count,
      referenceImages: [],
    }
    // 后端控模型：前端只传 tier 偏好，不传 modelName/modelCost/API Key
    if (useStandardModel.value) {
      body.tier = '思维模型'
    } else {
      body.tier = selectedTier.value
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
    const result = await api.request('POST', '/api/ai-edit', body)
    const text = result.text || result.content || JSON.stringify(result)
    const now = new Date()
    const timeStr = now.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
    outputHistory.value.unshift({ id: ++outputIdCounter, text, prompt: form.inputText, time: timeStr, imgUrl: result.imgUrl || null })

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
    sending.value = false
  }
}

const copyOutput = async (text) => {
  try {
    await navigator.clipboard.writeText(text)
    window.dispatchEvent(new CustomEvent('app-toast', {
      detail: { message: '已复制到剪贴板', type: 'success', duration: 2000 }
    }))
  } catch {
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

const downloadOutput = async (i) => {
  const item = outputHistory.value[i]
  if (!item?.imgUrl) return
  try {
    const resp = await fetch(item.imgUrl)
    const blob = await resp.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'ai-edit-' + (outputHistory.value.length - i) + '.png'
    a.click()
    URL.revokeObjectURL(url)
  } catch (e) {
    window.dispatchEvent(new CustomEvent('app-toast', {
      detail: { message: '下载失败', type: 'error', duration: 3000 }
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
  editBuffer.value = item.prompt || item.text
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
</script>

<style scoped>
/* ─── 2-column layout ─── */
.studio-body { display: flex; gap: 20px; max-width: 1400px; margin: 0 auto; padding: 16px 24px; min-height: calc(100vh - 90px); }
.studio-config { width: 40%; min-width: 300px; max-width: 560px; flex-shrink: 0; }
.studio-config-scroll { display: flex; flex-direction: column; gap: 20px; width: 100%; }
.studio-canvas { flex: 1; min-width: 0; max-width: 75%; }

/* ─── Params grid ─── */
.ai-param-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.config-field { display: flex; flex-direction: column; gap: 4px; }
.field-label { font-size: 12px; color: rgba(255,255,255,.4); }

/* ─── Output panel ─── */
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
.ai-output-list { display: flex; flex-direction: column; gap: 12px; flex: 1; }
.ai-output-wrap { animation: fadeIn .35s var(--ease-out-expo) both; position: relative; flex: 1; display: flex; flex-direction: column; }
.ai-output-loading-overlay {
  position: absolute; inset: 0; z-index: 10;
  background: rgba(0,0,0,.5); border-radius: 12px;
  display: flex; align-items: center; justify-content: center;
}
.ai-output-image-wrap { border-radius: 12px; overflow: hidden; margin-bottom: 8px; flex: 1; display: flex; }
.ai-output-image { width: 100%; height: 100%; object-fit: contain; display: block; background: rgba(0,0,0,.15); border-radius: 12px; }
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
.model-section { background: rgba(0,0,0,.25); border: 1px solid rgba(124,58,237,.15); border-radius: 16px; padding: 16px; margin-bottom: 14px; }

/* 模型三级选择按钮 */
.model-tier-group { display: flex; gap: 6px; flex-wrap: wrap; }
.model-tier-btn { flex: 1; min-width: 80px; padding: 10px 8px; border: 1px solid rgba(255,255,255,.12); border-radius: 10px; background: rgba(255,255,255,.08); color: var(--text-dim); cursor: pointer; text-align: center; transition: all .25s; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.model-tier-btn:hover { border-color: rgba(124,58,237,.3); background: rgba(124,58,237,.08); }
.model-tier-btn.active { border-color: rgba(124,58,237,.9); background: rgba(124,58,237,.3); color: #fff; box-shadow: 0 0 12px rgba(124,58,237,.25); }
.tier-name { font-size: 13px; font-weight: 500; }
.tier-sub { font-size: 11px; color: rgba(255,255,255,.4); }
.model-note { font-size: 11px; color: rgba(255,255,255,.3); }
.model-tier-btn.active .tier-sub { color: var(--text-dim); }
.model-tier-btn.dimmed { opacity: .35; pointer-events: none; }

/* 增强分辨率开关 */
.toggle-switch { position: relative; display: inline-block; width: 36px; height: 20px; }
.toggle-switch input { opacity: 0; width: 0; height: 0; }
.toggle-slider { position: absolute; cursor: pointer; inset: 0; background: rgba(255,255,255,.1); border-radius: 20px; transition: .3s; }
.toggle-slider::before { content: ''; position: absolute; height: 16px; width: 16px; left: 2px; bottom: 2px; background: rgba(255,255,255,.5); border-radius: 50%; transition: .3s; }
.toggle-switch input:checked + .toggle-slider { background: rgba(124,58,237,.5); }
.toggle-label { font-size: 12px; color: rgba(255,255,255,.5); }

[data-theme="light"] .toggle-slider { background: rgba(0,0,0,.12) !important; }
[data-theme="light"] .toggle-slider::before { background: rgba(0,0,0,.4) !important; }
[data-theme="light"] .toggle-label { color: rgba(0,0,0,0.5) !important; }
[data-theme="light"] .model-note { color: rgba(0,0,0,0.35) !important; }
.toggle-switch input:checked + .toggle-slider::before { transform: translateX(16px); background: #fff; }

.config-label { font-size: 13px; font-weight: 600; color: var(--text-muted); margin-bottom: 10px; }
.form-input { width: 100%; padding: 8px 12px; border-radius: 10px; background: rgba(0,0,0,.35); border: 1px solid var(--border); color: #fff; font-size: 13px; outline: none; transition: border-color .2s; box-sizing: border-box; }
.form-input:focus { border-color: rgba(124,58,237,.4); }
select.form-input { cursor: pointer; appearance: auto; }
.form-textarea { width: 100%; padding: 12px; border-radius: 10px; background: rgba(0,0,0,.35); border: 1px solid var(--border); color: #fff; font-size: 13px; line-height: 1.6; resize: vertical; outline: none; transition: border-color .2s; box-sizing: border-box; }
.form-textarea:focus { border-color: rgba(124,58,237,.4); }
.form-textarea::placeholder { color: rgba(255,255,255,.2); }

/* ─── Upload zone ─── */
.upload-zone { padding: 24px; border: 2px dashed rgba(124,58,237,.3); border-radius: 14px; text-align: center; cursor: pointer; background: rgba(124,58,237,.04); transition: all .3s; }
.upload-zone:hover { border-color: rgba(124,58,237,.6); background: rgba(124,58,237,.08); }
.upload-zone-inner { display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 12px; }
.upload-icon { opacity: .5; flex-shrink: 0; }
.hint { font-size: 11px; color: rgba(255,255,255,.25); margin-top: 10px; }
.preview-grid { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.preview-item { position: relative; width: 72px; height: 72px; border-radius: 10px; overflow: hidden; border: 1px solid rgba(255,255,255,.1); }
.preview-item img { width: 100%; height: 100%; object-fit: cover; }
.remove-btn { position: absolute; top: 2px; right: 2px; width: 20px; height: 20px; border-radius: 50%; background: rgba(0,0,0,.6); border: none; color: #fff; font-size: 11px; cursor: pointer; display: flex; align-items: center; justify-content: center; }

/* ─── Buttons ─── */
.btn-generate { width: 100%; padding: 12px; border-radius: 12px; border: none; background: linear-gradient(135deg, rgba(124,58,237,.5), rgba(124,58,237,.2)); color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; transition: all .3s; display: flex; align-items: center; justify-content: center; gap: 8px; }
.btn-generate:hover:not(:disabled) { background: linear-gradient(135deg, rgba(124,58,237,.65), rgba(124,58,237,.3)); transform: translateY(-1px); }
.btn-generate:disabled { opacity: .5; cursor: not-allowed; }
.result-btn { padding: 6px 14px; border-radius: 8px; border: 1px solid rgba(255,255,255,.1); background: rgba(0,0,0,.3); color: var(--text-dim); font-size: 12px; cursor: pointer; transition: all .2s; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.result-btn:hover { border-color: rgba(124,58,237,.4); color: #fff; }
.result-btn--danger { border-color: rgba(239,68,68,.3); color: rgba(239,68,68,.7); }
.result-btn--danger:hover { border-color: rgba(239,68,68,.6); color: #ef4444; background: rgba(239,68,68,.1); }
.result-btn--primary { border-color: rgba(124,58,237,.5); color: var(--accent2); font-weight: 500; }
.result-btn--primary:hover { background: rgba(124,58,237,.15); border-color: var(--accent2); }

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
[data-theme="light"] .field-label { color: rgba(0,0,0,0.4) !important; }
[data-theme="light"] .tier-sub { color: rgba(0,0,0,0.4) !important; }
[data-theme="light"] .model-section { background: rgba(255,255,255,0.5); border-color: rgba(0,0,0,0.06); }
[data-theme="light"] .model-tier-btn { background: rgba(0,0,0,.03); border-color: rgba(0,0,0,.08); color: rgba(0,0,0,.5); }
[data-theme="light"] .hint { color: rgba(0,0,0,0.25) !important; }
[data-theme="light"] .pill-btn { color: rgba(0,0,0,0.45) !important; border-color: rgba(0,0,0,0.08) !important; background: rgba(255,255,255,0.4) !important; }
[data-theme="light"] .pill-btn.active { color: #6c5ce7 !important; background: rgba(108,92,231,0.08) !important; border-color: rgba(108,92,231,0.2) !important; }
[data-theme="light"] .form-input,
[data-theme="light"] .form-textarea { color: #1d1d1f !important; background: rgba(255,255,255,0.65) !important; }
[data-theme="light"] .form-textarea::placeholder { color: rgba(0,0,0,0.2) !important; }

@media (max-width: 768px) { .ai-param-grid { grid-template-columns: 1fr !important; } }

/* Theme contract bridge for the image-edit workspace. */
.ai-page .ai-output-body,.ai-page .config-section,.ai-page .model-section{border-color:color-mix(in srgb,var(--ui-border,#354258) 70%,transparent)}
.ai-page .pill-btn.active,.ai-page .model-tier-btn.active{background:color-mix(in srgb,var(--ui-action,#2563EB) 22%,var(--ui-surface,#111827));border-color:var(--ui-action,#2563EB);color:var(--ui-link,#8AB4FF);box-shadow:0 0 12px color-mix(in srgb,var(--ui-action,#2563EB) 18%,transparent)}
.ai-page .model-tier-btn:hover:not(.active),.ai-page .result-btn--primary:hover,.ai-page .upload-zone:hover{border-color:color-mix(in srgb,var(--ui-action,#2563EB) 55%,transparent);background:color-mix(in srgb,var(--ui-action,#2563EB) 8%,transparent)}
.ai-page .toggle-switch input:checked + .toggle-slider{background:var(--ui-action,#2563EB)}
.ai-page .form-input:focus,.ai-page .form-textarea:focus{border-color:var(--ui-focus,#8AB4FF);box-shadow:0 0 0 3px color-mix(in srgb,var(--ui-focus,#8AB4FF) 20%,transparent)}
.ai-page .upload-zone{border-color:color-mix(in srgb,var(--ui-action,#2563EB) 42%,transparent);background:color-mix(in srgb,var(--ui-action,#2563EB) 4%,transparent)}
.ai-page .btn-generate{background:var(--ui-action,#2563EB);color:var(--ui-on-action,#fff)}
.ai-page .btn-generate:hover:not(:disabled){background:color-mix(in srgb,var(--ui-action,#2563EB) 82%,var(--ui-text,#172033))}
.ai-page .result-btn--primary{border-color:color-mix(in srgb,var(--ui-action,#2563EB) 55%,transparent);color:var(--ui-link,var(--ui-action,#2563EB))}
.ai-page .spinner{border-top-color:var(--ui-action,#2563EB)}
:global([data-theme="light"]) .ai-page .field-label,
:global([data-theme="light"]) .ai-page .tier-sub,
:global([data-theme="light"]) .ai-page .model-note,
:global([data-theme="light"]) .ai-page .hint{color:var(--ui-muted,#536173)!important}
:global([data-theme="light"]) .ai-page .model-section,
:global([data-theme="light"]) .ai-page .config-section{background:var(--ui-surface,#fff);border-color:var(--ui-border,#D7DDE6)}
:global([data-theme="light"]) .ai-page .model-tier-btn{background:var(--ui-surface-raised,#fff);border-color:var(--ui-border,#D7DDE6);color:var(--ui-text,#172033)}
:global([data-theme="light"]) .ai-page .pill-btn.active{color:var(--ui-link,#1D4ED8)!important;background:color-mix(in srgb,var(--ui-action,#2563EB) 9%,#fff)!important;border-color:color-mix(in srgb,var(--ui-action,#2563EB) 35%,transparent)!important}
:global([data-theme="light"]) .ai-page .form-input,
:global([data-theme="light"]) .ai-page .form-textarea{color:var(--ui-text,#172033)!important;background:var(--ui-surface,#fff)!important;border-color:var(--ui-border,#D7DDE6)}
:global([data-theme="light"]) .ai-page .form-input::placeholder,
:global([data-theme="light"]) .ai-page .form-textarea::placeholder{color:var(--ui-subtle,#5C687A)!important}
</style>
