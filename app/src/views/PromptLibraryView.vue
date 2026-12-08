<template>
  <main ref="pageElement" class="prompt-library-page" :class="{ 'is-embedded': props.embedded, light: props.theme === 'light' }">
    <div class="prompt-library-inner">
      <header class="prompt-library-header">
        <div>
          <h1>提示词库</h1>
          <p>{{ loading && !items.length ? '正在加载提示词库…' : `${total.toLocaleString('zh-CN')} 条图片提示词` }}</p>
        </div>
        <label>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input v-model="q" placeholder="搜索标题、内容或标签" />
        </label>
      </header>

      <div v-if="error" class="prompt-library-error" role="alert">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>
        <span>{{ error }}</span>
        <button type="button" @click="load(page)">重试</button>
      </div>

      <div class="prompt-library-layout">
        <aside class="prompt-library-filters">
          <section>
            <strong>分类</strong>
            <button type="button" :aria-pressed="!source" :class="{ active: !source }" @click="source = ''">
              <span>全部提示词</span>
              <em>{{ loading && !sources.length ? '...' : totalAll }}</em>
            </button>
            <div v-if="loading && !sources.length" class="prompt-library-filter-skeleton">
              <i v-for="n in 6" :key="n"></i>
            </div>
            <button
              v-for="s in sources"
              :key="s.id"
              type="button"
              :aria-pressed="source === s.id"
              :class="{ active: source === s.id }"
              @click="source = s.id"
            >
              <span>{{ s.name }}</span>
              <em>{{ s.count }}</em>
            </button>
          </section>
          <section v-if="tags.length">
            <strong>热门标签</strong>
            <button type="button" :aria-pressed="!tag" :class="{ active: !tag }" @click="tag = ''">
              <span>全部标签</span>
            </button>
            <button
              v-for="t in tags.slice(0, 24)"
              :key="t.name"
              type="button"
              :aria-pressed="tag === t.name"
              :class="{ active: tag === t.name }"
              @click="tag = t.name"
            >
              <span>{{ t.name }}</span>
              <em>{{ t.count }}</em>
            </button>
          </section>
        </aside>

        <section class="prompt-library-results" aria-live="polite" :aria-busy="loading">
          <div v-if="loading && !items.length" class="prompt-library-grid prompt-library-grid--skeleton" aria-label="正在加载提示词">
            <article v-for="n in 8" :key="n"><i></i><span></span><span></span><span></span></article>
          </div>

          <div v-else-if="!items.length" class="prompt-library-empty">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><line x1="8" x2="14" y1="11" y2="11"/></svg>
            <strong>没有找到提示词</strong>
            <button type="button" @click="clearFilters">清除筛选</button>
          </div>

          <div v-else class="prompt-library-grid">
            <article v-for="item in items" :key="item.id" class="prompt-library-card">
              <button class="prompt-library-card__open" type="button" :aria-label="`查看 ${item.title}`" @click="active = item">
                <span class="prompt-library-card__media">
                  <img
                    v-if="item.coverUrl && !brokenCovers.has(item.id)"
                    :src="coverSrc(item)"
                    :alt="item.title"
                    :loading="props.embedded ? 'eager' : 'lazy'"
                    referrerpolicy="no-referrer"
                    @error="markBroken(item.id)"
                  />
                  <svg v-else width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
                </span>
                <span class="prompt-library-card__body">
                  <span class="prompt-library-card__heading">
                    <strong>{{ item.title }}</strong>
                    <small>{{ item.sourceName }}</small>
                  </span>
                  <span class="prompt-library-card__prompt">{{ item.description || truncate(item.prompt) }}</span>
                  <span v-if="item.tags && item.tags.length" class="prompt-library-card__tags">
                    <em v-for="t in item.tags.slice(0, 3)" :key="t">{{ t }}</em>
                  </span>
                </span>
              </button>
              <footer>
                <button type="button" :title="copiedId === item.id ? '已复制' : '复制提示词'" @click="copyPrompt(item)">
                  <svg v-if="copiedId === item.id" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
                  <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                  <span>{{ copiedId === item.id ? '已复制' : '复制' }}</span>
                </button>
                <button class="primary" type="button" title="使用图片生成" @click="usePrompt(item)">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
                  <span>使用</span>
                </button>
              </footer>
            </article>
          </div>

          <nav v-if="total > pageSize" class="prompt-library-pagination" aria-label="提示词分页">
            <button type="button" :disabled="loading || page <= 1" @click="load(page - 1, true)">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
              上一页
            </button>
            <span>第 {{ page }} / {{ totalPages }} 页</span>
            <button type="button" :disabled="loading || page >= totalPages" @click="load(page + 1, true)">
              下一页
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
            </button>
          </nav>
        </section>
      </div>
    </div>

    <teleport to="body">
      <div v-if="active" class="prompt-library-modal-layer" :class="{ light: props.theme === 'light' }" @mousedown.self="active = null">
        <article class="prompt-library-modal" role="dialog" aria-modal="true" :aria-label="active.title">
          <header>
            <div>
              <strong>{{ active.title }}</strong>
              <span>{{ active.sourceName }}<template v-if="active.author"> · {{ active.author }}</template></span>
            </div>
            <button type="button" title="关闭" aria-label="关闭" @click="active = null">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
            </button>
          </header>
          <div class="prompt-library-modal__content">
            <img
              v-if="active.coverUrl && !brokenCovers.has(active.id)"
              class="prompt-library-modal__image"
              :src="coverSrc(active)"
              :alt="active.title"
              referrerpolicy="no-referrer"
              @error="markBroken(active.id)"
            />
            <section>
              <div class="prompt-library-modal__tags">
                <span v-for="t in active.tags" :key="t">{{ t }}</span>
              </div>
              <p>{{ active.prompt }}</p>
            </section>
          </div>
          <footer>
            <button type="button" @click="copyPrompt(active)">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
              复制提示词
            </button>
            <button class="primary" type="button" @click="usePrompt(active)">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
              使用图片生成
            </button>
          </footer>
        </article>
      </div>
    </teleport>
  </main>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { isDesktopStudio } from '../utils/desktopStudio.js'

