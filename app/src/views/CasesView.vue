<template>
  <div class="cases-page">
    <!-- Loading skeleton -->
    <div v-if="loading" class="container">
      <div class="skeleton-heading"></div>
      <div class="skeleton-filter"></div>
      <div class="cases-grid">
        <div v-for="n in 6" :key="n" class="card liquid-glass case-card skeleton-card">
          <div class="skeleton-img"></div>
          <div class="skeleton-text"></div>
          <div class="skeleton-text short"></div>
        </div>
      </div>
    </div>

    <!-- Empty state -->
    <div v-else-if="cases.length === 0" class="container text-center">
      <h1 class="section-heading">生成案例</h1>
      <p class="section-sub">查看 AI 为各电商平台生成的产品设计</p>
      <div class="empty-state">
        <span class="empty-icon">📦</span>
        <p>暂无案例</p>
        <button v-if="isAdmin" class="btn-add" @click="openAddModal">+ 添加第一个案例</button>
      </div>
    </div>

    <!-- Content -->
    <div v-else class="container text-center">
      <h1 class="section-heading" style="animation:fadeUp .6s var(--ease-out-expo) forwards">生成案例</h1>
      <p class="section-sub" style="animation:fadeUp .6s var(--ease-out-expo) forwards;animation-delay:.1s">查看 AI 为各电商平台生成的产品设计</p>

      <!-- Admin toolbar -->
      <div v-if="isAdmin" class="admin-bar" style="animation:fadeUp .6s var(--ease-out-expo) forwards;animation-delay:.15s">
        <button class="btn-add" @click="openAddModal">＋ 添加案例</button>
        <span class="admin-hint">管理员模式 · 点击卡片上的编辑/删除按钮管理案例</span>
      </div>

      <!-- Filter bar -->
      <div class="filter-bar" style="animation:fadeUp .6s var(--ease-out-expo) forwards;animation-delay:.2s">
        <button v-for="f in filters" :key="f" class="studio-tab" :class="{ active: activeFilter === f }" @click="activeFilter = f">{{ f }}</button>
      </div>

      <!-- Cases grid -->
      <div class="cases-grid">
        <div
          v-for="(c, i) in filteredCases" :key="c.id"
          class="card liquid-glass"
          :class="[
            c.display_mode === 'compare' && parseImageUrls(c).length >= 2 ? 'case-card-compare' : c.display_mode === 'long' ? 'case-card-long' : 'case-card',
            { 'admin-card': isAdmin }
          ]"
          @click="openCase(c)"
          :style="{ animationDelay: (i * .06 + .3) + 's' }"
        >
          <!-- 前后对比卡片 -->
          <div v-if="c.display_mode === 'compare' && parseImageUrls(c).length >= 2" class="compare-wrap">
            <div class="compare-image compare-before">
              <img :src="parseImageUrls(c)[0]" alt="" loading="lazy" @error="e => e.target.src='https://placehold.co/200x200/1a1a2e/7c3aed?text=?'" />
              <span class="compare-label">修改前</span>
            </div>
            <div class="compare-image compare-after">
              <img :src="parseImageUrls(c)[1]" alt="" loading="lazy" @error="e => e.target.src='https://placehold.co/200x200/1a1a2e/7c3aed?text=?'" />
              <span class="compare-label">修改后</span>
            </div>
          </div>
          <!-- 多图滑动卡片 -->
          <div v-else-if="c.display_mode === 'strip' && parseImageUrls(c).length >= 2" class="strip-wrap" :data-strip-id="c.id" @click.stop @scroll="onStripScroll">
            <div class="strip-track" @mousedown="onStripMouseDown($event, c.id)">
              <img v-for="(url, idx) in parseImageUrls(c)" :key="idx" :src="url" :alt="c.title + ' ' + (idx + 1)" loading="lazy" draggable="false" @error="e => e.target.src='https://placehold.co/200x200/1a1a2e/7c3aed?text=?'" />
            </div>
            <div class="strip-dots">
              <span v-for="(u, idx) in parseImageUrls(c)" :key="idx" class="strip-dot" :class="{ active: idx === (stripActiveIdx[c.id] || 0) }"></span>
            </div>
          </div>
          <!-- 长图卡片（详情页，占两列，可横向滚动多张） -->
          <div v-else-if="c.display_mode === 'long'" class="long-wrap" :data-long-id="c.id" @click.stop @scroll="onLongScroll">
            <div class="long-track" @mousedown="onLongMouseDown($event, c.id)">
              <img v-for="(url, idx) in parseImageUrls(c)" :key="idx" :src="url" :alt="c.title + ' ' + (idx + 1)" loading="lazy" draggable="false" @error="e => e.target.src='https://placehold.co/360x640/1a1a2e/7c3aed?text=?'" />
            </div>
            <div class="case-overlay">
              <span class="view-btn">查看详情</span>
            </div>
            <div class="long-dots">
              <span v-for="(u, idx) in parseImageUrls(c)" :key="idx" class="long-dot" :class="{ active: idx === (longActiveIdx[c.id] || 0) }"></span>
            </div>
          </div>
          <!-- 单图（默认/兜底） -->
          <div v-else class="case-image-wrap">
            <img :src="parseImageUrl(c)" :alt="c.title" loading="lazy" @error="onImgError($event, c)" />
            <div v-if="parseImageUrls(c).length > 1" class="image-count-badge">
              +{{ parseImageUrls(c).length - 1 }}
            </div>
            <div class="case-overlay">
              <span class="view-btn">查看详情</span>
            </div>
          </div>
          <!-- 公共底部 -->
          <div class="case-info">
            <template v-if="c.display_mode === 'strip'">
              <div class="case-info-row" @click.stop>
                <div>
                  <h3>{{ c.title }}</h3>
                  <p>{{ c.platform }} · {{ c.category }}</p>
                </div>
                <button class="btn-strip-view" @click.stop="openCase(c)">查看详情</button>
              </div>
            </template>
            <template v-else>
              <h3>{{ c.title }}</h3>
              <p>{{ c.platform }} · {{ c.category }}</p>
            </template>
          </div>
          <!-- Admin controls -->
          <div v-if="isAdmin" class="admin-actions" @click.stop>
            <button class="admin-btn edit" @click="openEditModal(c)" title="编辑案例">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button class="admin-btn delete" @click="deleteCase(c)" title="删除案例">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Add/Edit Modal -->
    <Teleport to="body">
      <div v-if="showModal" class="modal-overlay" @click.self="closeModal">
        <div class="modal-content liquid-glass">
          <div class="modal-header">
            <h2>{{ editingCase ? '编辑案例' : '添加案例' }}</h2>
            <button class="modal-close" @click="closeModal">&times;</button>
          </div>
          <form @submit.prevent="saveCase" class="modal-form">
            <div class="form-row">
              <div class="field">
                <label>案例标题 *</label>
                <input v-model="formData.title" class="form-input" placeholder="例如：高端护肤套装" required />
              </div>
              <div class="field">
                <label>排序权重</label>
                <input v-model.number="formData.sort_order" type="number" class="form-input" placeholder="0（越小越靠前）" />
              </div>
            </div>
            <div class="form-row">
              <div class="field">
                <label>电商平台 *</label>
                <select v-model="formData.platform" class="form-input" required>
                  <option value="" disabled>选择平台</option>
                  <option v-for="p in platformOptions" :key="p" :value="p">{{ p }}</option>
                </select>
              </div>
            </div>
            <div class="form-row">
              <div class="field">
                <label>展示方式</label>
                <select v-model="formData.display_mode" class="form-input">
                  <option value="single">单图展示（只显示第一张）</option>
                  <option value="compare">前后对比（左右并排）</option>
                  <option value="strip">多图滑动（横向滚动查看）</option>
                  <option value="long">详情长图（两列宽，可横滑）</option>
                </select>
              </div>
              <div class="field">
                <label>跳转目标</label>
                <select v-model="formData.jump_to" class="form-input">
                  <option value="ai-prompt">智能提词（带参考图）</option>
                  <option value="ai-edit">AI 编辑图片（不带图）</option>
                </select>
              </div>
              <div class="field">
                <label>商品类别 *</label>
                <input v-model="formData.category" class="form-input" placeholder="例如：美妆、数码" required />
              </div>
            </div>
            <div class="field">
              <label>案例图片 *（可多张）</label>
              <div class="image-upload-bar">
                <input v-model.trim="pendingUrl" class="form-input" placeholder="输入图片 URL 并点击添加" @keyup.enter="addUrl" />
                <button type="button" class="upload-btn-sm" @click="addUrl">添加</button>
                <label class="upload-btn-sm upload-file" :class="{ uploading }">
                  <input type="file" accept="image/*" multiple @change="handleImageUpload" hidden />
                  {{ uploading ? '上传中…' : '上传图片' }}
                </label>
              </div>
              <!-- Image list -->
              <div v-if="formData.image_urls.length > 0" class="image-list">
                <div v-for="(url, idx) in formData.image_urls" :key="idx" class="image-list-item">
                  <img :src="url" @error="e => e.target.src='https://placehold.co/100x100/1a1a2e/7c3aed?text=?'" />
                  <span class="image-list-url" :title="url">{{ url.split('/').pop() || url }}</span>
                  <button type="button" class="image-remove" @click="removeUrl(idx)" title="移除">&times;</button>
                </div>
              </div>
              <div v-else class="field-hint">至少添加一张图片</div>
            </div>
            <div class="field">
              <label>案例描述</label>
              <textarea v-model="formData.description" class="form-input" rows="2" placeholder="简短描述该案例的特色"></textarea>
            </div>
            <div class="field">
              <label>使用的提示词（供工作台预填）</label>
              <textarea v-model="formData.prompt" class="form-input" rows="3" placeholder="AI 生成时使用的提示词，点击查看详情时将预填到工作台"></textarea>
            </div>
            <div class="modal-actions">
              <button type="button" class="btn-cancel" @click="closeModal">取消</button>
              <button type="submit" class="btn-submit" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button>
            </div>
          </form>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useApi } from '../composables/useApi'

