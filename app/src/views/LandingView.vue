<template>
  <div class="landing">
    <!-- Navigation -->
    <nav class="nav" :class="{ 'nav-scrolled': navScrolled }">
      <div class="nav-inner">
        <div class="nav-logo">
          <img class="nav-lockup nav-lockup--ink" src="/lockup.png" alt="Vel 哇浪 AI" width="338" height="108" />
          <img class="nav-lockup nav-lockup--paper" src="/lockup-white.png" alt="" aria-hidden="true" width="338" height="108" />
        </div>
        <div class="nav-center">
          <a class="nav-link" href="#features">功能</a>
          <a class="nav-link" href="#platforms">平台</a>
        </div>
        <div class="nav-right">
          <template v-if="isLoggedIn">
            <span class="nav-user" :title="userLabel">{{ userLabel }}</span>
            <a class="landing-auth-primary" href="/arch-preview">进入工作台</a>
            <button class="nav-text-btn" type="button" @click="doLogout">退出</button>
          </template>
          <template v-else>
            <button class="nav-text-btn" type="button" @click="openAuth('login')">登录</button>
            <button class="landing-auth-primary" type="button" @click="openAuth('register')">免费注册</button>
          </template>
        </div>
      </div>
    </nav>

    <!-- Hero -->
    <div class="hero-content">
      <!-- Animated orbs -->
      <div class="hero-orb hero-orb-1"></div>
      <div class="hero-orb hero-orb-2"></div>
      <!-- Star field -->
      <div class="star-field">
        <div v-for="s in stars" :key="s.id" class="star" :style="{
          left: s.x + '%', top: s.y + '%',
          width: s.size + 'px', height: s.size + 'px',
          '--dur': s.dur + 's', '--peak': s.peak,
          animationDelay: s.delay + 's'
        }"></div>
      </div>
      <div class="hero-badge">
        <span class="tag">AI</span>
        <span class="text">电商平台设计</span>
      </div>
      <h1 class="hero-title"><img src="/logo.png" alt="AI电商设计自动化平台" style="width:100%;max-width:800px;display:block;margin:0 auto" /></h1>
      <div class="hero-copy">
        <p class="hero-sub" style="color:#f8fafc!important">一站式生成符合各电商平台规范的产品主图、详情页、SKU图，支持 10+ 平台规则自动适配</p>
        <div class="hero-actions">
          <a href="/arch-preview" class="nav-cta hero-cta" style="background:linear-gradient(180deg,var(--brand-ink-soft,#1a45c0),var(--brand-ink,#002fa7))!important;color:#fff!important;box-shadow:0 12px 34px rgba(0,47,167,.45)" @click="onPrimaryCta">开始使用 <span aria-hidden="true">→</span></a>
        </div>
      </div>
      <a class="hero-next" href="#features" aria-label="查看功能区"><span>向下查看功能</span><i aria-hidden="true"></i></a>
    </div>
    <main class="landing-flow">
      <section id="features" class="landing-section reveal">
        <div class="container">
          <div class="section-heading-row">
            <span class="section-kicker">01 / WORKFLOW</span>
            <h2 class="section-heading">为什么选择我们</h2>
            <p class="section-sub">把平台规范、生成能力和交付流程放进一条清晰的工作流。</p>
          </div>
          <div class="landing-feature-grid">
            <article v-for="(f, i) in features" :key="f.title" class="landing-feature" :style="{ animationDelay: i * .08 + 's' }">
              <div class="landing-feature-icon" :style="{ background: f.color + '15', color: f.color }">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <template v-if="f.icon==='sparkles'"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4M22 5h-4"/></template>
                  <template v-else-if="f.icon==='grid'"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/></template>
                  <template v-else-if="f.icon==='shield'"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></template>
                  <template v-else-if="f.icon==='zap'"><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 1 11 14z"/></template>
                  <template v-else-if="f.icon==='globe'"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/></template>
                  <template v-else><circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/></template>
                </svg>
              </div>
              <div class="landing-feature-copy"><h3>{{ f.title }}</h3><p>{{ f.desc }}</p></div>
            </article>
          </div>
        </div>
      </section>

      <section id="platforms" class="landing-section landing-section--muted reveal">
        <div class="container">
          <div class="section-heading-row">
            <span class="section-kicker">02 / COVERAGE</span>
            <h2 class="section-heading">支持平台</h2>
            <p class="section-sub">一个入口，适配全球主流电商平台的尺寸与交付规范。</p>
          </div>
          <div class="landing-platform-grid"><span v-for="p in platforms" :key="p.name" class="landing-platform" :style="{ '--chip-color': p.color }">{{ p.name }}</span></div>
        </div>
      </section>

      <section id="toolbox" class="landing-section reveal">
        <div class="container"><div class="landing-workbench-strip">
          <div><span class="section-kicker">03 / WORKSPACE</span><h2>所有图片工具，回到一张画布里</h2><p>压缩、圆角、水印、拼接和宫格切割都在工作台完成，素材、任务和结果不再分散。</p></div>
          <a class="landing-secondary-cta" href="/arch-preview">打开工作台<span aria-hidden="true">→</span></a>
        </div></div>
      </section>

      <section class="landing-section landing-community reveal"><div class="container"><div class="landing-community-layout">
        <div class="landing-community-copy"><span class="section-kicker">04 / COMMUNITY</span><h2>进入社群，获得最新模板与工作流</h2><p>扫码加入 Ai 哇浪电商生图交流群，获取平台规则更新、提示词案例和产品通知。</p><a class="landing-secondary-cta" href="/arch-preview">先开始使用<span aria-hidden="true">→</span></a></div>
        <div class="landing-qr-frame"><img src="/group-qr.png" alt="Ai 哇浪（电商生图）交流群二维码" /></div>
      </div></div></section>

      <section class="landing-section landing-cta reveal"><div class="container"><div class="landing-cta-band">
        <div><span class="section-kicker">READY WHEN YOU ARE</span><h2>把下一张商品图交给浪浪</h2><p>进入工作台，直接开始。</p></div>
        <a href="/arch-preview" class="landing-primary-cta" @click="onPrimaryCta">开始使用<span aria-hidden="true">→</span></a>
      </div></div></section>
    </main>

    <footer class="landing-footer"><div class="container landing-footer-inner"><span>© 2026 AI 电商设计平台</span><span>AI 生成 · 平台适配 · 工作台交付</span></div></footer>

    <!-- 登录 / 注册 / 找回密码 -->
    <Teleport to="body">
      <div v-if="authView" class="landing-auth-overlay" @click.self="closeAuth">
        <div class="landing-auth-panel" role="dialog" aria-modal="true" :aria-label="authTitle">
          <div class="landing-auth-head">
            <div>
              <h2>{{ authTitle }}</h2>
              <p>{{ authSubtitle }}</p>
            </div>
            <button class="landing-auth-close" type="button" aria-label="关闭" @click="closeAuth">✕</button>
          </div>

          <div class="landing-auth-body">
            <!-- 登录 -->
            <template v-if="authView === 'login'">
              <input v-model.trim="loginEmail" class="landing-auth-field" type="email" inputmode="email" autocomplete="email" placeholder="邮箱" @keyup.enter="doLogin" />
              <input v-model="loginPass" class="landing-auth-field" type="password" autocomplete="current-password" placeholder="密码" @keyup.enter="doLogin" />
              <button class="landing-auth-inline-link" type="button" @click="switchAuth('reset')">忘记密码？</button>
              <div v-if="authNotice" class="landing-auth-note landing-auth-note--ok">{{ authNotice }}</div>
              <div v-if="authError" class="landing-auth-note landing-auth-note--err">{{ authError }}</div>
              <button class="landing-auth-submit" type="button" :disabled="authBusy" @click="doLogin">{{ authBusy ? '登录中…' : '登录' }}</button>
              <div class="landing-auth-foot">
                <span>还没有账号？</span>
                <button class="landing-auth-link" type="button" @click="switchAuth('register')">免费注册</button>
              </div>
            </template>

            <!-- 注册 -->
            <template v-else-if="authView === 'register'">
              <input v-model.trim="regEmail" class="landing-auth-field" type="email" inputmode="email" autocomplete="email" placeholder="邮箱" />
              <div class="landing-auth-row">
                <input v-model.trim="regCode" class="landing-auth-field" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 位邮箱验证码" />
                <button class="landing-auth-code" type="button" :disabled="regCountdown > 0 || authBusy" @click="sendRegisterCode">
                  {{ regCountdown > 0 ? regCountdown + 's' : '获取验证码' }}
                </button>
              </div>
              <input v-model.trim="regName" class="landing-auth-field" autocomplete="nickname" placeholder="昵称（选填）" />
              <input v-model="regPass" class="landing-auth-field" type="password" autocomplete="new-password" placeholder="密码（至少 8 位）" />
              <input v-model.trim="regInvite" class="landing-auth-field" maxlength="6" placeholder="邀请码（选填）" style="text-transform:uppercase" />
              <div v-if="authNotice" class="landing-auth-note landing-auth-note--ok">{{ authNotice }}</div>
              <div v-if="authError" class="landing-auth-note landing-auth-note--err">{{ authError }}</div>
              <button class="landing-auth-submit" type="button" :disabled="authBusy" @click="doRegister">{{ authBusy ? '注册中…' : '注册并进入工作台' }}</button>
              <div class="landing-auth-foot">
                <span>已有账号？</span>
                <button class="landing-auth-link" type="button" @click="switchAuth('login')">登录</button>
              </div>
            </template>

            <!-- 找回密码 -->
            <template v-else>
              <input v-model.trim="resetEmail" class="landing-auth-field" type="email" inputmode="email" autocomplete="email" placeholder="注册邮箱" />
              <div class="landing-auth-row">
                <input v-model.trim="resetCode" class="landing-auth-field" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 位验证码" />
                <button class="landing-auth-code" type="button" :disabled="resetCountdown > 0 || authBusy" @click="sendResetCode">
                  {{ resetCountdown > 0 ? resetCountdown + 's' : '获取验证码' }}
                </button>
              </div>
              <input v-model="resetPass" class="landing-auth-field" type="password" autocomplete="new-password" placeholder="新密码（至少 8 位）" />
              <input v-model="resetPassConfirm" class="landing-auth-field" type="password" autocomplete="new-password" placeholder="再次输入新密码" />
              <div v-if="authNotice" class="landing-auth-note landing-auth-note--ok">{{ authNotice }}</div>
              <div v-if="authError" class="landing-auth-note landing-auth-note--err">{{ authError }}</div>
              <button class="landing-auth-submit" type="button" :disabled="authBusy" @click="doPasswordReset">{{ authBusy ? '提交中…' : '重置密码' }}</button>
              <div class="landing-auth-foot">
                <span>想起密码了？</span>
                <button class="landing-auth-link" type="button" @click="switchAuth('login')">返回登录</button>
              </div>
            </template>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useApi } from '../composables/useApi'

