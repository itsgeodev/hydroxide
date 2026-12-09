import { normalizeMcpServers, normalizeSkills } from '../shared/agent-extensions.js';
import { readMcpServers } from './agent-mcp.mjs';
import { readSkills } from './agent-skills.mjs';

// Prefer the account list so every connected device uses the same extensions.
// When the account is unavailable, keep the configs stored on this computer.
export async function resolveAgentExtensions({ root, accountExtensions }) {
  if (typeof accountExtensions === 'function') {
    try {
      const value = await accountExtensions();
      if (value && (Array.isArray(value.skills) || Array.isArray(value.mcp))) {
        return {
          skills: normalizeSkills(value.skills ?? []),
          mcp: normalizeMcpServers(value.mcp ?? []),
        };
      }
    } catch {
      // Offline or signed out: fall back to the device files below.
    }
  }
  return { skills: await readSkills(root), mcp: await readMcpServers(root) };
}