const { api, user, checkAuth } = useApi()
const router = useRouter()

// ─── 状态 ───
const loading = ref(true)
const cases = ref([])
const activeFilter = ref('全部')
const filters = ['全部', '淘宝', '京东', '亚马逊', '小红书']
const platformOptions = ['淘宝', '京东', '亚马逊', '小红书']

// ─── 管理员判断 ───
const isAdmin = computed(() => user.value?.roles?.includes('admin') ?? false)

// ─── 筛选 ───
const filteredCases = computed(() =>
  activeFilter.value === '全部' ? cases.value : cases.value.filter(c => c.platform === activeFilter.value)
)

// ─── 解析 image_url（兼容 JSON 字符串和数组） ───
function parseImageUrl(c) {
  let raw = c.image_urls?.[0] || c.image_url;
  if (typeof raw === 'string' && raw.startsWith('[')) {
    try { raw = JSON.parse(raw)[0]; } catch {}
  }
  return raw;
}
function parseImageUrls(c) {
  if (c.image_urls) return c.image_urls;
  let raw = c.image_url;
  if (typeof raw === 'string' && raw.startsWith('[')) {
    try { return JSON.parse(raw); } catch {}
  }
  return raw ? [raw] : [];
}

// 多图滑动卡片的当前页码
const stripActiveIdx = ref({})
const onStripScroll = (e) => {
  const wrap = e.target
  const track = wrap.querySelector('.strip-track')
  const cId = track?.dataset?.stripId
  if (!cId) return
  const itemWidth = wrap.querySelector('img')?.clientWidth || 1
  stripActiveIdx.value[cId] = Math.round(wrap.scrollLeft / itemWidth)
}

