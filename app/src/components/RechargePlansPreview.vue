<script setup>
/**
 * 套餐充值页 · 用户端
 * 体验票独立于常规会员栏；无顶栏导航
 * Design: variance 5 / motion 5 / density 6, dark neutral + brand blue
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { buildTrialOfferCountdown } from '../utils/subscriptionDisplay.js'

const props = defineProps({
  products: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  isMember: { type: Boolean, default: false },
  trialAvailability: { type: Object, default: () => ({}) },
  balance: {
    type: Object,
    default: () => ({ promo: 0, promoExpiry: '', monthly: 0, permanent: 0, times: 0 }),
  },
  atmosphereUrl: { type: String, default: '' },
  decorUrl: { type: String, default: '' },
  image2CreditCost: { type: Number, default: 15 },
  maxUploadMb: { type: Number, default: null },
  planUploadMb: { type: Object, default: () => ({}) },
})

const emit = defineEmits(['purchase', 'redeem'])

const tab = ref('member')
const selectedId = ref('member_pro')
const busyId = ref('')
const notice = ref('')
const reveal = ref(false)
const trialClock = ref(Date.now())
let trialClockTimer = null

const tabs = [
  { id: 'member', label: '会员', hint: '月度额度 / 并发' },
  { id: 'points', label: '积分包', hint: '长期补充' },
  { id: 'times', label: '次数卡', hint: '标准出图' },
  { id: 'custom_api', label: '自定义 API', hint: '上游 Key 计费' },
]

const memberUseCase = {
  member_basic: '适合每天小量生成修改P图',
  member_pro: '适合持续制作主图和详情页',
  member_ultra: '适合大批量生成多张套图',
}

const rules = [
  '体验票在开放窗口内可购买；购买后需等待 15 天，权益和限时积分均在开通 3 天后到期。',
  '会员月度积分按会员周期使用，次数卡 60 天有效，永久积分长期有效。',
  '次数卡仅适用于 Image2 的 1K 标准出图，成功返回图片后计次，不适用于高质量、编辑与视频任务。',
  '系统按限时积分、月度积分、次数卡、永久积分的顺序结算。',
]

const normalizedProducts = computed(() => props.products.map(normalizeProduct))
const trialCard = computed(() => normalizedProducts.value.find((item) => item.trial) || null)

const catalog = computed(() => {
  const wanted = tab.value === 'member' ? 'member' : tab.value
  return normalizedProducts.value.filter((item) => item.kind === wanted && !item.trial)
})

const showTrialRail = computed(() => tab.value === 'member' && Boolean(trialCard.value))
const trialCountdown = computed(() => buildTrialOfferCountdown(props.trialAvailability, trialClock.value))

function normalizeProduct(item) {
  const grant = item.grant || {}
  const price = Number(item.priceFen || 0) / 100
  const common = {
    ...item,
    price,
    blurb: item.description || '',
    disabled: Boolean(item.disabled),
    disabledReason: item.disabledReason || '',
  }
  if (item.type === 'custom_api') return {...common, kind:'custom_api', primary:String(grant.customApiDays||7), primaryUnit:'天自定义 API', secondary:'独立使用权 / 不含上游余额'}
  if (item.type === 'points') {
    return normalizePoints({ ...common, base: Number(grant.permanentCredits || 0) })
  }
  if (item.type === 'times') {
    return normalizeTimes({ ...common, times: Number(grant.times || 0), validDays: Number(grant.validDays || 60) })
  }
  return normalizeMember({
    ...common,
    kind: 'member',
    trial: Boolean(item.trial),
    credits: Number(item.trial ? (grant.promoCredits || grant.monthlyCredits) : grant.monthlyCredits || 0),
    concurrent: Number(grant.maxConcurrentJobs || 1),
    maxUploadMb: Number(props.planUploadMb[item.id] ?? props.maxUploadMb),
    period: `${Number(grant.membershipDays || 31)} 天`,
  })
}

function normalizeMember(item) {
  const image2CreditCost = Math.max(0, Number(props.image2CreditCost || 0))
  const image2Count = image2CreditCost > 0 ? Math.floor(item.credits / image2CreditCost) : 0
  return {
    ...item,
    kind: 'member',
    primary: item.credits.toLocaleString(),
    primaryUnit: item.trial ? '限时积分' : '积分 / 月',
    secondary: `${item.period}有效 / ${item.concurrent} 路并发`,
    image2Count,
    disabled: Boolean(item.disabled),
    disabledReason: item.disabledReason || '',
  }
}

function normalizePoints(item) {
  const credits = item.base
  return {
    ...item,
    kind: 'points',
    tag: item.tag || (props.isMember ? '会员价已含加赠' : '永久'),
    primary: credits.toLocaleString(),
    primaryUnit: '永久积分',
    secondary: props.isMember ? '当前到账已包含会员加赠' : '到账后长期有效',
    disabled: Boolean(item.disabled),
    disabledReason: item.disabledReason || '',
  }
}

function normalizeTimes(item) {
  return {
    ...item,
    kind: 'times',
    tag: item.tag || `${item.validDays || 60} 天`,
    primary: String(item.times),
    primaryUnit: '次标准出图',
    secondary: '适用于 Image2 的 1K 标准出图',
    disabled: Boolean(item.disabled),
    disabledReason: item.disabledReason || '',
  }
}

function selectTab(id) {
  tab.value = id
  const list = catalog.value
  const preferred = list.find((x) => x.highlight) || list[0]
  selectedId.value = preferred?.id || ''
  notice.value = ''
  pulseReveal()
}

function selectCard(item) {
  if (item.disabled) {
    notice.value = item.disabledReason || '暂不可购买'
    return
  }
  selectedId.value = item.id
  notice.value = ''
}

function money(n) {
  const v = Number(n)
  if (Number.isInteger(v)) return String(v)
  return v.toFixed(1)
}

function buy(item) {
  if (item.disabled) {
    notice.value = item.disabledReason || '暂不可购买'
    return
  }
  selectedId.value = item.id
  busyId.value = item.id
  notice.value = ''
  emit('purchase', {
    skuId: item.id,
    kind: item.kind || 'member',
    name: item.name,
    price: item.price,
    channel: 'pay',
    trial: !!item.trial,
  })
  notice.value = `已选择「${item.name}」¥${money(item.price)}，准备拉起支付`
  window.setTimeout(() => {
    if (busyId.value === item.id) busyId.value = ''
  }, 420)
}

function openRedeem() {
  emit('redeem')
  notice.value = '打开卡密兑换'
}

function pulseReveal() {
  reveal.value = false
  requestAnimationFrame(() => {
    reveal.value = true
  })
}

watch(
  () => true,
  () => pulseReveal(),
  { immediate: true },
)

onMounted(() => {
  trialClockTimer = window.setInterval(() => {
    trialClock.value = Date.now()
  }, 1000)
})

onUnmounted(() => {
  if (trialClockTimer) window.clearInterval(trialClockTimer)
  trialClockTimer = null
})

const heroStyle = computed(() => {
  if (!props.atmosphereUrl) return {}
  return { '--atm': `url(${JSON.stringify(props.atmosphereUrl)})` }
})
</script>

<template>
  <div class="rp" :style="heroStyle">
    <div class="rp-atm" aria-hidden="true">
      <div class="rp-atm-photo" />
      <div class="rp-atm-veil" />
      <div class="rp-atm-grid" />
      <div class="rp-atm-glow" />
      <img v-if="decorUrl" class="rp-decor rp-decor-a" :src="decorUrl" alt="" />
      <img v-if="decorUrl" class="rp-decor rp-decor-b" :src="decorUrl" alt="" />
      <div class="rp-noise" />
    </div>

    <div class="rp-shell">
      <header class="rp-hero">
        <div class="rp-hero-main">
          <p class="rp-kicker">walangx / subscription</p>
          <h1>订阅中心</h1>
          <p class="rp-lead">
            会员适合持续生成，积分包用于随时补充，次数卡用于标准出图。每一笔额度和扣费来源都清晰可查。
          </p>
          <div class="rp-hero-actions">
            <button type="button" class="rp-pill on" @click="selectTab('member')">会员方案</button>
            <button type="button" class="rp-pill" @click="selectTab('points')">补充积分</button>
            <button type="button" class="rp-text" @click="openRedeem">兑换卡密</button>
          </div>
        </div>

        <aside class="rp-wallet" aria-label="账户余额">
          <div class="rp-wallet-head">
            <span>当前可用</span>
            <b :class="{ live: isMember }">{{ isMember ? '会员' : '普通' }}</b>
          </div>
          <div class="rp-wallet-grid">
            <div class="promo">
              <span>限时积分</span>
              <strong>{{ balance.promo }}</strong>
              <small>{{ balance.promoExpiry || '当前无可用余额' }}</small>
            </div>
            <div>
              <span>月度积分</span>
              <strong>{{ balance.monthly }}</strong>
              <small>会员周期内使用</small>
            </div>
            <div>
              <span>标准次数</span>
              <strong>{{ balance.times }}</strong>
              <small>按成功出图结算</small>
            </div>
            <div>
              <span>永久积分</span>
              <strong>{{ balance.permanent }}</strong>
              <small>长期有效</small>
            </div>
          </div>
          <p class="rp-wallet-note">扣费顺序：限时积分 → 月度积分 → 次数卡 → 永久积分</p>
        </aside>
      </header>

      <div class="rp-switch" role="tablist" aria-label="套餐类型">
        <button
          v-for="(t, idx) in tabs"
          :key="t.id"
          type="button"
          role="tab"
          class="rp-switch-item"
          :class="{ on: tab === t.id }"
          :style="{ '--i': idx }"
          :aria-selected="tab === t.id"
          @click="selectTab(t.id)"
        >
          <span class="rp-switch-label">{{ t.label }}</span>
          <span class="rp-switch-hint">{{ t.hint }}</span>
        </button>
      </div>

      <div v-if="loading" class="rp-state" aria-live="polite">正在读取订阅方案...</div>
      <div v-else-if="error" class="rp-state error" role="alert">{{ error }}</div>

      <!-- 体验票独立条：仅会员 Tab 显示，不进三档网格 -->
      <section
        v-if="showTrialRail"
        class="rp-trial"
        :class="{
          show: reveal,
          selected: selectedId === trialCard.id,
          disabled: trialCard.disabled,
        }"
        aria-label="体验入门"
        @click="selectCard(trialCard)"
      >
        <div class="rp-trial-badge">3 天体验</div>
        <div class="rp-trial-body">
          <div class="rp-trial-copy">
            <div class="rp-trial-title">
              <h2>{{ trialCard.name }}</h2>
              <span class="rp-chip">{{ trialCard.tag || '每 15 天可购' }}</span>
            </div>
            <p>一次开通，体验从提示词到标准出图的完整流程。</p>
            <div class="rp-trial-benefits">
              <div><span>限时积分</span><strong>{{ trialCard.primary }}</strong></div>
              <div><span>并发任务</span><strong>{{ trialCard.concurrent }} 路</strong></div>
              <div><span>有效时长</span><strong>{{ trialCard.period }}</strong></div>
            </div>
            <p v-if="trialCard.maxUploadMb > 0" class="rp-trial-next">单张图片最大 {{ trialCard.maxUploadMb }}MB</p>
            <p class="rp-trial-next">体验结束后，可按需升级会员或补充积分。</p>
            <p v-if="trialCard.disabled" class="rp-card-warn">{{ trialCard.disabledReason }}</p>
          </div>
          <div class="rp-trial-side">
            <div class="rp-trial-countdown" :class="{ live: trialCountdown.active, ended: trialCountdown.expired }" aria-live="polite">
              <span class="rp-trial-countdown-label">{{ trialCountdown.label }}</span>
              <div v-if="trialCountdown.active" class="rp-trial-countdown-grid">
                <div><strong>{{ trialCountdown.days }}</strong><small>天</small></div>
                <div><strong>{{ trialCountdown.hours }}</strong><small>时</small></div>
                <div><strong>{{ trialCountdown.minutes }}</strong><small>分</small></div>
                <div><strong>{{ trialCountdown.seconds }}</strong><small>秒</small></div>
              </div>
              <strong v-else-if="trialCountdown.available" class="rp-trial-countdown-ready">可立即购买</strong>
            </div>
            <div class="rp-trial-buy">
            <div class="rp-card-price">
              <span class="yen">¥</span>
              <span class="val">{{ money(trialCard.price) }}</span>
            </div>
            <button
              type="button"
              class="rp-cta ghost"
              :disabled="trialCard.disabled || busyId === trialCard.id"
              @click.stop="buy(trialCard)"
            >
              {{ trialCard.disabled ? (trialCountdown.state === 'cooldown' ? '冷却中' : '暂未开放') : busyId === trialCard.id ? '处理中' : '开通体验' }}
            </button>
            </div>
          </div>
        </div>
      </section>

      <p v-if="showTrialRail" class="rp-section-label">常规会员方案</p>

      <section
        v-if="!loading && !error"
        class="rp-board"
        :class="{ show: reveal, triple: tab === 'member' }"
        :aria-label="tab === 'member' ? '常规会员' : tabs.find((t) => t.id === tab)?.label"
      >
        <article
          v-for="(item, idx) in catalog"
          :key="item.id"
          class="rp-card"
          :class="{
            featured: item.highlight,
            selected: selectedId === item.id,
            disabled: item.disabled,
          }"
          :style="{ '--i': idx }"
          @click="selectCard(item)"
        >
          <div class="rp-card-shine" aria-hidden="true" />
          <div class="rp-card-top">
            <div class="rp-card-title">
              <h2>{{ item.name }}</h2>
              <span v-if="item.tag" class="rp-chip" :class="{ hot: item.highlight }">{{ item.tag }}</span>
            </div>
            <p>{{ item.blurb }}</p>
          </div>

          <div class="rp-card-price">
            <span class="yen">¥</span>
            <span class="val">{{ money(item.price) }}</span>
          </div>

          <div class="rp-card-metric">
            <strong>{{ item.primary }}</strong>
            <span>{{ item.primaryUnit }}</span>
            <small>{{ item.secondary }}</small>
          </div>

          <ul class="rp-card-list">
            <template v-if="item.kind === 'member'">
              <li class="rp-card-list-featured"><span>签到积分额外翻倍</span></li>
              <li>每个会员周期自动重置</li>
              <li v-if="item.grant?.customApiIncludedDays">含 {{item.grant.customApiIncludedDays}} 天自定义 API</li>
              <li>同时可运行 {{ item.concurrent }} 路生成任务</li>
              <li v-if="item.maxUploadMb > 0">单张图片最大 {{ item.maxUploadMb }}MB</li>
              <li>{{ memberUseCase[item.id] || '适合持续制作主图和详情页' }}</li>
              <li v-if="item.image2Count > 0">{{ item.primary }} 积分 ≈ {{ item.image2Count }} 张 GPT-Image2 1K</li>
            </template>
            <template v-else-if="item.kind === 'points'">
              <li>长期有效，不随会员周期清零</li>
              <li>{{ isMember ? '当前到账数已包含会员加赠' : '会员购买可获得额外加赠' }}</li>
              <li>适合月度额度用尽后继续使用</li>
            </template>
            <template v-else-if="item.kind === 'custom_api'"><li>独立周卡，不覆盖现有会员</li><li>只需填写自己的 API Key</li><li>支持 Agent、图片和视频接口</li><li>上游调用不扣本站模型积分或次数卡</li></template>
            <template v-else>
              <li>仅用于 Image2 的 1K 标准出图</li>
              <li>成功返回一张图片计 1 次</li>
              <li>其他模型、高清与编辑任务使用积分</li>
            </template>
          </ul>

          <button
            type="button"
            class="rp-cta"
            :class="{ primary: item.highlight || selectedId === item.id, ghost: !(item.highlight || selectedId === item.id) }"
            :disabled="item.disabled || busyId === item.id"
            @click.stop="buy(item)"
          >
            <span>{{ busyId === item.id ? '处理中' : item.highlight ? '立即开通' : '选择支付' }}</span>
          </button>
        </article>
      </section>

      <footer class="rp-foot">
        <div class="rp-notes">
          <h3>购买说明</h3>
          <ol>
            <li v-for="(line, i) in rules" :key="i">{{ line }}</li>
          </ol>
        </div>
        <div v-if="notice" class="rp-foot-side">
          <p v-if="notice" class="rp-toast" aria-live="polite">{{ notice }}</p>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.rp {
  --bg: rgba(8, 9, 12, 0.46);
  --panel: rgba(255, 255, 255, 0.034);
  --line: rgba(255, 255, 255, 0.09);
  --text: #eef0f3;
  --muted: rgba(238, 240, 243, 0.58);
  --faint: rgba(238, 240, 243, 0.34);
  --silver: #d7dbe3;
  --silver-dim: #9aa3b2;
  --warn: #c9a090;
  --ok: #a7bfb0;
  --radius: 18px;
  --ease: cubic-bezier(0.16, 1, 0.3, 1);
  position: relative;
  isolation: isolate;
  min-height: 100dvh;
  color: var(--text);
  background: var(--bg);
  font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", "Helvetica Neue", sans-serif;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.rp * {
  letter-spacing: 0;
}

.rp-state {
  display: grid;
  place-items: center;
  min-height: 180px;
  margin: 14px 0;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--panel);
  color: var(--muted);
  font-size: 13px;
}

.rp-state.error {
  color: var(--warn);
}

.rp-trial-countdown-ready { display: grid; min-height: 54px; place-items: center; color: var(--ok); font-size: 14px; }

.rp-atm {
  position: sticky;
  top: 0;
  width: 100%;
  height: 100dvh;
  margin-bottom: -100dvh;
  z-index: 0;
  pointer-events: none;
  overflow: hidden;
}

.rp-atm-photo {
  position: absolute;
  inset: -3%;
  background:
    var(--atm, none) center / cover no-repeat,
    radial-gradient(ellipse 80% 60% at 18% 0%, rgba(180, 190, 210, 0.14), transparent 60%),
    radial-gradient(ellipse 70% 50% at 90% 10%, rgba(120, 130, 150, 0.11), transparent 55%);
  opacity: 0.72;
  filter: saturate(0.82) contrast(1.08);
  animation: rp-drift 28s var(--ease) infinite alternate;
}

.rp-atm-veil {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(180deg, rgba(8, 9, 12, 0.38) 0%, rgba(8, 9, 12, 0.62) 48%, rgba(8, 9, 12, 0.72) 100%),
    linear-gradient(90deg, rgba(8, 9, 12, 0.46), transparent 36%, transparent 70%, rgba(8, 9, 12, 0.3));
}

.rp-atm-grid {
  position: absolute;
  inset: 8% 0 auto;
  height: 48%;
  background-image:
    linear-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
  background-size: 48px 48px;
  mask-image: radial-gradient(ellipse 70% 60% at 50% 30%, #000 20%, transparent 75%);
  opacity: 0.32;
}

.rp-atm-glow {
  position: absolute;
  width: 42vw;
  height: 42vw;
  left: -8%;
  top: -12%;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(215, 219, 227, 0.11), transparent 68%);
  filter: blur(8px);
}

.rp-decor {
  position: absolute;
  width: min(280px, 32vw);
  opacity: 0.2;
  mix-blend-mode: screen;
  filter: grayscale(0.25) brightness(0.85);
  animation: rp-float 12s ease-in-out infinite;
}

.rp-decor-a {
  right: 4%;
  top: 12%;
  transform: rotate(8deg);
}

.rp-decor-b {
  left: 6%;
  top: 38%;
  width: min(180px, 22vw);
  opacity: 0.12;
  animation-delay: -4s;
  transform: rotate(-12deg) scale(0.9);
}

.rp-noise {
  position: absolute;
  inset: 0;
  opacity: 0.04;
  background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
}

.rp-shell {
  position: relative;
  z-index: 1;
  max-width: 1180px;
  margin: 0 auto;
  padding: 36px 22px 56px;
}

.rp-hero {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(240px, 0.75fr);
  gap: 18px 28px;
  align-items: end;
  margin-bottom: 22px;
}

.rp-kicker {
  margin: 0 0 10px;
  font-size: 11px;
  letter-spacing: 0.18em;
  text-transform: lowercase;
  color: var(--faint);
}

.rp-hero h1 {
  margin: 0 0 16px;
  font-size: clamp(2rem, 4.2vw, 3.1rem);
  line-height: 1.08;
  letter-spacing: 0;
  font-weight: 600;
}

.rp-lead {
  margin: 0 0 16px;
  max-width: 48ch;
  font-size: 14px;
  line-height: 1.65;
  color: var(--muted);
}

.rp-hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.rp-pill {
  border: 1px solid var(--line);
  background: var(--panel);
  color: var(--text);
  border-radius: 999px;
  padding: 8px 14px;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.25s var(--ease), border-color 0.25s var(--ease), transform 0.12s var(--ease);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}

.rp-pill.on,
.rp-pill:hover {
  border-color: rgba(215, 219, 227, 0.35);
  background: rgba(255, 255, 255, 0.08);
}

.rp-pill:active {
  transform: translateY(1px) scale(0.98);
}

.rp-text {
  border: none;
  background: transparent;
  color: var(--silver-dim);
  font-size: 12px;
  cursor: pointer;
  padding: 8px 6px;
  text-decoration: underline;
  text-underline-offset: 3px;
}

.rp-wallet {
  border: 1px solid var(--line);
  border-radius: calc(var(--radius) + 2px);
  background: var(--panel);
  backdrop-filter: blur(18px);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 20px 50px rgba(0, 0, 0, 0.25);
  padding: 14px 14px 12px;
}

.rp-wallet-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
  font-size: 12px;
  color: var(--faint);
}

.rp-wallet-head b {
  font-weight: 600;
  color: var(--silver-dim);
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
}

.rp-wallet-head b.live {
  color: #0c0c0e;
  background: var(--silver);
  border-color: transparent;
}

.rp-wallet-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.rp-wallet-grid div {
  min-width: 0;
  padding: 9px 9px 10px;
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.22);
  border: 1px solid rgba(255, 255, 255, 0.04);
}

.rp-wallet-grid div.promo {
  border-color: rgba(111, 152, 255, 0.3);
  background: rgba(23, 92, 255, 0.1);
  box-shadow: inset 0 1px 0 rgba(151, 181, 255, 0.12);
}

.rp-wallet-grid div.promo > span,
.rp-wallet-grid div.promo > strong {
  color: #9cb9ff;
}

.rp-wallet-grid span {
  display: block;
  font-size: 11px;
  color: var(--faint);
  margin-bottom: 4px;
}

.rp-wallet-grid strong {
  display: block;
  font-size: 1.15rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  font-family: ui-monospace, "Cascadia Mono", "Segoe UI Mono", monospace;
  letter-spacing: 0;
}

.rp-wallet-grid small {
  display: block;
  min-height: 2.6em;
  margin-top: 5px;
  overflow: hidden;
  color: var(--faint);
  font-size: 9px;
  line-height: 1.3;
}

.rp-wallet-note {
  margin: 10px 0 0;
  font-size: 11px;
  color: var(--faint);
}

.rp-switch {
  display: grid;
  grid-template-columns: 1.15fr 1fr 1fr;
  gap: 8px;
  margin-bottom: 14px;
}

.rp-switch-item {
  text-align: left;
  border: 1px solid var(--line);
  background: var(--panel);
  color: var(--text);
  border-radius: 14px;
  padding: 12px 14px;
  cursor: pointer;
  transition: border-color 0.25s var(--ease), background 0.25s var(--ease);
  animation: rp-rise 0.55s var(--ease) both;
  animation-delay: calc(var(--i) * 60ms);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.rp-switch-item.on {
  border-color: rgba(215, 219, 227, 0.4);
  background: rgba(255, 255, 255, 0.07);
}

.rp-switch-label {
  display: block;
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 2px;
}

.rp-switch-hint {
  font-size: 11px;
  color: var(--faint);
}

/* —— 体验票独立条 —— */
.rp-trial {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  margin-bottom: 14px;
  border-radius: calc(var(--radius) + 2px);
  border: 1px solid rgba(215, 219, 227, 0.3);
  background:
    linear-gradient(90deg, rgba(7, 8, 11, 0.96) 0%, rgba(7, 8, 11, 0.88) 44%, rgba(7, 8, 11, 0.52) 72%, rgba(7, 8, 11, 0.8) 100%),
    linear-gradient(180deg, transparent 42%, rgba(7, 8, 11, 0.74) 100%),
    url('/subscription/trial-city.webp') center 48% / cover no-repeat;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 20px 55px rgba(0, 0, 0, 0.28);
  padding: 16px 18px 18px;
  cursor: pointer;
  opacity: 0;
  transform: translateY(10px);
  transition: border-color 0.25s var(--ease), background 0.25s var(--ease);
}

