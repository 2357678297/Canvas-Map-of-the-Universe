<script setup>
import { computed, onBeforeUnmount, ref, shallowReactive } from 'vue'
import DesktopStorageSettings from './DesktopStorageSettings.vue'
import Icon from './DesktopSettingsIcon.vue'
import { galleryAsset } from '../utils/galleryBudget.js'

const props = defineProps({
  suspended:Boolean,
  usedIds:{ type:Array, default:() => [] },
  useLimit:Number,
  useAssets:{ type:Function, required:true },
  removeAssets:{ type:Function, required:true },
})
const gallery = ref(null), confirm = ref(null), selectButton = ref(null)
const selecting = ref(false), collecting = ref(false), removing = ref(false), error = ref('')
const selected = shallowReactive(new Map())
const pending = computed(() => collecting.value || removing.value)
const chatHint = computed(() => {
  if (!selected.size) return ''
  const additions = [...selected.values()].filter(item => !props.usedIds.includes(item.id))
  if (!additions.length) return '所选素材已在对话中。'
  if (additions.length > props.useLimit) return `对话还可添加 ${props.useLimit} 项。`
  if (additions.some(item => item.kind === 'video' && !(item.duration > 0))) return '请取消选择时长未知的视频，再添加到对话。'
  return ''
})
let controller
function clear() {
  controller?.abort()
  selected.clear()
  error.value = ''
}
function toggleMode() {
  clear()
  selecting.value = !selecting.value
}
function toggleItem(item) {
  if (pending.value) return
  error.value = ''
  if (selected.has(item.id)) selected.delete(item.id)
  else selected.set(item.id,item)
}
async function selectMatches(selectAll) {
  if (pending.value) return
  const request = new AbortController()
  controller = request
  collecting.value = true
  error.value = ''
  try {
    const matches = await selectAll(request.signal)
    if (!request.signal.aborted) for (const [id,row] of matches) selected.set(id,row)
  } catch (e) {
    if (!request.signal.aborted) error.value = e.message || '全选失败，请重试。'
  } finally {
    controller = null
    collecting.value = false
  }
}
function use(target) {
  if (pending.value || !selected.size) return
  error.value = props.useAssets(target, [...selected.values()].map(galleryAsset)) || ''
}
async function removeSelected() {
  if (pending.value || !selected.size) return
  removing.value = true
  error.value = ''
  try {
    const removed = await props.removeAssets([...selected.values()])
    for (const id of removed) selected.delete(id)
    if (selected.size) error.value = `${selected.size} 项未删除，已保留选择，请重试。`
    else selecting.value = false
    gallery.value?.refreshAfterDelete()
  } catch (e) { error.value = e.message || '删除失败，请刷新后重试。' }
  finally { removing.value = false; confirm.value?.close() }
}
function escape(event) {
  if (event.key !== 'Escape' || !selecting.value || event.target.closest('dialog') || event.target.matches('input,select')) return
  event.preventDefault()
  toggleMode()
  selectButton.value?.focus()
}
onBeforeUnmount(() => controller?.abort())
</script>

