<script setup>
import { computed, onMounted, ref } from 'vue'
import { parseRedeemText, rewardLabels } from '../../utils/account-cards.js'

const props = defineProps({ card: { type: Object, required: true }, api: { type: Function, required: true }, isCurrent: { type: Function, required: true } })
const emit = defineEmits(['update', 'changed'])
const busy = ref(false), text = ref(''), fileInput = ref(null), importError = ref('')
const title = computed(() => ({ quota: '模型次数卡额度', lottery: props.card.data?.title || '每日抽奖', redeem: '卡密兑换' }[props.card.kind]))
const lots = computed(() => (props.card.data?.lots || []).filter(x => !x.expired && x.status === 'active'))
const codes = computed(() => { try { return parseRedeemText(text.value) } catch { return [] } })
const patch = value => { if (props.isCurrent()) emit('update', value) }
const date = value => value ? new Date(value).toLocaleDateString('zh-CN') : '长期有效'
async function refresh() {
  if (busy.value || !props.isCurrent() || props.card.kind === 'redeem') return
  busy.value = true; patch({ error: '' })
  try { const data = await props.api('GET', props.card.kind === 'quota' ? '/api/agent/account/quotas' : '/api/agent/lottery'); patch({ data, checkedAt: data.checkedAt }) }
  catch (error) { patch({ error: error.message || '读取失败，请重试' }) }
  finally { busy.value = false }
}
async function draw() {
  if (busy.value || !props.isCurrent() || (!props.card.data?.canDraw && !props.card.requestId)) return
  const requestId = props.card.requestId || `lottery_${crypto.randomUUID()}`
  // Persist the request before sending so a reload or lost response can retry it.
  patch({ requestId, error: '' }); busy.value = true
  try {
    const data = await props.api('POST', '/api/agent/lottery/draw', { requestId })
    if (!props.isCurrent()) return
    patch({ data, result: data.draw, requestId: '' }); emit('changed')
  } catch (error) { patch({ error: error.message || '抽奖结果暂未确认，请重试' }); if (error.status && error.status < 500) patch({ requestId: '' }); }
  finally { busy.value = false }
}
async function importTxt(event) {
  const file = event.target.files?.[0]; event.target.value = ''; if (!file) return
  importError.value = ''
  try {
    if (!/\.txt$/i.test(file.name)) throw new Error('请导入 TXT 格式文件')
    if (file.size > 64 * 1024) throw new Error('TXT 文件最多 64 KB，请分批导入')
    const parsed = parseRedeemText(await file.text())
    if (props.isCurrent()) text.value = parsed.join('\n')
  } catch (error) { importError.value = error.message }
}
async function redeem() {
  if (busy.value || !props.isCurrent()) return
  let entries; try { entries = parseRedeemText(text.value) } catch (error) { importError.value = error.message; return }
  busy.value = true; importError.value = ''; patch({ error: '', results: [] })
  const results = []
  try {
    for (let i = 0; i < entries.length; i++) {
      if (!props.isCurrent()) return
      const code = entries[i], label = `卡密 ${i + 1} · …${code.slice(-4)}`
      try {
        const response = await props.api('POST', '/api/agent/membership/redeem', { code })
        if (!props.isCurrent()) return
        results.push({ label, ok: true, reused: response.reused, benefits: rewardLabels(response.record?.grant || {}) })
        emit('changed')
      } catch (error) {
        if (!props.isCurrent()) return
        results.push({ label, ok: false, error: error.message || '兑换结果暂未确认，可重新输入后重试' })
        if (error.status === 401 || error.status === 429) { patch({ error: error.message }); break }
      }
      patch({ results: results.slice() })
    }
    patch({ results: results.slice(), completedAt: new Date().toISOString() }); text.value = ''
  } finally { busy.value = false }
}
onMounted(() => { void refresh() })
</script>

