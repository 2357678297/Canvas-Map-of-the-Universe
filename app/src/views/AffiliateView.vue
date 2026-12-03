<template>
  <main class="affiliate-page">
    <div class="affiliate-shell">
      <header class="affiliate-head">
        <div><span>WALANGX PARTNER</span><h1>代理中心</h1><p>推广、成交和提现仅显示你自己的数据</p></div>
        <button type="button" :disabled="loading" @click="loadDashboard">刷新</button>
      </header>

      <section v-if="loading" class="affiliate-state">正在读取代理资料...</section>
      <section v-else-if="error" class="affiliate-state error"><strong>暂时无法加载</strong><p>{{ error }}</p><button type="button" @click="loadDashboard">重新加载</button></section>

      <section v-else-if="dashboard && !dashboard.eligible" class="affiliate-apply">
        <div class="apply-copy">
          <span class="status-chip" :class="dashboard.profile?.status">{{ profileStatusLabel }}</span>
          <h2>{{ dashboard.profile?.status === 'pending' ? '申请已提交' : '申请认证代理' }}</h2>
          <p v-if="dashboard.profile?.status === 'pending'">管理员审核通过后，这里会自动出现推广链接、佣金和提现功能。</p>
          <p v-else-if="dashboard.profile?.status === 'suspended'">当前代理身份已暂停，请联系管理员处理。</p>
          <p v-else>认证代理使用专属链接推广，成交后按后台规则获得现金佣金。普通邀请积分与代理佣金相互独立。</p>
        </div>
        <form v-if="!['pending', 'suspended'].includes(dashboard.profile?.status)" class="apply-form" @submit.prevent="submitApplication">
          <label>展示名称<input v-model.trim="application.displayName" maxlength="80" placeholder="例如：哇浪电商设计服务" /></label>
          <label>推广场景<textarea v-model.trim="application.channelNote" maxlength="240" rows="4" placeholder="简单说明客户类型和推广渠道"></textarea></label>
          <button type="submit" :disabled="submitting">{{ submitting ? '提交中...' : '提交申请' }}</button>
        </form>
      </section>

      <template v-else-if="dashboard?.eligible">
        <section class="affiliate-link-band">
          <div><span>专属推广链接</span><strong>{{ dashboard.link }}</strong><small>首次访问锁定归因，注册后前端不可改绑</small></div>
          <button type="button" @click="copyLink">{{ copied ? '已复制' : '复制链接' }}</button>
        </section>

        <section class="affiliate-metrics">
          <article><span>可提现</span><strong>{{ money(dashboard.wallet?.availableFen) }}</strong><small>最低 {{ money(dashboard.minWithdrawalFen) }}</small></article>
          <article><span>冻结中</span><strong>{{ money(dashboard.wallet?.frozenFen) }}</strong><small>{{ dashboard.freezeDays }} 天后释放</small></article>
          <article><span>累计佣金</span><strong>{{ money(dashboard.wallet?.earnedFen) }}</strong><small>不含冲正订单</small></article>
          <article><span>直属用户</span><strong>{{ dashboard.team?.directCount || 0 }}</strong><small>首触归因人数</small></article>
        </section>

        <section class="affiliate-grid">
          <article class="affiliate-panel rate-panel">
            <PanelTitle title="当前结算规则" hint="按用户实付金额计算" />
            <div class="rate-list"><div><span>体验票</span><strong>{{ rate(dashboard.rates?.trial_pass) }}</strong></div><div><span>会员套餐</span><strong>{{ rate(dashboard.rates?.membership) }}</strong></div><div><span>永久积分包</span><strong>{{ rate(dashboard.rates?.points_pack) }}</strong></div><div><span>标准次数卡</span><strong>{{ rate(dashboard.rates?.times_card) }}</strong></div></div>
          </article>
          <article class="affiliate-panel withdraw-panel">
            <PanelTitle title="申请提现" hint="管理员审核后线下打款" />
            <form @submit.prevent="submitWithdrawal">
              <label><span>提现金额</span><div class="money-input"><i>¥</i><input v-model="withdrawalAmount" inputmode="decimal" placeholder="0.00" /></div></label>
              <label><span>备注</span><input v-model.trim="withdrawalNote" maxlength="240" placeholder="可填写收款说明" /></label>
              <button type="submit" :disabled="withdrawing || !dashboard.wallet?.availableFen">{{ withdrawing ? '提交中...' : '提交申请' }}</button>
            </form>
          </article>
        </section>

        <section class="affiliate-panel affiliate-table-panel">
          <div class="panel-title"><div><span>成交与佣金</span><small>冻结期、退款冲正状态实时更新</small></div><b>{{ dashboard.commissions?.length || 0 }} 条</b></div>
          <div class="affiliate-table">
            <div class="table-row table-head"><span>时间</span><span>商品</span><span>实付</span><span>佣金</span><span>状态</span></div>
            <div v-for="item in dashboard.commissions" :key="item.id" class="table-row"><span>{{ dateTime(item.createdAt) }}</span><span>{{ skuLabel(item) }}</span><span>{{ money(item.paidFen) }}</span><strong>{{ money(item.amountFen) }}</strong><span><i class="status-dot" :class="item.status"></i>{{ commissionStatus(item.status) }}</span></div>
            <div v-if="!dashboard.commissions?.length" class="table-empty">还没有可展示的成交</div>
          </div>
        </section>

        <section class="affiliate-grid bottom-grid">
          <article class="affiliate-panel list-panel"><PanelTitle title="最近直属用户" hint="邮箱已脱敏" /><div class="simple-list"><div v-for="person in dashboard.team?.recent" :key="person.id"><span><b>{{ person.name }}</b><small>{{ person.email }}</small></span><time>{{ shortDate(person.joinedAt) }}</time></div><p v-if="!dashboard.team?.recent?.length">暂无直属用户</p></div></article>
          <article class="affiliate-panel list-panel"><PanelTitle title="提现记录" hint="审核与打款状态" /><div class="simple-list"><div v-for="item in dashboard.withdrawals" :key="item.id"><span><b>{{ money(item.amountFen) }}</b><small>{{ withdrawalStatus(item.status) }}</small></span><time>{{ shortDate(item.createdAt) }}</time></div><p v-if="!dashboard.withdrawals?.length">暂无提现记录</p></div></article>
        </section>
      </template>

      <p v-if="message" class="affiliate-toast" :class="message.type">{{ message.text }}</p>
    </div>
  </main>