// 长图卡片页码
const longActiveIdx = ref({})
const onLongScroll = (e) => {
  const wrap = e.target
  const cId = wrap.dataset?.longId
  if (!cId) return
  const itemWidth = wrap.querySelector('img')?.clientWidth || 1
  longActiveIdx.value[cId] = Math.round(wrap.scrollLeft / itemWidth)
}

// 鼠标拖拽滚动（桌面端 overflow-x:auto 不支持拖拽，靠 JS 实现）
const stripDragState = {}
function onStripMouseDown(e, cId) {
  const track = e.currentTarget
  const wrap = track.parentElement
  stripDragState[cId] = { down: true, startX: e.pageX, scrollLeft: wrap.scrollLeft }
  track.style.cursor = 'grabbing'
  stripDragState._activeId = cId
  document.addEventListener('mousemove', onDocMouseMove)
  document.addEventListener('mouseup', onDocMouseUp)
}
function onDocMouseMove(e) {
  const cId = stripDragState._activeId
  if (!cId) return
  const state = stripDragState[cId]
  if (!state?.down) return
  e.preventDefault()
  const dx = (e.pageX - state.startX) * 1.5
  const wrap = document.querySelector(`[data-strip-id="${cId}"]`)
  if (wrap) wrap.scrollLeft = state.scrollLeft - dx
}
function onDocMouseUp() {
  const cId = stripDragState._activeId
  if (cId) {
    const wrap = document.querySelector(`[data-strip-id="${cId}"]`)
    const track = wrap?.querySelector('.strip-track')
    if (track) track.style.cursor = ''
    delete stripDragState[cId]
    delete stripDragState._activeId
  }
  document.removeEventListener('mousemove', onDocMouseMove)
  document.removeEventListener('mouseup', onDocMouseUp)
}