.rp-trial::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: -80% auto -80% -26%;
  width: 22%;
  background: linear-gradient(90deg, transparent, rgba(177, 198, 255, 0.2), transparent);
  filter: blur(18px);
  transform: translateX(0) rotate(16deg);
  animation: rp-trial-sweep 7s ease-in-out infinite;
  pointer-events: none;
}

.rp-trial::after {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 0 52px rgba(64, 105, 210, 0.1);
  pointer-events: none;
}

.rp-trial.show {
  animation: rp-rise 0.55s var(--ease) both;
}

.rp-trial.selected {
  border-color: rgba(128, 163, 255, 0.58);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.11), 0 18px 60px rgba(0, 47, 167, 0.18);
}

.rp-trial.disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.rp-trial-badge {
  display: inline-flex;
  margin-bottom: 10px;
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--silver-dim);
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: rgba(9, 11, 16, 0.62);
  backdrop-filter: blur(10px);
}

.rp-trial-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(330px, 0.62fr);
  gap: 22px 30px;
  align-items: center;
}

.rp-trial-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.rp-trial-title h2 {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 600;
  letter-spacing: 0;
}

.rp-trial-copy > p {
  margin: 0 0 10px;
  font-size: 13px;
  color: var(--muted);
  line-height: 1.5;
  max-width: 52ch;
}

