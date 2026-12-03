import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'

export const STUDIO_SCHEME = 'walangx-studio'
export const STUDIO_ORIGIN = STUDIO_SCHEME + '://workbench'
export const ONBOARDING_URL = STUDIO_ORIGIN + '/welcome/'
export const WORKBENCH_URL = STUDIO_ORIGIN + '/arch-preview'
export const SESSION_HEADER = 'x-walangx-desktop-session'

const mime = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
}))

const hopHeaders = new Set([
  'connection', 'content-length', 'cookie', 'expect', 'host', 'keep-alive',
  'proxy-authenticate', 'proxy-authorization', 'set-cookie', 'te', 'trailer',
  'transfer-encoding', 'upgrade', SESSION_HEADER,
])

export function isStudioUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === STUDIO_SCHEME + ':' && url.host === 'workbench' && !url.username && !url.password
  } catch {
    return false
  }
}

function relativeFile(root, pathname) {
  let relative
  try {
    relative = decodeURIComponent(pathname).replace(/^\/+/, '')
  } catch {
    return undefined
  }
  if (/[\\:\x00-\x1f]/.test(relative) || relative.split('/').some(part => part === '..' || part === '.')) return undefined
  const base = resolve(root)
  const file = resolve(base, relative)
  return file.startsWith(base + sep) ? file : undefined
}

const csp = {
  onboarding: "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  workbench: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
}

async function serveFile(file, method, policy) {
  if (!file) return new Response('Not found', { status: 404 })
  if (method !== 'GET' && method !== 'HEAD') return new Response('Method not allowed', { status: 405 })
  try {
    const details = await stat(file)
    if (!details.isFile()) return new Response('Not found', { status: 404 })
    return new Response(method === 'HEAD' ? null : Readable.toWeb(createReadStream(file)), {
      headers: {
        'Content-Type': mime.get(extname(file).toLowerCase()) || 'application/octet-stream',
        'Content-Length': String(details.size),
        'Content-Security-Policy': policy,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    })
  } catch (error) {
    const status = error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : 500
    return new Response(status === 404 ? 'Not found' : 'Resource unavailable', { status })
  }
}

function forwardsToService(pathname) {
  return pathname === '/health' || pathname === '/api' || pathname.startsWith('/api/') ||
    pathname === '/auth' || pathname.startsWith('/auth/')
}

async function forwardToService(request, url, service, sessionToken) {
  const serviceUrl = new URL(service.origin)
  if (serviceUrl.protocol !== 'http:' || serviceUrl.hostname !== '127.0.0.1' || !serviceUrl.port) {
    return new Response('Local service unavailable', { status: 503 })
  }
  serviceUrl.pathname = url.pathname
  serviceUrl.search = url.search
  const headers = new Headers()
  for (const [key, value] of request.headers) {
    if (!hopHeaders.has(key)) headers.set(key, value)
  }
  headers.set(SESSION_HEADER, sessionToken)
  const requestOptions = {
    method: request.method,
    headers,
    signal: request.signal,
    redirect: 'manual',
  }
  if (request.body && request.method !== 'GET' && request.method !== 'HEAD') {
    requestOptions.body = request.body
    requestOptions.duplex = 'half'
  }
  try {
    const upstream = await fetch(serviceUrl, requestOptions)
    const responseHeaders = new Headers()
    for (const [key, value] of upstream.headers) {
      if (!hopHeaders.has(key) && key !== 'content-encoding' && key !== 'location') responseHeaders.set(key, value)
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders })
  } catch {
    return Response.json({ ok: false, error: '本地工作台服务暂时不可用' }, { status: 503 })
  }
}

export function createStudioHandler({ onboardingDir, workbenchDir, getService, sessionToken }) {
  return async function handleStudioRequest(request) {
    if (!isStudioUrl(request.url)) return new Response('Not found', { status: 404 })
    const url = new URL(request.url)
    const { pathname } = url
    if (pathname === '/welcome' || pathname.startsWith('/welcome/')) {
      const resource = pathname === '/welcome' || pathname === '/welcome/' ? '/index.html' : pathname.slice(8)
      return serveFile(relativeFile(onboardingDir, resource), request.method, csp.onboarding)
    }
    const service = getService()
    if (!service) return new Response('Activation required', { status: 403 })
    if (forwardsToService(pathname)) return forwardToService(request, url, service, sessionToken)
    const resource = pathname === '/' || pathname === '/arch-preview' ? '/index.html' : pathname
    return serveFile(relativeFile(workbenchDir, resource), request.method, csp.workbench)
  }
}
