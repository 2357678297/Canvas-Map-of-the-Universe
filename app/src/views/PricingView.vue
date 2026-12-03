<template>
  <div class="pricing-page">
    <div class="container text-center">
      <h1 class="section-heading" style="animation:fadeUp .6s var(--ease-out-expo) forwards">定价</h1>
      <p class="section-sub" style="animation:fadeUp .6s var(--ease-out-expo) forwards;animation-delay:.1s">各功能积分消耗标准 · 会员享折扣</p>

      <!-- 积分消耗定价 -->
      <div class="rate-table-section" style="margin-top:48px;animation:fadeUp .6s var(--ease-out-expo) forwards;animation-delay:.15s">
        <h2 class="section-heading" style="font-size:24px">积分消耗定价</h2>
        <p style="font-size:13px;color:rgba(255,255,255,.35);margin-top:4px">会员享折扣价</p>
        <div style="margin-top:20px;overflow-x:auto">
          <table class="rate-table">
            <thead>
              <tr>
                <th style="width:28%">业务类型</th>
                <th style="width:12%">单位</th>
                <th style="width:15%">免费</th>
                <th style="width:15%">白银(8折)</th>
                <th style="width:15%">黄金(6折)</th>
                <th style="width:15%">钻石(4折)</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in featurePricing" :key="r.feature">
                <td>{{ r.label }}</td>
                <td class="rate-value">{{ r.unit }}</td>
                <td class="rate-value">{{ r.free }}</td>
                <td class="rate-value">{{ r.silver }}</td>
                <td class="rate-value">{{ r.gold }}</td>
                <td class="rate-value">{{ r.diamond }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 会员方案 -->
      <div class="rate-table-section" style="margin-top:48px;animation:fadeUp .6s var(--ease-out-expo) forwards;animation-delay:.2s">
        <h2 class="section-heading" style="font-size:24px">会员方案</h2>
        <p style="font-size:13px;color:rgba(255,255,255,.35);margin-top:4px">累计充值达门槛自动升级，享折扣价</p>
        <div style="margin-top:20px;overflow-x:auto">
          <table class="rate-table">
            <thead>
              <tr>
                <th>等级</th>
                <th>月费</th>
                <th>年付</th>
                <th>累计充值</th>
                <th>折扣</th>
                <th>月赠积分</th>
                <th>生图加速</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="v in vipLevels" :key="v.level_name">
                <td><span class="vip-badge" :class="'vip--' + v.level_name">{{ v.label }}</span></td>
                <td>¥{{ v.monthly_fee }}/月</td>
                <td>¥{{ v.yearly_fee }}/年</td>
                <td>{{ formatCents(v.min_recharge_cents) }}</td>
                <td class="rate-value">{{ (100 - v.discount_rate) / 10 }} 折</td>
                <td>{{ v.level_name === 'silver' ? '200' : v.level_name === 'gold' ? '500' : '1,000' }}</td>
                <td>{{ v.level_name === 'diamond' ? '✅ 免费' : v.level_name === 'gold' ? '✅ 免费' : '❌' }}</td>
              </tr>
              <tr>
                <td><span class="vip-badge">免费</span></td>
                <td>0</td>
                <td>—</td>
                <td>—</td>
                <td>无折扣</td>
                <td>0</td>
                <td>❌</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-if="loadError" style="color:#ef5350;margin-top:24px">{{ loadError }}</div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { useApi } from '../composables/useApi'

const { api } = useApi()
const featurePricing = ref([])
const vipLevels = ref([])
const loadError = ref(null)

const DEFAULT_FEATURES = [
  { feature: 'txt2img', label: '文生图', unit: '每张', free: 30, silver: 24, gold: 18, diamond: 12 },
  { feature: 'img2img', label: '图生图', unit: '每张', free: 50, silver: 40, gold: 30, diamond: 20 },
  { feature: 'qianwen', label: '通义万相', unit: '每张', free: 100, silver: 90, gold: 80, diamond: 65 },
  { feature: 'prompt1', label: '智能提词(1-12张)', unit: '批量', free: 30, silver: 24, gold: 18, diamond: 12 },
  { feature: 'prompt2', label: '智能提词(12-20张)', unit: '批量', free: 50, silver: 40, gold: 30, diamond: 20 },
  { feature: 'prompt3', label: '智能提词(20-25张)', unit: '批量', free: 80, silver: 64, gold: 48, diamond: 32 },
  { feature: 'edit-think', label: 'AI编辑(思维模型)', unit: '每次', free: 50, silver: 40, gold: 30, diamond: 20 },
  { feature: 'edit-std', label: 'AI编辑(标准)', unit: '每次', free: 80, silver: 64, gold: 48, diamond: 32 },
  { feature: 'edit-pro', label: 'AI编辑(专业标准)', unit: '每次', free: 150, silver: 120, gold: 90, diamond: 60 },
  { feature: 'edit-pro-vip', label: 'AI编辑(专业加速)', unit: '每次', free: 200, silver: 160, gold: 120, diamond: 80 },
  { feature: 'edit-4k', label: 'AI编辑(专业4K加速)', unit: '每次', free: 350, silver: 280, gold: 210, diamond: 140 },
]

const DEFAULT_VIPS = [
  { level_name: 'silver', label: '白银会员', min_recharge_cents: 5000, discount_rate: 80, monthly_fee: 19.9, yearly_fee: 199 },
  { level_name: 'gold', label: '黄金会员', min_recharge_cents: 20000, discount_rate: 60, monthly_fee: 49.9, yearly_fee: 499 },
  { level_name: 'diamond', label: '钻石会员', min_recharge_cents: 50000, discount_rate: 40, monthly_fee: 99.9, yearly_fee: 999 },
]

onMounted(async () => {
  featurePricing.value = DEFAULT_FEATURES.slice()
  vipLevels.value = DEFAULT_VIPS.slice()
  try {
    const r = await api.request('GET', '/api/credits/pricing')
    if (r.vipLevels && r.vipLevels.length) vipLevels.value = r.vipLevels
    if (r.features && r.features.length) featurePricing.value = r.features
  } catch (e) {
    // 使用默认数据即可
  }
})

function formatCents(cents) {
  return '¥' + (cents / 100).toFixed(0)
}
</script>

<style scoped>
.pricing-page { min-height: 100vh; padding: calc(var(--nav-h) + 64px) 24px 48px }
.container { max-width: 1100px; margin: 0 auto }
.text-center { text-align: center }
.section-heading { font-size: 24px; font-weight: 600; color: var(--tx,#fff); margin: 0 }
.section-sub { font-size: 14px; color: var(--td, rgba(255,255,255,.5)); margin-top: 8px }
.rate-table-section { margin-top: 48px }
.rate-table { width: 100%; border-collapse: collapse; font-size: 13px; color: var(--tx,#fff) }
.rate-table th { padding: 12px 8px; background: rgba(255,255,255,.06); color: var(--td, rgba(255,255,255,.5)); font-weight: 500; font-size: 12px; white-space: nowrap }
.rate-table td { padding: 10px 8px; border-bottom: 1px solid rgba(255,255,255,.04); white-space: nowrap }
.rate-value { color: var(--accent, #7c3aed); font-weight: 600 }
.vip-badge { display: inline-block; padding: 2px 10px; border-radius: 9999px; font-size: 12px; font-weight: 500 }
.vip-badge.vip--silver { background: rgba(192,192,192,.15); color: #c0c0c0 }
.vip-badge.vip--gold { background: rgba(255,215,0,.15); color: #ffd700 }
.vip-badge.vip--diamond { background: rgba(124,58,237,.15); color: #7c3aed }
</style>