const router = useRouter()
const { api, user, isLoggedIn, checkAuth } = useApi()

// ── Star field particles ──
const stars = Array.from({ length: 40 }, (_, i) => ({
  id: i,
  x: Math.random() * 100,
  y: Math.random() * 100,
  size: Math.random() * 2 + 1,
  dur: Math.random() * 4 + 2,
  peak: (Math.random() * 0.4 + 0.2).toFixed(2),
  delay: Math.random() * 5,
}))

const features = [
  { icon: 'sparkles', title: '智能生成', desc: 'AI 根据产品描述自动生成符合平台规范的主图、详情页', color: '#8b5cf6' },
  { icon: 'grid', title: '平台适配', desc: '内置 10+ 电商平台规则，自动适配尺寸、比例、规范', color: '#6366f1' },
  { icon: 'shield', title: '安全加密', desc: 'AES-256-GCM 全程加密，JWT 认证保护您的数据安全', color: '#22c55e' },
  { icon: 'zap', title: '极速出图', desc: '并行生成多张图片，平均 3 秒完成一张高质量产品图', color: '#f59e0b' },
  { icon: 'globe', title: '多语言', desc: '支持中、英、日、韩等 16 种语言的文案生成', color: '#3b82f6' },
  { icon: 'coin', title: '积分系统', desc: '按需计费，按分辨率和数量灵活扣费，余额实时查看', color: '#06b6d4' },
]

