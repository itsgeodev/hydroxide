import { useCallback, useEffect, useRef, useState } from 'react';
import { imageIds } from '../../shared/image-requests.js';
import { validateImageFile } from '../lib/media-store.js';
import { sharedWorkspace, withDeviceWorkspace } from './workspace-session.js';
import { useAccountLive } from './account-live.js';

const AUTO_SYNC_INTERVAL = 2500;
const FALLBACK_PULL_INTERVAL = 60_000;
const WAKE_PULL_INTERVAL = 15_000;

export async function accountRequest(path, { method = 'GET', data, keepalive, username, signal } = {}) {
  let response;
  try {
    response = await fetch(`/api/account/${path}`, {
      method,
      headers: {
        ...(data && { 'Content-Type': 'application/json' }),
        ...(username && { 'X-Hydroxide-Account': username }),
      },
      ...(data && { body: JSON.stringify(data) }),
      keepalive,
      signal,
    });
  } catch {
    throw new Error('Could not reach Hydroxide. Check your connection.');
  }
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const retryAfter = response.headers.get('Retry-After');
    throw Object.assign(new Error(body?.error || 'Could not complete the cloud request.'), {
      status: response.status,
      retryAt: /^\d+$/.test(retryAfter) ? Date.now() + Number(retryAfter) * 1000 : Date.parse(retryAfter),
      snapshot: body?.workspace ? body : undefined,
    });
  }
  return body;
}

const same = (first, second) => first === second || JSON.stringify(first) === JSON.stringify(second);
const record = (value) => value != null && typeof value === 'object' && !Array.isArray(value);
const keyedList = (value) => Array.isArray(value) && value.every((item) => typeof item?.id === 'string');

export function mergeWorkspace(base, local, remote, key) {
  if (same(base, local)) return remote;
  if (same(base, remote) || same(local, remote)) return local;
  if (base !== undefined && (local === undefined || remote === undefined)) return undefined;
  // Import models replaces a provider's whole model list. Merge it as one value so
  // models that the import removed do not come back from the other copy.
  if (key === 'models' && [base, local, remote].every(keyedList)) return local;
  if ([base, local, remote].every(keyedList)) {
    const index = (list) => new Map(list.map((item) => [item.id, item]));
    const old = index(base), ours = index(local), theirs = index(remote);
    const sharedIds = (list) => list.filter((id) => old.has(id) && ours.has(id) && theirs.has(id));
    const reordered = !same(sharedIds([...old.keys()]), sharedIds([...ours.keys()]));
    const order = new Set(reordered ? [...ours.keys(), ...theirs.keys()] : [...theirs.keys(), ...ours.keys()]);
    return [...order].map((id) => mergeWorkspace(old.get(id), ours.get(id), theirs.get(id), key)).filter(Boolean);
  }
  if ([base, local, remote].every(record)) {
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
    const get = (object, key) => Object.hasOwn(object, key) ? object[key] : undefined;
    return Object.fromEntries([...keys].flatMap((key) => {
      const value = mergeWorkspace(get(base, key), get(local, key), get(remote, key), key);
      return value === undefined ? [] : [[key, value]];
    }));
  }
  return local;
}