<template>
  <section class="account-action-card" :data-kind="card.kind" :aria-label="title" :aria-busy="busy">
    <header><h3>{{ title }}</h3><button v-if="card.kind !== 'redeem'" type="button" :disabled="busy" @click="refresh">刷新</button><span v-else>当前账号</span></header>
    <p v-if="busy" role="status">{{ card.kind === 'redeem' ? '正在兑换，请稍候…' : card.kind === 'lottery' && card.requestId ? '正在确认抽奖结果…' : '正在读取…' }}</p>
    <template v-if="card.kind === 'quota' && card.data">
      <div class="account-card-total"><span>可用次数</span><strong>{{ card.data.totalRemaining }}</strong><small v-if="card.data.reserved">处理中预留 {{ card.data.reserved }} 次</small></div>
      <ul v-if="lots.length" class="quota-lots"><li v-for="lot in lots" :key="lot.id"><div><strong>{{ (lot.modelIds || []).join(' / ') || '适用模型' }}</strong><b>{{ lot.available }} 次</b></div><p>{{ (lot.resolutionKeys || []).join(' / ') }}<template v-if="lot.maxDurationSeconds"> · 最长 {{ lot.maxDurationSeconds }} 秒</template></p><small>有效期至 {{ date(lot.expiresAt) }}<template v-if="lot.reserved"> · 预留 {{ lot.reserved }} 次</template></small></li></ul>
      <p v-else>暂无可用次数卡，可通过充值或卡密兑换获取。</p>
      <small class="account-card-note">查询时额度 · {{ new Date(card.data.checkedAt).toLocaleString('zh-CN') }}</small>
    </template>
    <template v-if="card.kind === 'lottery' && card.data">
      <p v-if="!card.data.enabled">抽奖暂未开放</p>
      <button v-if="!card.data.enabled && card.requestId" type="button" :disabled="busy" @click="draw">确认上次抽奖结果</button>
      <template v-else>
        <p>每天 {{ card.data.dailyLimit }} 次 · 今日剩余 {{ card.data.remaining }} 次</p>
        <p v-if="!card.data.active">当前不在活动时间内</p>
        <div v-if="card.result" class="account-card-reward" role="status"><strong>{{ card.result.prize.name }}</strong><p v-if="card.result.prize.type !== 'none'">{{ card.result.prize.type === 'credits' ? '活动积分' : '次数卡' }} +{{ card.result.prize.amount }} · {{ card.result.prize.validDays }} 天有效 · 已到账</p><p v-else>本次未中奖</p></div>
        <button class="account-card-primary" type="button" :disabled="busy || (!card.data.canDraw && !card.requestId)" @click="draw">{{ card.requestId ? '确认上次抽奖结果' : card.data.remaining ? '免费抽一次' : '今日次数已用完' }}</button>
        <details v-if="card.data.prizes?.length"><summary>奖项与概率</summary><ul><li v-for="prize in card.data.prizes" :key="prize.name">{{ prize.name }} <span>{{ (prize.probability * 100).toFixed(2) }}%</span></li></ul></details>
        <details v-if="card.data.history?.length"><summary>最近抽奖记录</summary><ul><li v-for="entry in card.data.history" :key="entry.id">{{ entry.prize.name }} <small>{{ date(entry.createdAt) }} · {{ entry.status === 'completed' ? '已完成' : '待确认' }}</small></li></ul></details>
      </template>
    </template>
    <form v-if="card.kind === 'redeem'" @submit.prevent="redeem">
      <label>输入卡密<textarea v-model="text" rows="3" maxlength="4000" autocomplete="off" spellcheck="false" :disabled="busy" placeholder="输入或粘贴卡密，每行一张" /></label>
      <div class="account-card-actions"><button type="button" :disabled="busy" @click="fileInput?.click()">导入 TXT</button><button class="account-card-primary" type="submit" :disabled="busy || !codes.length">确认兑换{{ codes.length ? `（${codes.length} 张）` : '' }}</button></div>
      <input ref="fileInput" class="account-card-file" type="file" accept=".txt,text/plain" @change="importTxt" />
      <small class="account-card-note">每批最多 20 张，导入后确认兑换。卡密原文不会保存在对话记录中。</small>
    </form>
    <ul v-if="card.results?.length" class="redeem-results" aria-live="polite"><li v-for="(result, i) in card.results" :key="i" :class="{ failed: !result.ok }"><strong>{{ result.label }} · {{ result.ok ? (result.reused ? '已兑换过' : '兑换成功') : '兑换失败' }}</strong><p v-if="result.ok">{{ result.benefits.join('；') || '权益已到账' }}</p><p v-else>{{ result.error }}</p></li></ul>
    <p v-if="card.error || importError" class="account-card-error" role="alert">{{ card.error || importError }}</p>
  </section>
</template>

<style scoped>
.account-action-card{margin-top:12px;padding:14px;border:1px solid var(--ui-border,rgba(128,128,128,.24));border-radius:12px;background:rgba(128,128,128,.08);color:var(--ui-text,currentColor);font-size:13px;line-height:1.6;min-width:0}
header,.quota-lots li>div,.account-card-actions{display:flex;align-items:center;justify-content:space-between;gap:10px}h3{font-size:14px;margin:0}header>span,.account-card-note,small{opacity:.7}p{margin:8px 0}button{min-height:32px;border:1px solid var(--ui-border,rgba(128,128,128,.24));border-radius:8px;background:rgba(128,128,128,.1);color:inherit;padding:5px 10px;cursor:pointer;font:inherit}button:disabled{opacity:.45;cursor:default}button:focus-visible,textarea:focus-visible,summary:focus-visible{outline:2px solid currentColor;outline-offset:3px}.account-card-primary{background:rgba(128,128,128,.2);font-weight:600}.account-card-total{display:flex;align-items:baseline;flex-wrap:wrap;gap:10px;margin:14px 0}.account-card-total strong{font-size:26px}.quota-lots,.redeem-results{padding:0;margin:10px 0;list-style:none}.quota-lots li,.redeem-results li{padding:10px 0;border-top:1px solid var(--ui-border,rgba(128,128,128,.2))}.quota-lots strong{word-break:break-word}.quota-lots b{white-space:nowrap}.quota-lots p{margin:2px 0}form{margin-top:12px}label{display:block}textarea{box-sizing:border-box;display:block;width:100%;resize:vertical;min-height:82px;margin:6px 0 10px;padding:10px;border:1px solid var(--ui-border,rgba(128,128,128,.3));border-radius:8px;background:rgba(128,128,128,.08);color:inherit;font:inherit}.account-card-note{display:block;font-size:11px;margin-top:8px}.account-card-file{display:none}.account-card-reward{margin:12px 0;padding:10px;border-radius:8px;background:rgba(128,128,128,.15)}details{margin-top:12px}summary{cursor:pointer}details ul{padding:0;list-style:none}details li{display:flex;justify-content:space-between;gap:8px;margin-top:6px}.account-card-error,.failed{color:var(--ui-danger,#d76262)}.redeem-results p{margin:4px 0;overflow-wrap:anywhere}
</style>