// 长图鼠标拖拽
const longDragState = {}
function onLongMouseDown(e, cId) {
  const track = e.currentTarget
  const wrap = track.parentElement
  longDragState[cId] = { down: true, startX: e.pageX, scrollLeft: wrap.scrollLeft }
  longDragState._activeId = cId
  track.style.cursor = 'grabbing'
  document.addEventListener('mousemove', onLongDocMouseMove)
  document.addEventListener('mouseup', onLongDocMouseUp)
}
function onLongDocMouseMove(e) {
  const cId = longDragState._activeId
  const state = longDragState[cId]
  if (!state?.down) return
  e.preventDefault()
  const dx = (e.pageX - state.startX) * 1.5
  const wrap = document.querySelector(`[data-long-id="${cId}"]`)
  if (wrap) wrap.scrollLeft = state.scrollLeft - dx
}
function onLongDocMouseUp() {
  const cId = longDragState._activeId
  if (cId) {
    const wrap = document.querySelector(`[data-long-id="${cId}"]`)
    const track = wrap?.querySelector('.long-track')
    if (track) track.style.cursor = ''
    delete longDragState[cId]
    delete longDragState._activeId
  }
  document.removeEventListener('mousemove', onLongDocMouseMove)
  document.removeEventListener('mouseup', onLongDocMouseUp)
}

// ─── 图片加载失败回退 ───
const onImgError = (e, c) => {
  const urls = parseImageUrls(c)
  const fallback = urls.find(u => !u.includes('placehold.co'))
  e.target.src = fallback || `https://placehold.co/400x400/1a1a2e/7c3aed?text=${encodeURIComponent(c.title)}`
}

// ─── 打开案例（按 jump_to 分支路由） ───
const openCase = (c) => {
  const jumpTo = c.jump_to || 'ai-prompt'

  if (jumpTo === 'ai-prompt') {
    router.push({
      path: '/ai-prompt',
      query: {
        case: c.id,
        prompt: c.prompt || '',
        platform: c.platform,
        category: c.category,
      }
    })
  } else if (jumpTo === 'ai-edit') {
    router.push({
      path: '/ai-edit',
      query: {
        case: c.id,
        prompt: c.prompt || '',
        platform: c.platform,
        category: c.category,
      }
    })
  } else {
    // 默认跳转智能提词
    router.push({
      path: '/arch-preview',
      query: {
        case: c.id,
        title: c.title,
        platform: c.platform,
        category: c.category,
        prompt: c.prompt || '',
      }
    })
  }
}

// ─── 获取案例列表 ───
async function fetchCases() {
  try {
    const data = await api.request('GET', '/api/cases')
    cases.value = data.cases ?? []
  } catch (e) {
    console.error('[CASES] 加载失败', e)
    if (window.$toast) window.$toast('案例加载失败，请刷新重试', 'error')
  } finally {
    loading.value = false
  }
}

// ─── 模态框状态 ───
const showModal = ref(false)
const editingCase = ref(null)
const saving = ref(false)
const uploading = ref(false)
const pendingUrl = ref('')

const formData = ref({
  title: '', platform: '', category: '',
  image_urls: [],
  description: '', prompt: '', sort_order: 0,
  display_mode: 'single',
  jump_to: 'ai-prompt',
})

function resetForm() {
  formData.value = { title: '', platform: '', category: '', image_urls: [], description: '', prompt: '', sort_order: 0, display_mode: 'single', jump_to: 'ai-prompt' }
  pendingUrl.value = ''
  editingCase.value = null
}

function openAddModal() {
  resetForm()
  showModal.value = true
}

function openEditModal(c) {
  editingCase.value = c
  formData.value = {
    title: c.title,
    platform: c.platform,
    category: c.category,
    image_urls: [...parseImageUrls(c)],
    description: c.description || '',
    prompt: c.prompt || '',
    sort_order: c.sort_order ?? 0,
  }
  pendingUrl.value = ''
  showModal.value = true
}

function closeModal() {
  showModal.value = false
  resetForm()
}

// ─── 图片 URL 管理 ───
function addUrl() {
  const url = pendingUrl.value.trim()
  if (!url) return
  if (!formData.value.image_urls.includes(url)) {
    formData.value.image_urls.push(url)
  }
  pendingUrl.value = ''
}

function removeUrl(idx) {
  formData.value.image_urls.splice(idx, 1)
}

// ─── 图片上传 ───
async function handleImageUpload(e) {
  const files = Array.from(e.target.files || [])
  if (files.length === 0) return

  uploading.value = true
  let uploaded = 0
  try {
    // 上传前先确保 token 有效的；若刷新失败说明会话已过期
    const refreshed = await api.tryRefresh().catch(() => false)
    if (!refreshed && !api.token) {
      if (window.$toast) window.$toast('登录已过期，请重新登录后再上传', 'error')
      uploading.value = false
      e.target.value = ''
      return
    }

    for (const file of files) {
      if (!file.type.startsWith('image/')) {
        if (window.$toast) window.$toast(`"${file.name}" 不是图片文件，已跳过`, 'warning')
        continue
      }
      const buf = await file.arrayBuffer()
      const filename = `case-${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`

      const r = await fetch('/api/cases/upload', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + api.token,
          'X-Filename': filename,
          'Content-Type': 'application/octet-stream',
        },
        body: buf,
      })
      const result = await r.json()
      if (!r.ok) throw new Error(result.error || '上传失败')

      formData.value.image_urls.push(result.url)
      uploaded++
    }
    if (uploaded > 0 && window.$toast) window.$toast(`成功上传 ${uploaded} 张图片`, 'success')
  } catch (err) {
    console.error('[CASES/UPLOAD]', err)
    if (window.$toast) window.$toast('图片上传失败: ' + err.message, 'error')
  } finally {
    uploading.value = false
    e.target.value = ''
  }
}

