import express from 'express';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FULL_ACCESS_WORKSPACE } from '../shared/agent-workspaces.js';
import { maskMcpServers, mergeMcpSecrets, normalizeMcpServers, normalizeSkills } from '../shared/agent-extensions.js';
import { inferModelKind } from '../shared/model-capabilities.js';
import { providerSecrets } from '../shared/provider-headers.js';
import { ApiError, validateProvider } from './providers.mjs';
import { makeAgentMessage, runAgent } from './agent-run.mjs';
import { agentSearchSettings, runAgentSearch } from './agent-search.mjs';
import { agentSessionId, createAgentHistory, writeAgentRecord } from './agent-history.mjs';
import { readMcpServers, testMcpServer, writeMcpServers } from './agent-mcp.mjs';
import { readSkills, writeSkills } from './agent-skills.mjs';
import { resolveAgentExtensions } from './agent-extension-sync.mjs';

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const loopbackAddress = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const modes = new Set(['ask', 'auto', 'none']);
const MAX_QUEUE = 12;
const MAX_STEERING = 8;
export const defaultAgentRoot = path.join(
  process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'),
  'hydroxide', 'agent',
);

function localOnly(req, res, next) {
  let valid = false;
  try {
    const host = new URL('http://' + req.headers.host);
    const origin = req.headers.origin;
    valid = loopbackAddress.has(req.socket.remoteAddress) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(host.hostname) &&
      (!origin || origin === host.origin) &&
      (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin') &&
      req.headers['x-hydroxide-agent'] === '1';
  } catch {}
  if (!valid) return res.status(403).json({ error: 'Agent requests must come from the local Hydroxide app.' });
  res.setHeader('Cache-Control', 'no-store');
  next();
}

function contains(parent, child) {
  const relative = path.relative(parent, child);
  return !relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

async function projectFolder(input, scope, create, root) {
  let directory = typeof input === 'string' ? input.trim() : '';
  if (!directory && scope === 'full') directory = os.homedir();
  if (!path.isAbsolute(directory) || directory.startsWith('\\\\') || /[\x00-\x1f]/.test(directory))
    throw new ApiError('Enter an absolute path to a folder on this computer.');
  directory = path.resolve(directory);
  try {
    if (create) {
      // Require an existing parent and resolve any junctions before creating the child.
      const parent = await realpath(path.dirname(directory));
      directory = path.join(parent, path.basename(directory));
    }
    if (scope === 'project' && (directory === path.parse(directory).root || contains(directory, root) || contains(root, directory)))
      throw new ApiError('Choose a project folder outside Hydroxide’s data directory.');
    if (create) await mkdir(directory);
    directory = await realpath(directory);
    if (!(await stat(directory)).isDirectory()) throw new Error('Not a directory.');
    if (scope === 'project' && (directory === path.parse(directory).root || contains(directory, root) || contains(root, directory)))
      throw new ApiError('Choose a project folder outside Hydroxide’s data directory.');
    return directory;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(create ? 'Could not create this folder. Use an existing parent and a new folder name.' : 'This folder does not exist or could not be opened.');
  }
}

function modelSelection(input, description) {
  const provider = validateProvider(input?.provider);
  const model = provider.models?.find?.((entry) => entry?.id === input.model);
  if (!model || model.id.length > 400 || provider.enabled === false ||
      model.enabled === false || inferModelKind(model) !== 'chat')
    throw new ApiError(`Choose an enabled chat model for ${description}.`);
  return { provider, model: model.id, name: model.name?.trim() || model.id, icon: model.icon || provider.icon };
}

function modelReference(value) {
  if (value == null) return null;
  const { providerId, modelId } = value;
  if ([providerId, modelId].some((id) => typeof id !== 'string' || !id.trim() || id.length > 400))
    throw new ApiError('Choose a valid model for this conversation.');
  return { providerId, modelId };
}

function boundedText(value, limit, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit)
    throw new ApiError(`Enter ${label} up to ${limit.toLocaleString()} characters.`);
  return value.trim();
}

function routeId(value, pattern) {
  if (!pattern.test(value)) throw new ApiError('Agent item not found.', 404);
  return value;
}

function sanitize(value, secrets) {
  if (typeof value === 'string') {
    for (const secret of secrets) value = value.replaceAll(secret, '[redacted]');
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => sanitize(item, secrets));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitize(item, secrets)]));
  return value;
}

