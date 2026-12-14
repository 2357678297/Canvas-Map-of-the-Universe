<script setup>
import { computed } from 'vue'
import Icon from './DesktopSettingsIcon.vue'
import cloudArt from '../assets/studio-cloud.svg'

const props = defineProps({
  platform: Object, pending: Object, projectId: String, projectName: String,
  syncState: Object, projects: { type: Array, default: () => [] },
  busy: Boolean, loading: Boolean, listError: String, syncError: String,
})
const emit = defineEmits(['login', 'reopen', 'logout', 'refresh', 'sync'])
const blocked = computed(() => props.busy || props.loading)
const syncLabel = computed(() => {
  if (props.syncError) return '状态暂不可用'
  if (!props.syncState) return '读取同步状态…'
  if (props.syncState.attention) return '需要手动同步'
  if (props.syncState.pending) return '等待同步'
  return props.syncState.enabled ? '已开启同步' : '仅本机'
})
const formatDate = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
function time(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isFinite(date.valueOf()) ? formatDate.format(date) : ''
}
</script>

<template>
  <section v-if="!platform?.connected" class="cloud-entry" aria-labelledby="cloud-title">
    <img :src="cloudArt" width="340" height="174" alt="" draggable="false" />
    <template v-if="pending">
      <h3 id="cloud-title">在浏览器中确认登录</h3>
      <p>请核对两边的授权码，一致后在浏览器中确认。</p>
      <output class="cloud-code" aria-label="授权码">{{ pending.userCode }}</output>
      <button class="cloud-action" type="button" :disabled="blocked" @click="emit('reopen')">重新打开授权页<Icon name="external" /></button>
    </template>
    <template v-else>
      <h3 id="cloud-title">云端模式</h3>
      <p>同步画布、对话和引用素材，换台设备也能继续创作。</p>
      <button class="cloud-action" type="button" :disabled="blocked" @click="emit('login')">
        {{ loading && !platform ? '正在连接…' : '在浏览器登录' }}<Icon name="external" />
      </button>
      <small>登录哇浪后，可为每个项目单独开启同步。</small>
    </template>
  </section>
  <section v-else class="cloud-account" aria-label="云端模式" :aria-busy="blocked">
    <header class="cloud-row cloud-profile">
      <div class="cloud-identity">
        <img :src="cloudArt" width="120" height="62" alt="" draggable="false" />
        <div><h3>云端模式</h3><p>{{ platform.account?.name || '哇浪用户' }}</p></div>
      </div>
      <button class="cloud-quiet" type="button" :disabled="blocked" @click="emit('logout')">退出平台</button>
    </header>
    <section v-if="projectId" class="cloud-row cloud-current" aria-label="当前项目云同步">
      <div class="cloud-project">
        <span class="cloud-state" role="status">当前项目 · {{ syncLabel }}</span>
        <h4>{{ projectName || '未命名项目' }}</h4>
        <p v-if="syncError" role="alert">{{ syncError }}</p>
        <p v-else-if="syncState?.attention">请手动同步，获取云端的最新改动。</p>
        <p v-else-if="syncState?.pending">恢复连接后会自动重试，也可以手动重试。</p>
        <p v-else-if="syncState?.enabled">{{ time(syncState.updatedAt) ? `上次同步 ${time(syncState.updatedAt)}` : '已开启画布、对话和引用素材同步。' }}</p>
        <p v-else-if="syncState">开启后将同步此项目的画布、对话和引用素材。</p>
      </div>
      <div class="cloud-actions">
        <button v-if="syncError" type="button" :disabled="blocked" @click="emit('refresh')">重新读取</button>
        <template v-else-if="syncState?.enabled || syncState?.pending">
          <button class="cloud-quiet" type="button" :disabled="blocked" @click="emit('sync','disable')">关闭同步</button>
          <button class="cloud-action" type="button" :disabled="blocked" @click="emit('sync',syncState.pending || 'sync')"><Icon name="refresh" />{{ syncState.pending ? '重试同步' : '立即同步' }}</button>
        </template>
        <button v-else-if="syncState" class="cloud-action" type="button" :disabled="blocked" @click="emit('sync','enable')"><Icon name="cloud" />开启同步</button>
      </div>
    </section>
    <section class="cloud-library" aria-labelledby="cloud-list-title">
      <header class="cloud-row">
        <h4 id="cloud-list-title">我的云项目 <span v-if="projects.length">{{ projects.length }}</span></h4>
        <button class="cloud-quiet" type="button" :disabled="blocked" aria-label="刷新云项目" @click="emit('refresh')"><Icon name="refresh" />{{loading ? '刷新中…' : '刷新'}}</button>
      </header>
      <p v-if="listError" class="cloud-warning" role="alert">{{ listError }}</p>
      <ul v-if="projects.length">
        <li v-for="row in projects" :key="row.id" class="cloud-row">
          <div class="cloud-name"><Icon name="folder"/><span>{{ row.name || '未命名项目' }}</span></div>
          <span v-if="time(row.updatedAt)" class="cloud-time">{{ time(row.updatedAt) }}</span>
          <button type="button" :aria-label="`打开云项目 ${row.name || '未命名项目'}`" :disabled="blocked" @click="emit('sync','open',row.id)">打开</button>
        </li>
      </ul>
      <p v-else-if="!listError" class="cloud-empty">{{loading ? '正在读取云项目…' : '暂无云项目。开启项目同步后，可在这里打开。'}}</p>
    </section>
  </section>