const platforms = [
  { name: '淘宝', color: 'rgba(255,80,0,.15)' },
  { name: '天猫', color: 'rgba(255,0,54,.12)' },
  { name: '拼多多', color: 'rgba(234,56,76,.12)' },
  { name: '京东', color: 'rgba(232,35,36,.12)' },
  { name: '抖音', color: 'rgba(30,30,30,.15)' },
  { name: '小红书', color: 'rgba(255,45,85,.12)' },
  { name: '亚马逊', color: 'rgba(255,153,0,.12)' },
  { name: 'Shopify', color: 'rgba(150,191,72,.12)' },
  { name: 'Lazada', color: 'rgba(0,104,255,.12)' },
  { name: 'TikTok Shop', color: 'rgba(0,242,234,.12)' },
]

// ── 登录 / 注册 / 找回密码 ──
const authView = ref('')            // '' | 'login' | 'register' | 'reset'
const authBusy = ref(false)
const authError = ref('')
const authNotice = ref('')
const navScrolled = ref(false)

const loginEmail = ref('')
const loginPass = ref('')

const regEmail = ref('')
const regCode = ref('')
const regName = ref('')
const regPass = ref('')
const regInvite = ref('')
const regCountdown = ref(0)
let regTimer = null

const resetEmail = ref('')
const resetCode = ref('')
const resetPass = ref('')
const resetPassConfirm = ref('')
const resetCountdown = ref(0)
let resetTimer = null

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const userLabel = computed(() => user.value?.name || user.value?.email || '已登录')
const authTitle = computed(() => authView.value === 'register' ? '创建账号' : authView.value === 'reset' ? '找回密码' : '登录')
const authSubtitle = computed(() => {
  if (authView.value === 'register') return '注册后即可进入工作台，生成、编辑与交付都在同一处完成。'
  if (authView.value === 'reset') return '使用注册邮箱接收验证码，然后设置新密码。'
  return '登录后继续使用工作台、画布与积分。'
})

// 未登录时也能调用的公开认证接口，不带 Authorization 头。
async function publicPost(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const raw = await response.text()
  let data = {}
  if (raw) {
    try { data = JSON.parse(raw) } catch { data = {} }
  }
  if (!response.ok) {
    throw Object.assign(new Error(data.error || '请求失败'), data, { status: response.status })
  }
  return data
}

function authMessage(error, fallback) {
  return error?.error || error?.message || fallback
}

function openAuth(view) {
  authView.value = view
  authError.value = ''
  authNotice.value = ''
  if (view === 'reset' && !resetEmail.value) resetEmail.value = loginEmail.value
  document.body.style.overflow = 'hidden'
}
function closeAuth() {
  authView.value = ''
  authBusy.value = false
  document.body.style.overflow = ''
}
function switchAuth(view) {
  authView.value = view
  authError.value = ''
  authNotice.value = ''
  if (view === 'reset' && !resetEmail.value) resetEmail.value = loginEmail.value
}

function startRegCountdown() {
  clearInterval(regTimer)
  regCountdown.value = 60
  regTimer = setInterval(() => {
    regCountdown.value -= 1
    if (regCountdown.value <= 0) { clearInterval(regTimer); regCountdown.value = 0 }
  }, 1000)
}
function startResetCountdown() {
  clearInterval(resetTimer)
  resetCountdown.value = 60
  resetTimer = setInterval(() => {
    resetCountdown.value -= 1
    if (resetCountdown.value <= 0) { clearInterval(resetTimer); resetCountdown.value = 0 }
  }, 1000)
}

