<template>
  <div
    class="canvas-context-menu"
    :style="{ left: menu.left + 'px', top: menu.top + 'px' }"
    @pointerdown.stop
    @wheel.stop
    @contextmenu.prevent
  >
    <button type="button" class="canvas-context-item" @click.stop="emit('upload')">
      <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-upload" /></svg></span><strong>上传媒体</strong>
    </button>
    <button type="button" class="canvas-context-item" @click.stop="emit('toggle-node')">
      <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-plus" /></svg></span><strong>添加节点</strong><i>{{ nodeExpanded ? '⌃' : '⌄' }}</i>
    </button>
    <div v-if="nodeExpanded" class="canvas-context-sub">
      <button type="button" @click.stop="emit('choose-node', 'prompt')">文本提示词</button>
      <button type="button" @click.stop="emit('choose-node', 'info')">产品信息</button>
      <button type="button" @click.stop="emit('choose-node', 'video')">视频</button>
      <button type="button" @click.stop="emit('choose-node', 'media')">媒体卡</button>
      <button type="button" @click.stop="emit('choose-node', 'frame')">画板</button>
    </div>
    <button type="button" class="canvas-context-item" @click.stop="emit('toggle-tool')">
      <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-layout" /></svg></span><strong>添加工具</strong><i>{{ toolExpanded ? '⌃' : '⌄' }}</i>
    </button>
    <div v-if="toolExpanded" class="canvas-context-sub">
      <button type="button" @click.stop="emit('choose-node', 'canvas-import-tool')">图片拆解</button>
    </div>
    <div class="canvas-context-sep"></div>
    <button type="button" class="canvas-context-item" @click.stop="emit('paste')">
      <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-paste" /></svg></span><strong>粘贴</strong><kbd>Ctrl V</kbd>
    </button>
    <button type="button" class="canvas-context-item" @click.stop="emit('import-workflow')">
      <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-group" /></svg></span><strong>导入工作流</strong>
    </button>
    <template v-if="pickedCount > 1">
      <div class="canvas-context-sep"></div>
      <button v-if="!grouped" type="button" class="canvas-context-item" @click.stop="emit('group')">
        <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-group" /></svg></span><strong>打组</strong>
      </button>
      <button v-else type="button" class="canvas-context-item" @click.stop="emit('ungroup')">
        <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-ungroup" /></svg></span><strong>解组</strong>
      </button>
      <button type="button" class="canvas-context-item" @click.stop="emit('create-frame')">
        <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-frame" /></svg></span><strong>创建画板</strong>
      </button>
    </template>
    <template v-if="menu.frameId">
      <div class="canvas-context-sep"></div>
      <button type="button" class="canvas-context-item" @click.stop="emit('remove-frame', menu.frameId)">
        <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-trash" /></svg></span><strong>删除画板</strong>
      </button>
      <button type="button" class="canvas-context-item danger" @click.stop="emit('remove-frame-tree', menu.frameId)">
        <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-alert" /></svg></span><strong>删除画板及内容</strong>
      </button>
    </template>
  </div>
</template>

<script setup>
defineProps({
  menu: { type: Object, required: true },
  nodeExpanded: { type: Boolean, default: false },
  toolExpanded: { type: Boolean, default: false },
  pickedCount: { type: Number, default: 0 },
  grouped: { type: Boolean, default: false },
})
const emit = defineEmits(['upload', 'toggle-node', 'choose-node', 'toggle-tool', 'paste', 'import-workflow', 'group', 'ungroup', 'create-frame', 'remove-frame', 'remove-frame-tree'])
</script>