</template>

<script setup>
import { computed, defineComponent, h, onMounted, reactive, ref } from 'vue'
import { useApi } from '../composables/useApi'

const PanelTitle = defineComponent({
  props: { title: String, hint: String },
  setup: props => () => h('div', { class: 'panel-title' }, [h('div', [h('span', props.title), h('small', props.hint)])]),
})
const { api, checkAuth } = useApi()
const loading = ref(true)
const error = ref('')
const dashboard = ref(null)
const submitting = ref(false)
const withdrawing = ref(false)
const copied = ref(false)
const message = ref(null)
const application = reactive({ displayName: '', channelNote: '' })
const withdrawalAmount = ref('')
const withdrawalNote = ref('')

const profileStatusLabel = computed(() => ({ none: '未申请', pending: '审核中', suspended: '已暂停', rejected: '未通过' }[dashboard.value?.profile?.status] || '未认证'))
const money = value => `¥${(Number(value || 0) / 100).toFixed(2)}`
const rate = value => `${(Number(value || 0) / 100).toFixed(Number(value || 0) % 100 ? 2 : 0)}%`
const dateTime = value => value ? new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '--'
const shortDate = value => value ? new Date(value).toLocaleDateString('zh-CN') : '--'
const commissionStatus = value => ({ frozen: '冻结中', available: '可提现', reversed: '已冲正' }[value] || value || '--')
const withdrawalStatus = value => ({ pending: '待审核', approved: '待打款', paid: '已打款', rejected: '已驳回' }[value] || value || '--')
const skuLabel = item => item.skuCode || ({ trial_pass: '体验票', membership: '会员套餐', points_pack: '永久积分包', times_card: '标准次数卡' }[item.skuType] || '商品')