.rp-trial-benefits {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  max-width: 560px;
}

.rp-trial-benefits div {
  min-width: 0;
  padding: 10px 11px;
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 12px;
  background: rgba(8, 10, 15, 0.44);
  backdrop-filter: blur(10px);
}

.rp-trial-benefits span,
.rp-trial-benefits strong {
  display: block;
}

.rp-trial-benefits span {
  margin-bottom: 4px;
  color: var(--faint);
  font-size: 10px;
}

.rp-trial-benefits strong {
  overflow: hidden;
  color: var(--text);
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rp-trial-copy > .rp-trial-next {
  margin: 11px 0 0;
  color: rgba(238, 240, 243, 0.5);
  font-size: 11px;
}

.rp-trial-side {
  display: grid;
  gap: 12px;
}

.rp-trial-countdown {
  position: relative;
  padding: 12px;
  overflow: hidden;
  border: 1px solid rgba(151, 181, 255, 0.22);
  border-radius: 15px;
  background: rgba(8, 11, 18, 0.64);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 12px 32px rgba(0, 0, 0, 0.24);
  backdrop-filter: blur(14px);
}

.rp-trial-countdown.live {
  animation: rp-countdown-glow 2.4s ease-in-out infinite;
}

.rp-trial-countdown.ended {
  border-color: rgba(201, 160, 144, 0.25);
  opacity: 0.76;
}

.rp-trial-countdown-label {
  display: block;
  margin-bottom: 9px;
  color: rgba(213, 224, 255, 0.72);
  font-size: 10px;
}

.rp-trial-countdown-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.rp-trial-countdown-grid div {
  display: flex;
  min-width: 0;
  align-items: baseline;
  justify-content: center;
  gap: 3px;
  padding: 7px 4px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.055);
}