const props = defineProps({
  embedded: { type: Boolean, default: false },
  theme: { type: String, default: 'dark' },
  usePath: { type: String, default: '/arch-preview' },
  onUse: { type: Function, default: null },
  defaultSource: { type: String, default: '' },
})

const emit = defineEmits(['use'])

const router = useRouter()

const pageElement = ref(null)
const items = ref([])
const sources = ref([])
const tags = ref([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(24)
const q = ref('')
const source = ref(props.defaultSource || '')
const tag = ref('')
const loading = ref(true)
const error = ref('')
const active = ref(null)
const copiedId = ref('')
const brokenCovers = ref(new Set())

const totalAll = computed(() => sources.value.reduce((sum, s) => sum + s.count, 0))
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))

let fetchSeq = 0
let debounceTimer = 0

async function load(p = 1, scrollTop = false) {
  const seq = ++fetchSeq
  loading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams({ page: String(p), pageSize: String(pageSize.value) })
    if (q.value.trim()) params.set('q', q.value.trim())
    if (source.value) params.set('source', source.value)
    if (tag.value) params.set('tag', tag.value)
    // 桌面端走本机提示词库（与站上同源 JSON）；取不到再回退到站上接口
    let res = null
    if (isDesktopStudio) {
      res = await fetch(`/api/desktop/prompts?${params}`)
      if (!res.ok) res = null
    }
    if (!res) res = await fetch(`/api/prompts?${params}`)
    if (!res.ok) throw new Error(`请求失败 (${res.status})`)
    const data = await res.json()
    if (seq !== fetchSeq) return
    items.value = data.items
    sources.value = data.sources
    tags.value = data.tags
    total.value = data.total
    page.value = data.page
    pageSize.value = data.pageSize
    if (scrollTop) window.scrollTo({ top: 0, behavior: 'smooth' })
  } catch (e) {
    if (seq === fetchSeq) error.value = e instanceof Error ? e.message : '提示词库加载失败'
  } finally {
    if (seq === fetchSeq) loading.value = false
  }
}

function clearFilters() {
  q.value = ''
  source.value = ''
  tag.value = ''
}

function truncate(text) {
  return String(text || '').replace(/\s+/g, ' ').slice(0, 210)
}

/**
 * 封面地址：桌面端走本机代取路由。
 * 渲染进程禁止任何外联（安全策略不变），由本机服务按提示词 id 取图、
 * 校验域名白名单与图片类型后落盘缓存，再回给渲染进程。
 */
function coverSrc(item) {
  if (!item?.coverUrl) return ''
  if (!isDesktopStudio) return item.coverUrl
  return '/api/desktop/prompts/cover/' + encodeURIComponent(item.id)
}

function markBroken(id) {
  brokenCovers.value = new Set(brokenCovers.value).add(id)
}

async function copyPrompt(item) {
  try {
    await navigator.clipboard.writeText(item.prompt)
    copiedId.value = item.id
    window.setTimeout(() => {
      if (copiedId.value === item.id) copiedId.value = ''
    }, 1600)
  } catch { /* 剪贴板不可用时静默 */ }
}

