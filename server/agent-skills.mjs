import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizeSkills } from '../shared/agent-extensions.js';
import { writeAgentRecord } from './agent-history.mjs';

const filename = (root) => path.join(root, 'skills.json');

export async function readSkills(root) {
  const raw = await readFile(filename(root), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!raw) return [];
  try {
    return normalizeSkills(JSON.parse(raw).skills);
  } catch {
    // A damaged settings file must not stop Agent tasks.
    return [];
  }
}

export async function writeSkills(root, skills) {
  const normalized = normalizeSkills(skills);
  await mkdir(root, { recursive: true, mode: 0o700 });
  await writeAgentRecord(filename(root), { skills: normalized });
  return normalized;
}

export function enabledSkills(skills) {
  return skills.filter((skill) => skill.enabled !== false && skill.instructions.trim());
}
