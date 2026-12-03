<template>
  <section v-if="open" class="shared-asset-library" aria-label="资产库" :aria-busy="busy || actionBusy" @keydown.stop @keyup.stop @keydown.esc.stop="closeOrCancel">
    <header class="shared-asset-library__head">
      <div>
        <strong>{{ title }}</strong>
        <span>{{ items.length }} 项</span>
      </div>
      <div class="shared-asset-library__head-actions">
        <button type="button" class="shared-asset-library__icon" :class="{ on: allSelected }" :aria-label="allSelected ? '取消全选' : '全选'" :title="allSelected ? '取消全选' : '全选'" :aria-pressed="allSelected" :disabled="busy || actionBusy || !items.length" @click="toggleAll">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="14" height="14" rx="2"/><path d="M16 3H5a2 2 0 0 0-2 2v11M10 13l2 2 4-4"/></svg>
        </button>
        <button type="button" class="shared-asset-library__icon" aria-label="清空选择" title="清空选择" :disabled="busy || actionBusy || !selectedItems.length" @click="clearSelection">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M8 12h8"/></svg>
        </button>
        <button type="button" class="shared-asset-library__icon danger" :aria-label="deleteLabel" :title="deleteLabel" :disabled="busy || actionBusy || !selectedItems.length" @click="confirmDelete = true">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5"/></svg>
        </button>
        <button type="button" class="shared-asset-library__icon shared-asset-library__close" aria-label="关闭资产库" title="关闭资产库" @click="$emit('close')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg>
        </button>
      </div>
    </header>
    <div v-if="busy" class="shared-asset-library__state">正在读取资产…</div>
    <div v-else-if="!items.length" class="shared-asset-library__state">暂无资产</div>
    <div v-else class="shared-asset-library__grid">
      <div
        v-for="item in items"
        :key="item.id"
        class="shared-asset-library__entry"
      >
      <button
        type="button"
        class="shared-asset-library__item"
        :class="{ 'is-video': isVideo(item), selected: selectedIds.has(String(item.id)) }"
        :disabled="actionBusy"
        :aria-pressed="selectedIds.has(String(item.id))"
        :aria-label="`${selectedIds.has(String(item.id)) ? '取消选择' : '选择'} ${item.name || '资产'}`"
        :title="`${item.name || '资产'} · 点击切换选择`"
        @click="toggleItem(item)"
      >
        <span class="shared-asset-library__thumb">
          <img v-if="!isVideo(item)" :src="item.previewUrl || item.url" :alt="item.name || '资产'" loading="lazy" />
          <video v-else :src="item.previewUrl || item.url" muted playsinline preload="metadata"></video>
          <span v-if="isVideo(item)" class="shared-asset-library__kind">视频</span>
          <span class="shared-asset-library__check" aria-hidden="true"><svg v-if="selectedIds.has(String(item.id))" viewBox="0 0 16 16"><path d="m3.5 8 3 3 6-6"/></svg></span>
        </span>
        <span class="shared-asset-library__name">{{ item.name || '未命名资产' }}</span>
      </button>
      <span v-if="!isVideo(item)" class="shared-asset-library__preview-zone">
        <button type="button" class="shared-asset-library__preview" :disabled="actionBusy" :aria-label="`查看 ${item.name || '图片'}`" title="查看大图" @pointerdown.stop @click.stop="$emit('preview', item)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></svg>
        </button>
      </span>
      </div>
    </div>
    <p v-if="error" class="shared-asset-library__error" role="alert">{{ error }}</p>
    <p v-if="selectedItems.length && newUseCount > useLimit" class="shared-asset-library__hint">对话还可添加 {{ useLimit }} 项资产，请减少选择后再添加。</p>
    <div v-if="confirmDelete" class="shared-asset-library__confirm" role="alertdialog" aria-label="删除资产确认">
      <p>确认删除 {{ selectedItems.length }} 项资产？删除后无法恢复，引用这些资产的内容可能无法打开。</p>
      <div><button type="button" @click="confirmDelete = false">取消</button><button type="button" class="danger" :disabled="actionBusy" @click="deleteSelected">确认删除</button></div>
    </div>
    <footer v-else class="shared-asset-library__toolbar shared-asset-library__actions">
      <span role="status" aria-live="polite" aria-atomic="true">{{ actionBusy ? '正在删除…' : `已选 ${selectedItems.length} 项` }}</span>
      <button type="button" class="shared-asset-library__icon" :aria-label="selectLabel" :title="selectLabel" :disabled="busy || actionBusy || !selectedItems.length || newUseCount > useLimit || selectedItems.some(item => !isSelectable(item))" @click="$emit('select-batch', selectedItems)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 4 17 8-17 8 3-8-3-8Zm3 8h14"/></svg>
      </button>
    </footer>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  items: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
  title: { type: String, default: '资产库' },
  selectLabel: { type: String, default: '使用所选' },
  allowVideo: { type: Boolean, default: true },
  actionBusy: { type: Boolean, default: false },
  error: { type: String, default: '' },
  useLimit: { type: Number, default: Infinity },
  usedIds: { type: Array, default: () => [] },
})
const emit = defineEmits(['select-batch', 'delete-batch', 'preview', 'close'])
const selectedIds = ref(new Set())
const confirmDelete = ref(false)
const selectedItems = computed(() => props.items.filter(item => selectedIds.value.has(String(item.id))))
const allSelected = computed(() => Boolean(props.items.length) && selectedItems.value.length === props.items.length)
const newUseCount = computed(() => selectedItems.value.filter(item => !props.usedIds.includes(String(item.id))).length)
const deleteLabel = computed(() => props.actionBusy ? '正在删除…' : `删除所选${selectedItems.value.length ? `（${selectedItems.value.length}）` : ''}`)