function usePrompt(item) {
  active.value = null
  if (typeof props.onUse === 'function') {
    props.onUse(item)
    return
  }
  emit('use', item)
  if (!props.embedded) router.push({ path: props.usePath, query: { section: 'workspace', prompt: item.prompt } })
}

watch(q, () => {
  window.clearTimeout(debounceTimer)
  debounceTimer = window.setTimeout(() => load(1), 320)
})
watch(() => props.defaultSource, value => {
  source.value = value || ''
  tag.value = ''
})
watch([source, tag], () => load(1))

onMounted(() => load(1))
</script>

<style scoped>
.prompt-library-page {
  --pl-bg: #161616;
  --pl-text: #f2f2f2;
  --pl-muted: #999;
  --pl-faint: #707070;
  --pl-panel: #202020;
  --pl-control: #242424;
  --pl-border: #343434;
  background: var(--pl-bg);
  color: var(--pl-text);
  min-height: 100vh;
  overflow: visible;
}
.prompt-library-page.is-embedded {
  height: 100%;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
}
.prompt-library-page.is-embedded .prompt-library-inner {
  max-width: 1320px;
  padding: 24px 28px 48px;
}
.prompt-library-page.light {
  --pl-bg: #fff;
  --pl-text: #171717;
  --pl-muted: #666;
  --pl-faint: #999;
  --pl-panel: #fff;
  --pl-control: #f5f5f5;
  --pl-border: #e5e5e5;
}
[data-theme="light"] .prompt-library-page {
  --pl-bg: #fff;
  --pl-text: #171717;
  --pl-muted: #666;
  --pl-faint: #999;
  --pl-panel: #fff;
  --pl-control: #f5f5f5;
  --pl-border: #e5e5e5;
}
.prompt-library-inner { margin: 0 auto; max-width: 1320px; padding: 30px 32px 56px; }

.prompt-library-header { align-items: flex-end; display: flex; gap: 24px; justify-content: space-between; margin-bottom: 25px; }
.prompt-library-header h1 { font-size: 27px; font-weight: 650; margin: 0; }
.prompt-library-header p { color: var(--pl-muted); font-size: 12px; margin: 7px 0 0; }
.prompt-library-header > label { align-items: center; background: var(--pl-control); border: 1px solid var(--pl-border); border-radius: 7px; color: var(--pl-muted); display: flex; gap: 9px; height: 42px; padding: 0 12px; width: min(420px, 48vw); }
.prompt-library-header input { background: transparent; border: 0; color: var(--pl-text); min-width: 0; outline: 0; width: 100%; }

