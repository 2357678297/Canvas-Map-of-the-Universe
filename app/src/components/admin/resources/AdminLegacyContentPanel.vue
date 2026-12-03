<template>
  <details class="resource-legacy-panel">
    <summary>内容运营兼容区 <span>冒泡提示与案例内容仍由原内容接口管理</span></summary>
    <div class="resource-legacy-grid">
      <section>
        <div class="resource-section-head"><div><span>冒泡提示</span><strong>{{ bubbles.length }}</strong></div><div class="resource-row-actions"><button type="button" @click="showCreateBubble = true">新增</button><button type="button" @click="fetchBubbles">刷新</button></div></div>
        <form v-if="showCreateBubble" class="resource-legacy-form" @submit.prevent="saveBubble"><input v-model="bubbleForm.id" placeholder="唯一 ID" :disabled="editingBubbleId !== null" required /><input v-model="bubbleForm.title" placeholder="标题" /><textarea v-model="bubbleForm.content" rows="2" placeholder="提示内容"></textarea><div class="resource-row-actions"><button type="button" @click="cancelBubbleEdit">取消</button><button type="submit">{{ editingBubbleId ? '更新' : '创建' }}</button></div></form>
        <div v-for="bubble in bubbles" :key="bubble.id" class="resource-legacy-row"><span><strong>{{ bubble.title || bubble.id }}</strong><small>{{ bubble.enabled === false ? '停用' : '启用' }}</small></span><div class="resource-row-actions"><button type="button" @click="editBubble(bubble)">编辑</button><button type="button" class="danger" @click="deleteBubble(bubble.id)">删除</button></div></div><div v-if="!bubbles.length" class="resource-empty">暂无冒泡提示</div>
      </section>
      <section>
        <div class="resource-section-head"><div><span>内容资源</span><strong>{{ contents.length }}</strong></div><div class="resource-row-actions"><button type="button" @click="showCreateContent = true">新增</button><button type="button" @click="fetchContents">刷新</button></div></div>
        <form v-if="showCreateContent" class="resource-legacy-form" @submit.prevent="saveContent"><input v-model="contentForm.title" placeholder="标题" required /><textarea v-model="contentForm.content" rows="2" placeholder="内容"></textarea><input v-model="contentForm.tagsStr" placeholder="标签，以逗号分隔" /><div class="resource-row-actions"><button type="button" @click="cancelContentEdit">取消</button><button type="submit">{{ editingContentId ? '更新' : '创建' }}</button></div></form>
        <div v-for="content in contents" :key="content.id" class="resource-legacy-row"><span><strong>{{ content.title }}</strong><small>{{ (content.tags || []).join(' · ') }}</small></span><div class="resource-row-actions"><button type="button" @click="editContent(content)">编辑</button><button type="button" class="danger" @click="deleteContent(content.id)">删除</button></div></div><div v-if="!contents.length" class="resource-empty">暂无内容资源</div>
      </section>
    </div>
  </details>
</template>

<script setup>
import { inject } from 'vue'
const {
  bubbles, contents, fetchBubbles, fetchContents, deleteBubble, deleteContent,
  showCreateBubble, editingBubbleId, bubbleForm, saveBubble, editBubble, cancelBubbleEdit,
  showCreateContent, editingContentId, contentForm, saveContent, editContent, cancelContentEdit,
} = inject('admin-resource-legacy')
</script>
