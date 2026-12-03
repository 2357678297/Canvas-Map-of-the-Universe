<script setup>
import { CUSTOM_API_AGENT_ENDPOINTS } from '../../../shared/user-custom-api.js'
const props=defineProps({config:{type:Object,required:true},models:{type:Array,default:()=>[]}})
function protocolChanged(){props.config.agent.endpointMode=CUSTOM_API_AGENT_ENDPOINTS[props.config.protocol][0]}
</script>
<template>
  <div class="custom-api-fields">
    <label>服务地址<input v-model.trim="config.baseUrl" type="url" required placeholder="https://api.velapi.cc" /></label>
    <label>对话协议<select v-model="config.protocol" @change="protocolChanged"><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Gemini</option></select></label>
    <label>Agent 模型<input v-model.trim="config.agent.model" required /></label>
    <label>Agent 接口<select v-model="config.agent.endpointMode"><option v-for="endpoint in CUSTOM_API_AGENT_ENDPOINTS[config.protocol]" :key="endpoint" :value="endpoint">{{ {chat_completions:'Chat Completions',responses:'Responses',messages:'Messages',generate_content:'generateContent'}[endpoint] }}</option></select></label>
    <label>图片模型<input v-model.trim="config.image.model" required /></label>
    <label>图片接口<select v-model="config.image.endpointMode"><option value="openai-chat">Chat 兼容生图 / 编辑</option><option value="openai-images">Images 生成 / 编辑</option><option value="gemini-image">Gemini 图片输出</option><option value="custom">自定义 JSON 路径</option></select></label>
    <template v-if="['openai-images','custom'].includes(config.image.endpointMode)"><label>图片生成路径<input v-model.trim="config.image.generationPath" placeholder="/v1/images/generations" /></label><label>图片编辑路径<input v-model.trim="config.image.editPath" placeholder="/v1/images/edits" /></label></template>
    <label>视频模型<input v-model.trim="config.video.model" required /></label>
    <label>视频接口<select v-model="config.video.endpointMode"><option value="openai-videos">OpenAI Videos（表单）</option><option value="custom">自定义视频（JSON）</option></select></label>
    <label>视频创建路径<input v-model.trim="config.video.createPath" placeholder="/v1/video/generations" /></label>
    <label>视频查询路径<input v-model.trim="config.video.statusPath" placeholder="/v1/videos/{task_id}" /></label>
    <label>视频下载路径（可选）<input v-model.trim="config.video.contentPath" placeholder="查询返回视频 URL 时可留空" /></label>
    <p class="custom-template-note">自定义图片使用 model / prompt / n / size / images；视频使用 model / prompt / duration / aspect_ratio / resolution 和 image / images。各能力由上游提供，请按接口选择模板。</p>
    <details v-if="models.length"><summary>上游模型目录（{{ models.length }}）</summary><div class="model-directory"><button v-for="model in models" :key="model" type="button" @click="config.agent.model=model">{{ model }}</button></div></details>
  </div>
</template>
<style scoped>
.custom-api-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.custom-api-fields label{display:flex;flex-direction:column;gap:6px;font-size:12px;min-width:0}.custom-api-fields input,.custom-api-fields select{width:100%;box-sizing:border-box;min-height:36px;border:1px solid rgba(128,128,128,.25);border-radius:8px;background:rgba(128,128,128,.08);color:inherit;padding:7px 9px;min-width:0}.custom-template-note,.custom-api-fields details{grid-column:1/-1;font-size:12px;line-height:1.6;opacity:.7;margin:0}.model-directory{display:flex;gap:6px;flex-wrap:wrap;max-height:160px;overflow:auto}.model-directory button{font:inherit;color:inherit;border:0;border-radius:4px;background:rgba(128,128,128,.15);padding:4px;overflow-wrap:anywhere}@media(max-width:520px){.custom-api-fields{grid-template-columns:1fr}}
</style>
