import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const FILE_LIMIT = 256 * 1024;
const version = (bytes) => createHash('sha256').update(bytes).digest('hex');
const inside = (root, target) => {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

async function resolveTarget(root, name, scoped) {
  if (typeof name !== 'string' || !name.trim() || name.length > 4096 || name.includes('\0'))
    throw new Error('Provide a valid file path.');
  const pending = [];
  let target = path.resolve(root, name);
  while (true) {
    if (scoped && !inside(root, target)) throw new Error('This path is outside the project folder.');
    try {
      const canonical = path.join(await realpath(target), ...pending);
      if (scoped && !inside(root, canonical)) throw new Error('This path is outside the project folder.');
      return canonical;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(target);
      if (parent === target) throw error;
      pending.unshift(path.basename(target));
      target = parent;
    }
  }
}

async function snapshot(target) {
  const info = await stat(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return { content: null, version: null };
  if (!info.isFile()) throw new Error('Choose a regular file.');
  if (info.size > FILE_LIMIT) throw new Error('This file is too large for the file tools.');
  const handle = await open(target, 'r');
  try {
    const bytes = Buffer.alloc(info.size + 1);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead > info.size) throw new Error('This file changed while it was being read. Try again.');
    const content = bytes.subarray(0, bytesRead);
    if (content.includes(0)) throw new Error('The file tools support text files.');
    return { content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content), version: version(content), mode: info.mode & 0o777 };
  } finally {
    await handle.close();
  }
}

async function findMatches(directory, root, query, scoped, signal) {
  const files = [];
  const matches = [];
  const pending = [directory];
  let scanned = 0;
  let characters = 0;
  const omitted = new Set(['.git', 'node_modules', 'vendor', 'dist', 'build', '.venv']);
  while (pending.length && scanned < 2500 && matches.length < 80 && characters < 16_000_000) {
    signal?.throwIfAborted();
    const current = await resolveTarget(root, pending.shift(), scoped).catch(() => null);
    if (!current) continue;
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const item of entries) {
      signal?.throwIfAborted();
      if (scanned++ >= 2500 || matches.length >= 80 || characters >= 16_000_000) break;
      if (omitted.has(item.name)) continue;
      const target = path.join(current, item.name);
      if (item.isDirectory()) {
        pending.push(target);
      } else if (item.isFile()) {
        const file = path.relative(root, target);
        if (file.toLowerCase().includes(query) && files.length < 80) files.push(file);
        const safeTarget = await resolveTarget(root, target, scoped).catch(() => null);
        if (!safeTarget) continue;
        const content = (await snapshot(safeTarget).catch(() => null))?.content;
        characters += content?.length || 0;
        if (!content?.toLowerCase().includes(query)) continue;
        for (const [index, line] of content.split(/\r?\n/).entries()) {
          if (line.toLowerCase().includes(query)) matches.push({ file, line: index + 1, text: line.slice(0, 400) });
          if (matches.length >= 80) break;
        }
      }
    }
  }
  return { files, matches, truncated: scanned >= 2500 || matches.length >= 80 || characters >= 16_000_000 };
}

export async function fileAction(directory, scoped, action, args, signal) {
  const target = await resolveTarget(directory, args.path, scoped);
  signal?.throwIfAborted();
  if (action === 'resolve') return target;
  if (action === 'directory') {
    if (!(await stat(target)).isDirectory()) throw new Error('Choose a directory.');
    return target;
  }
  if (action === 'list') {
    const entries = await readdir(target, { withFileTypes: true });
    return { entries: entries.slice(0, 250).map((item) => ({
      name: item.name, type: item.isDirectory() ? 'directory' : item.isSymbolicLink() ? 'symlink' : 'file',
    })), truncated: entries.length > 250 };
  }
  if (action === 'search') {
    if (!(await stat(target)).isDirectory()) throw new Error('Choose a directory to search.');
    return findMatches(target, directory, args.query.toLowerCase(), scoped, signal);
  }
  if (action === 'inspect') return { ...await snapshot(target), path: target };
  if (action !== 'commit') throw new Error('Unknown filesystem action.');
  if (target !== args.target) throw new Error('The file path changed since review. Request approval for the new path.');
  const current = await snapshot(target);
  if (current.version !== args.version)
    throw new Error('The file changed since review. Read it and request approval for the updated edit.');
  if (args.content === null) {
    signal?.throwIfAborted();
    await unlink(target);
    return;
  }
  if (Buffer.byteLength(args.content) > FILE_LIMIT) throw new Error('The new file content is too large.');
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = path.join(path.dirname(target), '.hydroxide-' + randomUUID());
  try {
    await writeFile(temporary, args.content, { mode: current.mode ?? 0o666, flag: 'wx' });
    signal?.throwIfAborted();
    await rename(temporary, target);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