.rp-trial-countdown-grid strong {
  color: #f5f7ff;
  font: 650 16px/1 ui-monospace, 'Cascadia Mono', 'Segoe UI Mono', monospace;
  font-variant-numeric: tabular-nums;
}

.rp-trial-countdown-grid small {
  color: rgba(213, 224, 255, 0.5);
  font-size: 9px;
}

.rp-trial-buy {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-width: 0;
}

.rp-trial-buy .rp-cta {
  width: 142px;
  flex: 0 0 auto;
}

.rp-section-label {
  margin: 4px 0 10px;
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--faint);
}

.rp-board {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.rp-board.triple {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.rp-card {
  --i: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 300px;
  padding: 16px;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: linear-gradient(165deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.015));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07);
  cursor: pointer;
  overflow: hidden;
  opacity: 0;
  transform: translateY(12px);
  transition: border-color 0.25s var(--ease), transform 0.2s var(--ease), background 0.25s var(--ease);
}

.rp-board.show .rp-card {
  animation: rp-rise 0.6s var(--ease) both;
  animation-delay: calc(80ms + var(--i) * 70ms);
}

.rp-card:hover {
  border-color: rgba(255, 255, 255, 0.16);
  transform: translateY(-2px);
}

.rp-card.selected,
.rp-card.featured {
  border-color: rgba(215, 219, 227, 0.42);
  background: linear-gradient(160deg, rgba(255, 255, 255, 0.09), rgba(255, 255, 255, 0.02));
}