function notify(text, type = 'ok') { message.value = { text, type }; window.setTimeout(() => { message.value = null }, 2600) }
async function loadDashboard() {
  loading.value = true; error.value = ''
  try {
    await checkAuth()
    dashboard.value = await api.request('GET', '/api/affiliate/me')
    application.displayName = dashboard.value.profile?.displayName || ''
    application.channelNote = dashboard.value.profile?.channelNote || ''
  } catch (requestError) { error.value = requestError?.error || requestError?.message || '代理中心加载失败' }
  finally { loading.value = false }
}
async function submitApplication() {
  submitting.value = true
  try { await api.request('POST', '/api/affiliate/apply', { ...application }); await loadDashboard(); notify('申请已提交，等待管理员审核') }
  catch (requestError) { notify(requestError?.error || requestError?.message || '提交失败', 'error') }
  finally { submitting.value = false }
}
async function copyLink() {
  if (!dashboard.value?.link) return
  await navigator.clipboard.writeText(dashboard.value.link)
  copied.value = true; window.setTimeout(() => { copied.value = false }, 1800)
}
async function submitWithdrawal() {
  const yuan = Number(withdrawalAmount.value)
  if (!Number.isFinite(yuan) || yuan <= 0) return notify('请输入有效提现金额', 'error')
  withdrawing.value = true
  try {
    await api.request('POST', '/api/affiliate/withdrawals', { amountFen: Math.round(yuan * 100), note: withdrawalNote.value })
    withdrawalAmount.value = ''; withdrawalNote.value = ''; await loadDashboard(); notify('提现申请已提交')
  } catch (requestError) { notify(requestError?.error || requestError?.message || '提现申请失败', 'error') }
  finally { withdrawing.value = false }
}
onMounted(loadDashboard)
</script>

