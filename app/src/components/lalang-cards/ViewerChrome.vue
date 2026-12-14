<template>
  <div class="lc-viewer-chrome">
    <div v-if="showSelectInfo" class="lc-viewer-info">
      <span class="lc-viewer-region">已框选：{{ regionText }}</span>
      <input class="lc-viewer-inp" :value="prompt" type="text" maxlength="120" placeholder="要改什么？（可留空，到输入区再写）" @input="$emit('update:prompt', $event.target.value)" />
      <button type="button" @click="$emit('clear')">重新框选</button>
      <button type="button" class="primary" @click="$emit('fill')">填入输入区</button>
    </div>
    <div class="lc-viewer-bar">
      <div class="lc-viewer-zooms" role="group" aria-label="缩放">
        <button type="button" aria-label="缩小" @click="$emit('step-zoom', -1)">−</button>
        <button v-for="z in presets" :key="z" type="button" :class="{ on: zoom === z }" @click="$emit('set-zoom', z)">{{ z }}%</button>
        <span aria-live="polite" aria-label="当前缩放比例">{{ zoom }}%</span>
        <button type="button" aria-label="放大" @click="$emit('step-zoom', 1)">＋</button>
      </div>
      <div class="lc-viewer-actions" role="group" aria-label="操作">
        <button v-if="chatSource" type="button" :class="{ on: selectMode }" @click="$emit('toggle-select')">{{ selectMode ? '退出框选' : '框选工具' }}</button>
        <button v-if="svgLayers" type="button" :aria-expanded="svgLayers.open" @click="$emit('toggle-layers')">SVG 图层</button>
        <button v-if="localFolder" type="button" :disabled="folderOpening" @click="$emit('open-folder')">打开本地保存目录</button>
        <button v-else type="button" @click="$emit('download')">下载原图</button>
      </div>
      <div v-if="svgLayers?.open" class="lc-viewer-layers" @wheel.stop>
        <select v-if="svgLayers.labels.length" aria-label="查看 SVG 图层" :value="svgLayers.index" @change="$emit('set-layer', Number($event.target.value))">
          <option :value="-1">合成预览</option>
          <option v-for="(label, index) in svgLayers.labels" :key="index" :value="index">{{ label }}</option>
        </select>
        <span v-else-if="svgLayers.loading" role="status">正在读取图层</span>
        <span v-else-if="svgLayers.error" role="alert">{{ svgLayers.error }}</span>
      </div>
      <p v-if="localFolder && folderError" class="lc-viewer-error" role="alert">{{ folderError }}</p>
    </div>
  </div>
</template>
<script>
export default {
  name: 'LalangViewerChrome',
  props: {
    zoom: { type: Number, default: 100 },
    selectMode: { type: Boolean, default: false },
    chatSource: { type: Boolean, default: false },
    showSelectInfo: { type: Boolean, default: false },
    regionText: { type: String, default: '' },
    prompt: { type: String, default: '' },
    localFolder: { type: Boolean, default: false },
    folderOpening: { type: Boolean, default: false },
    folderError: { type: String, default: '' },
    svgLayers: { type: Object, default: null },
  },
  emits: ['update:prompt', 'clear', 'fill', 'step-zoom', 'set-zoom', 'toggle-select', 'open-folder', 'download', 'toggle-layers', 'set-layer'],
  data() {
    return { presets: [10, 25, 50, 75, 100, 150, 200] }
  },
}
</script>
<style scoped>
.lc-viewer-chrome{display:flex;flex-direction:column;align-items:center;gap:8px;width:min(920px,calc(100vw - 32px))}
.lc-viewer-chrome.viewer-bottom-stack{width:auto}
.lc-viewer-info{display:flex;align-items:center;flex-wrap:wrap;gap:8px;max-width:100%;padding:8px 10px;border-radius:12px;background:var(--ui-surface-raised,#1C2738);border:1px solid var(--ui-border,#354258);color:var(--ui-text,#F4F6FA);font-size:var(--ui-font-label,13px)}
.lc-viewer-region{color:var(--ui-link,var(--ui-action,#8AB4FF));font-weight:700}
.lc-viewer-inp{width:min(280px,42vw);min-width:120px;min-height:32px;padding:0 10px;border-radius:7px;border:1px solid var(--ui-border-strong,#718096);background:var(--ui-surface-sunken,#080F1B);color:var(--ui-text,#F4F6FA);font:inherit}
.lc-viewer-info button{min-height:32px;padding:0 10px;border-radius:7px;border:1px solid var(--ui-border,#354258);background:var(--ui-surface,#111827);color:var(--ui-text,#F4F6FA);font:inherit;font-size:var(--ui-font-small,12px);font-weight:650;cursor:pointer;white-space:nowrap}
.lc-viewer-info .primary{border-color:var(--ui-action,#1D4ED8);background:var(--ui-action,#1D4ED8);color:var(--ui-on-action,#fff)}
.lc-viewer-bar{display:flex;flex-direction:column;align-items:center;gap:6px;box-sizing:border-box;width:min(500px,100%);padding:8px;border-radius:12px;background:rgba(128,128,128,.3);border:1px solid rgba(255,255,255,.12)}
.lc-viewer-bar button{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;height:32px;min-width:0;padding:0 6px;border-radius:6px;border:1px solid rgba(255,255,255,.16);background:transparent;color:rgba(255,255,255,.88);font:inherit;font-size:12px;font-weight:500;line-height:1;cursor:pointer;white-space:nowrap;touch-action:manipulation}
.lc-viewer-bar button:hover{background:rgba(255,255,255,.08);color:#fff}
.lc-viewer-bar button.on{background:rgba(255,255,255,.15);border-color:rgba(255,255,255,.4);color:#fff}
.lc-viewer-zooms{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));align-items:center;gap:4px;width:100%;min-width:0}
.lc-viewer-zooms span{min-width:0;color:rgba(255,255,255,.65);font-size:12px;font-variant-numeric:tabular-nums;text-align:center;white-space:nowrap}
.lc-viewer-actions{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:6px}
.lc-viewer-layers{max-width:100%;color:#fff;font-size:12px}
.lc-viewer-layers select{width:min(272px,100%);min-height:34px;background:#27282a;color:#fff;color-scheme:dark;border:1px solid #777;border-radius:6px;padding:0 8px;font:inherit}
.lc-viewer-actions button{padding:0 14px}
.lc-viewer-actions button:disabled{opacity:.65;cursor:wait}
.lc-viewer-error{margin:0;color:#fff;font-size:12px;line-height:1.5;text-align:center;overflow-wrap:anywhere}
.lc-viewer-chrome :focus-visible{outline:2px solid var(--ui-focus,#8AB4FF);outline-offset:2px}
@media (max-width:440px){
  .lc-viewer-zooms{gap:2px}
  .lc-viewer-zooms button{padding:0;font-size:11px}
  .lc-viewer-zooms span{font-size:11px}
}
@media (max-width:340px){
  .lc-viewer-zooms button,.lc-viewer-zooms span{font-size:10px}
}
</style>
