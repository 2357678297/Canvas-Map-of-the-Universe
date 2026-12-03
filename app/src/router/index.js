import { createRouter, createWebHistory } from 'vue-router'
import { authenticatedFetch, hasStoredSession } from '../utils/authSession.js'
import { captureFirstTouchReferral } from '../utils/referralAttribution.js'

const workbenchRoute = { path: '/arch-preview', name: 'arch-preview', component: () => import('../views/ArchPreview.vue') }
const routes = import.meta.env.VITE_DESKTOP ? [
  workbenchRoute,
  { path: '/:pathMatch(.*)*', redirect: '/arch-preview' },
] : [
  { path: '/', name: 'landing', component: () => import('../views/LandingView.vue') },
  workbenchRoute,
  { path: '/connect', name: 'desktop-connect', component: () => import('../views/DesktopConnectView.vue') },
  { path: '/studio', redirect: '/arch-preview' },
  { path: '/ai-edit', redirect: '/arch-preview' },
  { path: '/prompts', name: 'prompts', component: () => import('../views/PromptLibraryView.vue') },
  { path: '/admin/resources', redirect: '/admin/resources/suppliers' },
  { path: '/admin/resources/:workspace(suppliers|functions)', name: 'admin-resources', component: () => import('../views/AdminView.vue') },
  { path: '/admin/resources/:legacyWorkspace(protocols|models|routes|pricing|arch)', redirect: '/admin/resources/suppliers' },
  { path: '/admin', name: 'admin', component: () => import('../views/AdminView.vue') },
  { path: '/affiliate', name: 'affiliate', component: () => import('../views/AffiliateView.vue') },
  { path: '/payment/:orderId', name: 'payment', component: () => import('../views/PaymentView.vue') },
  { path: '/trace', name: 'trace', component: () => import('../views/TraceView.vue') },
  /** 套餐充值页预览（用户货架）；正式接入 Dock 前可单独打开 */
  { path: '/recharge-preview', name: 'recharge-preview', component: () => import('../views/RechargePreviewView.vue') },
  { path: '/:pathMatch(.*)*', redirect: '/' }
]

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 })
})

// 后台管理权限守卫
let _adminChecked = false
let _isAdmin = false

router.beforeEach(async (to, from, next) => {
  if (to.query?.ref) captureFirstTouchReferral(to.query.ref)
  if (to.path === '/affiliate' || to.name === 'payment') return hasStoredSession() ? next() : next('/arch-preview')
  if (!to.path.startsWith('/admin')) return next()

  // 已缓存结果直接放行
  if (_adminChecked) return _isAdmin ? next() : next('/arch-preview')

  if (!hasStoredSession()) return next('/arch-preview')

  try {
    const r = await authenticatedFetch('/auth/me', {
      headers: { 'Content-Type': 'application/json' },
    })
    if (!r.ok) return next('/arch-preview')
    const user = await r.json()
    _adminChecked = true
    _isAdmin = user.roles?.includes('admin')
    return _isAdmin ? next() : next('/arch-preview')
  } catch {
    return next('/arch-preview')
  }
})

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (['preview_token', 'token', 'refreshToken'].includes(event.key)) {
      _adminChecked = false
      _isAdmin = false
    }
  })
}

export default router