.rp-card.disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.rp-card-shine {
  position: absolute;
  inset: auto -20% 40% -20%;
  height: 40%;
  background: radial-gradient(ellipse at center, rgba(255, 255, 255, 0.1), transparent 70%);
  pointer-events: none;
}

.rp-card-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rp-card-title h2 {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
  letter-spacing: 0;
}

.rp-chip {
  flex-shrink: 0;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
  color: var(--silver-dim);
  background: rgba(0, 0, 0, 0.2);
}

.rp-chip.hot {
  color: #0c0c0e;
  background: var(--silver);
  border-color: transparent;
}

.rp-card-top p {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--muted);
  max-width: 36ch;
}

.rp-card-price {
  display: flex;
  align-items: baseline;
  gap: 2px;
  font-variant-numeric: tabular-nums;
}

.rp-card-price .yen {
  font-size: 1rem;
  color: var(--muted);
}

.rp-card-price .val {
  font-size: clamp(1.8rem, 3vw, 2.35rem);
  font-weight: 600;
  letter-spacing: 0;
  line-height: 1;
  font-family: ui-monospace, "Cascadia Mono", "Segoe UI Mono", monospace;
}

.rp-card-metric strong {
  display: block;
  font-size: 1.35rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  font-family: ui-monospace, "Cascadia Mono", "Segoe UI Mono", monospace;
  letter-spacing: 0;
}