// ─── 保存案例 ───
async function saveCase() {
  const fd = formData.value
  if (!fd.title || !fd.platform || !fd.category || fd.image_urls.length === 0) {
    if (window.$toast) window.$toast('请填写所有必填字段并至少添加一张图片', 'warning')
    return
  }

  saving.value = true
  try {
    const payload = {
      title: fd.title,
      platform: fd.platform,
      category: fd.category,
      image_urls: fd.image_urls,
      description: fd.description,
      prompt: fd.prompt,
      sort_order: fd.sort_order || 0,
      display_mode: fd.display_mode || 'single',
      jump_to: fd.jump_to || 'ai-prompt',
    }

    if (editingCase.value) {
      const result = await api.request('PUT', `/api/cases/${editingCase.value.id}`, payload)
      const idx = cases.value.findIndex(c => c.id === editingCase.value.id)
      if (idx !== -1) cases.value[idx] = result.case
      if (window.$toast) window.$toast('案例已更新', 'success')
    } else {
      const result = await api.request('POST', '/api/cases', payload)
      cases.value.unshift(result.case)
      if (window.$toast) window.$toast('案例已添加', 'success')
    }
    closeModal()
  } catch (e) {
    console.error('[CASES/SAVE]', e)
    if (window.$toast) window.$toast('保存失败: ' + (e.error || e.message), 'error')
  } finally {
    saving.value = false
  }
}

// ─── 删除案例 ───
async function deleteCase(c) {
  if (!confirm(`确定要删除案例「${c.title}」吗？此操作不可恢复。`)) return

  try {
    await api.request('DELETE', `/api/cases/${c.id}`)
    cases.value = cases.value.filter(item => item.id !== c.id)
    if (window.$toast) window.$toast('案例已删除', 'success')
  } catch (e) {
    console.error('[CASES/DELETE]', e)
    if (window.$toast) window.$toast('删除失败: ' + (e.error || e.message), 'error')
  }
}

// ─── 初始化 ───
onMounted(async () => {
  await checkAuth()
  fetchCases()
})
</script>

<style scoped>
.cases-page { min-height: 100vh; padding: calc(var(--nav-h) + 64px) 24px 48px }

/* ─── 骨架屏 ─── */
.skeleton-heading { width: 200px; height: 32px; margin: 0 auto 12px; border-radius: 8px; background: rgba(255,255,255,.06); animation: shimmer 1.5s infinite }
.skeleton-filter { width: 360px; height: 36px; margin: 32px auto; border-radius: 9999px; background: rgba(255,255,255,.06); animation: shimmer 1.5s infinite }
.skeleton-card { padding: 0 !important }
.skeleton-img { width: 100%; aspect-ratio: 1; background: rgba(255,255,255,.06); animation: shimmer 1.5s infinite }
.skeleton-text { height: 16px; margin: 16px 20px 8px; border-radius: 6px; background: rgba(255,255,255,.06); animation: shimmer 1.5s infinite }
.skeleton-text.short { width: 60%; margin-top: 0; margin-bottom: 20px }
@keyframes shimmer { 0% { opacity: .4 } 50% { opacity: .8 } 100% { opacity: .4 } }

/* ─── 筛选栏 ─── */
.filter-bar { margin: 32px 0; display: flex; justify-content: center; gap: 8px; flex-wrap: wrap }

/* ─── 空状态 ─── */
.empty-state { margin: 64px 0; padding: 48px; display: flex; flex-direction: column; align-items: center; gap: 16px }
.empty-icon { font-size: 64px; opacity: .5 }

