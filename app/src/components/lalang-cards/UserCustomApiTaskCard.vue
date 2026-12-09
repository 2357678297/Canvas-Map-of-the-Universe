<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isDesktopStudio } from '../../utils/desktopStudio.js'
const props=defineProps({task:{type:Object,required:true},api:{type:Function,required:true},isCurrent:{type:Function,required:true},autoPoll:{type:Boolean,default:true},fixedParameters:{type:Boolean,default:false}})
const emit=defineEmits(['update','completed'])
const busy=ref(false),error=ref(''),prompt=ref(props.task.prompt),parameters=ref({...props.task.parameters});let timer=null,disposed=false,reading=false
const waiting=computed(()=>props.task.status==='confirmation_required')
const patch=task=>{if(!disposed&&props.isCurrent()){const completed=props.task.status!=='completed'&&task.status==='completed';emit('update',task);if(completed)emit('completed',task)}}
function schedule() {
  clearTimeout(timer)
  if (props.autoPoll && !disposed && props.isCurrent() && ['submitting', 'processing'].includes(props.task.status)) timer = setTimeout(read, 4000)
}
async function read() {
  if (reading || disposed || !props.isCurrent()) return
  reading = true
  const current = props.task
  try {
    const result = await props.api('GET', '/api/me/custom-api/tasks/' + encodeURIComponent(current.id))
    if (props.task === current) patch(result.task)
  } catch (reason) {
    if (props.isCurrent()) error.value = reason.message
  } finally {
    reading = false
    schedule()
  }
}
async function act(operation) {
  if (busy.value || !props.isCurrent()) return
  busy.value = true
  error.value = ''
  try {
    const path = '/api/me/custom-api/tasks/' + encodeURIComponent(props.task.id)
    if (operation === 'confirm' && !props.fixedParameters) {
      const result = await props.api('PUT', path, { prompt: prompt.value, parameters: parameters.value })
      patch(result.task)
    }
    const result = await props.api('POST', path + '/' + operation)
    patch(result.task)
    schedule()
  } catch (reason) {
    if (props.isCurrent()) error.value = reason.message
  } finally {
    busy.value = false
  }
}
watch(() => [props.task.status, props.autoPoll], schedule)
onMounted(() => { if (props.autoPoll) void read() })
onBeforeUnmount(() => { disposed = true; clearTimeout(timer) })
</script>
<template>
 <section class="custom-api-task" :aria-busy="busy||['submitting','processing'].includes(task.status)">
  <header><strong>{{ task.kind==='video'?'视频':'图片' }} · {{ task.source==='platform'?'平台模型':'自定义 API' }}</strong><span>{{ {confirmation_required:'待确认',submitting:'正在提交',processing:'生成中',completed:'已完成',failed:'失败',cancelled:'已取消'}[task.status] }}</span></header>
  <p>{{ task.model }} · {{ task.source==='platform'?'平台积分计费':'上游 Key 计费' }}</p>
  <template v-if="waiting"><template v-if="!fixedParameters"><label>提示词<textarea v-model="prompt" rows="3" /></label><div class="parameters"><label>比例<select v-model="parameters.ratio"><option v-for="ratio in (task.kind==='video'?['16:9','9:16']:['1:1','16:9','9:16','3:2','2:3','4:3','3:4'])" :key="ratio">{{ ratio }}</option></select></label><label>分辨率<select v-model="parameters.resolution"><option v-for="r in (task.kind==='video'?['720p','1080p']:['1K','2K','4K'])" :key="r">{{r}}</option></select></label><label v-if="task.kind==='image'">数量<input v-model.number="parameters.count" type="number" min="1" max="4" /></label><label v-else>时长（秒）<input v-model.number="parameters.duration" type="number" min="1" max="30" /></label></div></template><button type="button" :disabled="busy" @click="act('confirm')">确认生成</button><button type="button" :disabled="busy" @click="act('cancel')">取消</button></template>
  <div v-else-if="['submitting','processing'].includes(task.status)" class="loading" role="status"><span class="spinner" aria-hidden="true"/>{{ task.status==='submitting'?'正在提交任务':'等待生成结果' }} {{ task.progress?task.progress+'%':'' }}</div>
  <div v-if="task.outputs?.length" class="outputs"><div v-for="item in task.outputs" :key="item.id||item.url"><video v-if="task.kind==='video'" :src="item.url" controls playsinline /><img v-else :src="item.url" alt="自定义 API 生成结果" /><a v-if="isDesktopStudio" :href="item.originalUrl || item.url" :download="item.name || ''">下载原件</a><a v-else :href="item.url" target="_blank" rel="noopener">查看 / 下载</a></div></div>
  <p v-if="task.status==='completed'">结果已保存到资产库</p><p v-if="task.error||task.pollError||error" class="error" role="alert">{{error||task.error?.message||task.pollError}}</p><button v-if="task.status==='processing'||error" type="button" @click="read">刷新状态</button>
 </section>
</template>
<style scoped>
.custom-api-task{width:min(100%,520px);box-sizing:border-box;background:rgba(128,128,128,.13);border:1px solid rgba(128,128,128,.2);border-radius:14px;padding:16px;font-size:13px;line-height:1.6}.custom-api-task header{display:flex;justify-content:space-between;gap:8px}.custom-api-task header span,.custom-api-task>p{opacity:.7}.custom-api-task label{display:flex;flex-direction:column;gap:4px;min-width:0}.custom-api-task input,.custom-api-task select,.custom-api-task textarea{box-sizing:border-box;width:100%;min-width:0;background:rgba(128,128,128,.08);border:1px solid rgba(128,128,128,.25);color:inherit;border-radius:7px;padding:7px;font:inherit}.parameters{display:flex;gap:8px;margin:10px 0}.parameters label{flex:1}.custom-api-task button{background:rgba(128,128,128,.16);color:inherit;border:1px solid rgba(128,128,128,.2);border-radius:8px;padding:7px 12px;font:inherit;margin:4px 8px 4px 0;cursor:pointer}.loading{display:flex;align-items:center;gap:10px;padding:20px 0}.spinner{width:16px;height:16px;border:2px solid rgba(128,128,128,.25);border-top-color:currentColor;border-radius:50%;animation:spin 1s linear infinite}.outputs{display:grid;gap:12px}.outputs img,.outputs video{width:100%;max-height:420px;object-fit:contain;border-radius:8px}.outputs a{color:inherit}.error{color:#e87676}@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.spinner{animation:none}}
</style>