.rp-card-metric span {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: var(--silver-dim);
}

.rp-card-metric small {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  color: var(--faint);
}

.rp-card-list {
  margin: 0;
  padding: 0;
  list-style: none;
  flex: 1;
}

.rp-card-list li {
  position: relative;
  padding: 6px 0 6px 12px;
  font-size: 12px;
  color: var(--muted);
  border-bottom: 1px solid rgba(255, 255, 255, 0.04);
}

.rp-card-list li:last-child {
  border-bottom: none;
}

.rp-card-list li::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0.75em;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--silver-dim);
}

.rp-card-list li.rp-card-list-featured {
  isolation: isolate;
  overflow: hidden;
  margin: 2px 0 4px;
  padding-top: 7px;
  padding-bottom: 7px;
  border: 1px solid rgba(151, 181, 255, 0.36);
  border-radius: 7px;
  color: #e9f0ff;
  background: linear-gradient(105deg, rgba(74, 116, 220, 0.2), rgba(151, 181, 255, 0.06) 58%, rgba(255, 255, 255, 0.03));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 5px 16px rgba(33, 71, 156, 0.12);
  font-weight: 650;
}

.rp-card-list li.rp-card-list-featured::before {
  background: #9ab8ff;
  box-shadow: 0 0 8px rgba(151, 181, 255, 0.78);
}

