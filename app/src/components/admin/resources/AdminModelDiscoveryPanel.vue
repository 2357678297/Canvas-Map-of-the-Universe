<template>
  <section class="resource-discovery-panel" aria-label="上游模型确认">
    <header class="resource-discovery-head">
      <div>
        <span>上游模型</span>
        <strong>{{ discovery?.channelId || discovery?.supplierId }}</strong>
      </div>
      <button type="button" class="resource-icon-button" title="关闭上游模型确认" aria-label="关闭上游模型确认" @click="closeDiscovery">×</button>
    </header>

    <div v-if="discovery?.loading" class="resource-discovery-state">正在拉取上游模型列表</div>
    <div v-else-if="discovery?.error" class="resource-discovery-state danger" role="alert">{{ discovery.error }}</div>
    <template v-else-if="discovery?.candidates">
      <div class="resource-discovery-toolbar">
        <label class="resource-discovery-search">
          <span>搜索模型</span>
          <input v-model.trim="query" type="search" placeholder="模型 ID 或所有者" />
        </label>
        <label class="resource-discovery-select-all">
          <input type="checkbox" :checked="allVisibleSelected" :disabled="!selectableVisibleModels.length" @change="toggleVisible" />
          选择当前结果
        </label>
        <span>{{ filteredModels.length }}/{{ discovery.candidates.count }}</span>
      </div>

      <div class="resource-table-scroll resource-discovery-results">
        <table class="resource-table resource-discovery-table">
          <thead><tr><th>选择</th><th>模型 ID</th><th>来源渠道</th><th>能力提示</th><th>所有者</th><th>状态</th></tr></thead>
          <tbody>
            <tr v-for="model in filteredModels" :key="model.selectionId || `${model.channelId}:${model.id}`">
              <td><input v-model="selectedIds" type="checkbox" :value="model.selectionId || `${model.channelId}:${model.id}`" :disabled="Boolean(existingConnection(model) || pooledModel(model))" :aria-label="`选择 ${model.id}`" /></td>
              <td><strong>{{ model.id }}</strong></td>
              <td>{{ model.sourceLabel || model.channelId }}</td>
              <td>
                <strong>{{ model.capabilityTemplateId || model.capabilityProfileId || '待确认' }}</strong>
                <small class="resource-discovery-capability-summary">{{ (model.capabilitySummary || []).join(' · ') || '第三步确认能力配置' }}</small>
              </td>
              <td>{{ model.ownedBy || '未提供' }}</td>
              <td>
                <AdminStatusBadge
                  :status="existingConnection(model) ? 'neutral' : pooledModel(model) ? 'ready' : 'neutral'"
                  :label="existingConnection(model) ? '已发布' : pooledModel(model) ? '已推送' : '可配置'"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="!filteredModels.length" class="resource-empty">没有匹配的上游模型</div>

      <div v-if="discovery.importResult" class="resource-discovery-summary" role="status">
        已推送 {{ discovery.importResult.selectedCount }} 个模型到第三步模型池
      </div>
      <footer class="resource-discovery-actions">
        <span>已选 {{ selectedIds.length }} 个 · 模型池 {{ flowModels.length }} 个</span>
        <button type="button" @click="closeDiscovery">取消</button>
        <button type="button" class="primary" :disabled="!selectedIds.length" @click="submitImport">
          推送 {{ selectedIds.length }} 个到模型池
        </button>
      </footer>
    </template>
  </section>
</template>

<script setup>
import { computed, inject, ref, watch } from 'vue'
import AdminStatusBadge from './AdminStatusBadge.vue'

const { discovery, upstreamModels, flowModels, importDiscoveredModels, closeDiscovery } = inject('admin-resource-workspace')
const query = ref('')
const selectedIds = ref([])

const models = computed(() => discovery.value?.candidates?.models || [])
const filteredModels = computed(() => {
  const value = query.value.toLowerCase()
  if (!value) return models.value
  return models.value.filter(model => `${model.id} ${model.ownedBy || ''}`.toLowerCase().includes(value))
})

function existingConnection(model) {
  return upstreamModels.value.find(channelModel =>
    channelModel.channelId === model.channelId && channelModel.upstreamModel === model.id) || null
}

function pooledModel(model) {
  return flowModels.value.find(item =>
    (item.channelId || model.channelId) === model.channelId && item.id === model.id) || null
}

const selectableVisibleModels = computed(() => filteredModels.value.filter(model => !existingConnection(model) && !pooledModel(model)))
const allVisibleSelected = computed(() => selectableVisibleModels.value.length > 0
  && selectableVisibleModels.value.every(model => selectedIds.value.includes(model.selectionId || `${model.channelId}:${model.id}`)))

function toggleVisible(event) {
  const visible = new Set(selectableVisibleModels.value.map(model => model.selectionId || `${model.channelId}:${model.id}`))
  if (event.target.checked) selectedIds.value = [...new Set([...selectedIds.value, ...visible])]
  else selectedIds.value = selectedIds.value.filter(id => !visible.has(id))
}

async function submitImport() {
  if (!selectedIds.value.length) return
  try {
    await importDiscoveredModels(models.value.filter(model => selectedIds.value.includes(model.selectionId || `${model.channelId}:${model.id}`)))
    selectedIds.value = []
  } catch {
    // Shared workspace notice owns user-visible feedback.
  }
}

watch(() => discovery.value?.candidates?.fetchedAt, () => {
  query.value = ''
  selectedIds.value = []
})
</script>
