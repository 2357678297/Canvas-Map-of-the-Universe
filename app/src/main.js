import { createApp, nextTick } from 'vue'
import App from './App.vue'
import router from './router'
import './style.css'
import './styles/ui-action-foregrounds.css'
import { currentTheme, initTheme } from './utils/themeManager.js'
import { loadPublishedUiTheme, startPublishedUiThemeSync } from './utils/uiThemeClient.js'
import { isDesktopStudio } from './utils/desktopStudio.js'

initTheme()
const previewTheme = new URLSearchParams(window.location.search).get('theme')
if (previewTheme === 'light' || previewTheme === 'dark') {
  currentTheme.value = previewTheme
  document.documentElement.setAttribute('data-theme', previewTheme)
}
const app = createApp(App)
app.use(router)

function finishBoot() {
  const loader = document.getElementById('app-loading')
  if (!loader) return
  loader.setAttribute('aria-busy', 'false')
  loader.classList.add('is-leaving')
  window.setTimeout(() => loader.remove(), 240)
}

function showBootError(error) {
  console.error('Walangx app startup failed:', error)
  const loader = document.getElementById('app-loading')
  const title = document.getElementById('app-loading-title')
  const hint = loader?.querySelector('.app-loading__copy p')
  if (!loader) return
  loader.classList.add('is-error')
  if (title) title.textContent = '工作台启动失败'
  if (hint) hint.textContent = '请刷新页面重试'
  loader?.setAttribute('aria-busy', 'false')
  loader?.querySelector('.app-loading__state')?.replaceChildren(document.createTextNode('需要重试'))
  loader?.querySelector('.app-loading__spinner')?.remove()
  loader?.querySelector('.app-loading__progress span')?.classList.add('is-stalled')
  const retry = loader?.querySelector('.app-loading__retry')
  if (retry) {
    retry.hidden = false
    retry.addEventListener('click', () => window.location.reload(), { once: true })
  }
}

Promise.race([
  isDesktopStudio ? Promise.resolve(false) : loadPublishedUiTheme(),
  new Promise(resolve => window.setTimeout(resolve, 5_000, false)),
]).then(() => router.isReady())
  .then(() => {
    app.mount('#app')
    if (!isDesktopStudio) startPublishedUiThemeSync()
    return nextTick()
  })
  .then(() => new Promise(resolve => requestAnimationFrame(resolve)))
  .then(finishBoot)
  .catch(showBootError)
