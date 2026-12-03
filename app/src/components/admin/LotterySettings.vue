<script setup>
import { onMounted, ref } from 'vue'
const props = defineProps({ api: { type: Object, required: true } })
const config = ref(null), busy = ref(false), message = ref(''), failed = ref(false)
const localTime = value => { if (!value) return ''; const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0,16) }
async function load() {
  busy.value = true; message.value = ''
  try { const data = await props.api.request('GET', '/api/admin/lottery-config'); config.value = { ...data.config, startsAt: localTime(data.config.startsAt), endsAt: localTime(data.config.endsAt), prizes: data.config.prizes.map(x => ({ ...x, modelsText: x.modelIds.join(','), resolutionsText: x.resolutionKeys.join(',') })) } }
  catch (error) { failed.value = true; message.value = error.message || '抽奖配置读取失败' }
  finally { busy.value = false }
}
function addPrize() { config.value.prizes.push({ id: 'prize_' + crypto.randomUUID(), name: '新奖项', type: 'credits', amount: 5, weight: 1, stock: -1, validDays: 30, modelsText: 'image2', resolutionsText: '1K' }) }
async function save() {
  if (busy.value) return; busy.value = true; message.value = ''; failed.value = false
  try {
    const value = { ...config.value, startsAt: config.value.startsAt ? new Date(config.value.startsAt).toISOString() : '', endsAt: config.value.endsAt ? new Date(config.value.endsAt).toISOString() : '', prizes: config.value.prizes.map(({ modelsText, resolutionsText, ...x }) => ({ ...x, modelIds: modelsText.split(/[,，]/).map(x=>x.trim()).filter(Boolean), resolutionKeys: resolutionsText.split(/[,，]/).map(x=>x.trim()).filter(Boolean) })) }
    await props.api.request('PUT', '/api/admin/lottery-config', { config: value }); message.value = '抽奖配置已保存，立即生效'
  } catch (error) { failed.value = true; message.value = error.message || '保存失败' }
  finally { busy.value = false }
}
onMounted(load)
</script>
<template>
  <section class="adm-card lottery-settings" aria-label="抽奖配置">
    <div class="adm-card-header"><div><h2 class="adm-card-title">抽奖配置</h2><p class="adm-card-desc">控制对话抽奖入口、每日次数、活动时间和奖项机制。</p></div><button class="adm-btn-sm" type="button" :disabled="busy" @click="load">刷新</button></div>
    <form v-if="config" class="adm-card-body" @submit.prevent="save">
      <fieldset :disabled="busy"><div class="lottery-settings-grid"><label>开放抽奖<input v-model="config.enabled" type="checkbox" role="switch" /></label><label>活动名称<input v-model="config.title" class="adm-input" maxlength="40" /></label><label>每日免费次数<input v-model.number="config.dailyLimit" class="adm-input" type="number" min="1" max="100" /></label><label>开始时间<input v-model="config.startsAt" class="adm-input" type="datetime-local" /></label><label>结束时间<input v-model="config.endsAt" class="adm-input" type="datetime-local" /></label></div>
      <p class="adm-hint">概率 = 可抽取奖项权重 ÷ 总权重；库存 -1 为不限，0 为停止发放。日期按北京时间计次。活动积分与次数卡按有效天数到账。</p>
      <article v-for="(prize, index) in config.prizes" :key="prize.id" class="lottery-prize"><div class="lottery-settings-grid"><label>奖项名称<input v-model="prize.name" class="adm-input" maxlength="60" required /></label><label>奖项类型<select v-model="prize.type" class="adm-input"><option value="credits">活动积分</option><option value="times">模型次数卡</option><option value="none">谢谢参与</option></select></label><label v-if="prize.type !== 'none'">奖励数量<input v-model.number="prize.amount" class="adm-input" type="number" min="1" max="100000" /></label><label>权重<input v-model.number="prize.weight" class="adm-input" type="number" min="0" max="1000000" /></label><label>总库存<input v-model.number="prize.stock" class="adm-input" type="number" min="-1" /></label><label v-if="prize.type !== 'none'">有效天数<input v-model.number="prize.validDays" class="adm-input" type="number" min="1" max="3650" /></label><template v-if="prize.type === 'times'"><label>适用模型<input v-model="prize.modelsText" class="adm-input" placeholder="image2，多项用逗号分隔" required /></label><label>适用分辨率<input v-model="prize.resolutionsText" class="adm-input" placeholder="1K，多项用逗号分隔" required /></label></template></div><button class="adm-btn-sm" type="button" :disabled="config.prizes.length <= 1" @click="config.prizes.splice(index,1)">移除奖项</button></article>
      <div class="adm-actions-bar"><button class="adm-btn-sm" type="button" :disabled="config.prizes.length >= 20" @click="addPrize">新增奖项</button><button class="adm-btn-primary" type="submit">保存抽奖配置</button></div></fieldset>
    </form>
    <p v-if="busy" class="adm-hint" role="status">正在处理抽奖配置…</p><p v-if="message" :class="{ 'lottery-error': failed }" role="status">{{ message }}</p>
  </section>
</template>
<style scoped>
fieldset{border:0;padding:0;margin:0;min-width:0}.lottery-settings-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:12px}label{display:flex;flex-direction:column;gap:6px;font-size:12px}input[type=checkbox]{align-self:flex-start}.lottery-prize{padding:14px 0;border-top:1px solid var(--border,rgba(128,128,128,.2))}.lottery-settings>p{padding:0 20px 10px}.lottery-error{color:var(--red,#d76262)}
</style>
