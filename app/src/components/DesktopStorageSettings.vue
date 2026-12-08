<script setup>
import { nextTick, onMounted, ref } from 'vue'

const bridge = window.walangxDesktop
const state = ref(null)
const busy = ref('')
const error = ref('')
const notice = ref('')
const confirmCache = ref(false)
const clearTrigger = ref(null)
const cancelClear = ref(null)
const media = [{ kind: 'image', title: '图片储存' }, { kind: 'video', title: '视频存储' }]
const decimal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })

function bytes(value) {
  let size = Number(value) || 0
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++ }
  return `${decimal.format(size)} ${units[unit]}`
}

async function run(method, label, options = {}) {
  if (busy.value) return
  busy.value = label
  error.value = ''
  notice.value = ''
  try {
    const result = await bridge?.[method]?.(options.kind)
    if (!result?.ok) throw new Error(result?.error || '无法访问本机储存，请重试。')
    if (result.canceled) return
    if (result.local) state.value = result
    if (options.notice) notice.value = options.notice
  } catch (reason) {
    error.value = reason.message
  } finally { busy.value = '' }
}

function refresh() { return run('getStorage', '正在读取占用…') }
function open(kind) { return run('openStorageFolder', '正在打开目录…', { kind }) }
function choose(kind) { return run('chooseStorageFolder', '等待选择文件夹…', { kind, notice: '已更新储存目录。旧素材留在原位置。' }) }
function reset(kind) { return run('resetStorageFolder', '正在恢复默认目录…', { kind, notice: '新素材将写入默认目录，旧素材不移动。' }) }
async function showCacheConfirmation() {
  confirmCache.value = true
  await nextTick()
  cancelClear.value?.focus()
}
async function hideCacheConfirmation() {
  confirmCache.value = false
  await nextTick()
  clearTrigger.value?.focus()
}
async function clear() {
  if (busy.value) return
  await run('clearLocalCache', '正在清理缓存…', { notice: '缓存已清理。项目、草稿和原始素材均已保留。' })
  await hideCacheConfirmation()
}
onMounted(refresh)
</script>

<template>
  <section class="desktop-storage" aria-labelledby="desktop-storage-title" :aria-busy="!!busy">
    <header class="storage-heading">
      <div>
        <h3 id="desktop-storage-title">储存设置</h3>
        <p>未登录也能在本机保存项目和素材。更改目录只影响新文件，不移动或删除旧素材。</p>
      </div>
      <button type="button" :disabled="!!busy" @click="refresh">刷新占用</button>
    </header>
    <p v-if="error" class="storage-error" role="alert">{{ error }}</p>
    <p v-else-if="notice || busy" class="storage-notice" role="status">{{ notice || busy }}</p>
    <div v-if="state" class="storage-cards">
      <article class="storage-card" aria-label="本地素材">
        <div class="storage-card-head"><h4>本地素材</h4><span>{{ state.local.count }} 项 · {{ bytes(state.local.bytes) }}</span></div>
        <p>项目、对话和素材索引所在的工作台数据目录。占用按已登记的图片、视频原文件统计。</p>
        <code class="storage-path">{{ state.local.path }}</code>
        <div class="storage-actions"><button type="button" :disabled="!!busy" @click="open('local')">打开数据目录</button></div>
      </article>
      <article class="storage-card" aria-label="本地缓存">
        <div class="storage-card-head"><h4>本地缓存</h4><span>{{ bytes(state.cacheBytes) }}</span></div>
        <p>提示词封面及界面网络缓存。不会清除项目、待保存素材、原图或视频。</p>
        <div v-if="confirmCache" class="storage-confirm" role="group" aria-label="确认清理本地缓存" @keydown.esc.stop.prevent="hideCacheConfirmation">
          <p>清理后，部分封面需要联网重新加载。</p>
          <div class="storage-actions"><button ref="cancelClear" type="button" :disabled="!!busy" @click="hideCacheConfirmation">取消</button><button type="button" class="storage-danger" :disabled="!!busy" @click="clear">确认清理</button></div>
        </div>
        <div v-else class="storage-actions"><button ref="clearTrigger" type="button" :disabled="!!busy" @click="showCacheConfirmation">清理缓存</button></div>
      </article>
      <article v-for="entry in media" :key="entry.kind" :aria-label="entry.title" class="storage-card">
        <div class="storage-card-head"><h4>{{ entry.title }}</h4><span>{{ state[entry.kind].count }} 项 · {{ bytes(state[entry.kind].bytes) }}</span></div>
        <p>{{ state[entry.kind].custom ? '新文件写入下方目录' : '新文件写入默认资产库' }}<span v-if="!state[entry.kind].available" class="storage-error"> · 目录不可用</span></p>
        <code class="storage-path">{{ state[entry.kind].path }}</code>
        <div class="storage-actions">
          <button type="button" :aria-label="`更改${entry.title}目录`" :disabled="!!busy" @click="choose(entry.kind)">更改目录</button>
          <button type="button" :aria-label="`打开${entry.title}目录`" :disabled="!!busy || !state[entry.kind].available" @click="open(entry.kind)">打开目录</button>
          <button v-if="state[entry.kind].custom" type="button" :aria-label="`恢复${entry.title}默认目录`" :disabled="!!busy" @click="reset(entry.kind)">恢复默认</button>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.desktop-storage{display:grid;gap:12px;font-size:13px;color:var(--ink)}
.storage-heading,.storage-card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px 12px;flex-wrap:wrap}
.storage-heading>div{flex:1 1 260px;min-width:0}
.desktop-storage h3,.desktop-storage h4,.desktop-storage p{margin:0}
.desktop-storage h3{font-size:16px;font-weight:650}
.desktop-storage button{min-height:34px;padding:0 12px;border:1px solid var(--line);border-radius:var(--r-sm,8px);background:var(--field,var(--panel));color:var(--ink);font:inherit;cursor:pointer}
.desktop-storage button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.desktop-storage button:disabled{opacity:.6;cursor:default}
.storage-heading p{margin-top:5px}
.desktop-storage p,.storage-card-head span{color:var(--muted)}
.storage-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,238px),1fr));gap:10px}
.storage-card{display:grid;align-content:start;gap:7px;padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--panel);min-width:0}
.storage-card h4{font-size:14px;font-weight:650}.storage-card-head span{font-variant-numeric:tabular-nums}
.storage-path{padding:6px 8px;border-radius:6px;color:var(--ink);background:var(--bg);overflow-wrap:anywhere;user-select:text;font-size:12px}
.storage-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.desktop-storage .storage-actions button{min-height:34px;background:var(--bg)}
.desktop-storage button:hover:not(:disabled){border-color:var(--accent)}
.storage-confirm{display:grid;gap:8px;padding:9px;border:1px solid var(--line);border-radius:7px}
.desktop-storage .storage-error,.desktop-storage .storage-danger{color:var(--storage-error)}
.desktop-storage .storage-notice{color:var(--accent)}
</style>
