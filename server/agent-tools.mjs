import path from 'node:path';

const string = { type: 'string' };
const integer = { type: 'integer' };
const readFields = { path: string, start: integer, limit: integer };
const terminalFields = { command: string, workdir: string, timeout: integer };
const define = (name, description, properties, required) => ({
  name, description, parameters: { type: 'object', properties, required, additionalProperties: false },
});
const states = ['pending', 'in_progress', 'completed', 'cancelled'];
export const agentTools = [
  define('list', 'List the entries in a directory. Use "." for the project root.', { path: string }, []),
  define('read', 'Read a range of lines from a UTF-8 text file.', readFields, ['path']),
  define('read_many', 'Read up to eight independent text files or line ranges together. Choose this over separate reads when inspecting related files.', {
    files: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'object', properties: readFields, required: ['path'], additionalProperties: false } },
  }, ['files']),
  define('search', 'Find filenames and text lines containing a literal query, ignoring case.', { path: string, query: string }, ['query']),
  define('write', 'Create a text file or replace its full contents. The edit follows the workspace approval policy.',
    { path: string, content: string }, ['path', 'content']),
  define('edit', 'Replace one unique exact string in an existing text file. Preserve surrounding content.',
    { path: string, search: string, replacement: string }, ['path', 'search', 'replacement']),
  define('remove', 'Remove one text file. Use only when deletion is required by the task.', { path: string }, ['path']),
  define('terminal', 'Run a command in the current workspace shell. Use workdir to select a directory and timeout for longer commands in milliseconds (maximum 600000).',
    terminalFields, ['command']),
  define('terminal_batch', 'Review and run up to six commands in order. Use one batch for related commands. Stops after the first nonzero exit by default.', {
    commands: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'object', properties: terminalFields, required: ['command'], additionalProperties: false } },
    continueOnError: { type: 'boolean' },
  }, ['commands']),
  define('batch', 'Run up to twelve tool calls as one bulk action. Choose this for related reads, edits, searches, or commands instead of separate turns. Each call reports its own result, and one failed call does not stop the others.', {
    calls: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'object', properties: {
      tool: { type: 'string', description: 'The exact name of an available tool.' }, args: { type: 'object' },
    }, required: ['tool'], additionalProperties: false } },
  }, ['calls']),
  define('skill', 'Load the complete instructions for one installed skill before you do work that the skill covers.', { name: string }, ['name']),
  define('checklist', 'Replace the visible session checklist with the current plan and progress.', {
    items: { type: 'array', items: { type: 'object', properties: { content: string, status: { type: 'string', enum: states } },
      required: ['content', 'status'], additionalProperties: false } },
  }, ['items']),
  define('ask_user', 'Ask the user one question with optional suggested answers when a decision is needed.', {
    question: string, options: { type: 'array', items: string }, multiple: { type: 'boolean' },
  }, ['question']),
];

function text(value, field, maximum, empty = false) {
  if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > maximum)
    throw new Error(`Provide ${field} as text up to ${maximum.toLocaleString()} characters.`);
  return value;
}

function lines(value) {
  if (value === null || value === '') return [];
  return value.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
}

function describeChange(file, before, after) {
  const old = lines(before);
  const next = lines(after);
  let start = 0;
  let common = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  while (common < old.length - start && common < next.length - start &&
         old[old.length - common - 1] === next[next.length - common - 1]) common++;
  const removed = old.slice(start, old.length - common);
  const added = next.slice(start, next.length - common);
  const raw = (value) => value === null ? 'absent' : value.endsWith('\r\n') ? 'CRLF newline' :
    value.endsWith('\n') ? 'LF newline' : 'no final newline';
  const diff = [
    `--- ${before === null ? '/dev/null' : file}`, `+++ ${after === null ? '/dev/null' : file}`,
    `@@ -${start + 1},${removed.length} +${start + 1},${added.length} @@`,
    ...removed.map((line) => '-' + line), ...added.map((line) => '+' + line),
    ...(raw(before) !== raw(after) ? [`\\ File ending: ${raw(before)} → ${raw(after)}`] : []),
    ...(before !== after && !removed.length && !added.length ? ['\\ Line endings changed.'] : []),
  ].join('\n');
  return { file, before, after, additions: added.length, deletions: removed.length, diff };
}

