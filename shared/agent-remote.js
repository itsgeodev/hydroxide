import { FULL_ACCESS_WORKSPACE } from './agent-workspaces.js';

export const HYDROXIDE_CLOUD = 'https://hydroxide-chat.hydroxideweb.workers.dev';
export const REMOTE_POLL_TIMEOUT = 55_000;
export const REMOTE_IDLE = REMOTE_POLL_TIMEOUT + 15_000;
export const REMOTE_RESPONSE_LIMIT = 2 * 1024 * 1024;
export const remoteDeviceId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const workspace = `(?:${FULL_ACCESS_WORKSPACE}|[0-9a-fA-F-]{36})`;
const collectionPattern = new RegExp(`^/projects/(${workspace})/sessions$`);
const sessionPattern = new RegExp(`^/projects/(${workspace})/sessions/ses_[a-zA-Z0-9]+(?:/(history|changes|prompt|stop)|/(approval|question)/[0-9a-fA-F-]{36})?$`);

export function remoteAgentRoute(method, input, allowFullAccess) {
  if (typeof input !== 'string' || input.length > 1000 || !input.startsWith('/') || input.startsWith('//')) return null;
  const url = new URL(input, 'http://local');
  if (url.origin !== 'http://local' || url.hash || url.pathname !== input.split('?')[0]) return null;
  if (url.pathname === '/projects' && method === 'GET' && !url.search) return { prompt: false };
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
  if (match[2] || match[3]) return method === 'POST' ? { prompt: match[2] === 'prompt' } : null;
  return ['GET', 'PATCH', 'DELETE'].includes(method) ? { prompt: false } : null;
}
