<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from './DesktopSettingsIcon.vue'
import { desktopUpdateHistory } from '../data/desktopUpdateHistory.js'

const props = defineProps({ version: String, build: String, update: { type: Object, required: true } })
const emit = defineEmits(['check'])
const space = ref(null)
const measuring = ref(false)
const historyDialog = ref(null)
const historyList = ref(null)
const detailsButton = ref(null)

function openHistory() {
  historyDialog.value.showModal()
  historyList.value.scrollTop = 0
}
function closeHistory() {
  historyDialog.value.close()
  detailsButton.value?.focus({ preventScroll: true })
}
onBeforeUnmount(() => historyDialog.value?.close())

const formatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
function formatSize(value) {
  if (!Number.isFinite(value) || value < 0) return measuring.value ? '读取中…' : '读取失败'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let index = 0
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index++ }
  return `${formatter.format(value)} ${units[index]}`
}
async function measure() {
  if (measuring.value) return
  measuring.value = true
  try { space.value = await window.walangxDesktop.getProgramSpace() }
  catch { space.value = null }
  finally { measuring.value = false }
}
function check() {
  if (props.update.checking) return
  emit('check')
  void measure()
}
onMounted(measure)
</script>

<template>
  <section class="version-pane" aria-label="版本与更新">
    <img src="/icon-192.png" class="version-logo" width="92" height="92" alt="Vel" draggable="false" />
    <h3 aria-label="当前版本" class="version-number">{{ version ? `v${version}` : '版本读取中…' }}</h3>
    <div class="version-channel">
      <span>{{ build ? '本机发布通道' : 'Windows x64 安装版' }}</span>
      <span v-if="build" :title="build">构建 <code>{{ build.slice(0,12) }}</code></span>
    </div>
    <div class="version-actions">
      <button class="version-check" type="button" data-settings-action="check-update" :disabled="update.checking" @click="check">
        <Icon :name="update.latest ? 'download' : 'refresh'"/>
        {{ update.checking ? '正在检查…' : update.latest ? '查看更新' : '检查更新' }}
      </button>
      <button ref="detailsButton" type="button" class="version-details" aria-haspopup="dialog" aria-controls="version-history" title="查看各版本更新概览" @click="openHistory">详情</button>
    </div>
    <dialog ref="historyDialog" id="version-history" class="version-history" aria-labelledby="version-history-title" @cancel.stop.prevent="closeHistory" @keydown.stop @keyup.stop>
      <header>
        <h2 id="version-history-title">更新概览</h2>
        <button type="button" aria-label="关闭更新概览" title="关闭 · Esc" @click="closeHistory"><Icon name="close" /></button>
      </header>
      <ol ref="historyList" tabindex="0" autofocus aria-label="各版本更新记录">
        <li v-for="entry in desktopUpdateHistory" :key="entry.version" :aria-current="entry.version === version ? 'true' : undefined">
          <div class="history-version">v{{ entry.version }}<span v-if="entry.version === version">当前版本</span></div>
          <div class="history-copy"><h3>{{ entry.title }}</h3><p>{{ entry.summary }}</p></div>
        </li>
      </ol>
    </dialog>
    <div class="version-feedback" role="status" data-settings-status="update">
      <span v-if="update.latest && !update.text?.includes(update.latest)">最新正式版 v{{update.latest}}</span>
      <span v-if="update.text">{{update.text}}</span>
    </div>
    <dl class="version-capacity" :aria-busy="measuring">
      <div>
        <dt>所在磁盘可用空间<span v-if="space?.drive">（{{space.drive}}）</span></dt>
        <dd data-space="available">{{formatSize(space?.availableBytes)}}</dd>
      </div>
      <div title="当前运行版本的程序目录文件大小，不含其他版本、项目和用户素材">
        <dt>当前程序占用</dt>
        <dd data-space="program">{{formatSize(space?.programBytes)}}</dd>
      </div>
    </dl>
    <button v-if="!measuring && (space?.availableBytes == null || space?.programBytes == null)" type="button" class="version-retry" @click="measure">重新读取空间</button>
  </section>
</template>

