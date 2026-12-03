import { app, BrowserWindow, ipcMain, Menu, protocol, safeStorage, session, shell } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStudioHandler, isStudioUrl, ONBOARDING_URL, STUDIO_SCHEME, WORKBENCH_URL } from './host.mjs'
import { createDesktopUsage } from './usage.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
const runtimeDir = join(root, 'runtime')
const sessionToken = randomBytes(32).toString('hex')
const platformHosts = new Set(['walangx.cn', 'www.walangx.cn', 'desktop.walangx.cn', 'pay.walangx.cn'])
const usageIntervalMs = 60 * 1000
let window
let workbenchService
let startup
let usage
let usageTimer
let shuttingDown = false

const configuration = JSON.parse(readFileSync(join(runtimeDir, 'release-config.json'), 'utf8'))

protocol.registerSchemesAsPrivileged([{
  scheme: STUDIO_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}])

const dataDir = (!app.isPackaged && process.env.WALANGX_DESKTOP_DEV_DATA_DIR) ||
  join(process.env.LOCALAPPDATA || app.getPath('appData'), configuration.release === true ? 'WalangxStudio' : 'WalangxStudioDev')
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
app.setPath('userData', dataDir)
const primaryInstance = app.requestSingleInstanceLock()
if (!primaryInstance) app.quit()

function displayWindow() {
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.focus()
}

async function openExternal(rawUrl) {
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    return { ok: false, error: '链接地址无效。' }
  }
  if (url.protocol !== 'https:' || !platformHosts.has(url.hostname) || url.port || url.username || url.password) {
    return { ok: false, error: '该链接无法由工作台打开。' }
  }
  await shell.openExternal(url.href)
  return { ok: true }
}

function sealSecret(value) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 凭据加密不可用。')
  return safeStorage.encryptString(value).toString('base64')
}

function openSecret(encoded) {
  return safeStorage.decryptString(Buffer.from(encoded, 'base64'))
}

async function ensureWorkbenchService() {
  if (!usage.hasAccepted()) throw new Error('请先启用工作台。')
  if (workbenchService) return workbenchService
  if (!startup) {
    startup = import('./runtime/service.mjs')
      .then(({ startDesktopService }) => startDesktopService({
        dataDir,
        sessionToken,
        sealSecret,
        openSecret,
        recordCreativeTask: id => usage.recordCreativeTask(id),
        openExternal,
      }))
      .then(service => {
        workbenchService = service
        return service
      })
      .finally(() => { startup = undefined })
  }
  return startup
}

async function openWorkbench() {
  try {
    await ensureWorkbenchService()
    if (!window || window.isDestroyed()) return { ok: false, error: '工作台窗口已关闭。' }
    await window.loadURL(WORKBENCH_URL)
    return { ok: true }
  } catch (error) {
    if (!app.isPackaged) console.error(error.message)
    return { ok: false, error: '本地工作台启动失败，请重试。' }
  }
}

async function showTerms() {
  await window?.loadURL(ONBOARDING_URL)
  return { ok: true }
}

function registerIpc() {
  function register(name, callback, onlyWelcome = false) {
    ipcMain.handle('studio:' + name, (event, ...args) => {
      const frame = event.senderFrame
      if (event.sender !== window?.webContents || frame?.parent || !isStudioUrl(frame?.url)) {
        throw new Error('Window is not authorized')
      }
      if (onlyWelcome && new URL(frame.url).pathname !== '/welcome/') throw new Error('Open the terms page first')
      return callback(...args)
    })
  }
  register('get-terms', () => ({
    ...configuration.terms,
    development: configuration.release !== true,
    activated: usage.hasAccepted(),
    pending: usage.isPending(),
    workbenchReady: Boolean(workbenchService),
  }), true)
  register('accept-terms', () => usage.accept(), true)
  register('open-workbench', openWorkbench, true)
  register('show-terms', showTerms)
  register('open-external', rawUrl => {
    if (!usage.hasAccepted()) return { ok: false, error: '请先启用工作台。' }
    return openExternal(rawUrl)
  })
  register('exit', () => { app.quit() }, true)
}

function protectRenderer(studioSession) {
  studioSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  studioSession.setPermissionCheckHandler(() => false)
  studioSession.webRequest.onBeforeRequest(({ url }, reply) => {
    reply({ cancel: /^(https?|wss?|ftp|file):/i.test(url) })
  })
}

async function boot() {
  usage = createDesktopUsage({
    databasePath: join(dataDir, 'usage.sqlite'),
    endpoint: configuration.usageEndpoint,
    termsVersion: configuration.terms.version,
  })
  const partition = 'persist:walangx-studio'
  const studioSession = session.fromPartition(partition)
  protectRenderer(studioSession)
  studioSession.protocol.handle(STUDIO_SCHEME, createStudioHandler({
    onboardingDir: join(root, 'onboarding'),
    workbenchDir: join(runtimeDir, 'workbench'),
    getService: () => workbenchService,
    sessionToken,
  }))

  Menu.setApplicationMenu(null)
  registerIpc()
  window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 800,
    minHeight: 540,
    autoHideMenuBar: true,
    title: '浪浪创意工作台',
    webPreferences: {
      partition,
      preload: join(root, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (!isStudioUrl(url)) event.preventDefault()
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (usage.hasAccepted()) void openExternal(url).catch(() => {})
    return { action: 'deny' }
  })
  const initial = usage.hasAccepted() && (await openWorkbench()).ok
  if (!initial) await window.loadURL(ONBOARDING_URL)
  usageTimer = setInterval(() => { void usage.flush().catch(() => {}) }, usageIntervalMs)
  usageTimer.unref()
}

if (primaryInstance) {
  app.on('second-instance', displayWindow)
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', event => {
    if (shuttingDown || !usage) return
    event.preventDefault()
    clearInterval(usageTimer)
    void (async () => {
      try {
        if (startup) await startup.catch(() => {})
        await workbenchService?.close()
      } finally {
        try { await usage.close() } finally {
          shuttingDown = true
          app.quit()
        }
      }
    })().catch(() => {})
  })
  app.whenReady().then(boot).catch(error => {
    console.error('Desktop startup failed:', error.message)
    app.exit(1)
  })
}
