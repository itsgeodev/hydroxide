import { FULL_ACCESS_WORKSPACE } from './agent-workspaces.js';

export const HYDROXIDE_CLOUD = 'https://hydroxide-chat.hydroxideweb.workers.dev';
export const REMOTE_POLL_TIMEOUT = 55_000;
export const REMOTE_IDLE = REMOTE_POLL_TIMEOUT + 20_000;
export const REMOTE_RESPONSE_LIMIT = 2 * 1024 * 1024;
export const REMOTE_RPC_TIMEOUT = 30_000;
export const REMOTE_LOCAL_TIMEOUT = 25_000;
export const REMOTE_MAX_BATCH = 8;
export const REMOTE_MAX_PENDING = 24;
export const REMOTE_BACKOFF_BASE = 600;
export const REMOTE_BACKOFF_MAX = 8_000;
export const remoteDeviceId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const workspace = `(?:${FULL_ACCESS_WORKSPACE}|[0-9a-fA-F-]{36})`;
const collectionPattern = new RegExp(`^/projects/(${workspace})/sessions$`);
const sessionPattern = new RegExp(`^/projects/(${workspace})/sessions/ses_[a-zA-Z0-9]+(?:/(history|changes|prompt|stop|steer)|/queue/[0-9a-fA-F-]{36}|/(approval|question)/[0-9a-fA-F-]{36})?$`);

export function remoteAgentRoute(method, input, allowFullAccess) {
  if (typeof input !== 'string' || input.length > 1000 || !input.startsWith('/') || input.startsWith('//')) return null;
  const url = new URL(input, 'http://local');
  if (url.origin !== 'http://local' || url.hash || url.pathname !== input.split('?')[0]) return null;
  if (url.pathname === '/projects' && method === 'GET' && !url.search) return { prompt: false };
  if (['/mcp', '/skills'].includes(url.pathname))
    return ['GET', 'PUT'].includes(method) && !url.search ? { prompt: false } : null;
  if (url.pathname === '/extensions')
    return method === 'GET' && !url.search ? { prompt: false } : null;
  if (url.pathname === '/mcp/test') return method === 'POST' && !url.search ? { prompt: false } : null;
  const collection = collectionPattern.exec(url.pathname);
  const session = sessionPattern.exec(url.pathname);
  const match = collection || session;
  if (!match || (match[1].toLowerCase() === FULL_ACCESS_WORKSPACE && !allowFullAccess)) return null;
  if (collection) return !url.search && ['GET', 'POST'].includes(method) ? { prompt: false } : null;
  if (match[2] === 'history') {
    if (method !== 'GET' || !url.searchParams.get('before') || [...url.searchParams.keys()].some((key) => key !== 'before')) return null;
    return { prompt: false };
  }
  if (url.search) return null;
  if (match[2] === 'changes') return method === 'GET' ? { prompt: false } : null;
  if (/\/queue\/[0-9a-fA-F-]{36}$/.test(url.pathname)) return method === 'DELETE' ? { prompt: false } : null;
  if (match[2] === 'steer') return method === 'POST' ? { prompt: false } : null;
  if (match[2] || match[3]) return method === 'POST' ? { prompt: match[2] === 'prompt' } : null;
  return ['GET', 'PATCH', 'DELETE'].includes(method) ? { prompt: false } : null;
}

// Reconnect quickly after a network blip. Jitter keeps many devices from retrying together.
export function remoteBackoff(attempt, random = Math.random) {
  const step = Math.min(REMOTE_BACKOFF_MAX, REMOTE_BACKOFF_BASE * 2 ** Math.min(Math.max(attempt, 0), 8));
  return Math.round(step * (0.75 + random() * 0.5));
}

// Lower numbers run first. Typing, steering and approvals must not wait behind background reads.
export function remotePriority(method, route) {
  if (method !== 'GET') return 0;
  if (/\/sessions\/ses_[a-zA-Z0-9]+$/.test(route)) return 1;
  return 2;
}

// Identical reads share one device request. Writes always get their own request.
export function remoteRequestKey(method, route) {
  return method === 'GET' ? method + ' ' + route : null;
}

export function remoteDeviceName(value) {
  if (typeof value !== 'string') return '';
  const name = value.trim().replace(/\s+/g, ' ');
  return name && name.length <= 60 ? name : '';
}