</template>

<style scoped>
.cloud-entry,.cloud-account{--cloud-secondary:color-mix(in srgb,var(--ink) 72%,var(--bg));--cloud-blue:color-mix(in srgb,var(--primary) 76%,#001a58);box-sizing:border-box;color:var(--ink);font:inherit}
.cloud-entry{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100%;text-align:center;padding:22px 0 54px}
.cloud-entry img{width:min(100%,clamp(240px,36vh,340px));height:auto;flex:none;user-select:none}
.cloud-entry h3,.cloud-account h3,.cloud-account h4,.cloud-entry p,.cloud-account p{margin:0;overflow-wrap:anywhere}
.cloud-entry h3{font-size:clamp(23px,2.4vw,28px);letter-spacing:.012em;line-height:1.35;font-weight:650;margin:8px 0 12px}
.cloud-entry p,.cloud-account p,.cloud-entry small,.cloud-account span{color:var(--cloud-secondary);font-size:13px;line-height:1.65}
.cloud-entry p{font-size:14px;max-width:30em}.cloud-entry small{margin-top:14px;font-size:12px}
.cloud-entry .cloud-code{margin-top:18px;font:600 24px/1.4 Consolas,monospace;letter-spacing:.12em;user-select:all;max-width:100%;overflow-wrap:anywhere}
.cloud-entry button,.cloud-account button{background:var(--field);color:var(--ink);border:1px solid var(--line);border-radius:10px;font:inherit;font-size:13px;line-height:1.3;min-height:34px;padding:0 14px;display:inline-flex;justify-content:center;align-items:center;gap:7px;flex:none;cursor:pointer}
.cloud-entry .cloud-action,.cloud-account .cloud-action{background:var(--cloud-blue);border:0;color:white;min-height:38px;padding:0 17px;font-weight:600}
.cloud-entry .cloud-action{margin-top:26px;min-height:46px;min-width:172px;border-radius:24px;font-size:14px;padding:0 22px 0 26px}
.cloud-entry .cloud-action:hover:enabled,.cloud-account .cloud-action:hover:enabled{background:color-mix(in srgb,var(--cloud-blue) 90%,#001133)}
.cloud-entry button:focus-visible,.cloud-account button:focus-visible{outline:2px solid var(--cloud-secondary);outline-offset:3px}
.cloud-entry button:disabled,.cloud-account button:disabled{cursor:wait;opacity:.58}
.cloud-account{width:min(100%,840px);margin:0 auto;padding:clamp(6px,3vh,26px) 0 12px;display:grid;gap:27px;grid-template-columns:minmax(0,1fr)}
.cloud-row,.cloud-identity,.cloud-actions,.cloud-name{display:flex;align-items:center;gap:12px;min-width:0}
.cloud-row{justify-content:space-between}.cloud-identity{gap:4px}.cloud-identity img{margin-left:-16px;flex:none}.cloud-profile h3{font-size:22px;line-height:1.5;font-weight:650}
.cloud-account .cloud-quiet{border:0;background:transparent;padding-inline:10px;color:var(--cloud-secondary)}.cloud-account button:not(.cloud-action):hover:enabled{background:var(--field-hover);color:var(--ink)}
.cloud-current{padding:21px 22px;border-radius:16px;background:var(--field);border:1px solid var(--line-soft);gap:22px;flex-wrap:wrap}
.cloud-project{flex:1 1 268px;min-width:0}.cloud-project h4{font-size:17px;margin:6px 0;font-weight:600}.cloud-actions{flex-wrap:wrap;gap:6px}
.cloud-library h4{font-size:16px;font-weight:600}.cloud-library h4 span{font-weight:400;margin-left:4px}.cloud-library ul{list-style:none;padding:0;margin:10px 0 0}
.cloud-library li{border-top:1px solid var(--line-soft);padding:13px 0;gap:20px}.cloud-name{flex:1}.cloud-name svg{flex:none;color:var(--cloud-secondary)}.cloud-name span{color:var(--ink);font-size:14px;overflow-wrap:anywhere}
.cloud-library .cloud-time{font-size:12px;font-variant-numeric:tabular-nums}.cloud-library .cloud-empty,.cloud-library .cloud-warning{padding:28px 0;text-align:center}
.cloud-account [role=alert]{color:var(--danger)}
@media(max-width:700px){.cloud-account{padding-top:0;gap:18px}.cloud-current{padding:15px;gap:12px}.cloud-profile img,.cloud-library .cloud-time{display:none}.cloud-library li{gap:10px}.cloud-actions{flex-direction:row-reverse}.cloud-profile h3{font-size:19px}}
@media(max-height:650px){.cloud-entry{padding:6px 0 16px}.cloud-entry img{width:200px}.cloud-entry .cloud-action{margin-top:16px}.cloud-entry h3{margin-block:4px 8px}}
@media(forced-colors:active){.cloud-entry button,.cloud-account button{border:1px solid ButtonText}}
</style>