export function useCloudWorkspace(account, latest, setWorkspace) {
  const [status, setStatus] = useState('Synced');
  const base = useRef(account && { ...account, workspace: sharedWorkspace(account.workspace) });
  const shown = useRef(base.current?.workspace);
  const scheduleRef = useRef(null);
  const queue = useRef(Promise.resolve());
  const jobs = useRef(0);
  const background = useRef({ failures: 0, nextSync: 0, lastPull: Date.now(), lastWake: 0 });
  const request = useCallback((path, options) => accountRequest(path, { ...options, username: account?.username }), [account]);
  const receiveRevision = useCallback((revision) => {
    if (revision === undefined || revision > base.current.revision) scheduleRef.current?.(true);
  }, []);
  const live = useAccountLive(account, latest, setWorkspace, receiveRevision);
  const preferences = live.preferences;
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;

  const enqueue = useCallback((work) => {
    jobs.current++;
    const running = queue.current.then(work).finally(() => jobs.current--);
    queue.current = running.catch(() => {});
    return running;
  }, []);

  const publish = useCallback((snapshot, { sent, force = [], device = latest.current } = {}) => {
    const remote = sharedWorkspace(snapshot.workspace);
    base.current = { ...snapshot, workspace: remote };
    const current = latest.current;
    const next = sharedWorkspace(current);
    const enabled = preferencesRef.current;
    for (const topic of ['chats', 'settings']) {
      if (enabled[topic] || force.includes(topic)) {
        const merged = mergeWorkspace(sent?.[topic] ?? shown.current[topic], current[topic], remote[topic]);
        shown.current = { ...shown.current, [topic]: remote[topic] };
        next[topic] = same(merged, remote[topic]) ? remote[topic] : merged;
      } else if (sent) {
        shown.current = { ...shown.current, [topic]: sent[topic] };
      }
    }
    const view = withDeviceWorkspace(next, device);
    // The session event can reach us before its new conversation revision.
    if (enabled.session && device.currentChatId && !current.chats.some((chat) => chat.id === device.currentChatId))
      view.currentChatId = device.currentChatId;
    setWorkspace(view);
  }, [latest, setWorkspace]);

  const hasChanges = useCallback(() => {
    const current = latest.current;
    const synced = shown.current;
    return current.chats !== synced.chats || current.settings !== synced.settings;
  }, [latest]);

  const pendingWorkspace = useCallback(() => {
    const local = sharedWorkspace(latest.current);
    return { local, merged: mergeWorkspace(shown.current, local, base.current.workspace) };
  }, [latest]);

  const sync = useCallback(async (pull = false) => {
    try {
      if (!hasChanges() && pull) {
        const snapshot = await request(`workspace?revision=${base.current.revision}`);
        if (snapshot || ['chats', 'settings'].some((topic) =>
          preferencesRef.current[topic] && shown.current[topic] !== base.current.workspace[topic]))
          publish(snapshot || base.current);
      }
      for (let retries = 0; hasChanges(); retries++) {
        if (retries >= 5) throw new Error('Workspace is busy. Sync will retry.');
        const { local, merged } = pendingWorkspace();
        if (!pull && same(merged, base.current.workspace)) {
          publish(base.current, { sent: local });
          break;
        }
        setStatus('Syncing…');
        try {
          const snapshot = await request('workspace', {
            method: 'PUT',
            data: { revision: base.current.revision, workspace: merged },
          });
          publish(snapshot, { sent: local });
          if (!pull) break;
        } catch (error) {
          if (error.status !== 409 || !error.snapshot) throw error;
          publish(error.snapshot);
        }
      }
      setStatus(hasChanges() ? 'Syncing…' : 'Synced');
      return base.current;
    } catch (error) {
      setStatus(error.status === 401 ? 'Session expired. Sign in again.' : error.message);
      throw error;
    }
  }, [hasChanges, pendingWorkspace, publish, request]);

  const timerRef = useRef(null);
  const pullRequested = useRef(false);
  const schedule = useCallback((pull = false) => {
    pullRequested.current ||= pull;
    if (timerRef.current !== null || jobs.current) return;
    const automatic = background.current;
    const wait = Math.max(180, automatic.nextSync - Date.now());
    if (wait > 60_000) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (jobs.current) return;
      const shouldPull = pullRequested.current;
      pullRequested.current = false;
      if (!shouldPull && !hasChanges()) return;
      automatic.nextSync = Date.now() + AUTO_SYNC_INTERVAL;
      if (shouldPull) automatic.lastPull = Date.now();
      enqueue(() => sync(shouldPull)).then(() => {
        automatic.failures = 0;
      }, (error) => {
        pullRequested.current ||= shouldPull;
        automatic.failures++;
        const delay = Math.min(60_000, AUTO_SYNC_INTERVAL * 2 ** Math.min(automatic.failures, 5));
        automatic.nextSync = error.status === 401 ? Infinity :
          Math.max(Date.now() + delay, error.retryAt || 0);
      });
    }, wait);
  }, [enqueue, hasChanges, sync]);
  scheduleRef.current = schedule;
  useEffect(() => () => {
    clearTimeout(timerRef.current);
    timerRef.current = null;
    pullRequested.current = false;
  }, [schedule]);

  const workspaceChanged = (before, after) => {
    if (!account) return;
    live.deviceChanged(before, after);
    if (hasChanges()) scheduleRef.current();
  };

  const flush = useCallback(() => enqueue(async () => {
    const before = await sync(true);
    return { ...before, workspace: withDeviceWorkspace(before.workspace, latest.current) };
  }), [enqueue, latest, sync]);

  const commit = (mutate) => enqueue(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = await sync(true);
      const visible = sharedWorkspace(latest.current);
      try {
        const snapshot = await request('workspace', {
          method: 'PUT', data: { revision: before.revision, workspace: mutate(before.workspace) },
        });
        publish(snapshot, { sent: visible, force: ['settings'] });
        return;
      } catch (error) {
        if (!error.snapshot) throw error;
        publish(error.snapshot);
      }
    }
    throw new Error('Workspace changed while saving. Try again.');
  });

  useEffect(() => {
    if (!account) return;
    const automatic = background.current;
    const tick = (force = false) => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      const pull = (preferences.chats || preferences.settings) &&
        ((force && now - automatic.lastWake >= WAKE_PULL_INTERVAL) ||
          (!live.connected && now - automatic.lastPull >= FALLBACK_PULL_INTERVAL));
      if (force && pull) automatic.lastWake = now;
      if (pull || pullRequested.current || hasChanges()) schedule(pull);
    };
    const focus = () => tick(true);
    const timer = setInterval(tick, 1000);
    const onHide = () => {
      if (!jobs.current && (!automatic.failures || Date.now() >= automatic.nextSync) && hasChanges()) {
        const data = { revision: base.current.revision, workspace: pendingWorkspace().merged };
        if (new Blob([JSON.stringify(data)]).size < 60 * 1024)
          request('workspace', { method: 'PUT', data, keepalive: true }).catch(() => {});
      }
    };
    window.addEventListener('focus', focus);
    window.addEventListener('online', focus);
    document.addEventListener('visibilitychange', focus);
    window.addEventListener('pagehide', onHide);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', focus);
      window.removeEventListener('online', focus);
      document.removeEventListener('visibilitychange', focus);
      window.removeEventListener('pagehide', onHide);
    };
  }, [account, hasChanges, live.connected, pendingWorkspace, preferences, request, schedule]);

  const exportCredentials = (category) => enqueue(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = await sync(true);
      try {
        const { credentials } = await request('backup', {
          method: 'POST', data: { revision: before.revision, category },
        });
        return { workspace: withDeviceWorkspace(before.workspace, latest.current), credentials };
      } catch (error) {
        if (!error.snapshot) throw error;
        publish(error.snapshot);
      }
    }
    throw new Error('Workspace changed during export. Try again.');
  });

  const restoreWorkspace = (workspace, before, { category, password, credentials }) => enqueue(async () => {
    const snapshot = await request(credentials ? 'backup' : 'workspace', {
      method: 'PUT',
      data: { revision: before.revision, workspace: sharedWorkspace(workspace), category, password, credentials },
    }).catch((error) => {
      if (error.snapshot) {
        publish(error.snapshot);
        throw new Error('Workspace changed during import. Confirm the replacement again.');
      }
      throw error;
    });
    publish(snapshot, { sent: sharedWorkspace(before.workspace), force: ['chats', 'settings'], device: workspace });
  });

  return { status, flush, commit, exportCredentials, restoreWorkspace, workspaceChanged, live };
}

export function createCloudMedia(username) {
  async function getImage(id) {
    return accountRequest(`media/${encodeURIComponent(id)}`, { username }).catch((error) => {
      if (error.status !== 404) throw error;
    });
  }
  async function putImages(files) {
    for (const file of files) {
      const image = validateImageFile(file);
      await accountRequest(`media/${encodeURIComponent(image.id)}`, {
        method: 'PUT', username, data: { dataUrl: image.dataUrl },
      });
    }
  }

  return {
    getImage,
    putImages,
    async saveImages(images) {
      const files = images.map((image) => ({ ...image, id: crypto.randomUUID() }));
      await putImages(files);
      return files.map(({ dataUrl, ...metadata }) => metadata);
    },
    async exportImages(chats) {
      const images = [];
      for (const id of imageIds(chats)) {
        const image = await getImage(id);
        if (!image) throw new Error('An image is missing from the cloud workspace.');
        images.push(image);
      }
      return images;
    },
    async deleteImages() {
      // The server retires images once the synced workspace no longer references them.
    },
  };
}