async function doLogin() {
  authError.value = ''
  authNotice.value = ''
  if (!EMAIL_RE.test(loginEmail.value)) { authError.value = '请输入有效邮箱'; return }
  if (!loginPass.value) { authError.value = '请输入密码'; return }
  authBusy.value = true
  try {
    await api.login(loginEmail.value.trim(), loginPass.value)
    closeAuth()
    await router.push('/arch-preview')
  } catch (error) {
    authError.value = authMessage(error, '登录失败，请稍后再试')
    if (error?.code === 'PASSWORD_RESET_REQUIRED') {
      authNotice.value = '账号资料已恢复，请先重置密码'
      resetEmail.value = loginEmail.value.trim()
      authView.value = 'reset'
    }
  } finally {
    authBusy.value = false
  }
}

async function sendRegisterCode() {
  authError.value = ''
  authNotice.value = ''
  if (!EMAIL_RE.test(regEmail.value)) { authError.value = '请输入有效邮箱'; return }
  authBusy.value = true
  try {
    await publicPost('/api/verify/send-code', { email: regEmail.value.trim() })
    authNotice.value = '验证码已发送，请查收邮箱（10 分钟内有效）'
    startRegCountdown()
  } catch (error) {
    authError.value = authMessage(error, '验证码发送失败，请稍后再试')
  } finally {
    authBusy.value = false
  }
}

async function doRegister() {
  authError.value = ''
  authNotice.value = ''
  if (!EMAIL_RE.test(regEmail.value)) { authError.value = '请输入有效邮箱'; return }
  if (!/^\d{6}$/.test(regCode.value)) { authError.value = '请输入 6 位邮箱验证码'; return }
  if (regPass.value.length < 8) { authError.value = '密码至少 8 位'; return }
  authBusy.value = true
  try {
    await api.register(
      regEmail.value.trim(),
      regPass.value,
      regName.value || undefined,
      regCode.value,
      regInvite.value.toUpperCase(),
    )
    closeAuth()
    await router.push('/arch-preview')
  } catch (error) {
    authError.value = authMessage(error, '注册失败，请稍后再试')
  } finally {
    authBusy.value = false
  }
}

async function sendResetCode() {
  authError.value = ''
  authNotice.value = ''
  if (!EMAIL_RE.test(resetEmail.value)) { authError.value = '请输入有效邮箱'; return }
  authBusy.value = true
  try {
    const result = await publicPost('/auth/password-reset/request', { email: resetEmail.value.trim() })
    authNotice.value = result?.message || '如果该邮箱已注册，验证码将发送到邮箱'
    startResetCountdown()
  } catch (error) {
    authError.value = authMessage(error, '验证码发送失败，请稍后再试')
  } finally {
    authBusy.value = false
  }
}

async function doPasswordReset() {
  authError.value = ''
  authNotice.value = ''
  if (!EMAIL_RE.test(resetEmail.value)) { authError.value = '请输入有效邮箱'; return }
  if (!/^\d{6}$/.test(resetCode.value)) { authError.value = '请输入 6 位验证码'; return }
  if (resetPass.value.length < 8) { authError.value = '新密码至少 8 位'; return }
  if (resetPass.value !== resetPassConfirm.value) { authError.value = '两次输入的密码不一致'; return }
  authBusy.value = true
  try {
    await publicPost('/auth/password-reset/confirm', {
      email: resetEmail.value.trim(),
      code: resetCode.value,
      password: resetPass.value,
    })
    loginEmail.value = resetEmail.value.trim()
    loginPass.value = ''
    resetCode.value = ''
    resetPass.value = ''
    resetPassConfirm.value = ''
    authView.value = 'login'
    authNotice.value = '密码已重置，请使用新密码登录'
  } catch (error) {
    authError.value = authMessage(error, '密码重置失败，请稍后再试')
  } finally {
    authBusy.value = false
  }
}

async function doLogout() {
  await api.logout()
}

// 主行动按钮：已登录直接进工作台，未登录先完成注册。
function onPrimaryCta(event) {
  if (isLoggedIn.value) return
  event.preventDefault()
  openAuth('register')
}

function onKeydown(e) {
  if (e.key === 'Escape' && authView.value) closeAuth()
}
function onScroll() {
  navScrolled.value = window.scrollY > 40
}

let revealObserver = null

onMounted(async () => {
  isLoggedIn.value = !!api.token
  await checkAuth()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('scroll', onScroll, { passive: true })
  onScroll()
  // Scroll-reveal observer
  revealObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) entry.target.classList.add('visible')
    })
  }, { threshold: 0.1 })
  document.querySelectorAll('.reveal').forEach(el => revealObserver.observe(el))
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('scroll', onScroll)
  revealObserver?.disconnect()
  clearInterval(regTimer)
  clearInterval(resetTimer)
  document.body.style.overflow = ''
})
</script>

<style scoped>
/* 首屏底图是浅色山体，必须压一层足够深的遮罩，白色文字才有对比度。
   深浅主题都保持这个深色首屏，形成明确的"深色首屏 / 主题化下半页"分界。 */
