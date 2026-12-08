<template>
  <header class="product-nav">
    <div class="product-nav-inner">
      <router-link to="/arch-preview" class="product-brand" aria-label="返回工作台">
        <img class="brand-mark brand-mark--ink" src="/lockup.png" alt="" width="338" height="108" />
        <img class="brand-mark brand-mark--paper" src="/lockup-white.png" alt="" width="338" height="108" />
        <span class="product-brand-copy">
          <strong>walangx.cn</strong>
          <small>{{ route.path === '/affiliate' ? '代理工作台' : 'AI 创作工作台' }}</small>
        </span>
      </router-link>

      <nav class="product-sections" aria-label="主要导航">
        <router-link to="/" class="product-section">首页</router-link>
        <router-link to="/arch-preview" class="product-section">工作台</router-link>
        <router-link v-if="isAffiliate" to="/affiliate" class="product-section">代理中心</router-link>
      </nav>

      <div class="product-actions">
        <button
          type="button"
          class="product-icon-button"
          :class="{ 'has-notice': hasUnreadAnnouncement }"
          :title="announcement?.text ? '查看公告' : '暂无公告'"
          aria-label="查看公告"
          @click="toggleAnnouncement"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
        </button>

        <button type="button" class="product-icon-button" :title="isDark ? '浅色模式' : '深色模式'" aria-label="切换主题" @click="toggleTheme">
          <svg v-if="isDark" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" /></svg>
          <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z" /></svg>
        </button>

        <template v-if="isLoggedIn">
          <div class="product-credit" @mouseenter="openRecent" @mouseleave="scheduleRecentClose" @focusin="openRecent" @focusout="scheduleRecentClose">
            <button type="button" class="product-credit-button" aria-label="查看积分明细" @click="openDetail">
              <span aria-hidden="true">✦</span>
              <strong>{{ user?.credits ?? 0 }}</strong>
              <small>积分</small>
            </button>
            <transition name="product-drop">
              <div v-if="showDropdown" class="product-credit-popover">
                <div class="product-popover-title">最近积分记录</div>
                <div v-if="!recentList.length" class="product-popover-empty">暂无扣分记录</div>
                <div v-for="tx in recentList" :key="tx.id" class="product-popover-row">
                  <span>{{ mapModelName(tx.description || tx.type, modelCatalog) }}</span>
                  <strong :class="tx.amount < 0 ? 'is-consume' : 'is-recharge'">{{ tx.amount < 0 ? '-' + Math.abs(tx.amount) : '+' + tx.amount }}</strong>
                </div>
                <button type="button" class="product-popover-more" @click="openDetail">查看全部明细</button>
              </div>
            </transition>
          </div>

          <div class="product-account">
            <span class="product-avatar">{{ accountInitial }}</span>
            <span class="product-account-copy">
              <strong>{{ user?.name || user?.email }}</strong>
              <small>{{ route.path === '/affiliate' ? '代理账号' : '已登录' }}</small>
            </span>
          </div>
          <button type="button" class="product-icon-button" title="退出登录" aria-label="退出登录" @click="handleLogout">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 17l5-5-5-5M15 12H3M15 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /></svg>
          </button>
        </template>
        <router-link v-else to="/arch-preview" class="product-login">登录</router-link>
      </div>
    </div>
  </header>

  <nav class="product-mobile-nav" aria-label="移动端导航">
    <router-link to="/" class="product-mobile-link">首页</router-link>
    <router-link to="/arch-preview" class="product-mobile-link">工作台</router-link>
    <router-link v-if="isAffiliate" to="/affiliate" class="product-mobile-link">代理中心</router-link>
  </nav>

  <teleport to="body">
    <transition name="product-dialog">
      <div v-if="showAnnouncement && announcement?.text" class="product-overlay" @click.self="showAnnouncement = false">
        <section class="product-dialog" role="dialog" aria-modal="true" aria-labelledby="announcement-title">
          <header>
            <div><small>系统消息</small><h3 id="announcement-title">公告</h3></div>
            <button type="button" aria-label="关闭公告" @click="showAnnouncement = false">×</button>
          </header>
          <div class="product-announcement" :style="{ textAlign: announcement.align || 'left', maxHeight: announcement.height || 'none' }" v-html="sanitizedHtml"></div>
          <div v-if="checkinMsg" class="product-checkin">{{ checkinMsg }}</div>
          <button type="button" class="product-dialog-primary" @click="showAnnouncement = false">知道了</button>
        </section>
      </div>
    </transition>

    <transition name="product-dialog">
      <div v-if="showDetail" class="product-overlay" @click.self="showDetail = false">
        <section class="product-dialog product-credit-detail" role="dialog" aria-modal="true" aria-labelledby="credits-title">
          <header>
            <div><small>当前余额 {{ user?.credits ?? 0 }}</small><h3 id="credits-title">积分明细</h3></div>
            <button type="button" aria-label="关闭积分明细" @click="showDetail = false">×</button>
          </header>
          <div v-if="detailLoading" class="product-detail-state">加载中...</div>
          <div v-else-if="detailError" class="product-detail-state is-error">{{ detailError }}</div>
          <div v-else class="product-detail-list">
            <div v-for="tx in detailList" :key="tx.id" class="product-detail-row">
              <div><strong>{{ mapModelName(tx.description || tx.type, modelCatalog) }}</strong><small>{{ formatTime(tx.created_at) }}</small></div>
              <b :class="tx.amount < 0 ? 'is-consume' : 'is-recharge'">{{ tx.amount < 0 ? '-' + Math.abs(tx.amount) : '+' + tx.amount }}</b>
            </div>
            <div v-if="!detailList.length" class="product-detail-state">暂无交易记录</div>
          </div>
        </section>
      </div>
    </transition>
  </teleport>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useApi } from '../composables/useApi'