/* ─── 管理员工具栏 ─── */
.admin-bar { display: flex; align-items: center; justify-content: center; gap: 16px; margin-bottom: -16px; flex-wrap: wrap }
.btn-add { padding: 10px 24px; border-radius: 9999px; font-size: 13px; font-weight: 600; background: rgba(124,58,237,.3); color: #c4a0ff; border: 1px solid rgba(124,58,237,.4); cursor: pointer; transition: all .3s var(--ease-out-expo) }
.btn-add:hover { background: rgba(124,58,237,.5) }
.admin-hint { font-size: 12px; color: rgba(255,255,255,.3) }

/* ─── 案例网格 ─── */
.cases-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 20px; margin-top: 24px }
.case-card { padding: 0; overflow: hidden; animation: fadeUp .6s var(--ease-out-expo) forwards; opacity: 0; cursor: pointer; transition: transform .3s var(--ease-out-expo), box-shadow .3s var(--ease-out-expo) }
.case-card-compare { padding: 0; overflow: hidden; animation: fadeUp .6s var(--ease-out-expo) forwards; opacity: 0; cursor: pointer; transition: transform .3s var(--ease-out-expo), box-shadow .3s var(--ease-out-expo) }
.case-card:hover, .case-card-compare:hover { transform: translateY(-4px); box-shadow: 0 12px 40px rgba(0,0,0,.3) }
.case-image-wrap { position: relative; overflow: hidden; aspect-ratio: 1 }
.case-image-wrap img { width: 100%; height: 100%; object-fit: cover; transition: transform .6s var(--ease-out-expo) }
.case-card:hover .case-image-wrap img { transform: scale(1.08) }
.case-overlay { position: absolute; inset: 0; background: rgba(0,0,0,.4); display: flex; align-items: center; justify-content: center; opacity: 0; transition: opacity .3s var(--ease-out-expo) }
.case-card:hover .case-overlay { opacity: 1 }
.view-btn { padding: 10px 24px; border-radius: 9999px; font-size: 13px; font-weight: 600; background: rgba(255,255,255,.15); backdrop-filter: blur(8px); color: #fff; border: 1px solid rgba(255,255,255,.2); transition: all .3s var(--ease-out-expo) }
.view-btn:hover { background: rgba(255,255,255,.25) }
.case-info { padding: 20px; text-align: left }
.case-info-row { display: flex; justify-content: space-between; align-items: center; gap: 12px }
.case-info h3 { font-size: 16px; font-weight: 600; margin-bottom: 6px }
.case-info p { font-size: 13px; color: var(--text-muted) }

.btn-strip-view {
  flex-shrink: 0; padding: 6px 14px; border-radius: 9999px; font-size: 12px; font-weight: 600;
  background: rgba(124,58,237,.25); color: #c4a0ff; border: 1px solid rgba(124,58,237,.3);
  cursor: pointer; transition: all .2s; white-space: nowrap;
}
.btn-strip-view:hover { background: rgba(124,58,237,.4); color: #fff; }

/* ─── 图片数量角标 ─── */
.image-count-badge { position: absolute; bottom: 10px; right: 10px; background: rgba(0,0,0,.65); backdrop-filter: blur(4px); color: #fff; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 9999px; z-index: 1 }

/* ─── 对比卡片（Hover 展开效果）─── */
.case-card-compare .compare-wrap {
  display: flex; overflow: hidden; aspect-ratio: 1;
  background: rgba(0,0,0,.1); border-radius: 12px 12px 0 0;
}
.case-card-compare .compare-image {
  flex: 1; position: relative; overflow: hidden; cursor: pointer;
  transition: flex 0.45s cubic-bezier(0.16, 1, 0.3, 1);
}
.case-card-compare .compare-image img {
  width: 100%; height: 100%; object-fit: cover; display: block;
  transition: transform 0.45s cubic-bezier(0.16, 1, 0.3, 1), filter 0.45s ease;
}
.case-card-compare .compare-wrap:hover .compare-image {
  flex: 0.35; filter: brightness(0.6);
}
.case-card-compare .compare-wrap:hover .compare-image:hover {
  flex: 1.65; filter: brightness(1); z-index: 2;
}
.case-card-compare .compare-image:hover img {
  transform: scale(1.06);
}
.case-card-compare .compare-label {
  position: absolute; bottom: 10px;
  font-size: 11px; font-weight: 600; padding: 3px 10px;
  border-radius: 9999px; background: rgba(0,0,0,.65); color: #fff;
  backdrop-filter: blur(6px); white-space: nowrap;
  transition: opacity 0.3s ease;
}
.compare-before .compare-label { left: 10px; }
.compare-after .compare-label { right: 10px; }

/* ─── 滑动条卡片 ─── */
.case-card .strip-wrap {
  position: relative; border-radius: 12px 12px 0 0;
  overflow-x: auto; overflow-y: hidden; aspect-ratio: 1;
  white-space: nowrap; scroll-snap-type: x mandatory;
  -webkit-overflow-scrolling: touch; touch-action: pan-x;
}
.case-card .strip-wrap::-webkit-scrollbar { display: none }
.case-card .strip-track { height: 100%; font-size: 0; cursor: grab; }
.case-card .strip-track:active { cursor: grabbing; }
.case-card .strip-track img {
  width: 100%; height: 100%; object-fit: cover;
  display: inline-block; scroll-snap-align: start;
  -webkit-user-drag: none; user-select: none;
}
.case-card .strip-dots {
  position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%);
  display: flex; gap: 6px;
}
.case-card .strip-dot {
  width: 6px; height: 6px; border-radius: 50%;
  background: rgba(255,255,255,.3); transition: all .2s;
}
.case-card .strip-dot.active { background: #fff; width: 18px; border-radius: 3px; }

/* ─── 详情长图卡片 ─── */
.case-card-long {
  grid-column: span 2;
  padding: 0; overflow: hidden;
  animation: fadeUp .6s var(--ease-out-expo) forwards; opacity: 0;
  cursor: pointer; transition: transform .3s var(--ease-out-expo), box-shadow .3s var(--ease-out-expo);
}
.case-card-long:hover { transform: translateY(-4px); box-shadow: 0 12px 40px rgba(0,0,0,.3); }
.case-card-long .long-wrap {
  position: relative; border-radius: 12px 12px 0 0;
  overflow-x: auto; overflow-y: hidden;
  white-space: nowrap; scroll-snap-type: x mandatory;
  -webkit-overflow-scrolling: touch; touch-action: pan-x;
  aspect-ratio: 16/9;
}
.case-card-long .long-wrap::-webkit-scrollbar { display: none }
.case-card-long .long-track { height: 100%; font-size: 0; cursor: grab; }
.case-card-long .long-track:active { cursor: grabbing; }
.case-card-long .long-track img {
  height: 100%; object-fit: contain;
  display: inline-block; scroll-snap-align: start;
  -webkit-user-drag: none; user-select: none;
  background: rgba(0,0,0,.03);
}
.case-card-long .long-dots {
  position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%);
  display: flex; gap: 6px;
}
.case-card-long .long-dot {
  width: 6px; height: 6px; border-radius: 50%;
  background: rgba(255,255,255,.3); transition: all .2s;
}
.case-card-long .long-dot.active { background: #fff; width: 18px; border-radius: 3px; }

/* ─── 管理员操作按钮 ─── */
.admin-card .case-image-wrap { position: relative }
.admin-actions { position: absolute; top: 10px; right: 10px; display: flex; gap: 6px; z-index: 3; opacity: 0; transition: opacity .3s var(--ease-out-expo) }
.admin-card:hover .admin-actions { opacity: 1 }
.admin-btn { width: 32px; height: 32px; border-radius: 8px; border: none; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: all .2s var(--ease-out-expo); backdrop-filter: blur(8px) }
.admin-btn.edit { background: rgba(59,130,246,.6); color: #93c5fd }
.admin-btn.edit:hover { background: rgba(59,130,246,.8) }
.admin-btn.delete { background: rgba(239,68,68,.6); color: #fca5a5 }
.admin-btn.delete:hover { background: rgba(239,68,68,.8) }

/* ─── 模态框 ─── */
.modal-overlay { position: fixed; inset: 0; z-index: 1000; background: rgba(0,0,0,.65); display: flex; align-items: center; justify-content: center; padding: 24px; animation: fadeIn .2s ease }
.modal-content { width: 100%; max-width: 620px; max-height: 90vh; overflow-y: auto; padding: 32px; border-radius: 16px; border: 1px solid rgba(255,255,255,.1); animation: fadeUp .3s var(--ease-out-expo) forwards }
.modal-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 24px }
.modal-header h2 { font-size: 20px; font-weight: 600 }
.modal-close { width: 32px; height: 32px; border-radius: 8px; border: none; background: rgba(255,255,255,.08); color: var(--text-dim); font-size: 20px; cursor: pointer; display: flex; align-items: center; justify-content: center }
.modal-close:hover { background: rgba(255,255,255,.15); color: #fff }
.modal-form { display: flex; flex-direction: column; gap: 16px }
.form-row { display: flex; gap: 12px }
.form-row .field { flex: 1 }
.field { display: flex; flex-direction: column; gap: 6px }
.field label { font-size: 12px; font-weight: 600; color: var(--text-dim); text-transform: uppercase; letter-spacing: .5px }
.field-hint { font-size: 12px; color: rgba(255,255,255,.25); font-style: italic }
.form-input { width: 100%; padding: 10px 14px; border-radius: 10px; border: 1px solid var(--border); background: rgba(255,255,255,.06); color: #fff; font-size: 14px; outline: none; transition: border-color .2s ease; box-sizing: border-box }
.form-input:focus { border-color: rgba(124,58,237,.5) }
.form-input::placeholder { color: rgba(255,255,255,.2) }
.form-input[type="number"] { -moz-appearance: textfield }
.form-input[type="number"]::-webkit-outer-spin-button,
.form-input[type="number"]::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0 }
select.form-input { cursor: pointer; appearance: auto }
textarea.form-input { resize: vertical; font-family: inherit }

/* ─── 图片上传栏 ─── */
.image-upload-bar { display: flex; gap: 8px; flex-wrap: wrap }
.image-upload-bar .form-input { flex: 1; min-width: 160px }
.upload-btn-sm { display: inline-flex; align-items: center; padding: 10px 16px; border-radius: 10px; font-size: 12px; font-weight: 600; cursor: pointer; transition: all .3s var(--ease-out-expo); white-space: nowrap; border: 1px solid var(--border); background: rgba(255,255,255,.08); color: var(--text-dim) }
.upload-btn-sm:hover { background: rgba(255,255,255,.14) }
.upload-btn-sm.upload-file { background: rgba(124,58,237,.2); color: #c4a0ff; border-color: rgba(124,58,237,.3) }
.upload-btn-sm.upload-file:hover { background: rgba(124,58,237,.35) }
.upload-btn-sm.uploading { opacity: .6; pointer-events: none }

/* ─── 图片列表 ─── */
.image-list { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; max-height: 200px; overflow-y: auto }
.image-list-item { display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 8px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.06) }
.image-list-item img { width: 40px; height: 40px; border-radius: 6px; object-fit: cover; flex-shrink: 0 }
.image-list-url { flex: 1; font-size: 12px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.image-remove { width: 24px; height: 24px; border-radius: 6px; border: none; background: rgba(239,68,68,.2); color: #fca5a5; font-size: 14px; cursor: pointer; display: flex; align-items: center; justify-content: center; flex-shrink: 0 }
.image-remove:hover { background: rgba(239,68,68,.4) }

/* ─── 模态框按钮 ─── */
.modal-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 8px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,.08) }
.btn-cancel { padding: 10px 24px; border-radius: 9999px; font-size: 13px; font-weight: 600; background: rgba(255,255,255,.08); color: var(--text-dim); border: 1px solid var(--border); cursor: pointer; transition: all .3s var(--ease-out-expo) }
.btn-cancel:hover { background: rgba(255,255,255,.15) }
.btn-submit { padding: 10px 28px; border-radius: 9999px; font-size: 13px; font-weight: 600; background: linear-gradient(135deg, #7c3aed, #6d28d9); color: #fff; border: none; cursor: pointer; transition: all .3s var(--ease-out-expo) }
.btn-submit:hover { background: linear-gradient(135deg, #8b5cf6, #7c3aed) }
.btn-submit:disabled { opacity: .5; cursor: not-allowed }

@keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }

/* 极简白模式 */
[data-theme="light"] .admin-hint { color: rgba(0,0,0,0.3) !important; }
[data-theme="light"] .field-hint { color: rgba(0,0,0,0.25) !important; }
[data-theme="light"] .form-input { color: #1d1d1f !important; background: rgba(255,255,255,0.65) !important; }
[data-theme="light"] .form-input::placeholder { color: rgba(0,0,0,0.2) !important; }

/* Theme contract bridge for case actions and form feedback. */
.cases-page .btn-add,.cases-page .btn-strip-view,.cases-page .btn-submit{background:var(--ui-action,#2563EB);border-color:var(--ui-action,#2563EB);color:var(--ui-on-action,#fff)}
.cases-page .btn-add:hover,.cases-page .btn-strip-view:hover,.cases-page .btn-submit:hover:not(:disabled){background:color-mix(in srgb,var(--ui-action,#2563EB) 82%,var(--ui-text,#172033))}
.cases-page .upload-btn-sm.upload-file{background:color-mix(in srgb,var(--ui-action,#2563EB) 12%,var(--ui-surface,#111827));border-color:color-mix(in srgb,var(--ui-action,#2563EB) 42%,transparent);color:var(--ui-link,#8AB4FF)}
.cases-page .form-input:focus{border-color:var(--ui-focus,#8AB4FF);box-shadow:0 0 0 3px color-mix(in srgb,var(--ui-focus,#8AB4FF) 20%,transparent)}
:global([data-theme="light"]) .cases-page .admin-hint,
:global([data-theme="light"]) .cases-page .field-hint{color:var(--ui-muted,#536173)!important}
:global([data-theme="light"]) .cases-page .form-input{color:var(--ui-text,#172033)!important;background:var(--ui-surface,#fff)!important;border-color:var(--ui-border,#D7DDE6)}
:global([data-theme="light"]) .cases-page .form-input::placeholder{color:var(--ui-subtle,#5C687A)!important}
</style>