.hero-content{position:relative;z-index:10;min-height:100vh;padding:104px 24px 72px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;overflow:hidden;background:linear-gradient(180deg,rgba(6,8,14,.8) 0%,rgba(6,8,14,.64) 38%,rgba(6,8,14,.88) 100%),radial-gradient(ellipse at 50% 42%,rgba(6,8,14,.34),transparent 64%),url(/hero-bg.png) center/cover no-repeat}
.hero-badge{display:inline-flex;align-items:center;gap:8px;margin:0 0 24px;position:relative;z-index:2}
.hero-title{margin:0;line-height:1}
.hero-title img{display:block;width:min(800px,92vw);max-height:clamp(88px,26vh,300px);object-fit:contain;margin:0 auto}
.hero-copy{width:min(760px,100%);margin-top:22px;position:relative;z-index:2}
.hero-sub{margin:0;color:#fff;font-size:clamp(11px,1.2vw,16px);line-height:1.7;letter-spacing:2px}
.hero-actions{display:flex;justify-content:center;gap:12px;margin-top:24px}
.hero-cta{padding:14px 32px;font-size:16px}
.hero-next{position:absolute;left:50%;bottom:26px;z-index:3;display:flex;flex-direction:column;align-items:center;gap:7px;color:rgba(255,255,255,.62);font-size:10px;letter-spacing:.08em;text-decoration:none;transform:translateX(-50%);transition:color .2s ease,transform .2s ease}
.hero-next i{display:block;width:9px;height:9px;border-right:1px solid currentColor;border-bottom:1px solid currentColor;transform:rotate(45deg);animation:hero-next-bounce 1.8s ease-in-out infinite}
.hero-next:hover{color:#fff;transform:translateX(-50%) translateY(2px)}
@keyframes hero-next-bounce{0%,100%{transform:rotate(45deg) translate(0,0);opacity:.5}50%{transform:rotate(45deg) translate(3px,3px);opacity:1} }
.section { position: relative }
.landing-flow{position:relative;background:linear-gradient(180deg,#0a0c12 0%,#0d111a 48%,#090b10 100%)}
.landing-flow::before{content:'';position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle at 18% 16%,rgba(37,99,235,.12),transparent 30%),radial-gradient(circle at 84% 48%,rgba(201,162,39,.09),transparent 26%);opacity:.8}
.landing-section{position:relative;padding:112px 0;border-top:1px solid rgba(255,255,255,.08)}
.landing-section--muted{background:rgba(255,255,255,.025)}
.section-heading-row{max-width:760px;margin:0 auto 44px;text-align:center}.section-kicker{display:block;margin-bottom:14px;color:#8aa5d9;font-size:11px;font-weight:750;letter-spacing:.16em;text-transform:uppercase}.section-heading-row .section-heading{margin:0}.section-heading-row .section-sub{max-width:600px;margin:16px auto 0;color:rgba(255,255,255,.62)}
.landing-feature-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}.landing-feature{display:flex;gap:16px;min-height:150px;padding:24px;border:1px solid rgba(255,255,255,.1);border-radius:14px;background:rgba(255,255,255,.055);box-shadow:0 18px 50px rgba(0,0,0,.16);transition:transform .25s ease,border-color .25s ease,background .25s ease}.landing-feature:hover{transform:translateY(-4px);border-color:rgba(255,255,255,.22);background:rgba(255,255,255,.08)}.landing-feature-icon{display:grid;place-items:center;flex:0 0 42px;width:42px;height:42px;border-radius:12px}.landing-feature-copy{min-width:0}.landing-feature h3{margin:2px 0 8px;font-size:17px;font-weight:700;color:#fff}.landing-feature p{margin:0;color:rgba(255,255,255,.58);font-size:13px;line-height:1.65}
.landing-platform-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;max-width:920px;margin:0 auto}.landing-platform{display:grid;place-items:center;min-height:54px;border:1px solid rgba(255,255,255,.1);border-radius:10px;background:color-mix(in srgb,var(--chip-color,#2563eb) 12%,transparent);color:rgba(255,255,255,.8);font-size:13px;font-weight:650;transition:transform .2s ease,border-color .2s ease}.landing-platform:hover{transform:translateY(-2px);border-color:color-mix(in srgb,var(--chip-color,#2563eb) 55%,white)}
.landing-workbench-strip{display:flex;align-items:center;justify-content:space-between;gap:40px;padding:34px 38px;border:1px solid rgba(255,255,255,.12);border-radius:16px;background:linear-gradient(120deg,rgba(255,255,255,.08),rgba(255,255,255,.035));box-shadow:0 20px 60px rgba(0,0,0,.18)}.landing-workbench-strip h2,.landing-community-copy h2,.landing-cta-band h2{margin:0;color:#fff;font-size:clamp(24px,3vw,38px);line-height:1.15}.landing-workbench-strip p,.landing-community-copy p,.landing-cta-band p{max-width:620px;margin:12px 0 0;color:rgba(255,255,255,.6);font-size:14px;line-height:1.7}.landing-primary-cta,.landing-secondary-cta{display:inline-flex;align-items:center;gap:12px;flex:0 0 auto;padding:12px 18px;border-radius:9px;font-size:13px;font-weight:750;white-space:nowrap;text-decoration:none;transition:transform .2s ease,background .2s ease,border-color .2s ease}.landing-primary-cta{background:var(--ui-action,var(--accent,#2563eb));color:var(--ui-on-action,#fff)}.landing-secondary-cta{border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#fff}.landing-primary-cta:hover,.landing-secondary-cta:hover{transform:translateY(-2px)}.landing-secondary-cta:hover{border-color:rgba(255,255,255,.36);background:rgba(255,255,255,.1)}
.landing-community{background:rgba(0,0,0,.18)}.landing-community-layout{display:grid;grid-template-columns:minmax(0,1fr) 260px;align-items:center;gap:64px;max-width:900px;margin:0 auto}.landing-community-copy .landing-secondary-cta{margin-top:22px}.landing-qr-frame{display:grid;place-items:center;padding:18px;border:1px solid rgba(255,255,255,.14);border-radius:14px;background:#fff;box-shadow:0 20px 50px rgba(0,0,0,.24)}.landing-qr-frame img{display:block;width:100%;height:auto}.landing-cta{padding-top:72px;padding-bottom:96px}.landing-cta-band{display:flex;align-items:center;justify-content:space-between;gap:40px;padding:44px 48px;border:1px solid color-mix(in srgb,var(--accent,#2563eb) 38%,transparent);border-radius:18px;background:linear-gradient(120deg,color-mix(in srgb,var(--accent,#2563eb) 18%,transparent),rgba(255,255,255,.045));box-shadow:0 24px 70px rgba(0,0,0,.22)}.landing-footer{padding:28px 0;border-top:1px solid rgba(255,255,255,.08);background:#08090d}.landing-footer-inner{display:flex;justify-content:space-between;gap:20px;color:rgba(255,255,255,.42);font-size:12px}
@media(max-width:900px){.landing-feature-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.landing-platform-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.landing-community-layout{grid-template-columns:1fr;max-width:620px}.landing-qr-frame{width:220px;justify-self:center}.landing-workbench-strip,.landing-cta-band{align-items:flex-start;flex-direction:column}}
@media(max-width:600px){.landing-section{padding:76px 0}.landing-feature-grid{grid-template-columns:1fr}.landing-platform-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.landing-workbench-strip,.landing-cta-band{padding:26px}.landing-footer-inner{flex-direction:column}.hero-next{bottom:14px;font-size:9px}}

[data-theme="light"] .landing{background:#f5f7fb;color:#172033}
[data-theme="light"] .landing-flow{background:linear-gradient(180deg,#f8fafc 0%,#eef2f7 52%,#f8fafc 100%)}
[data-theme="light"] .landing-section{border-top-color:rgba(15,23,42,.08)}
[data-theme="light"] .landing-section--muted{background:rgba(15,23,42,.025)}
[data-theme="light"] .section-kicker{color:#3568bf}
[data-theme="light"] .section-heading-row .section-sub{color:#637083}
[data-theme="light"] .landing-feature{border-color:rgba(15,23,42,.1);background:rgba(255,255,255,.72);box-shadow:0 18px 50px rgba(15,23,42,.08)}
[data-theme="light"] .landing-feature:hover{border-color:rgba(37,99,235,.28);background:#fff}
[data-theme="light"] .landing-feature h3{color:#172033}
[data-theme="light"] .landing-feature p{color:#637083}
[data-theme="light"] .landing-platform{border-color:rgba(15,23,42,.1);color:#334155}
[data-theme="light"] .landing-workbench-strip{border-color:rgba(15,23,42,.1);background:rgba(255,255,255,.72);box-shadow:0 20px 60px rgba(15,23,42,.08)}
[data-theme="light"] .landing-workbench-strip h2,[data-theme="light"] .landing-community-copy h2,[data-theme="light"] .landing-cta-band h2{color:#172033}
[data-theme="light"] .landing-workbench-strip p,[data-theme="light"] .landing-community-copy p,[data-theme="light"] .landing-cta-band p{color:#637083}
[data-theme="light"] .landing-secondary-cta{border-color:rgba(15,23,42,.15);background:#fff;color:#172033}
[data-theme="light"] .landing-community{background:rgba(15,23,42,.025)}
[data-theme="light"] .landing-qr-frame{border-color:rgba(15,23,42,.12);box-shadow:0 20px 50px rgba(15,23,42,.12)}
[data-theme="light"] .landing-cta-band{border-color:color-mix(in srgb,var(--accent,#2563eb) 32%,transparent);background:linear-gradient(120deg,color-mix(in srgb,var(--accent,#2563eb) 10%,#fff),rgba(255,255,255,.72));box-shadow:0 24px 70px rgba(15,23,42,.1)}
[data-theme="light"] .landing-footer{border-top-color:rgba(15,23,42,.08);background:#f5f7fb}
[data-theme="light"] .landing-footer-inner{color:#718096}
/* ── 深色首屏在浅色主题下保持浅色文字（导航与 Hero 都压在深色底图上） ── */
:global([data-theme="light"]) .landing .hero-sub{color:#f8fafc!important}
:global([data-theme="light"]) .landing .hero-badge .text{color:rgba(255,255,255,.78)!important}
:global([data-theme="light"]) .landing .hero-cta{background:var(--ui-action,#2563eb)!important;color:var(--ui-on-action,#fff)!important}
:global([data-theme="light"]) .landing .landing-primary-cta{background:var(--ui-action,#2563eb)!important;color:var(--ui-on-action,#fff)!important}
/* 首屏在两种主题下都是深色遮罩，因此不再单独覆盖底图（否则浅色主题会失去遮罩导致白字不可读）。 */

/* ── 导航：未滚动时压在深色底图上用浅色字，滚动后切成可读条 ── */
.landing .nav-link{color:rgba(255,255,255,.78)}
.landing .nav-link:hover{color:#fff;background:rgba(255,255,255,.08)}
.nav-scrolled{background:rgba(8,10,16,.72);-webkit-backdrop-filter:blur(16px) saturate(1.2);backdrop-filter:blur(16px) saturate(1.2);border-bottom:1px solid rgba(255,255,255,.08)}
/* 浅色主题下导航是白色悬浮玻璃条（见 style.css [data-theme=light] .nav-inner），
   文字必须用深色，否则白字压白条不可读 */
[data-theme="light"] .landing .nav:not(.nav-scrolled) .nav-link{color:#334155}
[data-theme="light"] .landing .nav:not(.nav-scrolled) .nav-link:hover{color:#0f172a;background:rgba(15,23,42,.06)}
[data-theme="light"] .landing .nav:not(.nav-scrolled) .nav-text-btn{color:#334155}
[data-theme="light"] .landing .nav:not(.nav-scrolled) .nav-text-btn:hover{color:#0f172a}
[data-theme="light"] .landing .nav:not(.nav-scrolled) .nav-user{color:#475569}
[data-theme="light"] .nav-scrolled{background:rgba(255,255,255,.9);border-bottom-color:rgba(15,23,42,.08)}
[data-theme="light"] .landing .nav-scrolled .nav-link{color:#475569}
[data-theme="light"] .landing .nav-scrolled .nav-link:hover{color:#172033;background:rgba(15,23,42,.05)}
[data-theme="light"] .landing .nav-scrolled .nav-text-btn{color:#475569}
[data-theme="light"] .landing .nav-scrolled .nav-text-btn:hover{color:#172033}
[data-theme="light"] .landing .nav-scrolled .nav-user{color:#64748b}

/* ── 导航右侧账号区 ── */
.nav-right{display:flex;align-items:center;gap:10px}
.nav-user{max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:rgba(255,255,255,.72);font-size:13px;font-weight:600}
.nav-text-btn{appearance:none;border:0;background:none;padding:8px 6px;color:rgba(255,255,255,.78);font:inherit;font-size:13px;font-weight:600;cursor:pointer;transition:color .2s ease}
.nav-text-btn:hover{color:#fff}
.landing-auth-primary{display:inline-flex;align-items:center;padding:10px 20px;border:0;border-radius:9999px;background:var(--ui-action,#2563eb);color:var(--ui-on-action,#fff);font:inherit;font-size:13px;font-weight:700;white-space:nowrap;text-decoration:none;cursor:pointer;transition:transform .2s ease,filter .2s ease}
.landing-auth-primary:hover{transform:translateY(-1px);filter:brightness(1.07)}

/* ── 登录 / 注册 / 找回密码弹窗 ── */
.landing-auth-overlay{position:fixed;inset:0;z-index:400;display:grid;place-items:center;padding:20px;background:rgba(4,6,12,.64);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);animation:landingAuthFade .22s ease}
@keyframes landingAuthFade{from{opacity:0}to{opacity:1}}
.landing-auth-panel{width:min(400px,100%);max-height:calc(100vh - 40px);overflow-y:auto;padding:26px 26px 22px;border:1px solid rgba(255,255,255,.12);border-radius:16px;background:#0f131c;box-shadow:0 28px 70px rgba(0,0,0,.5);animation:landingAuthRise .26s cubic-bezier(.2,.82,.2,1)}
@keyframes landingAuthRise{from{transform:translateY(14px);opacity:0}to{transform:translateY(0);opacity:1}}
.landing-auth-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}
.landing-auth-head h2{margin:0;color:#fff;font-size:19px;font-weight:750;letter-spacing:.01em}
.landing-auth-head p{margin:7px 0 0;color:rgba(255,255,255,.55);font-size:12px;line-height:1.6}
.landing-auth-close{flex:0 0 auto;width:30px;height:30px;border:1px solid rgba(255,255,255,.14);border-radius:9px;background:rgba(255,255,255,.05);color:rgba(255,255,255,.7);font-size:13px;line-height:1;cursor:pointer;transition:background .2s ease,color .2s ease}
.landing-auth-close:hover{background:rgba(255,255,255,.12);color:#fff}
.landing-auth-body{display:flex;flex-direction:column;gap:11px;margin-top:18px}
.landing-auth-field{width:100%;height:44px;padding:0 14px;border:1px solid rgba(255,255,255,.13);border-radius:10px;background:rgba(255,255,255,.05);color:#fff;font:inherit;font-size:13px;outline:none;transition:border-color .2s ease,background .2s ease}
.landing-auth-field::placeholder{color:rgba(255,255,255,.38)}
.landing-auth-field:focus{border-color:var(--ui-action,#2563eb);background:rgba(255,255,255,.075)}
.landing-auth-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px}
.landing-auth-code{min-width:108px;height:44px;padding:0 14px;border:1px solid rgba(255,255,255,.14);border-radius:10px;background:rgba(255,255,255,.05);color:#fff;font:inherit;font-size:12px;font-weight:650;white-space:nowrap;cursor:pointer;transition:background .2s ease}
.landing-auth-code:hover:not(:disabled){background:rgba(255,255,255,.11)}
.landing-auth-code:disabled{opacity:.45;cursor:not-allowed}
.landing-auth-inline-link{align-self:flex-end;margin-top:-4px;appearance:none;border:0;background:none;padding:0;color:rgba(255,255,255,.5);font:inherit;font-size:12px;cursor:pointer}
.landing-auth-inline-link:hover{color:#8aa5d9;text-decoration:underline}
.landing-auth-submit{width:100%;height:46px;border:0;border-radius:10px;background:var(--ui-action,#2563eb);color:var(--ui-on-action,#fff);font:inherit;font-size:14px;font-weight:700;cursor:pointer;transition:filter .2s ease,transform .2s ease}
.landing-auth-submit:hover:not(:disabled){filter:brightness(1.07);transform:translateY(-1px)}
.landing-auth-submit:disabled{opacity:.6;cursor:not-allowed;transform:none}
.landing-auth-note{padding:9px 11px;border-radius:9px;font-size:12px;line-height:1.5}
.landing-auth-note--ok{color:#9fe6ba;background:rgba(34,197,94,.12);border:1px solid rgba(34,197,94,.2)}
.landing-auth-note--err{color:#ffc5bc;background:rgba(239,68,68,.12);border:1px solid rgba(239,68,68,.2)}
.landing-auth-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:4px;color:rgba(255,255,255,.5);font-size:12px}
.landing-auth-link{appearance:none;border:0;background:none;padding:0;color:#8aa5d9;font:inherit;font-size:12px;font-weight:650;cursor:pointer}
.landing-auth-link:hover{text-decoration:underline}

[data-theme="light"] .landing-auth-overlay{background:rgba(15,23,42,.34)}
[data-theme="light"] .landing-auth-panel{border-color:rgba(15,23,42,.1);background:#fff;box-shadow:0 28px 70px rgba(15,23,42,.18)}
[data-theme="light"] .landing-auth-head h2{color:#172033}
[data-theme="light"] .landing-auth-head p{color:#637083}
[data-theme="light"] .landing-auth-close{border-color:rgba(15,23,42,.12);background:rgba(15,23,42,.04);color:#475569}
[data-theme="light"] .landing-auth-close:hover{background:rgba(15,23,42,.09);color:#172033}
[data-theme="light"] .landing-auth-field{border-color:rgba(15,23,42,.14);background:#f8fafc;color:#172033}
[data-theme="light"] .landing-auth-field::placeholder{color:#94a3b8}
[data-theme="light"] .landing-auth-field:focus{border-color:var(--ui-action,#2563eb);background:#fff}
[data-theme="light"] .landing-auth-code{border-color:rgba(15,23,42,.14);background:#f8fafc;color:#172033}
[data-theme="light"] .landing-auth-code:hover:not(:disabled){background:#eef2f7}
[data-theme="light"] .landing-auth-inline-link{color:#64748b}
[data-theme="light"] .landing-auth-inline-link:hover{color:#2563eb}
[data-theme="light"] .landing-auth-note--ok{color:#166534}
[data-theme="light"] .landing-auth-note--err{color:#b91c1c}
[data-theme="light"] .landing-auth-foot{color:#64748b}
[data-theme="light"] .landing-auth-link{color:#2563eb}
@media(max-width:600px){.landing-auth-panel{padding:22px 20px 20px}.nav-right{gap:6px}.nav-user{display:none}.landing-auth-primary{padding:9px 15px;font-size:12px}}


/* 品牌区：横向 lockup（Vel 字标 + 哇浪）。深底用反白版，浅底用品牌蓝版，不做圆形底 */
.nav-logo { background: transparent !important; box-shadow: none !important; width: auto !important; height: 44px !important; border-radius: 0 !important; padding: 0 !important; }
.nav-logo:hover { transform: none !important; }
.nav-logo .nav-lockup { display: block; width: auto; height: 36px; transition: opacity .2s ease; }
.nav-logo .nav-lockup--ink { display: none; }
.nav-logo:hover .nav-lockup { opacity: .86; }
[data-theme="light"] .nav-logo { margin-left: 10px; }
[data-theme="light"] .nav-logo .nav-lockup--ink { display: block; }
[data-theme="light"] .nav-logo .nav-lockup--paper { display: none; }
@media (prefers-color-scheme: light) {
  html:not([data-theme="dark"]) .nav-logo .nav-lockup--ink { display: block; }
  html:not([data-theme="dark"]) .nav-logo .nav-lockup--paper { display: none; }
}
@media (max-width: 600px) {
  .nav-logo { height: 34px !important; }
  .nav-logo .nav-lockup { height: 24px; }
  .nav-link { white-space: nowrap; }
}
@media (max-width: 480px) {
  .nav-center { display: none; }
}


/* ── Smooth scroll ── */
html {
  scroll-behavior: smooth;
}

</style>
