import { mapModelName } from '../utils/model-names'
import { currentTheme, toggleTheme as toggleThemeManager, setThemeUserId, applyServerPreferences, clearThemeUserId } from '../utils/themeManager'

const route = useRoute()
const router = useRouter()
const { api, user, isLoggedIn, checkAuth } = useApi()
const isDark = ref(true)
const announcement = ref(null)
const showAnnouncement = ref(false)
const hasUnreadAnnouncement = ref(false)
const checkinMsg = ref('')
const showDropdown = ref(false)
const recentList = ref([])
const modelCatalog = ref([])
const showDetail = ref(false)
const detailList = ref([])
const detailLoading = ref(false)
const detailError = ref('')
let creditCloseTimer = null

const accountInitial = computed(() => String(user.value?.name || user.value?.email || 'W').trim().slice(0, 1).toUpperCase())
const isAffiliate = computed(() => user.value?.roles?.includes('affiliate'))
const sanitizedHtml = computed(() => String(announcement.value?.text || '')
  .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace(/on\w+="[^"]*"/gi, '')
  .replace(/on\w+='[^']*'/gi, '')
  .replace(/javascript:/gi, ''))

watch(currentTheme, (v) => { isDark.value = v === 'dark' })

watch(user, (u) => {
  if (u) {
    setThemeUserId(u.id)
    applyServerPreferences(u.preferences, u.id)
  }
}, { immediate: true })

function toggleTheme() {
  toggleThemeManager()
}

async function fetchAnnouncement() {
  try {
    const response = await api.request('GET', '/api/announcement')
    if (!response.announcement?.text) return
    announcement.value = response.announcement
    hasUnreadAnnouncement.value = localStorage.getItem('announcement-last-read') !== response.announcement.updatedAt
  } catch {}
}