<style scoped>
.version-pane{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;box-sizing:border-box;text-align:center;padding:24px 0;--secondary:color-mix(in srgb,var(--ink) 72%,var(--bg))}
.version-logo{display:block;flex:none;object-fit:contain;width:clamp(72px,11vh,96px);height:auto;aspect-ratio:1}
.version-pane .version-number{color:var(--ink);font:650 clamp(36px,4.4vw,50px)/1.16 'Segoe UI','Microsoft YaHei',sans-serif;letter-spacing:-.035em;overflow-wrap:anywhere;margin:14px 0 8px;user-select:text}
.version-channel,.version-feedback{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;font-size:13px;color:var(--secondary);gap:4px 12px;line-height:20px;font-variant-numeric:tabular-nums}
.version-channel span+span::before{content:'·';margin-right:12px}.version-channel code{font:inherit;user-select:text}
.version-actions{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:16px;width:100%;margin-top:30px}
.version-pane button.version-check{grid-column:2;display:flex;justify-content:center;align-items:center;gap:8px;min-height:44px;min-width:150px;padding:0 24px;border:none;border-radius:24px;background:var(--primary);color:var(--on-primary);font-size:14px;font-weight:600}
.version-actions .version-details{justify-self:start;min-height:40px;padding:0 22px;border:0;border-radius:22px;background:color-mix(in srgb,var(--ink) 8%,var(--bg));color:var(--ink);font-size:14px;white-space:nowrap}
.version-actions .version-details:hover{background:color-mix(in srgb,var(--ink) 14%,var(--bg))}
.version-history{position:fixed;inset:0;margin:auto;width:min(548px,calc(100vw - 32px));max-width:none;max-height:min(620px,calc(100dvh - 48px));padding:0;overflow:hidden;box-sizing:border-box;background:var(--panel);color:var(--ink);border:1px solid var(--line-soft);border-radius:24px;box-shadow:var(--wb-float-shadow,0 20px 60px #0003);font:inherit;text-align:left;--history-muted:color-mix(in srgb,var(--ink) 75%,var(--panel))}
.version-history[open]{display:flex;flex-direction:column}
.version-history::backdrop{background:rgba(5,8,15,.50)}
.version-history header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 18px 12px 24px;border-bottom:1px solid var(--line-soft)}
.version-history h2{font-size:18px;line-height:1.4;font-weight:650;margin:0}
.version-history header button{display:grid;place-items:center;min-width:34px;min-height:34px;padding:0;border:none;border-radius:50%;background:transparent;color:var(--ink)}
.version-history ol{min-height:0;overflow:auto;overscroll-behavior:contain;list-style:none;margin:0;padding:0 24px 6px;user-select:text;scrollbar-width:thin}
.version-history ol:focus-visible{outline:2px solid var(--accent);outline-offset:-3px}
.version-history li{display:grid;grid-template-columns:78px minmax(0,1fr);gap:16px;padding:16px 0;line-height:1.5}
.version-history li+li{border-top:1px solid var(--line-soft)}
.history-version{font-variant-numeric:tabular-nums;font-weight:600;overflow-wrap:anywhere}
.history-version span{display:block;margin-top:4px;font-size:12px;font-weight:500;color:color-mix(in srgb,var(--accent) 55%,var(--ink))}
.history-copy h3{margin:0;font-size:14px;font-weight:650;line-height:1.5}
.history-copy p{margin:4px 0 0;color:var(--history-muted);font-size:13px;line-height:1.65;overflow-wrap:anywhere}
@media(max-width:490px){.version-actions{display:flex;flex-wrap:wrap;justify-content:center;gap:10px}.version-history li{grid-template-columns:1fr;gap:6px}.history-version span{display:inline;margin-left:10px}.version-history ol{padding-inline:18px}.version-history header{padding:12px 14px 10px 18px}}
.version-pane button.version-check:hover:not(:disabled){background:color-mix(in srgb,var(--primary) 92%,var(--on-primary))}
.version-pane button:focus-visible{outline:2px solid var(--secondary);outline-offset:4px}
.version-feedback{min-height:20px;margin:10px 0 15px;overflow-wrap:anywhere;max-width:100%}
.version-capacity{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:min(100%,424px);margin:0;padding-top:24px;border-top:1px solid var(--line-soft)}
.version-capacity>div{display:grid;align-content:start;gap:6px;padding-inline:8px}.version-capacity>div+div{border-left:1px solid var(--line-soft)}
.version-capacity dt{color:var(--secondary);font-size:13px}.version-capacity dd{margin:0;color:var(--ink);font-variant-numeric:tabular-nums;font-size:21px;font-weight:600;user-select:text}
.version-pane .version-retry{margin-top:14px}
@media(max-height:680px){.version-pane{padding-block:8px}.version-actions{margin-top:18px}.version-capacity{padding-top:15px}.version-feedback{margin-bottom:8px}}
@media(max-width:465px){.version-capacity{grid-template-columns:1fr;gap:14px}.version-capacity>div+div{border:0}.version-channel{flex-direction:column}.version-channel span+span::before{content:none}}
</style>