<template>
  <section class="page active desktop-asset-page" data-page="assets" aria-label="资产库" @keydown.capture="escape">
    <DesktopStorageSettings ref="gallery" title="资产库" :suspended="suspended" :selection="selecting ? selected : undefined"
      @toggle-item="toggleItem" @reset-selection="clear">
      <template #actions="{ ready }">
        <button ref="selectButton" type="button" class="select-mode" :aria-pressed="selecting" :disabled="!selecting && !ready" @click="toggleMode">
          <Icon name="check" />{{ selecting ? '取消选择' : '选择' }}
        </button>
      </template>
      <template #selection="{ ready, total, selectAll }">
        <footer class="asset-actions" aria-label="已选素材操作">
          <div class="action-group">
            <strong role="status">{{ collecting ? '正在全选…' : `已选 ${selected.size} 项` }}</strong>
            <button type="button" :disabled="pending || !ready || selected.size===total" :title="`选择当前筛选的 ${total} 项素材`" @click="selectMatches(selectAll)">全选</button>
            <button type="button" :disabled="removing || (!selected.size && !collecting)" @click="clear">清空选择</button>
          </div>
          <div class="action-group">
            <button type="button" class="delete" title="删除所选" aria-label="删除所选" :disabled="!ready || !selected.size || pending" @click="confirm.showModal()"><Icon name="bin"/></button>
            <button type="button" :disabled="!ready || !selected.size || pending || !!chatHint" @click="use('chat')">添加到对话</button>
            <button type="button" class="to-canvas" :disabled="!ready || !selected.size || pending" @click="use('canvas')">放入画布</button>
          </div>
          <p v-if="error || chatHint" :role="error?'alert':'status'">{{ error || chatHint }}</p>
        </footer>
      </template>
    </DesktopStorageSettings>
    <dialog ref="confirm" class="delete-confirm" aria-labelledby="remove-assets-title" @cancel="removing && $event.preventDefault()" @keydown.stop>
      <h3 id="remove-assets-title">删除所选的 {{ selected.size }} 项素材？</h3>
      <p>将从本地图库一并删除，且无法恢复。引用这些素材的画布和对话可能无法再打开原文件。</p>
      <div class="action-group">
        <button autofocus type="button" :disabled="removing" @click="confirm.close()">取消</button>
        <button type="button" class="delete" :disabled="removing" @click="removeSelected">{{ removing ? '正在删除…' : '确认删除' }}</button>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
.desktop-asset-page{min-height:0;min-width:0;box-sizing:border-box;overflow:hidden;background:var(--bg);color:var(--ink);padding:clamp(24px,3.5vh,52px) clamp(32px,5vw,128px) 24px max(106px,5vw);font:14px/1.5 'Segoe UI','Microsoft YaHei',sans-serif}
.desktop-asset-page .desktop-storage{width:100%;max-width:1850px;align-self:center;gap:20px}
.desktop-asset-page :deep(.storage-title h3){font-size:23px;letter-spacing:.02em}
.desktop-asset-page .select-mode[aria-pressed=true]{background:var(--active);color:var(--active-ink)}
.asset-actions,.action-group{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.asset-actions{flex:none;justify-content:space-between;border-top:1px solid var(--line-soft);padding-top:14px}
.asset-actions strong{font-weight:600;font-variant-numeric:tabular-nums;margin-right:6px}
.asset-actions p{flex-basis:100%;text-align:right;margin:0;overflow-wrap:anywhere}
.asset-actions p[role=alert],.desktop-asset-page .delete{color:var(--danger)}
.asset-actions .action-group:first-child button,.asset-actions button.delete{background:none;border-color:transparent;padding-inline:8px}
.asset-actions button.to-canvas{color:var(--on-primary);background:var(--primary);border-color:transparent}
.desktop-asset-page .asset-actions .to-canvas:hover:enabled{background:var(--wb-action-hover,var(--primary))}
.delete-confirm{position:fixed;inset:0;margin:auto;width:min(392px,calc(100vw - 36px));max-height:90dvh;padding:22px 24px;background:var(--panel);border:1px solid var(--line-soft);border-radius:20px;color:var(--ink);font:inherit;box-shadow:var(--wb-float-shadow,0 18px 58px #0004)}
.delete-confirm::backdrop{background:var(--wb-scrim,#090e177d)}
.delete-confirm h3{font-size:17px;margin:0}.delete-confirm p{color:var(--muted);margin:10px 0 20px;line-height:1.65}
.delete-confirm .action-group{justify-content:flex-end}.delete-confirm button{font:inherit;color:var(--ink);min-height:36px;cursor:pointer;padding:0 14px;border:0;border-radius:var(--r-sm);background:var(--field-hover)}
.delete-confirm button.delete{background:#b42318;color:#fff}.delete-confirm button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(max-width:1160px){.desktop-asset-page{padding-inline:96px 24px}}
@media(max-width:760px){.desktop-asset-page{padding:16px 14px 12px 74px}.desktop-asset-page .desktop-storage{gap:12px}.asset-actions{padding-top:8px}.action-group{gap:4px}.desktop-asset-page :deep(.storage-heading){flex-wrap:wrap}.desktop-asset-page :deep(.storage-title h3){font-size:18px}}
</style>
