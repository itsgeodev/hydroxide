import { mkdir, readFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  REMOTE_LOCAL_TIMEOUT,
  REMOTE_MAX_BATCH,
  REMOTE_POLL_TIMEOUT,
  REMOTE_RESPONSE_LIMIT,
  remoteAgentRoute,
  remoteBackoff,
  remoteDeviceId,
  remoteRequestKey,
} from '../shared/agent-remote.js';
import { writeAgentRecord } from './agent-history.mjs';
import { accountHeaders } from './account-proxy.mjs';
import { agentSearchResponse } from './agent-search.mjs';
import { ApiError } from './providers.mjs';

const LOCAL_MODEL_TIMEOUT = 15 * 60_000;

export function createAgentRelay(origin, root, onDisconnect = () => {}) {
  const internal = randomUUID();
  const filename = path.join(root, 'remote-device.json');
  let device;
  let controller;
  let address;
  let connecting = false;
  let latency = 0;
  let online = false;
  let changes = Promise.resolve();
  const shared = new Map();
  const ready = readFile(filename, 'utf8').then(JSON.parse).then((value) => {
    if (value.origin === origin && remoteDeviceId.test(value.id) && /^[\w-]{43}$/.test(value.token))
      device = value;
  }).catch(() => {});
  function update(work) {
    const pending = changes.then(work);
    changes = pending.catch(() => {});
    return pending;
  }

  function auth(item) {
    return {
      Authorization: 'Bearer ' + item.token, 'X-Hydroxide-Account': item.username,
      'X-Hydroxide-Device': item.id, 'Content-Type': 'application/json',
    };
  }
  const request = (route, item, options = {}) => fetch(origin + '/api/remote/' + route, {
    ...options, method: 'POST', headers: { ...auth(item), ...options.headers }, redirect: 'error',
  });
  function start(local) {
    address = local;
    void ready.then(kick);
  }
  function kick() {
    if (!device || !address || controller) return;
    const current = device;
    const active = controller = new AbortController();
    void work(current, active.signal).finally(() => {
      if (controller === active) controller = null;
      online = false;
      if (device && device !== current) kick();
    });
  }
  function policy(req) {
    if (req.headers['x-hydroxide-relay'] !== internal) return null;
    if (!device) throw new ApiError('This device is no longer connected.', 401);
    return device;
  }

  async function localFetch(call, current, signal) {
    const action = remoteAgentRoute(call.method, call.route, current.fullAccess);
    if (!action)
      throw new ApiError('This action is available on the computer itself.', 403);
    if (action.prompt && call.data?.mode === 'none' &&
        (!current.unattended || call.data.acknowledge !== true))
      throw new ApiError('Enable remote Don’t ask me on this computer and confirm the approval mode.', 403);
    const response = await fetch(address + '/api/agent' + call.route, {
      method: call.method,
      headers: {
        'X-Hydroxide-Agent': '1',
        'X-Hydroxide-Relay': internal,
        ...(call.grant && { 'X-Hydroxide-Grant': call.grant }),
        ...(call.data !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: call.data === undefined ? undefined : JSON.stringify(call.data),
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(REMOTE_LOCAL_TIMEOUT)]),
    });
    if (response.status === 204) return { status: 204 };
    const value = await response.text();
    if (Buffer.byteLength(value) > REMOTE_RESPONSE_LIMIT - 4096) throw new ApiError('The device response is too large.', 413);
    return { status: response.status, data: JSON.parse(value) };
  }

  async function execute(call, current, signal) {
    try {
      return await localFetch(call, current, signal);
    } catch (error) {
      // A read can retry once while the local server restarts. Writes must not repeat.
      if (error instanceof ApiError || call.method !== 'GET' || signal.aborted) throw error;
      await delay(250, undefined, { signal }).catch(() => {});
      if (signal.aborted) throw signal.reason;
      return localFetch(call, current, signal);
    }
  }

  async function localModel(call, current, signal) {
    if (!address) throw new ApiError('This computer is not serving Hydroxide locally.', 503);
    const abort = new AbortController();
    const stop = () => abort.abort();
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => abort.abort(), LOCAL_MODEL_TIMEOUT);
    let chain = Promise.resolve();
    const post = (events) => {
      chain = chain.then(async () => {
        const response = await request('chunk', current, {
          body: JSON.stringify({ requestId: call.id, events }),
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]),
        });
        if (response.status === 410) abort.abort();
      }).catch(() => {});
    };
    try {
      const response = await fetch(address + '/api/local-model', {
        method: 'POST',
        headers: { 'X-Hydroxide-Relay': internal, 'Content-Type': 'application/json' },
        body: JSON.stringify(call.data),
        redirect: 'error',
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(LOCAL_MODEL_TIMEOUT)]),
      });
      if (!call.stream) {
        const text = await response.text();
        if (Buffer.byteLength(text) > REMOTE_RESPONSE_LIMIT - 4096)
          throw new ApiError('The local model response is too large.', 413);
        return { status: response.status, data: text ? JSON.parse(text) : null };
      }
      if (!response.ok) {
        let message = 'The local model request failed.';
        try {
          const body = JSON.parse(await response.text());
          if (typeof body?.error === 'string') message = body.error;
        } catch {}
        return { status: response.status, data: { error: message } };
      }
      if (!response.body) throw new ApiError('The local model returned no response stream.', 502);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let batch = [];
      const flush = () => {
        if (!batch.length) return;
        post(batch);
        batch = [];
      };
      while (!abort.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          if (!line.trim()) continue;
          try { batch.push(JSON.parse(line)); } catch {}
          if (batch.length >= 100) flush();
        }
        flush();
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        try { batch.push(JSON.parse(buffer)); } catch {}
      }
      flush();
      await chain;
      return { status: abort.signal.aborted ? 499 : 204 };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }

  async function runLocal(call, current, signal) {
    let result;
    try {
      result = await localModel(call, current, signal);
    } catch (error) {
      result = {
        status: error instanceof ApiError ? error.status : 502,
        data: { error: error instanceof ApiError ? error.message : 'The local model request failed.' },
      };
    }
    if (signal.aborted) return;
    await request('reply', current, {
      body: JSON.stringify({ id: call.id, status: result.status, data: result.data }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    }).catch(() => {});
  }

  async function run(call, current, signal) {
    if (call.local) return runLocal(call, current, signal);
    let result;
    try {
      const key = remoteRequestKey(call.method, call.route);
      if (key && shared.has(key)) {
        result = await shared.get(key);
      } else {
        const task = execute(call, current, signal);
        if (key) {
          shared.set(key, task);
          task.finally(() => {
            if (shared.get(key) === task) shared.delete(key);
          }).catch(() => {});
        }
        result = await task;
      }
    } catch (error) {
      result = {
        status: error instanceof ApiError ? error.status : 502,
        data: { error: error instanceof ApiError ? error.message : 'The local Agent could not complete this request.' },
      };
    }
    if (signal.aborted) return;
    const started = Date.now();
    await request('reply', current, {
      body: JSON.stringify({ id: call.id, status: result.status, data: result.data }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    }).then((response) => {
      if (!response.ok) return;
      const sample = Date.now() - started;
      latency = latency ? Math.round(latency * 0.7 + sample * 0.3) : sample;
    }).catch(() => {});
  }

  async function work(current, signal) {
    let failures = 0;
    while (!signal.aborted) {
      const started = Date.now();
      let wait = 0;
      try {
        const response = await request('poll', current, {
          headers: {
            'X-Hydroxide-Long-Poll': '1',
            ...(latency && { 'X-Hydroxide-Latency': String(latency) }),
          },
          signal: AbortSignal.any([signal, AbortSignal.timeout(REMOTE_POLL_TIMEOUT + 12_000)]),
        });
        if ([401, 404, 410].includes(response.status)) {
          await update(async () => {
            if (device !== current) return;
            await unlink(filename).catch(() => {});
            device = null;
            onDisconnect();
          });
          break;
        }
        if (!response.ok) {
          const retryAfter = response.headers.get('Retry-After');
          wait = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
          throw new Error('Device poll failed.');
        }
        const calls = await response.json();
        if (!Array.isArray(calls)) throw new Error('Invalid device poll response.');
        failures = 0;
        online = true;
        if (!calls.length) wait = Math.max(0, 1000 - (Date.now() - started));
        else await Promise.allSettled(calls.slice(0, REMOTE_MAX_BATCH).map((call) => run(call, current, signal)));
      } catch {
        failures++;
        online = false;
        wait = Math.max(wait || 0, remoteBackoff(failures));
      }
      if (wait > 0 && !signal.aborted) await delay(wait, undefined, { signal }).catch(() => {});
    }
    online = false;
  }

  return {
    start,
    policy,
    async extensions() {
      await ready;
      if (!device) return null;
      try {
        const response = await request('extensions', device, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) return null;
        return await response.json();
      } catch {
        return null;
      }
    },
    search(req, provider) {
      const current = policy(req);
      const grant = req.headers['x-hydroxide-grant'];
      if (!current || !/^[\w-]{43}$/.test(grant || ''))
        throw new ApiError('Missing remote search authorization.', 403);
      return async (name, args, signal) => agentSearchResponse(await request('search', current, {
        body: JSON.stringify({ grant, provider, name, args }), signal,
      }));
    },
    modelFetch(req) {
      const current = policy(req);
      if (!current) return null;
      const grant = req.headers['x-hydroxide-grant'];
      if (!/^[\w-]{43}$/.test(grant || '')) throw new ApiError('Missing remote model authorization.', 403);
      return (url, options) => {
        const path = new URL(url).pathname.split('/');
        if (path[1] !== 'remote-model' || !path[2]) throw new ApiError('Invalid remote model request.');
        return request('model', current, {
          body: JSON.stringify({ grant, providerId: decodeURIComponent(path[2]), payload: JSON.parse(options.body) }),
          signal: options.signal,
        });
      };
    },
    close() { controller?.abort(); online = false; },
    async status(username) {
      await ready;
      return device && device.username === username
        ? {
          id: device.id, name: device.name, fullAccess: device.fullAccess,
          unattended: device.unattended === true, online, latency,
        } : null;
    },
    async connect(req) {
      await ready;
      const username = req.headers['x-hydroxide-account'];
      const headers = accountHeaders(req);
      if (!username || !headers.Cookie) throw new ApiError('Connect a Hydroxide account first.', 401);
      if (device || connecting) throw new ApiError('Disconnect this computer before connecting it again.', 409);
      connecting = true;
      try {
        const { name, fullAccess, unattended } = req.body || {};
        const upstream = await fetch(origin + '/api/account/remote/devices', {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, fullAccess, unattended }), signal: AbortSignal.timeout(10_000), redirect: 'error',
        });
        const result = await upstream.json();
        if (!upstream.ok) throw new ApiError(result.error || 'Could not connect this computer.', upstream.status);
        const next = { ...result, origin, username, name: name.trim(),
          fullAccess: fullAccess === true, unattended: unattended === true };
        try {
          await mkdir(root, { recursive: true, mode: 0o700 });
          await writeAgentRecord(filename, next);
        } catch {
          await request('disconnect', next, { signal: AbortSignal.timeout(5000) }).catch(() => {});
          throw new ApiError('Could not save this computer’s connection.', 500);
        }
        device = next;
        kick();
        return this.status(username);
      } finally { connecting = false; }
    },
    preferences(req) { return update(async () => {
      await ready;
      const username = req.headers['x-hydroxide-account'];
      if (!device || device.username !== username || !accountHeaders(req).Cookie)
        throw new ApiError('Connect this computer to your account first.', 401);
      const { unattended } = req.body || {};
      if (typeof unattended !== 'boolean') throw new ApiError('Choose a valid remote approval preference.');
      const current = device;
      if (!unattended) {
        await writeAgentRecord(filename, { ...current, unattended: false });
        current.unattended = false;
      }
      const response = await request('preferences', current, {
        body: JSON.stringify({ unattended }), signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) throw new ApiError('Could not sync this computer’s approval preference.', response.status);
      if (unattended) {
        await writeAgentRecord(filename, { ...current, unattended });
        current.unattended = true;
      }
      return this.status(username);
    }); },
    disconnect(username) { return update(async () => {
      await ready;
      if (!device || device.username !== username) return;
      const old = device;
      await unlink(filename).catch((error) => { if (error.code !== 'ENOENT') throw error; });
      device = null;
      online = false;
      onDisconnect();
      controller?.abort();
      controller = null;
      await request('disconnect', old, { signal: AbortSignal.timeout(5000) }).catch(() => {});
    }); },
  };
}
