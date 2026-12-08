import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { FULL_ACCESS_WORKSPACE } from '../shared/agent-workspaces.js';
import { ApiError } from './providers.mjs';

export const agentSessionId = /^ses_[\da-z]+$/i;

export async function writeAgentRecord(file, value) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function importLegacySessions(database) {
  try {
    const { readLegacySessions } = await import('./agent-legacy.mjs');
    return readLegacySessions(database);
  } catch (error) {
    if (error.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw error;
    // Node 22.12 exposes its built-in SQLite reader only behind a startup flag.
    const script = fileURLToPath(new URL('./agent-legacy.mjs', import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-sqlite', script, database], {
      windowsHide: true, timeout: 60_000, maxBuffer: 64 * 1024 * 1024,
    });
    return JSON.parse(stdout);
  }
}

export function createAgentHistory(root) {
  const ready = new Map();
  let fullAccessReady;
  const folder = (project) => path.join(root, 'sessions', project);
  const filename = (project, id) => path.join(folder(project), id + '.json');
  const missing = (error) => {
    if (error.code === 'ENOENT') return false;
    throw error;
  };
  const exists = (file) => access(file).then(() => true, missing);

  function initialize(project) {
    if (!ready.has(project)) ready.set(project, (async () => {
      await mkdir(folder(project), { recursive: true, mode: 0o700 });
      const marker = path.join(folder(project), '.legacy-imported');
      if (await exists(marker)) return;
      const legacy = path.join(root, 'runtime', project, 'data', 'opencode', 'opencode.db');
      if (await exists(legacy)) {
        try {
          for (const record of await importLegacySessions(legacy)) {
            const file = filename(project, record.id);
            if (!await exists(file)) await writeAgentRecord(file, record);
          }
        } catch {
          throw new ApiError('Could not import the previous Agent history. Its original data is still on disk.', 500);
        }
      }
      await writeAgentRecord(marker, { version: 1 });
    })().catch((error) => { ready.delete(project); throw error; }));
    return ready.get(project);
  }

  async function read(project, id) {
    if (!agentSessionId.test(id)) throw new ApiError('Agent conversation not found.', 404);
    await initialize(project);
    const file = await readFile(filename(project, id), 'utf8').catch(missing);
    if (!file) throw new ApiError('Agent conversation not found.', 404);
    return JSON.parse(file);
  }

  async function records(project) {
    await initialize(project);
    const ids = (await readdir(folder(project))).filter((name) =>
      name.endsWith('.json') && agentSessionId.test(name.slice(0, -5)),
    ).map((name) => name.slice(0, -5));
    return (await Promise.all(ids.map((id) => read(project, id).catch((error) => {
      if (error.status === 404) return null;
      throw error;
    })))).filter(Boolean);
  }

  return {
    read,
    async list(project) {
      return (await records(project)).filter((record) => !record.parentId).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    prepareFullAccess(projects) {
      fullAccessReady ??= (async () => {
        await initialize(FULL_ACCESS_WORKSPACE);
        const marker = path.join(folder(FULL_ACCESS_WORKSPACE), '.workspaces-imported');
        if (await exists(marker)) return;
        for (const project of (await projects()).filter((item) => item.scope === 'full')) {
          for (const record of await records(project.id)) {
            const destination = filename(FULL_ACCESS_WORKSPACE, record.id);
            if (!await exists(destination))
              await writeAgentRecord(destination, { ...record, directory: record.directory || project.directory });
          }
        }
        await writeAgentRecord(marker, { version: 1 });
      })().catch((error) => { fullAccessReady = undefined; throw error; });
      return fullAccessReady;
    },
    async save(project, record) {
      await initialize(project);
      await writeAgentRecord(filename(project, record.id), record);
    },
    async delete(project, id) {
      await initialize(project);
      await unlink(filename(project, id));
    },
  };
}