async function toggleAnnouncement() {
  if (!announcement.value?.text) return
  showAnnouncement.value = !showAnnouncement.value
  if (announcement.value.updatedAt) {
    localStorage.setItem('announcement-last-read', announcement.value.updatedAt)
    hasUnreadAnnouncement.value = false
  }
  if (!showAnnouncement.value || !isLoggedIn.value) return
  try {
    const result = await api.request('POST', '/api/user/checkin')
    if (result.awarded) {
      checkinMsg.value = `签到成功，积分 +${result.awarded}`
      window.dispatchEvent(new CustomEvent('app-credits-updated'))
    }
  } catch {}
}

async function loadRecent() {
  try {
    const response = await api.request('GET', '/api/credits')
    recentList.value = (response.recentTransactions || []).filter(item => item.amount < 0).slice(0, 5)
  } catch {
    recentList.value = []
  }
}

async function loadModelCatalog() {
  try {
    const response = await api.request('GET', '/api/models')
    modelCatalog.value = response.models || []
  } catch {
    modelCatalog.value = []
  }
}

function openRecent() {
  window.clearTimeout(creditCloseTimer)
  showDropdown.value = true
  loadRecent()
}

function scheduleRecentClose() {
  window.clearTimeout(creditCloseTimer)
  creditCloseTimer = window.setTimeout(() => { showDropdown.value = false }, 180)
}

async function openDetail() {
  showDropdown.value = false
  showDetail.value = true
  detailLoading.value = true
  detailError.value = ''
  try {
    const response = await api.request('GET', '/api/credits')
    detailList.value = response.recentTransactions || []
  } catch (error) {
    detailError.value = error?.message || '加载失败'
  } finally {
    detailLoading.value = false
  }
}