<style scoped>
.affiliate-page{min-height:100vh;padding:104px 28px 64px;background:#0b0c0f;color:#f5f7fb;font-family:Inter,"Microsoft YaHei",sans-serif}.affiliate-shell{width:min(1180px,100%);margin:0 auto}.affiliate-head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;padding-bottom:24px;border-bottom:1px solid rgba(255,255,255,.1)}.affiliate-head>div>span{font-size:10px;font-weight:800;letter-spacing:1.7px;color:#6f92ff}.affiliate-head h1{margin:7px 0 5px;font-size:30px;letter-spacing:0}.affiliate-head p{color:rgba(255,255,255,.48);font-size:13px}.affiliate-head button,.affiliate-state button{height:36px;padding:0 15px;border:1px solid rgba(255,255,255,.12);border-radius:6px;background:#15171c;color:#dfe4ef;cursor:pointer}.affiliate-state{margin-top:22px;padding:54px;border:1px solid rgba(255,255,255,.1);border-radius:8px;background:#111318;text-align:center;color:rgba(255,255,255,.6)}.affiliate-state.error strong{color:#ff8e8e}.affiliate-state p{margin:8px 0 18px}.affiliate-apply{display:grid;grid-template-columns:1.1fr .9fr;gap:50px;margin-top:22px;padding:38px;border:1px solid rgba(255,255,255,.1);border-radius:8px;background:#111318}.status-chip{display:inline-flex;padding:5px 8px;border-radius:4px;background:rgba(255,255,255,.08);color:#b8c0cf;font-size:11px}.status-chip.pending{background:rgba(255,181,71,.12);color:#ffc46b}.status-chip.suspended,.status-chip.rejected{background:rgba(255,92,92,.12);color:#ff9292}.apply-copy h2{margin:18px 0 10px;font-size:25px}.apply-copy p{max-width:540px;color:rgba(255,255,255,.55);font-size:14px;line-height:1.8}.apply-form,.withdraw-panel form{display:flex;flex-direction:column;gap:14px}.apply-form label,.withdraw-panel label{display:flex;flex-direction:column;gap:7px;color:rgba(255,255,255,.56);font-size:11px}.apply-form input,.apply-form textarea,.withdraw-panel input{width:100%;border:1px solid rgba(255,255,255,.11);border-radius:6px;background:#0d0f13;color:#fff;outline:none}.apply-form input,.withdraw-panel input{height:40px;padding:0 12px}.apply-form textarea{padding:11px 12px;resize:vertical}.apply-form input:focus,.apply-form textarea:focus,.withdraw-panel input:focus{border-color:#376ce8}.apply-form button,.withdraw-panel button{height:40px;border:0;border-radius:6px;background:#174bcf;color:#fff;font-weight:700;cursor:pointer}.affiliate-link-band{display:flex;align-items:center;justify-content:space-between;gap:28px;margin-top:22px;padding:22px 24px;border:1px solid rgba(61,107,232,.48);border-radius:8px;background:rgba(0,47,167,.16)}.affiliate-link-band>div{min-width:0}.affiliate-link-band span,.affiliate-link-band small{display:block;color:rgba(255,255,255,.48);font-size:11px}.affiliate-link-band strong{display:block;margin:7px 0 5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#dce6ff;font-family:ui-monospace,monospace;font-size:14px}.affiliate-link-band button{flex:0 0 auto;height:38px;padding:0 17px;border:0;border-radius:6px;background:#175cff;color:#fff;font-weight:700;cursor:pointer}.affiliate-metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:1px;margin:20px 0;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.1);border-radius:8px;overflow:hidden}.affiliate-metrics article{min-width:0;padding:20px;background:#111318}.affiliate-metrics span,.affiliate-metrics small{display:block;color:rgba(255,255,255,.43);font-size:10px}.affiliate-metrics strong{display:block;margin:8px 0 5px;font-size:23px;letter-spacing:0}.affiliate-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.affiliate-panel{border:1px solid rgba(255,255,255,.1);border-radius:8px;background:#111318}.rate-panel,.withdraw-panel,.list-panel{padding:20px}.panel-title{display:flex;align-items:center;justify-content:space-between;gap:16px}.panel-title span{font-size:14px;font-weight:700}.panel-title small{display:block;margin-top:4px;color:rgba(255,255,255,.4);font-size:10px;font-weight:400}.panel-title b{font-size:11px;color:rgba(255,255,255,.42)}.rate-list{display:grid;grid-template-columns:1fr 1fr;margin-top:18px;border:1px solid rgba(255,255,255,.08);border-radius:6px;overflow:hidden}.rate-list div{display:flex;align-items:center;justify-content:space-between;padding:13px}.rate-list div:nth-child(odd){border-right:1px solid rgba(255,255,255,.08)}.rate-list div:nth-child(-n+2){border-bottom:1px solid rgba(255,255,255,.08)}.rate-list span{color:rgba(255,255,255,.53);font-size:11px}.rate-list strong{font-size:14px;color:#84a4ff}.withdraw-panel form{display:grid;grid-template-columns:1fr 1fr auto;align-items:end;margin-top:18px}.money-input{position:relative}.money-input i{position:absolute;left:12px;top:12px;color:rgba(255,255,255,.38);font-style:normal}.money-input input{padding-left:30px}.withdraw-panel button{padding:0 18px}.affiliate-table-panel{margin-top:14px;overflow:hidden}.affiliate-table-panel>.panel-title{padding:18px 20px;border-bottom:1px solid rgba(255,255,255,.08)}.affiliate-table{overflow:auto}.table-row{display:grid;grid-template-columns:135px minmax(150px,1.4fr) 110px 110px 100px;min-width:690px;border-bottom:1px solid rgba(255,255,255,.055)}.table-row>*{padding:12px 16px;font-size:11px;color:rgba(255,255,255,.58)}.table-row strong{color:#f2f5fb}.table-head{background:rgba(255,255,255,.025)}.table-head>*{color:rgba(255,255,255,.35);font-size:10px}.status-dot{display:inline-block;width:6px;height:6px;margin-right:7px;border-radius:50%;background:#6b7280}.status-dot.available{background:#45c486}.status-dot.frozen{background:#e4ad51}.status-dot.reversed{background:#e76565}.table-empty{padding:34px;text-align:center;color:rgba(255,255,255,.35);font-size:12px}.bottom-grid{margin-top:14px}.simple-list{margin-top:14px}.simple-list>div{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:11px 0;border-top:1px solid rgba(255,255,255,.07)}.simple-list span,.simple-list b,.simple-list small{display:block}.simple-list b{font-size:12px}.simple-list small,.simple-list time,.simple-list p{margin-top:3px;color:rgba(255,255,255,.39);font-size:10px}.simple-list p{padding:20px 0;text-align:center}.affiliate-toast{position:fixed;right:24px;bottom:24px;z-index:50;padding:11px 16px;border:1px solid rgba(84,211,150,.28);border-radius:6px;background:#15362a;color:#a8efd0;font-size:12px;box-shadow:0 16px 44px rgba(0,0,0,.4)}.affiliate-toast.error{border-color:rgba(255,93,93,.3);background:#3a1c20;color:#ffb3b3}@media(max-width:800px){.affiliate-page{padding:88px 14px 40px}.affiliate-head{align-items:flex-start}.affiliate-head h1{font-size:25px}.affiliate-apply,.affiliate-grid{grid-template-columns:1fr}.affiliate-apply{padding:24px;gap:28px}.affiliate-metrics{grid-template-columns:1fr 1fr}.withdraw-panel form{grid-template-columns:1fr}.affiliate-link-band{align-items:flex-start;flex-direction:column}.affiliate-link-band button{width:100%}}@media(max-width:440px){.affiliate-metrics{grid-template-columns:1fr}.affiliate-head p{max-width:230px}.affiliate-head button{padding:0 10px}}
</style>
<style scoped>
@media(max-width:900px){.affiliate-page{padding-bottom:88px}}
</style>
