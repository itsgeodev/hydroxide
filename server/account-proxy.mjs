import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HYDROXIDE_CLOUD } from '../shared/agent-remote.js';
import { ApiError } from './providers.mjs';
import { agentSearchResponse } from './agent-search.mjs';

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const names = new Set(['localhost', '127.0.0.1', '[::1]']);
const routes = new Set(['/api/chat', '/api/title', '/api/images', '/api/models', '/api/models/autofill', '/api/transcriptions']);
const localCookie = 'hydroxide-loopback';

export function cloudOrigin(config = process.env.HYDROXIDE_CLOUD_URL || HYDROXIDE_CLOUD) {
  const url = new URL(config);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && names.has(url.hostname)))
    throw new Error('Hydroxide cloud connections require HTTPS.');
  return url.origin;
}

export function browserLocal(req) {
  try {
    const host = new URL('http://' + req.headers.host);
    return loopback.has(req.socket.remoteAddress) && names.has(host.hostname) &&
      (!req.headers.origin || req.headers.origin === host.origin) &&
      (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin');
  } catch { return false; }
}

export function accountHeaders(req) {
  const value = req.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(localCookie + '='));
  return {
    ...(value && { Cookie: '__Host-hydroxide=' + value.slice(localCookie.length + 1) }),
    ...(req.headers['x-hydroxide-account'] && { 'X-Hydroxide-Account': req.headers['x-hydroxide-account'] }),
  };
}

export async function accountAgentModels(origin, req, selection, classifier, web) {
  const headers = accountHeaders(req);
  if (!headers.Cookie || !headers['X-Hydroxide-Account'] || !browserLocal(req))
    throw new ApiError('Connect a Hydroxide account to use its models on this computer.', 401);
  let response;
  try {
    response = await fetch(origin + '/api/account/workspace', {
      headers, redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
  } catch { throw new ApiError('Could not reach the Hydroxide account server.', 502); }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(body?.error || 'Could not load account models.', response.status);
  const choices = new Map();
  function resolve(item) {
    if (!item) return null;
    const provider = body?.workspace?.settings?.providers.find((entry) => entry.id === item.providerId && entry.enabled);
    if (!provider) throw new ApiError('Choose an enabled provider from your account.');
    const path = '/remote-model/' + encodeURIComponent(provider.id) + '/';
    choices.set(path, provider.id);
    return { provider: {
      id: provider.id, name: provider.name, icon: provider.icon, type: provider.type, models: provider.models,
      baseUrl: 'http://127.0.0.1' + path,
    }, model: item.model };
  }
  return {
    selection: resolve(selection), classifier: resolve(classifier),
    ...(web?.enabled && { search: async (name, args, signal) => agentSearchResponse(await fetch(origin + '/api/account/remote/local-search', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, redirect: 'error',
      body: JSON.stringify({ provider: web.provider, name, args }), signal,
    })) }),
    fetchImpl(input, options) {
      const path = new URL(input).pathname;
      const providerId = [...choices].find(([prefix]) => path.startsWith(prefix))?.[1];
      if (!providerId) throw new ApiError('Invalid account model request.');
      return fetch(origin + '/api/account/remote/local-model', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, redirect: 'error',
        body: JSON.stringify({ providerId, payload: JSON.parse(options.body) }), signal: options.signal,
      });
    },
  };
}

export function createAccountProxy(origin, onLogout) {
  async function proxy(req, res, next) {
    const account = req.path.startsWith('/api/account/');
    if (!account && !(req.method === 'POST' && routes.has(req.path) && req.headers['x-hydroxide-account'])) return next();
    if (!browserLocal(req)) throw new ApiError('Open Hydroxide on this computer to connect to an account.', 403);
    const controller = new AbortController();
    const onClose = () => controller.abort();
    res.once('close', onClose);
    try {
      const body = !['GET', 'HEAD'].includes(req.method) && Number(req.headers['content-length'] || 0) > 0 ||
        Boolean(req.headers['transfer-encoding']);
      const upstream = await fetch(new URL(req.originalUrl, origin), {
        method: req.method,
        headers: { ...accountHeaders(req), ...(req.headers['content-type'] && { 'Content-Type': req.headers['content-type'] }) },
        ...(body && { body: req, duplex: 'half' }),
        signal: controller.signal, redirect: 'error',
      });
      if (upstream.ok && req.method === 'POST' && req.path === '/api/account/logout')
        await onLogout?.(req.headers['x-hydroxide-account']).catch(() => {});
      const cookie = upstream.headers.get('set-cookie');
      if (cookie?.startsWith('__Host-hydroxide='))
        res.setHeader('Set-Cookie', cookie.replace('__Host-hydroxide=', localCookie + '=').replace(/; Secure\b/i, ''));
      const type = upstream.headers.get('content-type');
      if (type) res.setHeader('Content-Type', type);
      const retryAfter = upstream.headers.get('retry-after');
      if (retryAfter) res.setHeader('Retry-After', retryAfter);
      res.status(upstream.status);
      if (!upstream.body) return res.end();
      await pipeline(Readable.fromWeb(upstream.body), res);
    } catch {
      if (!controller.signal.aborted && !res.headersSent) throw new ApiError('Could not reach the Hydroxide account server.', 502);
    } finally {
      res.off('close', onClose);
    }
  }
  function upgrade(req, socket, head) {
    const key = req.headers['sec-websocket-key'];
    if (!req.url?.startsWith('/api/account/live?') || !browserLocal(req) ||
        !/^[A-Za-z0-9+/]{22}==$/.test(key || '') || req.headers.upgrade?.toLowerCase() !== 'websocket')
      return socket.destroy();
    const url = new URL(req.url, origin);
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const upstream = send(url, {
      headers: {
        ...accountHeaders(req), Origin: origin, Connection: 'Upgrade', Upgrade: 'websocket',
        'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13',
      },
    });
    upstream.on('upgrade', (response, remote, upstreamHead) => {
      socket.write('HTTP/1.1 101 Switching Protocols\r\n' + response.rawHeaders
        .reduce((lines, item, i, fields) => i % 2 ? lines : lines + item + ': ' + fields[i + 1] + '\r\n', '') + '\r\n');
      if (upstreamHead.length) socket.write(upstreamHead);
      if (head.length) remote.write(head);
      socket.on('error', () => remote.destroy());
      remote.on('error', () => socket.destroy());
      socket.on('close', () => remote.destroy());
      remote.on('close', () => socket.destroy());
      socket.pipe(remote).pipe(socket);
    });
    upstream.on('response', (response) => {
      response.resume();
      socket.end(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\nContent-Length: 0\r\n\r\n`);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    upstream.end();
  }
  return { proxy, upgrade };
}
