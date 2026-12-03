<template>
  <section class="admin-resource-workspace">
    <AdminResourceHeader
      :workspace="workspace"
      :search="search"
      @update:search="search = $event"
      @create-supplier="openDrawer('channel', null, 'create', '新增供应商')"
      @migration="openDrawer('migration', null, 'view', '迁移中心')"
    />

    <nav class="resource-workspace-strip" aria-label="资源管理入口">
      <button type="button" :class="{ active: activePage === 'suppliers' }" @click="go('suppliers')">联动工作台</button>
      <button v-for="item in navItems.slice(1)" :key="item.id" type="button" :class="{ active: activePage === item.id }" @click="go(item.id)">{{ item.label }}</button>
    </nav>

    <div class="resource-workspace-body">
      <main class="resource-workspace-main">
        <div v-if="error" class="resource-alert danger"><strong>资源同步失败</strong><span>{{ error }}</span><button type="button" @click="fetchWorkspace">重试</button></div>
        <div v-else-if="loading && !workspace" class="resource-loading"><span class="resource-spinner"></span>正在读取资源配置</div>
        <div v-if="notice" class="resource-alert" :class="notice.ok ? 'success' : 'danger'"><span>{{ notice.text }}</span><button type="button" @click="notice = null">关闭</button></div>
        <KeepAlive>
          <component :is="activeComponent" />
        </KeepAlive>
      </main>
    </div>

    <AdminResourceDrawer :open="drawer.open" :title="drawer.title" :eyebrow="drawerEyebrow" @close="closeDrawer">
      <form v-if="drawer.type === 'channel'" class="resource-drawer-form" @submit.prevent="submitChannel">
        <div class="resource-form-grid">
          <label><span>供应商 ID</span><input v-model="channelForm.id" :disabled="drawer.mode === 'edit'" required /></label>
          <label><span>显示名称</span><input v-model="channelForm.label" required /></label>
          <label><span>协议</span><select v-model="channelForm.presetId"><option v-for="protocol in protocols" :key="protocol.id" :value="protocol.id" :title="protocolDisplayTitle(protocol)">{{ protocolDisplayLabel(protocol) }}</option></select></label>
          <label><span>默认模型分类</span><select v-model="channelForm.capabilityProfileId"><option v-for="profile in capabilityProfiles" :key="profile.id" :value="profile.id">{{ profile.label }}</option></select></label>
          <label class="wide"><span>Endpoint</span><input v-model="channelForm.endpoint" placeholder="https://..." required /></label>
          <label><span>鉴权方式</span><select v-model="channelForm.authMode"><option value="bearer">Bearer</option><option value="xApiKey">x-api-key</option><option value="none">无</option></select></label>
          <label class="wide"><span>API Key <small>只写入，不回显</small></span><input v-model="channelForm.apiKey" type="password" :placeholder="drawer.mode === 'edit' && drawer.data?.apiKeyMasked ? `当前 ${drawer.data.apiKeyMasked} · 留空保持不变` : '留空保持原凭证'" /></label>
          <label class="wide"><span>启用</span><input v-model="channelForm.enabled" type="checkbox" class="resource-checkbox" /></label>
        </div>
        <div class="resource-drawer-note">模型能力、定价、探测和发布在联动工作台管理；功能使用的模型在功能路由选择。</div>
        <AdminResourceDrawerFooter :busy="saving" @cancel="closeDrawer" />
      </form>

      <div v-else-if="drawer.type === 'migration'" class="resource-info-panel"><h3>配置治理</h3><p>当前工作区只读取并保存显式的逻辑模型定价、渠道模型成本和结构化能力。</p><p>部署不会上传本地数据，也不会自动改写服务器上的模型、渠道、路由或价格。</p></div>
      
    </AdminResourceDrawer>
  </section>
</template>

<script setup>
import { computed, inject, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AdminResourceDrawer from './AdminResourceDrawer.vue'
import AdminResourceDrawerFooter from './AdminResourceDrawerFooter.vue'
import AdminResourceHeader from './AdminResourceHeader.vue'
import AdminSuppliersPage from './AdminSuppliersPage.vue'
import AdminFunctionRoutesPage from './AdminFunctionRoutesPage.vue'
import { protocolDisplayLabel, protocolDisplayTitle } from '../../../utils/protocol-label.js'

const resource = inject('admin-resource-workspace')
const {
  workspace, loading, error, notice, search, drawer, protocols, channels, upstreamModels, capabilityProfiles,
  openDrawer, closeDrawer, fetchWorkspace, saveChannel,
} = resource
const route = useRoute()
const router = useRouter()
const saving = ref(false)
const navItems = [
  { id: 'suppliers', label: '联动工作台' },
  { id: 'functions', label: '功能路由' },
]
const activePage = computed(() => navItems.some(item => item.id === route.params.workspace) ? route.params.workspace : 'suppliers')
const activeComponent = computed(() => activePage.value === 'functions' ? AdminFunctionRoutesPage : AdminSuppliersPage)
const drawerEyebrow = computed(() => drawer.type === 'migration' ? '配置治理' : '供应商中心')

const emptyChannel = () => ({ id: '', label: '', presetId: protocols.value[0]?.id || 'custom-json', capabilityProfileId: capabilityProfiles.value[0]?.id || 'image-generation', endpoint: '', authMode: 'bearer', apiKey: '', enabled: false })
const channelForm = reactive(emptyChannel())
function replaceForm(target, source, fallback) {
  Object.keys(target).forEach(key => delete target[key])
  Object.assign(target, fallback(), source || {})
}

watch(() => drawer.data, data => {
  if (drawer.type === 'channel') replaceForm(channelForm, data, emptyChannel)
}, { immediate: true })

function go(page) { router.push(`/admin/resources/${page}`) }
async function submitChannel() {
  saving.value = true
  try { const payload = { ...channelForm }; if (!payload.apiKey) delete payload.apiKey; await saveChannel(payload); closeDrawer() } catch {} finally { saving.value = false }
}
</script>