function formatTime(value) {
  if (!value) return ''
  const date = new Date(value)
  return `${date.toLocaleDateString('zh-CN')} ${date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
}

async function refreshRecent() {
  if (showDropdown.value) await loadRecent()
}

async function handleLogout() {
  clearThemeUserId()
  await api.logout()
  user.value = null
  isLoggedIn.value = false
  router.push('/')
}

onMounted(() => {
  checkAuth()
  fetchAnnouncement()
  loadModelCatalog()
  window.addEventListener('app-credits-updated', refreshRecent)
})

onUnmounted(() => {
  window.clearTimeout(creditCloseTimer)
  window.removeEventListener('app-credits-updated', refreshRecent)
})
</script>

<style scoped>
.product-nav{position:fixed;inset:0 0 auto;z-index:80;height:56px;border-bottom:1px solid rgba(255,255,255,.08);background:rgba(10,11,14,.9);backdrop-filter:blur(18px) saturate(130%);-webkit-backdrop-filter:blur(18px) saturate(130%);color:#f4f6fa}.product-nav-inner{width:100%;height:100%;padding:0 22px;display:grid;grid-template-columns:minmax(190px,1fr) auto minmax(280px,1fr);align-items:center;gap:20px}.product-brand{min-width:0;display:flex;align-items:center;gap:10px;color:inherit}.product-brand img{width:34px;height:34px;object-fit:contain;border-radius:6px}.product-brand-copy{display:flex;min-width:0;flex-direction:column;line-height:1.15}.product-brand-copy strong{font-size:12px;font-weight:700}.product-brand-copy small{margin-top:3px;color:rgba(244,246,250,.43);font-size:9px;letter-spacing:.7px}.product-sections{display:flex;align-items:center;gap:2px;height:36px;padding:3px;border:1px solid rgba(255,255,255,.08);border-radius:8px;background:rgba(255,255,255,.035)}.product-section{height:28px;padding:0 14px;display:flex;align-items:center;border-radius:6px;color:rgba(244,246,250,.56);font-size:12px;font-weight:600;white-space:nowrap;transition:background .16s ease,color .16s ease}.product-section:hover{color:#fff;background:rgba(255,255,255,.06)}.product-section.router-link-exact-active{color:#fff;background:#173fa5}.product-actions{min-width:0;display:flex;align-items:center;justify-content:flex-end;gap:8px}.product-icon-button{position:relative;width:32px;height:32px;display:grid;place-items:center;border:1px solid rgba(255,255,255,.09);border-radius:7px;background:rgba(255,255,255,.035);color:rgba(244,246,250,.66);transition:background .16s ease,border-color .16s ease,color .16s ease,transform .12s ease}.product-icon-button:hover{border-color:rgba(78,123,238,.5);background:rgba(0,47,167,.18);color:#fff}.product-icon-button:active{transform:translateY(1px)}.product-icon-button svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.product-icon-button.has-notice::after{content:'';position:absolute;top:5px;right:5px;width:5px;height:5px;border:1px solid #11141a;border-radius:50%;background:#ff5c63}.product-credit{position:relative}.product-credit::after{content:'';position:absolute;top:100%;right:0;width:280px;height:10px}.product-credit-button{height:32px;padding:0 10px;display:flex;align-items:center;gap:5px;border:1px solid rgba(241,196,55,.24);border-radius:7px;background:rgba(241,196,55,.08);color:#f2ca51;font-size:11px;white-space:nowrap}.product-credit-button strong{font-size:12px;font-variant-numeric:tabular-nums}.product-credit-button small{color:rgba(242,202,81,.62);font-size:9px}.product-account{min-width:0;max-width:170px;height:34px;padding-left:4px;display:flex;align-items:center;gap:8px}.product-avatar{width:28px;height:28px;display:grid;place-items:center;flex:0 0 auto;border-radius:7px;background:#153b9a;color:#fff;font-size:11px;font-weight:800}.product-account-copy{min-width:0;display:flex;flex-direction:column;line-height:1.2}.product-account-copy strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px}.product-account-copy small{margin-top:2px;color:rgba(244,246,250,.4);font-size:9px}.product-login{height:32px;padding:0 14px;display:flex;align-items:center;border-radius:7px;background:#174bcf;color:#fff;font-size:12px;font-weight:700}.product-credit-popover{position:absolute;top:calc(100% + 9px);right:0;z-index:90;width:280px;overflow:hidden;border:1px solid rgba(255,255,255,.1);border-radius:8px;background:#15171c;box-shadow:0 18px 46px rgba(0,0,0,.42)}.product-popover-title{padding:12px 14px 9px;color:rgba(255,255,255,.44);font-size:10px}.product-popover-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 14px;font-size:11px}.product-popover-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:rgba(255,255,255,.68)}.product-popover-row strong,.product-detail-row>b{font-variant-numeric:tabular-nums}.is-consume{color:#ff8585}.is-recharge{color:#55d49c}.product-popover-empty,.product-detail-state{padding:24px;text-align:center;color:rgba(255,255,255,.36);font-size:11px}.product-popover-more{width:100%;padding:10px;border-top:1px solid rgba(255,255,255,.07);color:#8caaff;font-size:11px;text-align:center}.product-popover-more:hover{background:rgba(0,47,167,.14)}.product-mobile-nav{display:none}.product-overlay{position:fixed;inset:0;z-index:2000;display:grid;place-items:center;padding:20px;background:rgba(4,5,8,.72);backdrop-filter:blur(10px)}.product-dialog{width:min(500px,100%);max-height:min(680px,84vh);overflow:hidden;border:1px solid rgba(255,255,255,.11);border-radius:10px;background:#14161b;color:#f4f6fa;box-shadow:0 24px 80px rgba(0,0,0,.56)}.product-dialog>header{height:66px;padding:0 20px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid rgba(255,255,255,.08)}.product-dialog>header small{display:block;color:rgba(255,255,255,.4);font-size:9px}.product-dialog>header h3{margin-top:2px;font-size:17px}.product-dialog>header button{width:30px;height:30px;border-radius:6px;background:rgba(255,255,255,.06);color:rgba(255,255,255,.65);font-size:18px}.product-announcement{padding:22px;overflow:auto;color:rgba(255,255,255,.72);font-size:13px;line-height:1.8}.product-checkin{margin:0 22px 16px;padding:10px;border:1px solid rgba(80,210,150,.25);border-radius:7px;background:rgba(80,210,150,.08);color:#86dfb5;font-size:12px;text-align:center}.product-dialog-primary{width:calc(100% - 44px);height:40px;margin:0 22px 22px;border-radius:7px;background:#174bcf;color:#fff;font-size:12px;font-weight:700}.product-credit-detail{display:flex;flex-direction:column}.product-detail-list{overflow:auto}.product-detail-row{padding:11px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:1px solid rgba(255,255,255,.065)}.product-detail-row div{min-width:0}.product-detail-row strong,.product-detail-row small{display:block}.product-detail-row strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px}.product-detail-row small{margin-top:3px;color:rgba(255,255,255,.35);font-size:9px}.product-detail-row>b{font-size:12px}.product-detail-state.is-error{color:#ff9797}.product-drop-enter-active,.product-drop-leave-active{transition:opacity .14s ease,transform .14s ease}.product-drop-enter-from,.product-drop-leave-to{opacity:0;transform:translateY(-4px)}.product-dialog-enter-active,.product-dialog-leave-active{transition:opacity .16s ease}.product-dialog-enter-from,.product-dialog-leave-to{opacity:0}

:global([data-theme="light"]) .product-nav{border-color:rgba(15,23,42,.1);background:rgba(248,249,251,.93);color:#172033}:global([data-theme="light"]) .product-brand-copy small,:global([data-theme="light"]) .product-account-copy small{color:rgba(23,32,51,.48)}:global([data-theme="light"]) .product-sections{border-color:rgba(15,23,42,.09);background:rgba(15,23,42,.035)}:global([data-theme="light"]) .product-section{color:rgba(23,32,51,.58)}:global([data-theme="light"]) .product-section:hover{color:#172033;background:rgba(15,23,42,.05)}:global([data-theme="light"]) .product-section.router-link-exact-active{color:#fff;background:#174bcf}:global([data-theme="light"]) .product-icon-button{border-color:rgba(15,23,42,.09);background:rgba(15,23,42,.035);color:rgba(23,32,51,.65)}:global([data-theme="light"]) .product-account-copy strong{color:#172033}

@media(max-width:900px){.product-nav-inner{grid-template-columns:1fr auto;padding:0 14px}.product-sections{display:none}.product-account-copy{display:none}.product-account{width:32px}.product-brand-copy small{display:none}.product-mobile-nav{position:fixed;inset:auto 0 0;z-index:90;height:58px;padding:6px max(12px,env(safe-area-inset-left)) calc(6px + env(safe-area-inset-bottom));display:grid;grid-template-columns:repeat(3,1fr);gap:4px;border-top:1px solid rgba(255,255,255,.09);background:rgba(10,11,14,.94);backdrop-filter:blur(18px)}.product-mobile-link{display:grid;place-items:center;border-radius:7px;color:rgba(255,255,255,.45);font-size:11px;font-weight:600}.product-mobile-link.router-link-exact-active{background:rgba(0,47,167,.24);color:#fff}:global([data-theme="light"]) .product-mobile-nav{border-color:rgba(15,23,42,.1);background:rgba(248,249,251,.95)}:global([data-theme="light"]) .product-mobile-link{color:rgba(23,32,51,.48)}:global([data-theme="light"]) .product-mobile-link.router-link-exact-active{background:#174bcf;color:#fff}}
@media(max-width:520px){.product-nav-inner{padding:0 10px}.product-brand-copy{display:none}.product-actions{gap:5px}.product-credit-button small{display:none}.product-credit-button{padding:0 8px}.product-account{display:none}.product-icon-button{width:30px}.product-credit-popover{right:-44px;width:min(280px,calc(100vw - 20px))}}
@media(prefers-reduced-motion:reduce){.product-section,.product-icon-button,.product-drop-enter-active,.product-drop-leave-active,.product-dialog-enter-active,.product-dialog-leave-active{transition:none!important}}
</style>