.prompt-library-error { align-items: center; background: #c548421f; border: 1px solid rgba(211,102,96,.28); border-radius: 7px; color: #e08a84; display: flex; font-size: 12px; gap: 9px; margin-bottom: 18px; padding: 10px 12px; }
.prompt-library-error span { flex: 1; }
.prompt-library-error button { background: transparent; border: 0; color: inherit; font-weight: 650; cursor: pointer; }

.prompt-library-layout { align-items: start; display: grid; gap: 25px; grid-template-columns: 200px minmax(0, 1fr); }
.prompt-library-filters { border-right: 1px solid var(--pl-border); display: grid; gap: 27px; min-width: 0; overflow: hidden; padding-right: 17px; position: sticky; top: 20px; }
.prompt-library-filters section { display: grid; gap: 3px; }
.prompt-library-filters section > strong { color: var(--pl-muted); font-size: 11px; font-weight: 700; margin-bottom: 8px; }
.prompt-library-filters button { align-items: center; background: transparent; border: 0; border-radius: 5px; color: var(--pl-muted); cursor: pointer; display: flex; font-size: 12px; gap: 8px; justify-content: space-between; min-height: 33px; min-width: 0; overflow: hidden; padding: 6px 8px; text-align: left; width: 100%; }
.prompt-library-filters button span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.prompt-library-filters button em { color: var(--pl-faint); font-size: 10px; font-style: normal; }
.prompt-library-filter-skeleton { display: grid; gap: 8px; padding: 7px 8px; }
.prompt-library-filter-skeleton i { animation: prompt-library-pulse 1.25s ease-in-out infinite; background: var(--pl-control); border-radius: 4px; height: 17px; }
.prompt-library-filters button:hover { background: var(--pl-control); color: var(--pl-text); }
.prompt-library-filters button.active { background: #f4f4f4; color: #171717; font-weight: 650; }
.prompt-library-filters button.active em { color: #666; }

.prompt-library-results { min-width: 0; }
.prompt-library-grid { display: grid; gap: 14px; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.prompt-library-grid--skeleton article { background: var(--pl-panel); border: 1px solid var(--pl-border); border-radius: 7px; display: grid; gap: 11px; min-height: 360px; overflow: hidden; padding: 0 14px 16px; }
.prompt-library-grid--skeleton article > * { animation: prompt-library-pulse 1.25s ease-in-out infinite; background: var(--pl-control); border-radius: 4px; display: block; height: 12px; }
.prompt-library-grid--skeleton article > i { aspect-ratio: 4 / 3; border-radius: 0; height: auto; margin: 0 -14px 4px; }
.prompt-library-grid--skeleton article > span:nth-child(2) { height: 18px; width: 76%; }
.prompt-library-grid--skeleton article > span:nth-child(3) { width: 92%; }
.prompt-library-grid--skeleton article > span:nth-child(4) { width: 64%; }

.prompt-library-card { background: var(--pl-panel); border: 1px solid var(--pl-border); border-radius: 7px; display: grid; grid-template-rows: minmax(0, 1fr) 43px; min-height: 360px; min-width: 0; overflow: hidden; transition: border-color .16s ease, background .16s ease; }
.prompt-library-card:hover { border-color: #777; }
.prompt-library-card__open { background: transparent; border: 0; color: inherit; cursor: pointer; display: flex; flex-direction: column; min-width: 0; padding: 0; text-align: left; }
.prompt-library-card__media { align-items: center; aspect-ratio: 4 / 3; background: var(--pl-control); color: var(--pl-faint); display: flex; flex: 0 0 auto; justify-content: center; overflow: hidden; width: 100%; }
.prompt-library-card__media img { display: block; height: 100%; object-fit: cover; transition: transform .22s ease; width: 100%; }
.prompt-library-card:hover .prompt-library-card__media img { transform: scale(1.025); }
.prompt-library-card__body { display: flex; flex: 1; flex-direction: column; min-height: 0; min-width: 0; padding: 13px 14px 14px; }
.prompt-library-card__heading { display: grid; gap: 5px; min-width: 0; }
.prompt-library-card__heading strong { display: -webkit-box; font-size: 14px; line-height: 1.45; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.prompt-library-card__heading small { color: var(--pl-faint); font-size: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.prompt-library-card__prompt { color: var(--pl-muted); display: -webkit-box; font-size: 11px; line-height: 1.6; margin-top: 10px; overflow: hidden; word-break: break-word; -webkit-box-orient: vertical; -webkit-line-clamp: 3; }
.prompt-library-card__tags { display: flex; gap: 5px; margin-top: auto; min-width: 0; overflow: hidden; padding-top: 13px; }
.prompt-library-card__tags em, .prompt-library-modal__tags span { background: var(--pl-control); border-radius: 4px; color: var(--pl-muted); flex: 0 1 auto; font-size: 9px; font-style: normal; max-width: 100%; overflow: hidden; padding: 4px 6px; text-overflow: ellipsis; white-space: nowrap; }
.prompt-library-card > footer { align-items: center; border-top: 1px solid var(--pl-border); display: flex; gap: 6px; justify-content: flex-end; padding: 6px 8px; }
.prompt-library-card > footer button, .prompt-library-modal > footer button { align-items: center; background: transparent; border: 0; border-radius: 5px; color: var(--pl-muted); cursor: pointer; display: inline-flex; font-size: 11px; gap: 6px; height: 31px; justify-content: center; padding: 0 9px; }
.prompt-library-card > footer button:hover { background: var(--pl-control); color: var(--pl-text); }
.prompt-library-card > footer button.primary, .prompt-library-modal > footer button.primary { background: #f4f4f4; color: #151515; }

.prompt-library-empty { align-items: center; color: var(--pl-muted); display: flex; flex-direction: column; gap: 10px; justify-content: center; min-height: 360px; }
.prompt-library-empty strong { color: var(--pl-text); font-size: 14px; }
.prompt-library-empty button { background: transparent; border: 0; color: #72a88e; cursor: pointer; font-size: 11px; }

.prompt-library-pagination { align-items: center; display: flex; gap: 14px; justify-content: center; margin-top: 25px; }
.prompt-library-pagination button { align-items: center; background: transparent; border: 1px solid var(--pl-border); border-radius: 6px; color: var(--pl-muted); cursor: pointer; display: inline-flex; font-size: 11px; gap: 5px; height: 36px; padding: 0 11px; }
.prompt-library-pagination button:hover:not(:disabled) { background: var(--pl-control); color: var(--pl-text); }
.prompt-library-pagination button:disabled { cursor: default; opacity: .38; }
.prompt-library-pagination span { color: var(--pl-muted); font-size: 11px; min-width: 84px; text-align: center; }

.prompt-library-modal-layer {
  --pl-text: #f2f2f2;
  --pl-muted: #999;
  --pl-panel: #202020;
  --pl-control: #242424;
  --pl-border: #343434;
  align-items: center;
  background: var(--wb-scrim-override, #000000a8);
  display: flex;
  inset: 0;
  justify-content: center;
  padding: 18px;
  position: fixed;
  z-index: 1200;
}
[data-theme="light"] .prompt-library-modal-layer {
  --pl-text: #171717;
  --pl-muted: #666;
  --pl-panel: #fff;
  --pl-control: #f5f5f5;
  --pl-border: #e5e5e5;
}
.prompt-library-modal-layer.light {
  --pl-text: #171717;
  --pl-muted: #666;
  --pl-panel: #fff;
  --pl-control: #f5f5f5;
  --pl-border: #e5e5e5;
}
.prompt-library-modal { background: var(--pl-panel); border: 1px solid var(--pl-border); border-radius: 8px; color: var(--pl-text); display: grid; grid-template-rows: auto minmax(0, 1fr) auto; max-height: min(760px, calc(100dvh - 36px)); overflow: hidden; width: min(720px, calc(100vw - 36px)); }
.prompt-library-modal > header { align-items: center; border-bottom: 1px solid var(--pl-border); display: flex; justify-content: space-between; min-height: 62px; padding: 10px 14px 10px 19px; }
.prompt-library-modal > header div { display: grid; gap: 5px; min-width: 0; }
.prompt-library-modal > header strong { font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.prompt-library-modal > header span { color: var(--pl-muted); font-size: 10px; }
.prompt-library-modal > header button { align-items: center; background: transparent; border: 0; border-radius: 5px; color: var(--pl-muted); cursor: pointer; display: flex; height: 32px; justify-content: center; padding: 0; width: 32px; }
.prompt-library-modal > header button:hover { background: var(--pl-control); color: var(--pl-text); }
.prompt-library-modal__content { min-height: 0; overflow-y: auto; }
.prompt-library-modal__image { background: var(--pl-control); display: block; max-height: min(430px, 48dvh); object-fit: contain; width: 100%; }
.prompt-library-modal__content > section { padding: 22px; }
.prompt-library-modal__tags { display: flex; flex-wrap: wrap; gap: 5px; }
.prompt-library-modal__content p { color: var(--pl-text); font-size: 13px; line-height: 1.75; margin: 18px 0 0; white-space: pre-wrap; word-break: break-word; }
.prompt-library-modal > footer { align-items: center; border-top: 1px solid var(--pl-border); display: flex; gap: 8px; justify-content: flex-end; min-height: 58px; padding: 9px 14px; }

@keyframes prompt-library-pulse { 0%, to { opacity: .48 } 50% { opacity: .92 } }

@media (max-width: 1200px) {
  .prompt-library-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 960px) {
  .prompt-library-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .prompt-library-inner { padding-inline: 20px; }
}
@media (max-width: 760px) {
  .prompt-library-layout { grid-template-columns: 1fr; }
  .prompt-library-filters { border-bottom: 1px solid var(--pl-border); border-right: 0; display: flex; gap: 12px; overflow-x: auto; padding: 0 0 13px; position: static; scrollbar-width: none; }
  .prompt-library-filters section { display: flex; flex: 0 0 auto; gap: 5px; }
  .prompt-library-filters section > strong { display: none; }
  .prompt-library-filters button { flex: 0 0 auto; width: auto; }
  .prompt-library-filters section:nth-child(2) { display: none; }
  .prompt-library-inner { padding-top: 30px; }
  .prompt-library-header h1 { display: none; }
}
@media (max-width: 520px) {
  .prompt-library-inner { padding: 30px 12px 42px; }
  .prompt-library-header { align-items: stretch; flex-direction: column; gap: 14px; }
  .prompt-library-header > label { width: 100%; }
  .prompt-library-grid { grid-template-columns: 1fr; }
  .prompt-library-card { min-height: 390px; }
  .prompt-library-modal-layer { padding: 8px; }
  .prompt-library-modal { max-height: calc(100dvh - 16px); width: calc(100vw - 16px); }
  .prompt-library-modal__content > section { padding: 16px; }
}
</style>
