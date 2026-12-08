import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const agentSessionId = /^ses_[\da-z]+$/i;

function parse(text, fallback) {
  try { return JSON.parse(text) ?? fallback; } catch { return fallback; }
}

export function readLegacySessions(database) {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const messages = db.prepare('SELECT id, data FROM message WHERE session_id = ? ORDER BY time_created, id');
    const parts = db.prepare('SELECT id, message_id, data FROM part WHERE session_id = ? ORDER BY time_created, id');
    const todo = db.prepare('SELECT content, status FROM todo WHERE session_id = ? ORDER BY position');
    return db.prepare('SELECT id, title, parent_id, time_created, time_updated, summary_diffs FROM session').all()
      .filter((row) => agentSessionId.test(row.id)).map((row) => {
        const byMessage = new Map();
        for (const item of parts.all(row.id)) {
          const part = parse(item.data, {});
          if (!['text', 'reasoning', 'tool'].includes(part.type)) continue;
          if (part.type === 'tool' && ['pending', 'running'].includes(part.state?.status)) {
            part.state.status = 'error';
            part.state.error = 'The previous agent session was interrupted.';
          }
          if (!byMessage.has(item.message_id)) byMessage.set(item.message_id, []);
          byMessage.get(item.message_id).push({ ...part, id: item.id });
        }
        return {
          id: row.id, title: row.title, parentId: row.parent_id, manualTitle: true,
          createdAt: row.time_created, updatedAt: row.time_updated,
          messages: messages.all(row.id).map((message) => ({
            info: { id: message.id, role: parse(message.data, {}).role === 'user' ? 'user' : 'assistant' },
            parts: byMessage.get(message.id) || [],
          })),
          todo: todo.all(row.id),
          changes: parse(row.summary_diffs, []),
        };
      });
  } finally {
    db.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.stdout.write(JSON.stringify(readLegacySessions(process.argv[2])));
