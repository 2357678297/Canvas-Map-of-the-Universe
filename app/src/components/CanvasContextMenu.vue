<template>
  <div
    class="canvas-context-menu"
    :style="{ left: menu.left + 'px', top: menu.top + 'px' }"
    @pointerdown.stop
    @wheel.stop
    @contextmenu.prevent
  >
    <template v-if="menu.image">
      <template v-for="[key,label,icon] in imageActions" :key="key">
        <div v-if="key==='duplicate' || key==='delete'" class="canvas-context-sep"></div>
        <button type="button" class="canvas-context-item" :class="{danger:key==='delete'}" :data-image-action="key"
          :disabled="imagePending || key==='prompt' && !menu.hasPrompt || key==='group' && !grouped && pickedCount<2"
          :title="key==='prompt' && !menu.hasPrompt ? '此图片没有提示词' : key==='group' && !grouped && pickedCount<2 ? '请先选择至少两个节点' : ''"
          @keydown.space.stop @keyup.space.stop @click.stop="emit('image-action', key, menu.cardId)">
          <span class="canvas-context-icon"><svg aria-hidden="true"><use :href="'#wc-icon-'+icon" /></svg></span><strong>{{ key==='group' && grouped ? '导出节点组…' : label }}</strong><kbd v-if="key==='delete' && pickedCount===1">Delete</kbd>
        </button>
      </template>
    </template>
    <template v-else>
    <template v-if="menu.cardId">
      <button type="button" class="canvas-context-item" @keydown.space.stop @keyup.space.stop @click.stop="emit('reset-card-size', menu.cardId)">
        <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-frame" /></svg></span><strong>恢复自适应比例</strong>
      </button>
      <div class="canvas-context-sep"></div>
    </template>
    <button type="button" class="canvas-context-item" @click.stop="emit('upload')">
      <span class="canvas-context-icon"><svg aria-hidden="true"><use href="#wc-icon-upload" /></svg></span><strong>上传媒体</strong>
    </button>
    <button v-if="showUrlImport" type="button" class="canvas-context-item" @click.stop="emit('import-url')">
      <span class="canvas-context-icon"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M10 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.7 1.7m2.7 4a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.7-1.7"/></svg></span><strong>从链接导入</strong>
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
      <button type="button" @click.stop="emit('choose-node', 'directorStage')">导演台</button>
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
    </template>
  </div>
</template>

<script setup>
defineProps({
  menu: { type: Object, required: true },
  nodeExpanded: { type: Boolean, default: false },
  toolExpanded: { type: Boolean, default: false },
  imagePending: Boolean,
  pickedCount: { type: Number, default: 0 },
  grouped: { type: Boolean, default: false },
  showUrlImport: { type: Boolean, default: false },
})
const imageActions = [
  ['save','另存为…','download'], ['copy','复制图片','image'], ['prompt','复制提示词','file'], ['view','查看大图','eye'],
  ['duplicate','复制节点','copy-plus'], ['group','保存为节点组','group'], ['reset','恢复自适应比例','frame'], ['delete','删除节点','trash'],
]
const emit = defineEmits(['image-action','upload', 'import-url', 'toggle-node', 'choose-node', 'toggle-tool', 'paste', 'import-workflow', 'reset-card-size', 'group', 'ungroup', 'create-frame', 'remove-frame', 'remove-frame-tree'])
</script>
