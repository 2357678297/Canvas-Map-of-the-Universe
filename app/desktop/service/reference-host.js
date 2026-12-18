import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { REFERENCE_LINK_MINUTES, referencePreferenceError, referencePreferences } from '../../shared/reference-preferences.js';
import { customApiRequest } from '../../server/services/custom-api-http.js';
import { formatFromBytes } from './media-proxy.js';
import { desktopError } from './store.js';

const formats = new Map([['image/png','png'], ['image/jpeg','jpg'], ['image/webp','webp'], ['image/avif','avif'], ['image/gif','gif']]);
const maxBytes = 192 * 1024 * 1024;
const token = () => randomBytes(24).toString('base64url');
const fail = message => desktopError(message, 'DESKTOP_REFERENCE_HOST', 409);
const stop = server => {
  if (!server) return;
  server.close();
  server.closeAllConnections();
};

// This listener has no access to the project router, files, settings or credentials.
// Entries are immutable byte buffers addressed by random, expiring capabilities.
export function createReferenceHost({ now = Date.now, publicRequest = customApiRequest } = {}) {
  let server, active, timer, warning = '', revision = 0, changing = false, closed = false;
  const links = new Map();
  const probes = new Map();
  const origin = () => `http://127.0.0.1:${active.port}`;
  const status = () => ({ running: Boolean(server?.listening), origin: server?.listening ? origin() : '', warning });
  function sweep() {
    const time = now();
    for (const [key, row] of links) if (row.expiresAt <= time) links.delete(key);
  }
  function clear() {
    revision++;
    links.clear(); probes.clear(); clearInterval(timer); timer = undefined;
  }
  function serve(req, res) {
    // A rapid off/on must not reuse pooled connections from the previous link set.
    res.setHeader('Connection', 'close');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    if (probes.has(req.url)) return res.writeHead(204, { 'X-Studio-Proof': probes.get(req.url) }).end();
    const row = links.get(req.url);
    if (!row || row.expiresAt <= now()) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': row.mime, 'Content-Length': row.bytes.length });
    res.end(req.method === 'HEAD' ? undefined : row.bytes);
  }
  async function configure(input, persist) {
    if (changing || closed) throw fail('图床正在切换，请稍后再试。');
    const issue = referencePreferenceError(input);
    if (issue) throw fail(issue);
    const next = referencePreferences(input);
    changing = true;
    let candidate;
    try {
      if (next.hostEnabled && (!server?.listening || next.port !== active.port)) {
        candidate = createServer({ requestTimeout: 10_000, headersTimeout: 8_000 }, (req, res) => {
          if (candidate !== server) return res.writeHead(404).end();
          serve(req, res);
        });
        candidate.maxConnections = 32;
        candidate.unref();
        try {
          candidate.listen({ host: '127.0.0.1', port: next.port, exclusive: true });
          await once(candidate, 'listening');
        } catch { throw fail(`本机端口 ${next.port} 不可用，请换一个端口。`); }
      }
      if (closed) throw fail('图床已关闭。');
      persist?.(next);
      if (!next.hostEnabled || candidate || active?.publicBase !== next.publicBase) clear();
      if (!next.hostEnabled || candidate) { stop(server); server = candidate; }
      active = next; warning = '';
      if (server && !timer) {
        timer = setInterval(sweep, 30_000); timer.unref();
      }
      return next;
    } catch (error) {
      if (candidate && candidate !== server) stop(candidate);
      if (!persist && !server && !closed) warning = error.message;
      throw error;
    } finally { changing = false; }
  }
  // Verify the configured HTTPS mapping with a fresh challenge, never a user's image.
  async function check(remote = Boolean(active?.publicBase), signal) {
    if (!server?.listening) throw fail(warning || '请先开启本地 URL 图床并保存。');
    const base = remote ? active.publicBase : origin();
    if (!base) throw fail('远程渠道需要公网 HTTPS 映射地址。');
    const path = `/r/${token()}.png`, proof = token();
    probes.set(path, proof);
    try {
      const timeout = AbortSignal.timeout(5000);
      const options = { method: 'GET', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout };
      const reply = await (remote ? publicRequest : fetch)(base + path, options);
      await reply.body?.cancel();
      if (reply.status !== 204 || reply.headers.get('x-studio-proof') !== proof || probes.get(path) !== proof) throw Error('missing proof');
      return base;
    } catch {
      signal?.throwIfAborted();
      throw fail(remote ? '公网地址未连通本地图床，请核对 HTTPS 转发路径或留空使用内嵌发送。' : '本机图床检测失败，请检查端口后重试。');
    } finally { probes.delete(path); }
  }
  async function publish(rows, prefs, { remote = false, signal, manual = false } = {}) {
    const current = revision;
    const unavailable = reason => { if (manual) throw fail(reason); return null; };
    if (!server?.listening || !prefs?.hostEnabled || active.port !== prefs.port || active.publicBase !== prefs.publicBase || (remote && !active.publicBase)) {
      return unavailable('请先开启本地 URL 图床并保存。');
    }
    if (!rows.every(row => formats.has(row.mime) && formatFromBytes(row.bytes) === row.mime)) return unavailable('临时链接支持 PNG、JPEG、WebP、AVIF 和 GIF 图片。');
    let base = origin();
    if (remote) {
      try { base = await check(true, signal); }
      catch (error) {
        signal?.throwIfAborted();
        if (manual) throw error;
        return null;
      }
    }
    signal?.throwIfAborted();
    if (current !== revision || closed) return unavailable('图床已切换，请重试。');
    sweep();
    let total = rows.reduce((n, row) => n + row.bytes.length, 0);
    for (const row of links.values()) total += row.bytes.length;
    if (total > maxBytes || links.size + rows.length > 128) return unavailable('图床暂存空间已满，请等待旧链接过期。');
    const expiresAt = now() + REFERENCE_LINK_MINUTES * 60_000;
    return rows.map(({bytes, mime}) => {
      const path = `/r/${token()}.${formats.get(mime)}`;
      links.set(path, {bytes, mime, expiresAt});
      return { url: base + path, mime, expiresAt };
    });
  }
  function close() { closed = true; clear(); stop(server); server = undefined; }
  return { status, configure, check, publish, close };
}