export async function executeAgentTool(name, args, context) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Provide a JSON object for tool arguments.');
  const { runtime, record, approve, ask, commit, invoke, skills, signal } = context;
  async function readPath(file) {
    const resolved = await runtime.files('resolve', { path: file });
    const relative = path.relative(runtime.directory, resolved);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
      await approve({ permission: 'external_directory', patterns: [resolved], metadata: { filepath: resolved } });
    return resolved;
  }
  async function readFile(item, resolved, outputLimit) {
    const { content } = await runtime.files('inspect', { path: resolved });
    if (content === null) throw new Error('File not found.');
    const start = Number.isSafeInteger(item.start) ? Math.max(1, item.start) : 1;
    const limit = Number.isSafeInteger(item.limit) ? Math.max(1, Math.min(400, item.limit)) : 200;
    const source = lines(content);
    const view = source.slice(start - 1, start - 1 + limit).map((line, i) => `${start + i}: ${line}`).join('\n');
    return { path: item.path, totalLines: source.length, text: view.slice(0, outputLimit), truncated: view.length > outputLimit };
  }
  async function prepareCommand(item) {
    const command = text(item?.command, 'a command', 12_000);
    const cwd = await runtime.files('directory', { path: item.workdir ?? '.' });
    const timeout = item.timeout === undefined ? 120_000 : item.timeout;
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 600_000)
      throw new Error('Provide a timeout between 1 and 600,000 milliseconds.');
    return { command, cwd, timeout };
  }
  async function runCommand({ command, cwd, timeout }) {
    if (await runtime.files('directory', { path: cwd }) !== cwd)
      throw new Error('The working directory changed since review. Request a fresh approval.');
    return runtime.shell(command, cwd, timeout);
  }
  if (name === 'list') return runtime.files('list', { path: await readPath(args.path ?? '.') });
  if (name === 'search')
    return runtime.files('search', { path: await readPath(args.path ?? '.'), query: text(args.query, 'a search query', 200) });
  if (name === 'read') return readFile(args, await readPath(args.path), 24_000);
  if (name === 'read_many') {
    if (!Array.isArray(args.files) || args.files.length < 1 || args.files.length > 8)
      throw new Error('Provide one to eight files to read.');
    const prepared = [];
    for (const item of args.files) {
      try { prepared.push({ item, path: await readPath(item?.path) }); }
      catch (error) { prepared.push({ error: error.message, path: item?.path }); }
    }
    const outputLimit = Math.floor(48_000 / prepared.length);
    return { files: await Promise.all(prepared.map(async (entry) => {
      if (entry.error) return entry;
      try { return await readFile(entry.item, entry.path, outputLimit); }
      catch (error) { return { path: entry.item.path, error: error.message }; }
    })) };
  }
  if (name === 'terminal') {
    const command = await prepareCommand(args);
    await approve({ permission: 'terminal', patterns: [command.command], metadata: { command: command.command, workdir: command.cwd } });
    return runCommand(command);
  }
  if (name === 'terminal_batch') {
    if (!Array.isArray(args.commands) || args.commands.length < 1 || args.commands.length > 6)
      throw new Error('Provide one to six terminal commands.');
    const commands = await Promise.all(args.commands.map(prepareCommand));
    const preview = commands.map(({ command, cwd, timeout }, index) =>
      `[${index + 1}] ${cwd} (${timeout} ms)\n${command}`,
    ).join('\n\n');
    await approve({ permission: 'terminal', patterns: commands.map(({ command }) => command), metadata: { command: preview, commands } });
    const results = [];
    const limit = Math.floor(30_000 / commands.length);
    for (const item of commands) {
      const result = await runCommand(item);
      results.push({ ...result, output: result.output.slice(0, limit), stderr: result.stderr.slice(0, limit) });
      if (result.code !== 0 && args.continueOnError !== true) break;
    }
    return { results, skipped: commands.length - results.length };
  }
  if (['write', 'edit', 'remove'].includes(name)) {
    const filePath = text(args.path, 'a file path', 4096);
    const current = await runtime.files('inspect', { path: filePath });
    let content = null;
    if (name === 'write') content = text(args.content, 'file content', 256 * 1024, true);
    else if (current.content === null) throw new Error('File not found.');
    else if (name === 'edit') {
      const ending = current.content.includes('\r\n') ? '\r\n' : '\n';
      const search = text(args.search, 'the exact text to replace', 100_000).replace(/\r?\n/g, ending);
      const replacement = text(args.replacement, 'replacement text', 160_000, true).replace(/\r?\n/g, ending);
      const position = current.content.indexOf(search);
      if (position < 0 || current.content.indexOf(search, position + 1) >= 0)
        throw new Error('The search text must exactly match one occurrence. Read the file and use more context.');
      content = current.content.slice(0, position) + replacement + current.content.slice(position + search.length);
    }
    if (content === current.content) return { path: filePath, message: 'The file already has this content.' };
    const location = path.relative(runtime.directory, current.path);
    const change = describeChange(location, current.content, content);
    await approve({
      permission: 'edit', patterns: [location],
      metadata: { filepath: location, diff: change.diff, files: [{ type: name === 'remove' ? 'delete' : 'change' }] },
    });
    await commit({ path: filePath, target: current.path, version: current.version, content });
    const prior = record.changes.find((item) => item.file === location);
    record.changes = record.changes.filter((item) => item.file !== location);
    const original = prior ? prior.before : current.content;
    if (original !== content) record.changes.push(describeChange(location, original, content));
    return { path: location, additions: change.additions, deletions: change.deletions, removed: name === 'remove' };
  }
  if (name === 'batch') {
    if (!Array.isArray(args.calls) || args.calls.length < 1 || args.calls.length > 12)
      throw new Error('Provide one to twelve tool calls.');
    if (typeof invoke !== 'function') throw new Error('Bulk execution is unavailable in this session.');
    const results = [];
    for (const call of args.calls) {
      if (signal?.aborted) throw signal.reason;
      if (!call || typeof call.tool !== 'string' || !call.tool.trim() || call.tool === 'batch') {
        results.push({ tool: call?.tool || 'tool', error: 'Choose one available tool for each call.' });
        continue;
      }
      try {
        results.push({ tool: call.tool, result: await invoke(call.tool, call.args ?? {}) });
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        results.push({ tool: call.tool, error: error?.message || 'The tool call failed.' });
      }
    }
    return { results };
  }
  if (name === 'skill') {
    const requested = text(args.name, 'a skill name', 60).toLowerCase();
    const installed = (skills || []).filter((skill) => skill.enabled !== false);
    const skill = installed.find((item) => item.name.toLowerCase() === requested);
    if (!skill) throw new Error(installed.length
      ? 'Skill not found. Choose one of: ' + installed.map((item) => item.name).join(', ') + '.'
      : 'No skills are installed. Continue with the available tools.');
    if (!skill.instructions.trim()) throw new Error('This skill has no instructions yet. Continue with the available tools.');
    return { name: skill.name, description: skill.description, instructions: skill.instructions };
  }
  if (name === 'checklist') {
    if (!Array.isArray(args.items) || args.items.length > 25) throw new Error('Provide up to 25 checklist items.');
    record.todo = args.items.map((item) => {
      if (!states.includes(item?.status)) throw new Error('Choose a valid checklist status.');
      return { content: text(item.content, 'a checklist item', 240), status: item.status };
    });
    return { items: record.todo };
  }
  if (name === 'ask_user') {
    const question = text(args.question, 'a question', 1000);
    const options = args.options ?? [];
    if (!Array.isArray(options) || options.length > 6) throw new Error('Provide up to six suggested answers.');
    return ask([{
      question, options: [...new Set(options.map((item) => text(item, 'an answer option', 120)))].map((label) => ({ label })),
      multiple: args.multiple === true, custom: true,
    }]);
  }
  throw new Error('Unknown agent tool. Choose one of the available tools.');
}
