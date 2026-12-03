<template>
  <div
    class="canvas-multi-bar"
    :class="{ show: visible }"
    :style="barStyle"
    @pointerdown.stop
    @pointerup.stop
    @wheel.stop.prevent
    @dblclick.stop
  >
    <span class="canvas-multi-bar-lab">已选 {{ pickedCount }}</span>
    <span v-if="groupTitle" class="canvas-multi-bar-sub">{{ groupTitle }}</span>
    <span v-if="promptCount" class="canvas-multi-bar-sub">提示词 {{ promptCount }}</span>
    <span v-if="infoCount" class="canvas-multi-bar-sub">信息 {{ infoCount }}</span>
    <button
      type="button"
      class="canvas-multi-bar-btn accent"
      title="将所选节点整理为整齐网格"
      aria-label="整理排版"
      @click.stop="emit('arrange')"
    ><svg aria-hidden="true"><use href="#wc-icon-layout" /></svg>整理排版</button>
    <button
      v-if="promptCount > 0"
      type="button"
      class="canvas-multi-bar-btn accent"
      @click.stop="emit('generate')"
    >✦ 批量生成</button>
    <button
      v-if="imageCount >= 1"
      type="button"
      class="canvas-multi-bar-btn accent"
      :disabled="describeBusy || !describeReady"
      title="使用 AI 为每张图片生成一个已连接的提示词节点"
      @click.stop="emit('describe')"
    >⌁ {{ describeBusy ? '描述中' : ('AI 描述 ' + imageCount + ' 张') }} <em class="canvas-multi-billing">{{ describeBilling }}</em></button>
    <button
      v-if="imageCount >= 1"
      type="button"
      class="canvas-multi-bar-btn"
      title="批量本地工具"
      @click.stop="emit('batch-tools')"
    >🛠 批量工具</button>
    <button
      v-if="imageCount >= 2"
      type="button"
      class="canvas-multi-bar-btn"
      title="在首张媒体卡内融合所选图片"
      aria-label="融合编辑所选图片"
      @click.stop="emit('fuse')"
    >融合编辑</button>
    <button
      v-if="imageCount >= 2"
      type="button"
      class="canvas-multi-bar-btn accent"
      title="拼接已选图片"
      @click.stop="emit('merge')"
    >拼接</button>
    <button v-if="!groupTitle" type="button" class="canvas-multi-bar-btn" title="将所选节点打组并保存为可复用工作流" @click.stop="emit('group')">打组</button>
    <template v-else>
      <button type="button" class="canvas-multi-bar-btn accent" title="按内部连线顺序运行工作流" @click.stop="emit('run')">▶ 运行</button>
      <button type="button" class="canvas-multi-bar-btn accent" title="刷新并导出当前分组的一键工作流 JSON" @click.stop="emit('export-workflow')">导出工作流 JSON</button>
      <button type="button" class="canvas-multi-bar-btn" title="解除分组，节点保持原位" @click.stop="emit('ungroup')">解组</button>
    </template>
    <button type="button" class="canvas-multi-bar-btn" title="用所选内容创建画板" @click.stop="emit('frame')">画板</button>
    <button v-if="imageCount" type="button" class="canvas-multi-bar-btn" title="批量下载所选图片" @click.stop="emit('download')">下载</button>
    <button type="button" class="canvas-multi-bar-btn danger" title="删除已选卡片" @click.stop="emit('remove')">删除</button>
  </div>
</template>

<script setup>
import { ref } from 'vue'

defineProps({
  visible: { type: Boolean, default: false },
  barStyle: { type: Object, default: null },
  pickedCount: { type: Number, default: 0 },
  groupTitle: { type: String, default: '' },
  promptCount: { type: Number, default: 0 },
  infoCount: { type: Number, default: 0 },
  imageCount: { type: Number, default: 0 },
  describeBusy: { type: Boolean, default: false },
  describeReady: { type: Boolean, default: false },
  describeBilling: { type: String, default: '' },
})
const emit = defineEmits(['arrange', 'generate', 'describe', 'batch-tools', 'fuse', 'merge', 'group', 'run', 'export-workflow', 'ungroup', 'frame', 'download', 'remove'])
const barEl = ref(null)
// 暴露根元素：父组件在拖拽/相机同步的 RAF 帧里直接写样式避免渲染滞后。
defineExpose({ el: barEl })
</script>