const summary = ({ id, title, createdAt, updatedAt, model }) => ({
  id, title, model: model ?? null, time: { created: createdAt, updated: updatedAt },
});

function messagePage(messages, cursor) {
  const end = cursor ? messages.findIndex((message) => message.info.id === cursor) : messages.length;
  if (end < 0) throw new ApiError('This history page is no longer available.', 404);
  const start = Math.max(0, end - 60);
  return { messages: messages.slice(start, end), before: start ? messages[start].info.id : null };
}

const publicQueue = (queue = []) => queue.map(({ id, prompt, mode, createdAt }) => ({ id, prompt, mode, createdAt }));

export function createAgentRouter({ fetchImpl, root = defaultAgentRoot, remoteModel, remotePolicy, remoteSearch, accountModels, accountExtensions } = {}) {
  const router = express.Router();
  router.use(localOnly);
  const history = createAgentHistory(root);
  const runs = new Map();
  const changes = new Set();
  const draining = new Set();
  let edits = Promise.resolve();
  let workspaceWrites = Promise.resolve();
  let stopping = false;
  const projectFile = (id) => path.join(root, 'projects', id + '.json');
  const fullAccess = { id: FULL_ACCESS_WORKSPACE, scope: 'full' };
  const extensions = () => resolveAgentExtensions({ root, accountExtensions });

  async function readProject(id) {
    routeId(id, uuid);
    try {
      return JSON.parse(await readFile(projectFile(id), 'utf8'));
    } catch {
      throw new ApiError('Agent project not found.', 404);
    }
  }

  async function allProjects() {
    const files = await readdir(path.join(root, 'projects')).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return Promise.all(files.filter((name) => name.endsWith('.json') && uuid.test(name.slice(0, -5)))
      .map((name) => readProject(name.slice(0, -5))));
  }

  router.get('/folders', async (req, res) => {
    if (req.query.path !== undefined && typeof req.query.path !== 'string')
      throw new ApiError('Choose a folder on this computer.');
    const directory = await projectFolder(req.query.path, 'full', false);
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => {
      throw new ApiError('This folder could not be opened.', 403);
    });
    const home = os.homedir();
    const locations = await Promise.all([
      ['Home', home], ['Desktop', path.join(home, 'Desktop')],
      ['Documents', path.join(home, 'Documents')], ['Downloads', path.join(home, 'Downloads')],
      [path.parse(directory).root, path.parse(directory).root],
    ].map(async ([name, target]) => {
      const info = await stat(target).catch(() => null);
      return info?.isDirectory() ? { name, path: target } : null;
    }));
    const directories = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((entry) => ({ name: entry.name, path: path.join(directory, entry.name) }));
    res.json({
      path: directory,
      parent: path.dirname(directory) === directory ? null : path.dirname(directory),
      directories,
      locations: locations.filter(Boolean),
    });
  });

  router.get('/projects', async (req, res) => {
    res.json((await allProjects()).filter((item) => item.scope === 'project').sort((a, b) => b.createdAt - a.createdAt));
  });

  router.post('/projects', async (req, res) => {
    const { scope = 'project', directory, name, create, folderName } = req.body ?? {};
    if (scope !== 'project') throw new ApiError('Start a conversation outside a workspace to use Full Access.');
    const register = workspaceWrites.then(async () => {
      await mkdir(path.join(root, 'projects'), { recursive: true, mode: 0o700 });
      let target = directory;
      if (folderName !== undefined) {
        const child = boundedText(folderName, 140, 'a folder name');
        if (child === '.' || child === '..' || /[\\/:*?"<>|\x00-\x1f]/.test(child))
          throw new ApiError('Enter a folder name without path separators or special characters.');
        if (typeof directory !== 'string' || !directory.trim())
          throw new ApiError('Choose where to create the new folder.');
        const parent = await projectFolder(directory, 'full', false);
        target = path.join(parent, child);
      }
      const resolved = await projectFolder(target, 'project', create === true || folderName !== undefined, await realpath(root));
      const existing = (await allProjects()).find((item) => item.scope === 'project' && item.directory === resolved);
      if (existing) return { status: 200, project: existing };
      const project = {
        id: randomUUID(),
        name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : path.basename(resolved) || resolved,
        directory: resolved, scope, createdAt: Date.now(),
      };
      await writeAgentRecord(projectFile(project.id), project);
      return { status: 201, project };
    });
    workspaceWrites = register.catch(() => {});
    const { status, project } = await register;
    res.status(status).json(project);
  });

  router.get('/mcp', async (req, res) => {
    const { mcp } = await extensions();
    res.json({ servers: maskMcpServers(mcp) });
  });

  router.put('/mcp', async (req, res) => {
    const current = await readMcpServers(root);
    const next = mergeMcpSecrets(normalizeMcpServers(req.body?.servers), current);
    const saved = await writeMcpServers(root, next);
    res.json({ servers: maskMcpServers(saved) });
  });

  router.post('/mcp/test', async (req, res) => {
    const { mcp: current } = await extensions();
    const servers = mergeMcpSecrets(normalizeMcpServers(req.body?.servers ?? []), current);
    const target = servers.find((server) => server.id === req.body?.id) ??
      servers.find((server) => server.name === req.body?.name);
    if (!target) throw new ApiError('Choose an MCP server to test.', 404);
    const signal = AbortSignal.timeout(10_000);
    res.json({ tools: await testMcpServer(target, fetchImpl, signal) });
  });

  router.get('/skills', async (req, res) => {
    const { skills } = await extensions();
    res.json({ skills });
  });

  router.get('/extensions', async (req, res) => {
    const { skills, mcp } = await extensions();
    res.json({ skills, mcp: maskMcpServers(mcp) });
  });

  router.put('/skills', async (req, res) => {
    const skills = await writeSkills(root, normalizeSkills(req.body?.skills));
    res.json({ skills });
  });

  router.param('projectId', async (req, res, next, id) => {
    try {
      const project = id === FULL_ACCESS_WORKSPACE ? fullAccess : await readProject(id);
      const relay = remotePolicy?.(req);
      if (relay && project.scope === 'full' && !relay.fullAccess)
        throw new ApiError('Enable remote Full Access on that computer to open this conversation.', 403);
      if (project.scope === 'full') await history.prepareFullAccess(allProjects);
      req.agentProject = project.scope === 'full' ? fullAccess : project;
      next();
    } catch (error) {
      next(error);
    }
  });
  router.param('agentSession', (req, res, next, id) => {
    routeId(id, agentSessionId);
    next();
  });
  const sessions = '/projects/:projectId/sessions';
  const session = sessions + '/:agentSession';
  const key = (req) => req.agentProject.id + '/' + req.params.agentSession;
  const active = (req) => runs.get(key(req));
  const get = (req) => history.read(req.agentProject.id, req.params.agentSession);
  async function current(req) {
    const run = active(req);
    return run ? { ...sanitize(run.record, run.secrets), model: run.record.model } : get(req);
  }

  async function change(req, operation) {
    const id = key(req);
    if (runs.has(id) || changes.has(id) || draining.has(id))
      throw new ApiError('This conversation is busy. Try again when it finishes.', 409);
    changes.add(id);
    try { return await operation(req.agentProject.id, await get(req)); }
    finally { changes.delete(id); }
  }

  router.get(sessions, async (req, res) => {
    const project = req.agentProject.id;
    res.json((await history.list(project)).map((item) => ({ ...summary(item), busy: runs.has(project + '/' + item.id) })));
  });
  router.post(sessions, async (req, res) => {
    const time = Date.now();
    const record = {
      id: 'ses_' + randomUUID().replaceAll('-', ''),
      title: 'New conversation',
      model: modelReference(req.body?.model),
      createdAt: time, updatedAt: time, messages: [], changes: [], todo: [], queue: [],
    };
    await history.save(req.agentProject.id, record);
    res.status(201).json(summary(record));
  });

  router.get(session, async (req, res) => {
    const record = await current(req);
    const run = active(req);
    const request = run?.pending;
    res.json({
      session: summary(record),
      ...messagePage(record.messages),
      approvals: request?.kind === 'approval' ? [sanitize(request.request, run.secrets)] : [],
      questions: request?.kind === 'question' ? [sanitize(request.request, run.secrets)] : [],
      todo: record.todo,
      queue: publicQueue(record.queue),
      steering: run?.steering?.length || 0,
      busy: !!run,
      error: record.error || '',
    });
  });
  router.get(session + '/history', async (req, res) => {
    const record = await current(req);
    const before = boundedText(req.query.before, 600, 'a history cursor');
    res.json(messagePage(record.messages, before));
  });
  router.get(session + '/changes', async (req, res) => {
    const record = await current(req);
    res.json(record.changes.map(({ diff, ...item }) => item));
  });
  router.patch(session, async (req, res) => {
    const { title, model } = req.body ?? {};
    if (title === undefined && model === undefined) throw new ApiError('Provide a title or a model for this conversation.');
    const nextTitle = title === undefined ? undefined : boundedText(title, 100, 'a session title');
    const nextModel = model === undefined ? undefined : modelReference(model);
    const record = await change(req, async (project, item) => {
      if (nextTitle !== undefined) {
        item.title = nextTitle;
        item.manualTitle = true;
      }
      if (nextModel !== undefined) item.model = nextModel;
      await history.save(project, item);
      return item;
    });
    res.json(summary(record));
  });
  router.delete(session, async (req, res) => {
    await change(req, (project, record) => history.delete(project, record.id));
    res.sendStatus(204);
  });

  function queueEntry(body) {
    const prompt = boundedText(body?.prompt, 60_000, 'a task');
    if (!modes.has(body?.mode)) throw new ApiError('Choose an approval mode.');
    return {
      id: randomUUID(), prompt, mode: body.mode, createdAt: Date.now(),
      body: {
        prompt, mode: body.mode, acknowledge: body.acknowledge === true,
        selection: body.selection ?? null, classifier: body.classifier ?? null, web: body.web ?? null,
      },
    };
  }

  async function startTask(req, body, carry = [], fromQueue = false) {
    const { prompt, mode, selection, classifier: input, acknowledge, web: webInput } = body ?? {};
    const relay = remotePolicy?.(req);
    if (relay && mode === 'none' && !relay.unattended)
      throw new ApiError('Enable remote Don’t ask me on this computer first.', 403);
    if (!modes.has(mode)) throw new ApiError('Choose an approval mode.');
    if (mode === 'none' && acknowledge !== true)
      throw new ApiError('Confirm approval-free mode before sending a task.');
    const useAccount = !relay && selection?.providerId && accountModels;
    const web = agentSearchSettings(webInput, Boolean(relay || useAccount));
    const linked = useAccount ? await accountModels(req, selection, mode === 'auto' ? input : null, web) : null;
    const search = !web.enabled ? null : relay ? remoteSearch?.(req, web.provider) : linked
      ? linked.search : (name, args, signal) => runAgentSearch(web, name, args, fetchImpl, signal);
    if (web.enabled && !search) throw new ApiError('Web search is unavailable in this Agent session.', 503);
    const selected = modelSelection(linked?.selection || selection, 'the agent');
    const model = modelReference({ providerId: selected.provider.id, modelId: selected.model });
    const classifier = mode === 'auto' ? modelSelection(linked?.classifier || input, 'approval screening') : null;
    if (classifier && classifier.model === selected.model && classifier.provider.id === selected.provider.id)
      throw new ApiError('Choose a classifier model different from the agent model.');
    const text = boundedText(prompt, 60_000, 'a task');
    const project = req.agentProject;
    const id = key(req);
    if (runs.has(id) || changes.has(id) || (draining.has(id) && !fromQueue))
      throw new ApiError('This conversation is busy.', 409);
    changes.add(id);
    try {
      const record = await get(req);
      if (record.model && (record.model.providerId !== model.providerId || record.model.modelId !== model.modelId))
        throw new ApiError('This conversation is configured for another model. Refresh its model choice and try again.', 409);
      const savedDirectory = project.scope === 'full' ? record.directory : project.directory;
      const directory = await projectFolder(savedDirectory, project.scope, false, project.scope === 'project' ? await realpath(root) : undefined);
      if (savedDirectory && directory !== savedDirectory)
        throw new ApiError('The project path changed. Add the folder again to grant access.');
      if (stopping) throw new ApiError('Hydroxide is shutting down.', 503);
      if (runs.size >= 8) throw new ApiError('Stop an active Agent task before starting another.', 429);
      const secrets = [...new Set([...providerSecrets(selected.provider), ...providerSecrets(classifier?.provider), web.apiKey])].filter(Boolean);
      if (!record.messages.length && !record.manualTitle) {
        const title = text.replace(/\s+/g, ' ');
        record.title = title.length > 64 ? title.slice(0, 61) + '…' : title;
      }
      record.error = '';
      if (project.scope === 'full') record.directory = directory;
      record.model = model;
      record.messages.push(makeAgentMessage('user', text));
      record.queue = record.queue || [];
      const run = {
        record, secrets, remote: !!relay, controller: new AbortController(), pending: null,
        queue: carry, steering: [], req, project, sessionId: record.id,
      };
      const save = () => {
        record.updatedAt = Date.now();
        record.queue = publicQueue(run.queue);
        // The queue lives only while the process runs; do not restore stale work after a restart.
        return history.save(project.id, { ...sanitize(record, secrets), model: record.model, queue: [] });
      };
      run.save = save;
      await save();
      if (stopping) throw new ApiError('Hydroxide is shutting down.', 503);
      const { mcp: mcpServers, skills } = await extensions();
      runs.set(id, run);
      const commit = (runtime, edit, signal) => {
        const task = edits.then(() => {
          signal.throwIfAborted();
          return runtime.files('commit', edit);
        });
        edits = task.catch(() => {});
        return task;
      };
      run.done = runAgent({
        run, project: { ...project, directory }, selected, mode, classifier,
        fetchImpl: remoteModel?.(req) || linked?.fetchImpl || fetchImpl, mcpFetch: fetchImpl,
        save, commit, web, search, mcpServers, skills,
      })
        .catch(() => { console.error('Hydroxide could not save an Agent task to disk.'); })
        .finally(() => {
          runs.delete(id);
          void drainQueue(run);
        });
      return run;
    } finally {
      changes.delete(id);
    }
  }

  async function drainQueue(finished) {
    if (stopping) {
      finished.queue = [];
      return;
    }
    if (!finished.queue?.length) return;
    const id = finished.project.id + '/' + finished.sessionId;
    draining.add(id);
    const entry = finished.queue.shift();
    try {
      await startTask(finished.req, entry.body, finished.queue, true);
    } catch (error) {
      const record = await history.read(finished.project.id, finished.sessionId).catch(() => null);
      if (record) {
        record.error = error instanceof ApiError
          ? error.message
          : 'Hydroxide could not start the queued message. Try sending it again.';
        record.queue = [];
        await history.save(finished.project.id, record).catch(() => {});
      }
      if (finished.queue.length) void drainQueue(finished);
    } finally {
      draining.delete(id);
    }
  }

  router.post(session + '/prompt', async (req, res) => {
    const body = req.body ?? {};
    const run = active(req);
    if (run) {
      if (body.queue !== true) throw new ApiError('This conversation is busy.', 409);
      if (run.queue.length >= MAX_QUEUE) throw new ApiError('This conversation already has the maximum number of queued messages.', 429);
      const entry = queueEntry(body);
      run.queue.push(entry);
      run.record.queue = publicQueue(run.queue);
      await run.save?.();
      res.status(202).json({ queued: true, queue: publicQueue(run.queue) });
      return;
    }
    await startTask(req, body);
    res.status(202).json({ busy: true });
  });

  router.post(session + '/steer', async (req, res) => {
    const run = active(req);
    if (!run) throw new ApiError('This conversation is not running.', 409);
    const message = boundedText(req.body?.message, 8_000, 'steering guidance');
    run.steering = run.steering || [];
    if (run.steering.length >= MAX_STEERING)
      throw new ApiError('The agent already has several steering messages to apply.', 429);
    run.steering.push(message);
    res.status(202).json({ steering: run.steering.length });
  });

  router.delete(session + '/queue/:queueId', async (req, res) => {
    routeId(req.params.queueId, uuid);
    const run = active(req);
    if (!run) {
      await get(req);
      throw new ApiError('This queued message is no longer waiting.', 404);
    }
    const next = run.queue.filter((entry) => entry.id !== req.params.queueId);
    if (next.length === run.queue.length) throw new ApiError('This queued message is no longer waiting.', 404);
    run.queue = next;
    run.record.queue = publicQueue(next);
    await run.save?.();
    res.sendStatus(204);
  });

  router.post(session + '/stop', async (req, res) => {
    const run = active(req);
    if (run) {
      run.queue = [];
      run.record.queue = [];
      run.controller.abort(new Error('Agent task stopped.'));
    } else await get(req);
    res.sendStatus(204);
  });

  function pending(req, kind) {
    const request = active(req)?.pending;
    if (!request || request.kind !== kind || request.request.id !== req.params.requestId)
      throw new ApiError('This request is no longer pending.', 404);
    return request;
  }
  router.post(session + '/approval/:requestId', (req, res) => {
    const { reply } = req.body ?? {};
    if (reply !== 'once' && reply !== 'reject') throw new ApiError('Choose whether to approve this action.');
    const action = pending(req, 'approval');
    if (action.request.checking) throw new ApiError('Wait for the approval classifier to finish.', 409);
    action.resolve(reply === 'once');
    res.sendStatus(204);
  });
  router.post(session + '/question/:requestId', (req, res) => {
    const action = pending(req, 'question');
    const questions = action.request.questions;
    const answers = req.body?.answers;
    if (answers != null && (!Array.isArray(answers) || answers.length !== questions.length ||
        answers.some((items, index) => !Array.isArray(items) || !items.length ||
          items.length > (questions[index].multiple ? 6 : 1) ||
          items.some((text) => typeof text !== 'string' || !text.trim() || text.length > 1500))))
      throw new ApiError('Answer each question before submitting.');
    action.resolve(answers);
    res.sendStatus(204);
  });
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(error.status || 500).json({
      error: error instanceof ApiError ? error.message : 'Hydroxide could not complete this agent request.',
    });
  });

  return {
    router,
    stopRemote() {
      for (const run of runs.values())
        if (run.remote) run.controller.abort(new Error('Remote access was disconnected.'));
    },
    close() {
      stopping = true;
      const activeRuns = [...runs.values()];
      for (const run of activeRuns) run.controller.abort(new Error('Hydroxide is shutting down.'));
      return Promise.allSettled(activeRuns.map((run) => run.done));
    },
  };
}
