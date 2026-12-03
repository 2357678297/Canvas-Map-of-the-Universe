<script setup>
import { computed,onMounted,onBeforeUnmount,ref } from 'vue'
import CustomApiFields from './CustomApiFields.vue'
const props=defineProps({card:{type:Object,required:true},api:{type:Function,required:true},isCurrent:{type:Function,required:true}})
const emit=defineEmits(['update','recharge','changed'])
const editing=ref(!props.card.config.keySet),form=ref(JSON.parse(JSON.stringify(props.card.config))),apiKey=ref(''),showKey=ref(false),busy=ref(false),error=ref(''),probe=ref(null)
const access=computed(()=>props.card.entitlement||{})
const eligible=computed(()=>access.value.enabled&&access.value.eligible)
const date=value=>value?new Date(value).toLocaleString('zh-CN'):'长期有效'
const patch=card=>{if(props.isCurrent()){emit('update',card);form.value=JSON.parse(JSON.stringify(card.config))}}
async function refresh(){try{const r=await props.api('GET','/api/me/custom-api/config?sessionId='+encodeURIComponent(props.card.sessionId));patch(r.card)}catch(e){if(props.isCurrent())error.value=e.message}}
async function perform(operation){
 if(busy.value||!props.isCurrent())return;busy.value=true;error.value=''
 try{
  const payload={...form.value,apiKey:apiKey.value,sessionId:props.card.sessionId}
  if(operation==='probe'){const r=await props.api('POST','/api/me/custom-api/probe',payload);if(props.isCurrent())probe.value=r;return}
  const r=operation==='save'?await props.api('PUT','/api/me/custom-api/config',payload):await props.api('PUT','/api/me/custom-api/route-mode',{sessionId:props.card.sessionId,routeMode:operation,configVersion:props.card.config.configVersion})
  if(!props.isCurrent())return;patch(r.card);apiKey.value='';editing.value=false;emit('changed')
 }catch(e){if(props.isCurrent())error.value=e.message||'操作失败，请重试'}finally{busy.value=false}
}
onMounted(refresh);onBeforeUnmount(()=>{apiKey.value=''})
</script>
<template>
 <section class="user-custom-api-card" aria-label="自定义 API 配置" :aria-busy="busy">
  <header><strong>自定义 API</strong><span>{{ card.config.routeMode==='custom'?'自定义':'官方' }}</span></header>
  <p v-if="access.monthlyIncluded">会员已包含 · 有效期至 {{ date(access.expiresAt) }}</p><p v-else-if="access.eligible">周卡使用权 · 有效期至 {{ date(access.expiresAt) }}</p><p v-else>尚未开通自定义 API 使用权</p>
  <p v-if="!access.enabled">自定义 API 暂未开放，官方服务可继续使用。</p>
  <template v-else-if="!access.eligible"><p>可开通 ¥{{ (access.weeklyPriceFen/100).toFixed(2) }} / {{ access.weeklyDays }} 天周卡，进阶、专业会员包含月度使用权。</p><button type="button" @click="emit('recharge')">查看套餐</button><button type="button" @click="refresh">刷新权益</button></template>
  <template v-if="eligible">
   <form v-if="editing" autocomplete="off" @submit.prevent="perform('save')">
    <label class="key-label">API Key <div class="key-field"><input v-model="apiKey" :type="showKey?'text':'password'" name="custom-service-key" autocomplete="off" autocapitalize="off" spellcheck="false" :placeholder="card.config.keySet?'已保存，留空沿用原 Key':'仅在这里填写 API Key'" /><button type="button" :aria-label="showKey?'隐藏密钥':'显示密钥'" @click="showKey=!showKey">{{ showKey?'隐藏':'显示' }}</button></div></label>
    <p class="models">{{ form.baseUrl }}<br>Agent · {{ form.agent.model }}<br>图片 · {{ form.image.model }}　视频 · {{ form.video.model }}</p>
    <details><summary>高级设置</summary><CustomApiFields :config="form" :models="probe?.models||[]" /></details>
    <div class="actions"><button type="button" :disabled="busy" @click="perform('probe')">检测连接</button><button type="submit" :disabled="busy">保存并启用</button></div>
   </form>
   <template v-else><p class="models">{{ card.config.keyMask }} · {{ card.config.agent.model }}<br>图片 {{ card.config.image.model }} · 视频 {{ card.config.video.model }}</p><div class="actions"><button type="button" @click="editing=true">编辑配置</button><button v-if="card.config.routeMode==='official'" type="button" :disabled="busy" @click="perform('custom')">启用自定义</button></div></template>
   <ul v-if="probe" class="probe-results"><li v-for="item in probe.capabilities" :key="item.kind">{{ {agent:'Agent',image:'图片',video:'视频'}[item.kind] }}：{{ item.message }}</li></ul>
   <small>自定义模型调用由自己的上游 Key 计费，不扣本站模型积分或次数卡。图片、视频是否可用取决于上游模型与额度；失败原因会显示在任务卡中。</small>
  </template>
  <button v-if="card.config.routeMode==='custom'" type="button" :disabled="busy" @click="perform('official')">切回官方</button>
  <p v-if="error" class="error" role="alert">{{ error }}</p>
 </section>
</template>
<style scoped>
.user-custom-api-card{width:min(100%,520px);box-sizing:border-box;background:rgba(128,128,128,.13);border:1px solid rgba(128,128,128,.2);border-radius:14px;padding:16px;color:inherit;font-size:13px;line-height:1.6}.user-custom-api-card header{display:flex;align-items:center;justify-content:space-between;gap:12px}.user-custom-api-card header span{font-size:11px;opacity:.6}.user-custom-api-card p{margin:8px 0;overflow-wrap:anywhere}.user-custom-api-card button{background:rgba(128,128,128,.16);color:inherit;border:1px solid rgba(128,128,128,.2);border-radius:8px;padding:6px 12px;min-height:34px;font:inherit;cursor:pointer;margin:4px 6px 4px 0}.user-custom-api-card button:disabled{opacity:.5;cursor:wait}.key-label{display:block}.key-field{display:flex;gap:4px}.key-field input{min-width:0;flex:1;color:inherit;background:rgba(128,128,128,.07);border:1px solid rgba(128,128,128,.2);border-radius:8px;padding:8px;font:inherit}.key-field button{margin:0}.models,small{opacity:.7}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}summary{cursor:pointer;margin:10px 0}.probe-results{padding-left:20px;font-size:12px}.error{color:#e87676}small{display:block;font-size:11px}
</style>
