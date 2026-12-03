<template>
  <component :is="activePage" />
</template>

<script>
import { computed, defineAsyncComponent, inject } from 'vue'
import '../../../styles/admin/system.css'

const pages = {
  health: defineAsyncComponent(() => import('../system/AdminSystemHealthPage.vue')),
  notify: defineAsyncComponent(() => import('../system/AdminSystemNotifyPage.vue')),
  storage: defineAsyncComponent(() => import('../system/AdminSystemStoragePage.vue')),
  runtime: defineAsyncComponent(() => import('../system/AdminSystemRuntimePage.vue')),
  release: defineAsyncComponent(() => import('../system/AdminSystemReleasePage.vue')),
}

export default {
  name: 'AdminSystemGroup',
  setup() {
    const context = inject('admin-system-context')
    if (!context) throw new Error('AdminSystemGroup context is missing')
    return { activePage: computed(() => pages[context.activeSystemSection.value] || pages.health) }
  },
}
</script>