function clearSelection() { selectedIds.value = new Set(); confirmDelete.value = false }
function toggleItem(item) {
  if (props.actionBusy) return
  const next = new Set(selectedIds.value), id = String(item.id)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selectedIds.value = next
  confirmDelete.value = false
}
function toggleAll() {
  selectedIds.value = allSelected.value ? new Set() : new Set(props.items.map(item => String(item.id)))
  confirmDelete.value = false
}
function deleteSelected() {
  if (props.actionBusy || !selectedItems.value.length) return
  confirmDelete.value = false
  emit('delete-batch', selectedItems.value)
}
function closeOrCancel() { if (confirmDelete.value) confirmDelete.value = false; else emit('close') }
watch(() => props.open, clearSelection)
watch(() => props.items.map(item => String(item.id)), ids => {
  const available = new Set(ids)
  selectedIds.value = new Set([...selectedIds.value].filter(id => available.has(id)))
})

function isVideo(item) {
  return item?.kind === 'video' || String(item?.mime || item?.type || '').startsWith('video/')
}
function isSelectable(item) {
  return props.allowVideo || !isVideo(item)
}
</script>

<style scoped>
.shared-asset-library { box-sizing: border-box; display:flex; flex-direction:column; width: min(420px, calc(100vw - 28px)); padding: 10px; border: 1px solid rgba(148, 163, 184, .28); border-radius: 8px; background: var(--canvas-ui-panel, #fff); color: var(--tx, #0f172a); box-shadow: 0 14px 34px rgba(15, 23, 42, .18); }
.shared-asset-library__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.shared-asset-library__head > div { display: flex; align-items: baseline; gap: 7px; min-width: 0; }
.shared-asset-library__head strong { font-size: 12px; }
.shared-asset-library__head span { color: var(--td, #64748b); font-size: 10px; }
.shared-asset-library__head .shared-asset-library__head-actions { flex:none; align-items:center; gap:2px; }
.shared-asset-library__icon { display:grid; place-items:center; flex:none; width:28px; height:28px; padding:5px; border:0; border-radius:5px; background:transparent; color:var(--td,#8d969f); cursor:pointer; }
.shared-asset-library__icon svg { display:block; width:18px; height:18px; fill:none; stroke:currentColor; stroke-width:1.5; stroke-linecap:round; stroke-linejoin:round; }
.shared-asset-library__icon:hover:not(:disabled),.shared-asset-library__icon.on { background:rgba(148,163,184,.09); color:inherit; }
.shared-asset-library__icon.danger:hover:not(:disabled) { color:#ef4444; background:rgba(239,68,68,.08); }
.shared-asset-library__state { padding: 20px 8px 14px; color: var(--td, #64748b); font-size: 11px; text-align: center; }
.shared-asset-library__grid { display: grid; flex:1; min-height:0; grid-template-columns: repeat(5, minmax(0, 1fr)); grid-auto-rows:max-content; align-content:start; gap: 7px; max-height: 260px; margin-top: 9px; overflow: auto; overscroll-behavior:contain; }
.shared-asset-library__entry { position:relative; min-width:0; }
.shared-asset-library__item { display:block; width:100%; min-width: 0; padding: 0; border: 1px solid rgba(148, 163, 184, .22); border-radius: 6px; background: transparent; color: inherit; cursor: pointer; overflow: hidden; text-align: left; }
.shared-asset-library__preview-zone { position:absolute; top:1px; left:1px; right:1px; aspect-ratio:1; display:grid; place-items:center; pointer-events:none; }
.shared-asset-library__preview { display:grid; place-items:center; box-sizing:border-box; width:24px; height:24px; padding:4px; border:0; border-radius:50%; background:rgba(15,23,42,.5); color:rgba(255,255,255,.9); cursor:zoom-in; pointer-events:auto; opacity:0; }
.shared-asset-library__preview svg { width:16px; height:16px; fill:none; stroke:currentColor; stroke-width:1.5; stroke-linecap:round; }
.shared-asset-library__entry:hover .shared-asset-library__preview,.shared-asset-library__entry:focus-within .shared-asset-library__preview { opacity:1; }
.shared-asset-library__item:hover:not(:disabled) { border-color:rgba(148,163,184,.45); }
.shared-asset-library__item:disabled { cursor: not-allowed; opacity: .58; }
.shared-asset-library__item.selected { border-color:rgba(148,163,184,.65); }
.shared-asset-library__check { position:absolute; z-index:1; top:5px; right:5px; box-sizing:border-box; display:grid; place-items:center; width:16px; height:16px; border:1px solid rgba(255,255,255,.7); border-radius:3px; background:rgba(15,23,42,.18); color:#fff; opacity:.5; }
.shared-asset-library__item:hover .shared-asset-library__check,.shared-asset-library__item:focus-visible .shared-asset-library__check { opacity:.85; }
.selected .shared-asset-library__check { background:rgba(15,23,42,.56); border-color:rgba(255,255,255,.9); opacity:1; }
.shared-asset-library__check svg { width:14px; height:14px; fill:none; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round; }
.shared-asset-library__toolbar,.shared-asset-library__actions,.shared-asset-library__confirm>div { display:flex; align-items:center; gap:8px; flex:none; }
.shared-asset-library__toolbar { font-size:11px; color:var(--td,#8d969f); }
.shared-asset-library__toolbar>span { flex:1; }
.shared-asset-library__confirm button { min-height:32px; padding:6px 9px; border:0; border-radius:5px; background:transparent; color:inherit; font:inherit; font-size:12px; cursor:pointer; }
.shared-asset-library__confirm button:hover:not(:disabled) { background:rgba(148,163,184,.09); }
.shared-asset-library__actions { padding-top:8px; justify-content:space-between; }
.shared-asset-library__confirm .danger { color:#ef4444; }
.shared-asset-library button:disabled { opacity:.35; cursor:default; }
.shared-asset-library button:focus-visible { outline:2px solid #2563eb; outline-offset:2px; }
.shared-asset-library__confirm { padding-top:10px; font-size:12px; line-height:1.6; }
.shared-asset-library__confirm p { margin:0 0 8px; }
.shared-asset-library__confirm>div { justify-content:flex-end; }
.shared-asset-library__hint,.shared-asset-library__error { flex:none; margin:8px 0 0; font-size:12px; line-height:1.5; }
.shared-asset-library__error { color:#ef4444; }
.shared-asset-library__thumb { position: relative; display: block; aspect-ratio: 1; background: #f1f5f9; }
.shared-asset-library__thumb img, .shared-asset-library__thumb video { display: block; width: 100%; height: 100%; object-fit: cover; }
.shared-asset-library__kind { position: absolute; right: 4px; bottom: 4px; padding: 2px 4px; border-radius: 3px; background: rgba(15, 23, 42, .76); color: #fff; font-size: 9px; }
.shared-asset-library__name { display: block; padding: 5px; overflow: hidden; color: var(--td, #64748b); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 760px) { .shared-asset-library__grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (hover:none) { .shared-asset-library__preview { opacity:.65; } }
</style>