.rp-card-list li.rp-card-list-featured::after {
  content: '';
  position: absolute;
  z-index: -1;
  top: -70%;
  bottom: -70%;
  left: -24%;
  width: 16%;
  transform: translateX(-180%) skewX(-18deg);
  background: linear-gradient(90deg, transparent, rgba(224, 235, 255, 0.68), transparent);
  filter: blur(2px);
  pointer-events: none;
  animation: rp-benefit-sweep 4.8s ease-in-out infinite;
}

.rp-card-list li.rp-card-list-featured span {
  position: relative;
  z-index: 1;
}

.rp-card-warn {
  margin: 0;
  font-size: 12px;
  color: var(--warn);
}

.rp-cta {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 42px;
  margin-top: auto;
  border-radius: 12px;
  border: 1px solid transparent;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: transform 0.12s var(--ease), opacity 0.2s var(--ease);
}

.rp-cta.primary {
  background: var(--silver);
  color: #0c0c0e;
}

.rp-cta.ghost {
  background: transparent;
  color: var(--text);
  border-color: var(--line);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.rp-cta:hover:not(:disabled) {
  opacity: 0.94;
}

.rp-cta:active:not(:disabled) {
  transform: translateY(1px) scale(0.98);
}

.rp-cta:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.rp-foot {
  margin-top: 22px;
  display: grid;
  grid-template-columns: 1fr;
  gap: 14px;
  align-items: start;
}

.rp-notes {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 14px 16px;
  background: var(--panel);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.rp-notes h3 {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
  letter-spacing: 0.04em;
}

.rp-notes ol {
  margin: 0;
  padding-left: 16px;
  color: var(--faint);
  font-size: 12px;
  line-height: 1.55;
}

.rp-notes li + li {
  margin-top: 4px;
}

.rp-foot-side {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: flex-start;
}

.rp-toast {
  margin: 0;
  font-size: 12px;
  color: var(--ok);
  line-height: 1.45;
}

@keyframes rp-rise {
  from {
    opacity: 0;
    transform: translateY(14px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes rp-drift {
  from {
    transform: scale(1.02) translate3d(0, 0, 0);
  }
  to {
    transform: scale(1.06) translate3d(-1.5%, 1%, 0);
  }
}

@keyframes rp-float {
  0%,
  100% {
    transform: translateY(0) rotate(8deg);
  }
  50% {
    transform: translateY(-10px) rotate(10deg);
  }
}

@keyframes rp-trial-sweep {
  0%,
  22% {
    transform: translateX(0) rotate(16deg);
    opacity: 0;
  }
  36% {
    opacity: 0.85;
  }
  62%,
  100% {
    transform: translateX(630%) rotate(16deg);
    opacity: 0;
  }
}

@keyframes rp-benefit-sweep {
  0%,
  30% {
    transform: translateX(-180%) skewX(-18deg);
    opacity: 0;
  }
  42% {
    opacity: 0.85;
  }
  66%,
  100% {
    transform: translateX(820%) skewX(-18deg);
    opacity: 0;
  }
}

@keyframes rp-countdown-glow {
  0%,
  100% {
    border-color: rgba(151, 181, 255, 0.22);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 12px 32px rgba(0, 0, 0, 0.24);
  }
  50% {
    border-color: rgba(151, 181, 255, 0.48);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 12px 36px rgba(32, 82, 204, 0.2);
  }
}

@media (max-width: 960px) {
  .rp-hero,
  .rp-foot,
  .rp-trial-body {
    grid-template-columns: 1fr;
  }
  .rp-trial-buy {
    align-items: center;
  }
  .rp-trial-side {
    max-width: 480px;
  }
  .rp-board,
  .rp-board.triple {
    grid-template-columns: 1fr 1fr;
  }
  .rp-switch {
    grid-template-columns: 1fr;
  }
  .rp-decor {
    display: none;
  }
}

@media (max-width: 560px) {
  .rp-shell {
    padding: 22px 14px 40px;
  }
  .rp-board,
  .rp-board.triple {
    grid-template-columns: 1fr;
  }
  .rp-wallet-grid {
    grid-template-columns: 1fr 1fr;
  }
  .rp-trial-benefits {
    grid-template-columns: 1fr;
  }
  .rp-trial-side {
    max-width: none;
  }
  .rp-trial-buy {
    align-items: center;
  }
  .rp-trial-buy .rp-cta {
    width: 138px;
  }
  .rp-card {
    min-height: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .rp-atm-photo,
  .rp-decor,
  .rp-card,
  .rp-trial,
  .rp-switch-item,
  .rp-trial::before,
  .rp-trial-countdown {
    animation: none !important;
  }
  .rp-card-list li.rp-card-list-featured::after {
    animation: none !important;
  }
  .rp-board.show .rp-card,
  .rp-trial.show {
    opacity: 1;
    transform: none;
  }
}
</style>
