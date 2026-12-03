<template>
  <main class="device-connect">
    <section class="device-connect-card" aria-labelledby="device-connect-title">
      <h1 id="device-connect-title">连接浪浪桌面端</h1>
      <p>核对桌面应用显示的验证码，再决定是否允许它使用当前账号的平台模型和云项目。</p>

      <p v-if="result" class="device-connect-notice" role="status">
        {{ result === 'approved' ? '授权完成。请回到桌面应用继续。' : '已拒绝授权。此设备未连接你的账号。' }}
      </p>
      <template v-else>
        <form v-if="!connected" @submit.prevent="signIn">
          <label for="device-email">平台邮箱</label>
          <input id="device-email" v-model="email" autocomplete="username" type="email" required />
          <label for="device-password">密码</label>
          <input id="device-password" v-model="password" autocomplete="current-password" type="password" required />
          <button type="submit" :disabled="busy">{{ busy ? '正在登录…' : '登录' }}</button>
        </form>
        <form v-else-if="!device" @submit.prevent="inspectDevice">
          <label for="device-code">桌面验证码</label>
          <input id="device-code" v-model="code" :disabled="busy" maxlength="9" autocapitalize="characters" spellcheck="false" required />
          <button type="submit" :disabled="busy">{{ busy ? '正在核对…' : '核对设备' }}</button>
        </form>
        <div v-else class="device-connect-actions">
          <dl>
            <dt>请求设备</dt><dd>{{ device.deviceName }}</dd>
            <dt>验证码</dt><dd>{{ formatCode(checkedCode) }}</dd>
            <dt v-if="account">授权账号</dt><dd v-if="account">{{ account }}</dd>
          </dl>
          <div class="device-connect-buttons">
            <button type="button" class="secondary" :disabled="busy" @click="decide('deny')">拒绝</button>
            <button type="button" :disabled="busy" @click="decide('approve')">{{ busy ? '正在处理…' : '允许连接' }}</button>
          </div>
        </div>
        <p v-if="error" class="device-connect-error" role="alert">{{ error }}</p>
      </template>
      <router-link v-if="!connected" to="/">注册账号或重置密码</router-link>
    </section>
  </main>
</template>

<script setup>
import { ref } from 'vue'
import { useRoute } from 'vue-router'
import { useApi } from '../composables/useApi.js'
import { authenticatedFetch, hasStoredSession } from '../utils/authSession.js'

const route = useRoute()
const { api } = useApi()
const connected = ref(hasStoredSession())
const code = ref(formatCode(normalizeCode(route.query.code)))
const checkedCode = ref('')
const email = ref('')
const password = ref('')
const account = ref('')
const device = ref(null)
const busy = ref(false)
const error = ref('')
const result = ref('')

function normalizeCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
}

function formatCode(value) {
  return value.length > 4 ? value.slice(0, 4) + '-' + value.slice(4) : value
}

async function execute(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await action()
  } catch (failure) {
    if (failure.code === 'AUTH_EXPIRED') {
      connected.value = false
      device.value = null
      error.value = '登录已过期，请重新登录并核对设备。'
    } else if (failure.code === 'EMAIL_NOT_VERIFIED') {
      error.value = '请先在网站完成邮箱验证，再核对桌面设备。'
    } else {
      error.value = failure.message || '暂时无法核对设备，请重试。'
    }
  } finally {
    busy.value = false
  }
}

function signIn() {
  return execute(async () => {
    const { user } = await api.login(email.value.trim(), password.value)
    account.value = user?.email || user?.name || ''
    connected.value = true
    password.value = ''
  })
}

async function deviceRequest(operation, body) {
  const response = await authenticatedFetch('/api/desktop-auth/device/' + operation, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(data.error || '桌面授权服务暂不可用'), { code: data.code })
  return data
}

function inspectDevice() {
  return execute(async () => {
    const userCode = normalizeCode(code.value)
    if (userCode.length !== 8) throw new Error('请输入桌面端显示的 8 位验证码。')
    if (!account.value) {
      const user = await api.me()
      account.value = user?.email || user?.name || ''
    }
    device.value = await deviceRequest('inspect', { userCode })
    checkedCode.value = userCode
  })
}

function decide(decision) {
  return execute(async () => {
    const data = await deviceRequest('approve', { userCode: checkedCode.value, decision })
    result.value = data.status
  })
}
</script>

<style scoped>
.device-connect { display: grid; min-height: 85vh; padding: 24px; place-items: center; }
.device-connect-card { width: min(100%, 480px); padding: clamp(20px, 5vw, 36px); border-radius: 16px; background: var(--ui-surface, #171a24); color: var(--ui-text, #f6f7fb); border: 1px solid var(--ui-border, #4b5563); }
h1 { margin: 0 0 12px; font-size: clamp(24px, 4vw, 32px); }
p, dd, label { font-size: 15px; line-height: 1.6; }
form, .device-connect-actions { display: grid; gap: 10px; margin: 22px 0; }
input, button { width: 100%; min-height: 44px; padding: 8px 12px; border-radius: 8px; font: inherit; }
input { border: 1px solid var(--ui-border, #4b5563); background: var(--ui-background, #11141a); color: inherit; }
button { margin-top: 6px; border: 1px solid transparent; background: #245cdf; color: #fff; cursor: pointer; font-weight: 600; }
button:disabled { cursor: wait; opacity: .7; }
button.secondary { background: transparent; color: inherit; border-color: var(--ui-border, #4b5563); }
button:focus-visible, input:focus-visible, a:focus-visible { outline: 2px solid #678cff; outline-offset: 2px; }
dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 10px 16px; align-items: baseline; }
dt { font-size: 14px; }
dd { margin: 0; overflow-wrap: anywhere; font-weight: 600; }
.device-connect-buttons { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
.device-connect-error { color: #ff9691; }
:global([data-theme="light"]) .device-connect-error { color: #a7161b; }
a { color: inherit; text-underline-offset: 3px; }
.device-connect-notice { margin: 20px 0 0; padding: 12px 16px; border-left: 3px solid #4a7af3; }
</style>
