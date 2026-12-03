<template>
  <div class="admin-resource-group">
    <AdminResourceWorkspace />
    <AdminLegacyContentPanel />
    <AdminConfirmDialog ref="confirmRef" />
  </div>
</template>

<script>
import { inject, provide, ref } from 'vue'
import { useAdminResourcesOperations } from '../../../composables/admin/useAdminResourcesOperations.js'
import { useAdminResourceWorkspace } from '../../../composables/admin/useAdminResourceWorkspace.js'
import AdminResourceWorkspace from '../resources/AdminResourceWorkspace.vue'
import AdminLegacyContentPanel from '../resources/AdminLegacyContentPanel.vue'
import AdminConfirmDialog from '../resources/AdminConfirmDialog.vue'
import '../../../styles/admin/resources.css'
import '../../../styles/admin/resource-workspace.css'

export default {
  name: 'AdminResourcesGroup',
  components: { AdminResourceWorkspace, AdminLegacyContentPanel, AdminConfirmDialog },
  setup() {
    const shared = inject('admin-business-dependencies')
    if (!shared) throw new Error('Admin business dependencies are missing')
    const legacy = shared.getAdminGroupOperations('resources', () => useAdminResourcesOperations(shared))
    const resource = useAdminResourceWorkspace({ api: shared.api })
    const confirmRef = ref(null)
    // 工作区统一确认对话框（结构化：条目清单 / 备注 / 危险态）
    // 对话框不可用时默认取消（绝不静默执行删除等危险操作）
    resource.confirm = (opts) => (confirmRef.value && confirmRef.value.show(opts)) || Promise.resolve(false)
    provide('admin-resource-workspace', resource)
    provide('admin-resource-legacy', legacy)
    provide('admin-resource-health', { ...shared, ...legacy })
    shared.registerAdminSurface('resources', [
      resource.fetchWorkspace,
      shared.fetchProviderHealth,
      shared.ensureAdminModels,
      shared.fetchImageProviders,
      shared.fetchUpscaleAdminConfig,
      shared.fetchOpenApiCfgs,
      legacy.fetchBubbles,
      legacy.fetchContents,
    ])
    return { ...shared, ...legacy, resource, confirmRef }
  },
}
</script>
