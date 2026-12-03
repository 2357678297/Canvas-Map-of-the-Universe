<script setup>
/**
 * 套餐充值页预览壳：无顶栏导航，全屏沉浸
 * 正式接入：嵌 Dock 或独立 /recharge
 */
import { computed, onMounted, ref } from 'vue'
import RechargePlansPreview from '../components/RechargePlansPreview.vue'

const isMember = ref(false)
const trialUsed = ref(false)
const lastEvent = ref('')
const showDev = ref(false)

const balance = ref({
  monthly: 1280,
  permanent: 450,
  times: 8,
})

/** 生图注入后的本地/会话资源路径；未就绪时组件用纯 CSS 氛围兜底 */
const atmosphereUrl = ref('')
const decorUrl = ref('')

const devHint = computed(() => (showDev.value ? lastEvent.value : ''))

function onPurchase(payload) {
  lastEvent.value = `purchase ${JSON.stringify(payload)}`
}

function onRedeem() {
  lastEvent.value = 'open redeem modal'
}

function onKey(e) {
  if (e.key === 'd' && (e.ctrlKey || e.metaKey) && e.shiftKey) {
    showDev.value = !showDev.value
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  // 尝试使用 public 下预置氛围图（若生图已落到 assets）
  atmosphereUrl.value = '/recharge/atmosphere.jpg'
  decorUrl.value = '/recharge/decor.png'
})
</script>

<template>
  <div class="shell">
    <RechargePlansPreview
      :is-member="isMember"
      :trial-used="trialUsed"
      :balance="balance"
      :atmosphere-url="atmosphereUrl"
      :decor-url="decorUrl"
      @purchase="onPurchase"
      @redeem="onRedeem"
    />

    <!-- 预览调试：右下角极简浮层，非导航栏 -->
    <div class="dev-fab" aria-label="预览开关">
      <label><input v-model="isMember" type="checkbox" /> 会员</label>
      <label><input v-model="trialUsed" type="checkbox" /> 体验已购</label>
    </div>
    <p v-if="devHint" class="dev-log">{{ devHint }}</p>
  </div>
</template>

<style scoped>
.shell {
  min-height: 100dvh;
  background: #0c0c0e;
}
.dev-fab {
  position: fixed;
  right: 14px;
  bottom: 14px;
  z-index: 40;
  display: flex;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(12, 12, 14, 0.72);
  backdrop-filter: blur(12px);
  color: rgba(238, 240, 243, 0.55);
  font-size: 11px;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}
.dev-fab label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  user-select: none;
}
.dev-log {
  position: fixed;
  left: 14px;
  bottom: 14px;
  z-index: 40;
  margin: 0;
  max-width: min(520px, 70vw);
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(12, 12, 14, 0.75);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: #a7bfb0;
  font-size: 11px;
  font-family: ui-monospace, monospace;
  line-height: 1.4;
}
</style>
